"""Fixed download worker sent to a ComfyUI pod via Runpod exec. No API credentials."""
import json
import os
import struct
import sys
import urllib.request
from pathlib import Path
from urllib.parse import urlsplit


class HubRedirects(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        url = urlsplit(newurl)
        host = url.hostname or ""
        if url.scheme != "https" or not host.endswith((".huggingface.co", ".hf.co")):
            raise ValueError("redirect")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def download(url, name, job):
    folder = Path("/workspace/runpod-slim/ComfyUI/models/loras")
    if not folder.parent.is_dir():
        folder = Path("/workspace/ComfyUI/models/loras")
    target = folder / name
    temp = folder / (".muse-" + job + ".part")
    status = Path("/tmp/muse-" + job)
    try:
        if not folder.parent.is_dir():
            raise ValueError("ComfyUI")
        folder.mkdir(exist_ok=True)
        if target.exists():
            status.write_text("exists")
            return
        opener = urllib.request.build_opener(HubRedirects)
        with opener.open(url, timeout=60) as response, temp.open("xb") as file:
            size = 0
            while chunk := response.read(1024 * 1024):
                size += len(chunk)
                if size > 4 * 1024**3:
                    raise ValueError("size")
                file.write(chunk)
                status.write_text(str(size))
        with temp.open("rb") as file:
            length, = struct.unpack("<Q", file.read(8))
            if not 0 < length < min(size - 8, 16 * 1024**2):
                raise ValueError("header")
            header = json.loads(file.read(length))
            tensors = [v for k, v in header.items() if k != "__metadata__"]
            if not tensors or max(t["data_offsets"][1] for t in tensors) != size - 8 - length:
                raise ValueError("incomplete")
        os.link(temp, target)
        status.write_text("done")
    except Exception:
        status.write_text("error")
    finally:
        temp.unlink(missing_ok=True)


if __name__ == "__main__":
    download(*sys.argv[1:])

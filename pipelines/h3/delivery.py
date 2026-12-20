"""Create a local pairing code or publish a completed clip with a write-only series key."""
import argparse
import base64
import hashlib
from http.client import HTTPSConnection, HTTPConnection, HTTPException
import json
import os
from pathlib import Path
import re
import secrets
import time
from urllib.parse import urlsplit


def pair(path):
    key = "mgen_" + secrets.token_hex(32)
    with os.fdopen(os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), "w") as out:
        out.write(key)
    return hashlib.sha256(key.encode()).hexdigest()


def publish(origin, key, file, index, fps, seconds=0, cost=0, vram=0, settings=None):
    target = urlsplit(origin)
    local = target.scheme == 'http' and target.hostname in ('127.0.0.1', 'localhost')
    if not (local or target.scheme == 'https') or not target.hostname or target.username is not None \
            or target.path not in ("", "/") or target.query or target.fragment:
        raise ValueError("Expected HTTPS site origin")
    if not re.fullmatch("mgen_[a-f0-9]{64}", key) or not 0 <= index <= 15:
        raise ValueError("Wrong upload key or variant index")
    size = file.stat().st_size
    if not 0 < size <= 64 * 1024**2:
        raise ValueError("Expected an MP4 up to 64 MiB")
    with file.open("rb") as stream:
        digest = hashlib.file_digest(stream, "sha256").hexdigest()
    info = dict(index=index, fps=fps, seconds=seconds, cost=cost, vram=vram, sha256=digest,
                settings={k:str(v) for k,v in (settings or {}).items()})
    encoded = base64.b64encode(json.dumps(info,ensure_ascii=False).encode()).decode()
    if len(encoded) > 4096:
        raise ValueError("Too many parameters")
    headers = {"Authorization": "Bearer " + key, "Content-Type": "video/mp4",
               "Content-Length": str(size), "X-Muse-Generation": encoded}
    for attempt in range(5):
        conn = (HTTPConnection if local else HTTPSConnection)(target.hostname, target.port, timeout=100)
        try:
            with file.open("rb") as stream:
                conn.request("POST", "/api/generations/upload", stream, headers)
            response = conn.getresponse()
            raw = response.read(8192)
            if response.status == 200:
                receipt = json.loads(raw)
                if receipt["sha256"] != digest or receipt["index"] != index:
                    raise ValueError("Mismatched upload receipt")
                return receipt
            if response.status not in (408, 429, 500, 502, 503, 504):
                raise ValueError(f"Muse rejected clip (HTTP {response.status})")
        except (OSError, HTTPException):
            if attempt == 4:
                raise
        finally:
            conn.close()
        if attempt < 4:
            time.sleep(2**attempt)
    raise RuntimeError("Muse did not acknowledge clip")


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("keyfile", type=Path)
    cli.add_argument("--origin")
    cli.add_argument("--video", type=Path)
    cli.add_argument("--index", type=int, default=0)
    cli.add_argument("--fps", type=float, default=30)
    args = cli.parse_args()
    if args.video:
        if not args.origin:
            cli.error("--origin is required")
        print(json.dumps(publish(args.origin, args.keyfile.read_text().strip(), args.video, args.index, args.fps)))
    else:
        print(pair(args.keyfile))

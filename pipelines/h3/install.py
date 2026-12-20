"""Install the fixed Muse H3 dependencies inside the official Runpod ComfyUI image."""
import concurrent.futures
import hashlib
import json
from http.client import IncompleteRead
from pathlib import Path
import shutil
import sys
import time
from urllib.request import Request, urlopen

HERE = Path(__file__).resolve().parent
CHUNK = 8 * 1024**2
SEGMENT = 256 * 1024**2


def fetch_range(url, part, start, end):
    with part.open("r+b") as stream:
        stream.seek(start)
        for attempt in range(5):
            try:
                pos = stream.tell()
                request = Request(url, headers={"Range": f"bytes={pos}-{end-1}"})
                with urlopen(request, timeout=60) as response:
                    if response.status != 206 or not response.headers.get("Content-Range", "").startswith(
                            f"bytes {pos}-{end-1}/"):
                        raise ValueError("Unexpected response range")
                    while stream.tell() < end:
                        chunk = response.read(min(CHUNK, end - stream.tell()))
                        if not chunk:
                            raise OSError("Truncated download")
                        stream.write(chunk)
                return
            except (OSError, IncompleteRead):
                if attempt == 4:
                    raise
                time.sleep(2**attempt)


def parallel_download(url, part, size):
    # Keep a contiguous prefix for safe retries if any of the range requests fails.
    prefix = part.stat().st_size if part.exists() else 0
    part.touch()
    try:
        with concurrent.futures.ThreadPoolExecutor(5) as pool:
            jobs = [(end, pool.submit(fetch_range, url, part, start, end))
                    for start in range(prefix, size, SEGMENT) for end in [min(size, start + SEGMENT)]]
            for end, job in jobs:
                job.result()
                prefix = end
    finally:
        with part.open("r+b") as stream:
            stream.truncate(prefix)


def weights(root, model):
    dest = root / "models" / model["folder"] / model["name"]
    dest.parent.mkdir(parents=True, exist_ok=True)
    part = dest.with_suffix(".muse-part")
    expected = model["size"]
    if not dest.exists() and expected > 8 * 1024**3:
        parallel_download(model["url"], part, expected)
    elif not dest.exists():
        for attempt in range(4):
            offset = part.stat().st_size if part.exists() else 0
            if offset == expected:
                break
            try:
                request = Request(model["url"], headers={"Range": f"bytes={offset}-"} if offset else {})
                with urlopen(request, timeout=100) as response:
                    if response.status == 200:
                        offset = 0
                    elif response.status != 206 or not response.headers.get("Content-Range", "").startswith(f"bytes {offset}-"):
                        raise ValueError("Unexpected response range")
                    with part.open("ab" if offset else "wb") as stream:
                        while chunk := response.read(CHUNK):
                            if stream.tell() + len(chunk) > expected:
                                raise ValueError("Oversized download")
                            stream.write(chunk)
                if part.stat().st_size != expected:
                    raise OSError("Truncated download")
                break
            except (OSError, IncompleteRead):
                if attempt == 3:
                    raise
                time.sleep(2**attempt)
    path = dest if dest.exists() else part
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        while chunk := stream.read(CHUNK):
            digest.update(chunk)
    if path.stat().st_size != expected or digest.hexdigest() != model["sha256"]:
        raise ValueError(f"Unexpected size or checksum for {dest.name}")
    if path == part:
        part.rename(dest)
    print("verified", dest.name, flush=True)


def wait_for_editor(models):
    for _ in range(200):
        try:
            with urlopen("http://127.0.0.1:18188/object_info", timeout=10) as response:
                nodes = json.load(response)
            catalog = json.dumps(nodes)
            if (all(key in nodes for key in ("MuseH3Finish", "MuseH3Prepare", "MuseH3Canvas"))
                    and all(m["name"] in catalog for m in models)):
                return
        except (OSError, IncompleteRead, ValueError):
            pass
        time.sleep(3)
    raise TimeoutError("ComfyUI did not discover all H3 nodes and models")


def install(root, state):
    print("Starting H3 model downloads during container startup", flush=True)
    models = json.loads((HERE / "models.json").read_text())
    need = sum(m["size"] for m in models if not (root / "models" / m["folder"] / m["name"]).exists())
    if shutil.disk_usage(root).free < need + 2 * 1024**3:
        raise OSError("Insufficient space for H3")
    with concurrent.futures.ThreadPoolExecutor(4) as pool:
        list(pool.map(lambda m: weights(root, m), sorted(models, key=lambda m: -m["size"])))
    (state / "weights-verified").touch()
    wait_for_editor(models)
    (state / "done").touch()


if __name__ == "__main__":
    state = Path(sys.argv[2])
    try:
        install(Path(sys.argv[1]), state)
    except Exception:
        (state / "failed").touch()
        raise

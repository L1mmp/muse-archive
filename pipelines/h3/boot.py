"""Run as the container's first Python command, before the stock ComfyUI launcher."""
import base64
import io
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import traceback
import zipfile


def launch(workspace, start):
    root = workspace / "runpod-slim/ComfyUI"
    state = workspace / "muse-h3"
    state.mkdir(exist_ok=True)
    for name in ("failed", "done", "weights-verified"):
        (state / name).unlink(missing_ok=True)
    with (state / "install.log").open("w") as log:
        try:
            keys = sorted(k for k in os.environ if k.startswith("MUSE_H3_BUNDLE_"))
            data = base64.b64decode("".join(os.environ.pop(k) for k in keys), validate=True)
            package = Path(tempfile.mkdtemp(prefix="muse-h3-"))
            with zipfile.ZipFile(io.BytesIO(data)) as archive:
                archive.extractall(package)
            for name in ("muse_h3_fps", "muse_h3_monitor"):
                shutil.copytree(package / name, root / "custom_nodes" / name, dirs_exist_ok=True,
                                copy_function=shutil.copyfile)
            subprocess.Popen([sys.executable, "-I", "-u", str(package / "install.py"), str(root), str(state)],
                             stdin=subprocess.DEVNULL, stdout=log, stderr=subprocess.STDOUT)
        except Exception:
            traceback.print_exc(file=log)
            (state / "failed").touch()
    os.execv(start, [start])


if __name__ == "__main__":
    launch(Path("/workspace"), "/start.sh")

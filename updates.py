"""Request a fixed GitHub main deployment through the existing systemd worker."""

import asyncio
import json
import os
import re
import subprocess
import time
from datetime import datetime
from pathlib import Path

from common import ROOT, Problem, require, timestamp

COMMIT = re.compile("[0-9a-f]{40}")


def github_main():
    result = subprocess.run(
        [
            "git",
            "-c",
            "http.followRedirects=false",
            "ls-remote",
            "--exit-code",
            "--refs",
            "https://github.com/L1mmp/muse-archive.git",
            "refs/heads/main",
        ],
        timeout=15,
        capture_output=True,
        check=True,
        text=True,
        env={
            "PATH": os.environ["PATH"],
            "GIT_CONFIG_GLOBAL": os.devnull,
            "GIT_CONFIG_NOSYSTEM": "1",
            "GIT_TERMINAL_PROMPT": "0",
        },
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )
    return result.stdout


class Updates:
    def __init__(self, directory, automatic, root=ROOT):
        self.directory = Path(directory) if directory else None
        self.writes = 0
        self.uploading = False
        self.checking = False
        try:
            version = (root / "version").read_text(encoding="utf-8").strip()
        except OSError:
            version = ""
        self.version = version if COMMIT.fullmatch(version) else None
        self.info = None
        if directory and automatic:
            self.info = {"intervalSeconds": 30, "checkedAt": None, "latest": None, "state": "waiting"}

    def state(self):
        status = {"state": "idle"}
        result = {"allowed": True, "available": False, "status": status, "currentVersion": self.version}
        if self.info:
            result["automatic"] = self.info.copy()
        if not self.directory:
            return result
        inbox = self.directory / "inbox"
        now = time.time()
        try:
            try:
                pending = (inbox / "request").lstat().st_mtime
            except FileNotFoundError:
                pending = None
            stale = pending is not None and now - pending > 22 * 60
            if pending is not None:
                status.update(state="failed" if stale else "queued", updatedAt=timestamp(pending))
            saved = self.directory / "status.json"
            if saved.exists():
                data = json.loads(saved.read_text(encoding="utf-8"))
                if not isinstance(data, dict) or data.get("state") not in (
                    "idle",
                    "running",
                    "succeeded",
                    "failed",
                ):
                    return result
                if pending is None or data["state"] == "running":
                    status.clear()
                    status["state"] = data["state"]
                    updated = pending
                    try:
                        updated = datetime.fromisoformat(data.get("updatedAt", "")).timestamp()
                        status["updatedAt"] = timestamp(updated)
                    except (ValueError, TypeError, OSError, OverflowError):
                        pass
                    if data["state"] == "running" and (pending is None or now - updated > 20 * 60):
                        status["state"] = "failed"
                        return result
                    if isinstance(data.get("commit"), str) and COMMIT.fullmatch(data["commit"]):
                        status["version"] = data["commit"]
                    if data["state"] == "succeeded" and data.get("result") == "already-current":
                        status["result"] = data["result"]
            result["available"] = not stale and inbox.is_dir() and os.access(inbox, os.W_OK | os.X_OK)
        except (OSError, ValueError):
            pass
        return result

    @staticmethod
    def busy(result):
        return result["status"]["state"] in ("queued", "running")

    def queue(self):
        state = self.state()
        require(not self.busy(state), "Обновление архива уже выполняется.", 409)
        require(state["available"], "Обновление с сайта недоступно.", 503)
        require(not self.writes, "Архив сохраняет изменения. Дождитесь окончания и попробуйте снова.", 409)
        try:
            (self.directory / "inbox" / "request").touch(mode=0o600, exist_ok=False)
        except FileExistsError:
            raise Problem(409, "Обновление архива уже выполняется.") from None
        except OSError:
            raise Problem(503, "Не удалось запустить обновление архива.") from None
        return {
            "allowed": True,
            "available": True,
            "currentVersion": self.version,
            "status": {"state": "queued", "updatedAt": timestamp()},
        }

    async def check(self, lookup=github_main):
        before = self.state()
        if self.checking or not before["available"] or self.busy(before):
            return
        self.checking = True
        try:
            ref = (await asyncio.to_thread(lookup)).strip()
            match = re.fullmatch(r"([0-9a-f]{40})\trefs/heads/main", ref)
            if not match:
                raise ValueError("Invalid main revision")
            latest = match[1]
            self.info.update(latest=latest, checkedAt=timestamp())
            state = self.state()
            status = state["status"]
            if latest == self.version:
                phase = "current"
            elif not state["available"] or self.busy(state):
                phase = "deferred"
            elif status["state"] == "failed" and status.get("version") == latest:
                phase = "paused"
            else:
                try:
                    self.queue()
                    phase = "requested"
                except Problem:
                    phase = "deferred"
        except (OSError, ValueError, subprocess.SubprocessError):
            phase = "unreachable"
        finally:
            self.checking = False
        self.info["state"] = phase

    async def poll(self):
        while True:
            await asyncio.sleep(self.info["intervalSeconds"])
            await self.check()

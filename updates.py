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

STEPS = {
    "request": "Не удалось проверить запрос или настройки обновления.",
    "github": "Не удалось получить версию ветки main с GitHub.",
    "download": "Не удалось скачать и проверить исходники с GitHub.",
    "sources": "В загруженной версии отсутствуют обязательные файлы.",
    "install": "Не удалось запустить установщик Ubuntu.",
    "packages": "Не удалось обновить список пакетов или установить зависимости Ubuntu через APT.",
    "settings": "Не удалось подготовить службу или прочитать /etc/muse-archive.env.",
    "vault": "Служба muse-archive не смогла прочитать master-spec/model.json в архиве.",
    "files": "Не удалось скопировать файлы новой версии.",
    "venv": "Не удалось создать виртуальное окружение Python.",
    "pip": "Не удалось установить зависимости из requirements.txt через pip.",
    "permissions": "Не удалось выдать службе доступ к окружению Python.",
    "check": "Проверка Python и SQLite через server.py --check завершилась ошибкой.",
    "origin": "Не удалось проверить адрес сайта MUSE_PUBLIC_ORIGIN.",
    "port": "Не удалось подтвердить доступность порта сайта.",
    "database": "Не удалось проверить базу аккаунтов и сеансов SQLite.",
    "prepare": "Не удалось подготовить файлы службы и настройки для замены.",
    "backup": "Не удалось создать резервные копии перед заменой файлов.",
    "stop": "Не удалось остановить службу muse-archive.",
    "replace": "Не удалось заменить файлы приложения.",
    "restart": "Ошибка перезапуска muse-archive через systemd.",
    "health": "После запуска служба не прошла проверку доступности по HTTP.",
    "enable": "Не удалось включить автозапуск сайта или службы обновлений.",
    "version": "Установленная версия отличается от коммита, полученного с GitHub.",
}
REASONS = {
    "permission": "Отказано в доступе. Проверьте права на файлы и каталоги.",
    "space": "На диске закончилось место или исчерпана квота.",
    "dns": "Не удалось определить IP-адрес сервера через DNS.",
    "certificate": "Не удалось проверить сертификат TLS.",
    "connection": "Не удалось установить соединение.",
    "timeout": "Превышено время ожидания.",
    "dependency": "Не удалось подобрать совместимые версии пакетов Python.",
    "module": "Python не нашёл необходимый модуль.",
    "python-headers": "Для сборки расширения не найден Python.h. Проверьте установку python3-dev на VPS.",
    "missing": "Файл или каталог не найден.",
    "port": "Порт сайта занят другим процессом.",
    "locked": "Уже запущен другой установщик.",
    "expired": "Запрос ожидал запуска больше 20 минут.",
    "interrupted": "Предыдущая установка была прервана.",
    "oom-kill": "Система остановила обновление из-за нехватки памяти.",
    "signal": "Процесс обновления завершён сигналом.",
    "core-dump": "Процесс обновления аварийно завершился.",
}
ROLLBACK = {
    "started": "Откат начат, его завершение не подтверждено.",
    "restored": "Предыдущая версия восстановлена.",
    "failed": "Не удалось полностью восстановить предыдущую версию. Проверьте журнал службы.",
}


def failure_details(data):
    # Never relay arbitrary log lines, command arguments or environment values to the site.
    lines = []
    for field, messages in (("step", STEPS), ("reason", REASONS), ("rollback", ROLLBACK)):
        code = data.get(field)
        if isinstance(code, str) and code in messages:
            lines.append(messages[code])
    location = data.get("location")
    if isinstance(location, str) and re.fullmatch(r"(ubuntu|update-worker)\.sh [1-9][0-9]{0,4}", location):
        script, number = location.split()
        lines.append(f"{script}, строка {number}")
    code = data.get("exitCode")
    if type(code) is int and 1 <= code <= 255:
        lines.append(f"Код выхода {code}")
    invocation = data.get("invocation")
    if isinstance(invocation, str) and re.fullmatch("[a-f0-9]{32}", invocation):
        lines.append(f"Журнал этой попытки на VPS\njournalctl _SYSTEMD_INVOCATION_ID={invocation}")
    return "\n".join(lines)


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
                if stale:
                    status["error"] = "Служба обновлений не обработала запрос за 22 минуты."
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
                        status["error"] = "Установка прервалась." if pending is None else "Установка заняла больше 20 минут."
                        return result
                    if isinstance(data.get("commit"), str) and COMMIT.fullmatch(data["commit"]):
                        status["version"] = data["commit"]
                    if data["state"] == "succeeded" and data.get("result") == "already-current":
                        status["result"] = data["result"]
                    if data["state"] == "failed" and (details := failure_details(data)):
                        status["error"] = details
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

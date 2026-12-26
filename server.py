"""Muse Archive and Muse Admin run together on one authenticated loopback listener."""

import argparse
import asyncio
import json
import logging
import os
import re
import shutil
import sqlite3
import tempfile
import uuid
from contextlib import closing, suppress
from functools import cached_property
from pathlib import Path, PurePosixPath
from urllib.parse import unquote

from aiohttp import web
from dotenv import load_dotenv
from yarl import URL

import accounts
import admin
import archive
import model_table
import generations
import board
import feed
import metadata
from secret_store import SecretStore
from runpod import Runpod
from common import MIB, ROOT, Problem, require, timestamp, uid
from updates import Updates

PUBLIC = {
    "index.html",
    "style.css",
    "app.js",
    "model-table.js",
    "model-table.css",
    "qrcode.js",
    "generations.js",
    "task-drag.js",
    "admin.js",
    "runpod.js",
    "pod-plan.js",
    "runpod.css",
    "workflows.js",
    "admin.css",
    "social.js",
    "guideline.js",
    "feed.js",
    "markdown-it.js",
    "markdown-it-LICENSE.txt",
    "inter.woff2",
    "Inter-LICENSE.txt",
}
TYPES = {
    ".js": "text/javascript",
    ".css": "text/css",
    ".html": "text/html",
    ".woff2": "font/woff2",
    ".txt": "text/plain",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".png": "image/png",
    ".mp4": "video/mp4",
}
LIMITS = {
    "/api/tokens": 1024,
    "/api/generations": 2048,
    "/api/tasks": 65536,
    "/api/guideline": MIB,
    "/api/admin": 7 * MIB,
    "/api/admin/runpod": 2 * MIB,
    "/api/admin/logs": 256,
    "/api/favorites": 1024,
    "/api/photo-feed": 23 * MIB,
    "/api/photo-feed/review": 1024,
    "/api/feed/review": 1024,
    "/api/feed/completion": 1024,
    "/api/feed/use": 1024,
    "/api/models/table": 128 * 1024,
    "/api/model/apple-id": 64 * 1024,
    "/api/model": 512 * 1024,
    "/api/models": 512 * 1024,
    "/api/models/trash": 4096,
    "/api/models/restore": 4096,
}
TELEGRAM_UPLOAD_LIMIT = 512 * MIB
TELEGRAM_MAX_FILES = 20000
TELEGRAM_MAX_PATH = 512
TELEGRAM_CLIENT_ERRORS = {
    "size": "Папка больше 512 МиБ. Браузер не начал загрузку.",
    "network": "Сервер не ответил на загрузку папки.",
    "abort": "Загрузка прервана в браузере.",
    "timeout": "Истекло время ожидания ответа на загрузку.",
    "send": "Браузер не смог отправить папку.",
    "response": "Браузер не получил подтверждение импорта.",
}


def report_telegram_failure(store, data):
    # Never accept free-form messages, filenames or response bodies from the browser.
    reason, status, workspace = data.get("reason"), data.get("status"), data.get("workspace")
    require(data.keys() == {"reason", "status", "workspace"})
    require(isinstance(workspace, str) and workspace)
    require(isinstance(reason, str) and reason in TELEGRAM_CLIENT_ERRORS)
    require(type(status) is int and (100 <= status <= 599 if reason == "response" else status == 0))
    prefix = f"HTTP {status}: " if status else ""
    store.diagnostic("telegram-browser", prefix + TELEGRAM_CLIENT_ERRORS[reason], workspace=workspace)


def record_telegram_upload(request, detail):
    store = request.get("telegram_store")
    if store is None:
        return False
    try:
        store.diagnostic("telegram-upload", detail)
        return True
    except Exception:
        logging.getLogger(__name__).warning("Could not write Telegram diagnostic", exc_info=True)
        return False


def normalize_origin(raw):
    if not raw:
        return ""
    origin = URL(raw)
    require(
        origin.scheme == "https"
        and origin.host
        and not origin.user
        and not origin.password
        and origin.path == "/"
        and not origin.query_string
        and not origin.fragment,
        "MUSE_PUBLIC_ORIGIN должен быть HTTPS-адресом сайта без пути.",
    )
    if origin.port == 443:
        origin = origin.with_port(None)
    return str(origin.origin()).rstrip("/")


async def chunks(request, limit):
    require(request.content_length is None or request.content_length <= limit, "Превышен размер запроса.", 413)
    size = 0
    photo = request.path == "/api/photo-feed"
    async with asyncio.timeout(600 if photo else 120):
        while True:
            async with asyncio.timeout(45 if photo else None):
                part = await request.content.read(128 * 1024)
            if not part:
                break
            size += len(part)
            require(size <= limit, "Превышен размер запроса.", 413)
            yield part


async def receive(request, file):
    with file.open("xb") as stream:
        async for part in chunks(request, 64 * MIB):
            stream.write(part)


async def body(request, limit):
    buf = bytearray()
    async for part in chunks(request, limit):
        buf.extend(part)
    try:
        data = json.loads(buf.decode("utf-8"), parse_constant=lambda _: None)
    except (ValueError, RecursionError):
        raise Problem(400, "Не удалось прочитать данные.") from None
    require(isinstance(data, dict))
    return data


def telegram_path(filename):
    raw = unquote(str(filename or "")).replace("\\", "/")
    path = PurePosixPath(raw)
    require(
        raw and not path.is_absolute() and ".." not in path.parts and "\0" not in raw
        and all(":" not in part for part in path.parts),
        "Некорректный файл tdata.",
        400,
    )
    parts = tuple(part for part in path.parts if part not in ("", "."))
    require(parts and len(raw) <= TELEGRAM_MAX_PATH, "Некорректный файл tdata.", 400)
    return parts


def diagnostic_error(error):
    """Return a useful import error without storing paths or secrets."""
    detail = str(error).replace("\r", " ").replace("\n", " ")
    detail = re.sub(r"(?i)(passcode|password|token|secret)\s*[:=]?\s*[^,; ]+", r"\1=<redacted>", detail)
    detail = re.sub(r"(?:[A-Za-z]:[\\/]|/)[^\s,;]+", "<path>", detail)
    return f"{type(error).__name__}: {(detail or 'Без сообщения')[:700]}"


async def receive_telegram(req, store, check, revision, passcode):
    """Receive a browser directory upload and import it without exposing its contents."""
    # Keep the temporary path short enough for Windows clients running the
    # archive locally. The uploaded folder is removed in the finally block.
    root = Path(tempfile.mkdtemp(prefix="muse-tdata-"))
    count = 0
    total = 0
    seen = set()
    try:
        store.diagnostic("telegram-upload", "Начат приём файлов")
        reader = await req.multipart()
        async for part in reader:
            if part.name == "revision":
                revision = (await part.text()).strip()
                continue
            if part.name == "passcode":
                passcode = await part.text()
                require(len(passcode) <= 256, "Некорректный пароль папки.", 422)
                continue
            if part.name != "files" or not part.filename:
                continue
            parts = telegram_path(part.filename)
            relative = "/".join(parts)
            require(relative not in seen, "Папка tdata содержит повторяющийся файл.", 400)
            seen.add(relative)
            count += 1
            require(count <= TELEGRAM_MAX_FILES, "В папке tdata слишком много файлов.", 413)
            target = root.joinpath(*parts)
            target.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
            with target.open("xb") as output:
                while True:
                    chunk = await part.read_chunk(128 * 1024)
                    if not chunk:
                        break
                    total += len(chunk)
                    require(total <= TELEGRAM_UPLOAD_LIMIT, "Папка tdata слишком большая.", 413)
                    output.write(chunk)
            try:
                target.chmod(0o600)
            except OSError:
                pass
        require(count > 0, "Выберите папку tdata.", 422)
        require(isinstance(revision, str) and revision, "Обновите страницу и повторите импорт.", 409)
        require(isinstance(passcode, str) and len(passcode) <= 256, "Некорректный пароль папки.", 422)
        store.diagnostic("telegram-upload", f"Получено файлов: {count}; размер: {total} байт")
        check()
        children = list(root.iterdir())
        import_root = children[0] if len(children) == 1 and children[0].is_dir() else root
        try:
            from telegram_import import import_tdata

            user, session = await import_tdata(str(import_root), passcode or None)
        except Exception as error:
            logging.getLogger(__name__).warning("Telegram tdata import failed: %s", type(error).__name__)
            store.diagnostic("telegram-import", diagnostic_error(error))
            raise Problem(422, "Не удалось импортировать tdata. Проверьте папку и пароль Telegram Desktop.") from error
        check()
        result = admin.register_telegram(store, user, session, revision)
        store.diagnostic("telegram-import", "Импорт завершён успешно")
        return result
    finally:
        shutil.rmtree(root, ignore_errors=True)


def video_range(header, size):
    if not header.lower().startswith("bytes=") or "," in header:
        return None
    match = re.fullmatch(r"bytes=([0-9]{0,20})-([0-9]{0,20})", header, re.IGNORECASE)
    if match and (match[1] or match[2]) and size:
        start = int(match[1]) if match[1] else max(0, size - int(match[2]))
        end = min(size - 1, int(match[2])) if match[1] and match[2] else size - 1
        if start <= end:
            return start, end
    return False


async def serve_file(request, file):
    require(file.is_file(), "Материал не найден.", 404)
    mime = TYPES[file.suffix.lower()]
    if mime != "video/mp4":
        return web.FileResponse(file, headers={"Content-Type": mime})
    with file.open("rb") as stream:
        stat = os.fstat(stream.fileno())
        size = stat.st_size
        etag = f'"{stat.st_ino:x}-{size:x}-{stat.st_mtime_ns:x}"'
        headers = {"Accept-Ranges": "bytes", "Cross-Origin-Resource-Policy": "same-origin", "ETag": etag}
        span = None
        if request.method == "GET" and request.headers.get("If-Range", etag) == etag:
            span = video_range(request.headers.get("Range", ""), size)
        if span is False:
            headers["Content-Range"] = f"bytes */{size}"
            return web.Response(status=416, headers=headers)
        start, end = span or (0, size - 1)
        if span:
            headers["Content-Range"] = f"bytes {start}-{end}/{size}"
        response = web.StreamResponse(status=206 if span else 200, headers=headers)
        response.content_type = mime
        response.content_length = remaining = end - start + 1
        await response.prepare(request)
        if request.method == "GET":
            stream.seek(start)
            while remaining:
                part = stream.read(min(remaining, 128 * 1024))
                if not part:
                    break
                await response.write(part)
                remaining -= len(part)
        return response


class Events:
    def __init__(self):
        self.instance = uid()
        self.revision = 0
        self.listeners = set()

    def changed(self):
        self.revision += 1
        for event in self.listeners:
            event.set()

    async def stream(self, request, check):
        response = web.StreamResponse(
            headers={
                "Content-Type": "text/event-stream; charset=utf-8",
                "Cache-Control": "no-store, no-transform",
                "X-Accel-Buffering": "no",
            }
        )
        await response.prepare(request)
        event = asyncio.Event()
        self.listeners.add(event)
        sent = self.revision - 1
        try:
            while request.transport and not request.transport.is_closing():
                check()
                event.clear()
                if sent == self.revision:
                    await response.write(b": keepalive\n\n")
                while sent < self.revision:
                    sent += 1
                    await response.write(f"data: {self.instance}:{sent}\n\n".encode())
                with suppress(TimeoutError):
                    await asyncio.wait_for(event.wait(), timeout=15)
        except (ConnectionError, Problem):
            pass
        finally:
            self.listeners.discard(event)
        return response


class Muse:
    def __init__(self, path, vault, origin):
        self.origin = origin
        self.vault = archive.Vault(vault)
        self.db = accounts.connect(path)
        board.initialize(self.db)
        generations.initialize(self.db)
        self.photos = feed.PhotoFeed(self.db, self.vault.path)
        self.feed = feed.Feed(self.db, self.vault.path)
        self.auth = accounts.Auth(self.db, bool(origin))
        self.model_accounts = SecretStore(self.db)
        self.runpod = Runpod(self.db)
        self.admin_dir = path.with_name(path.name + ".admin")
        self.events = Events()
        self.media = metadata.Metadata()
        self.photo_uploads = 0
        self.updates = Updates(os.getenv("MUSE_UPDATE_DIR"), os.getenv("MUSE_AUTO_UPDATE") == "1")

    @cached_property
    def admin_store(self):
        logins = [row[0] for row in self.db.execute("SELECT login FROM accounts ORDER BY rowid")]
        return admin.shared_store(self.admin_dir, logins)

    async def handle(self, request):
        headers = {}
        try:
            return await self.dispatch(request)
        except Problem as error:
            status, message, headers = error.status, str(error), error.headers
        except (UnicodeError, RecursionError, OverflowError):
            status, message = 400, "Проверьте данные запроса."
        except TimeoutError:
            status, message = 408, "Истекло время загрузки."
        except (ConnectionError, web.HTTPException) as error:
            record_telegram_upload(request, type(error).__name__)
            raise
        except Exception:
            logging.getLogger(__name__).exception("Muse Archive request failed")
            status, message = 500, "Не удалось прочитать или сохранить архив."
        if record_telegram_upload(request, f"HTTP {status}: {message}"):
            headers["X-Muse-Diagnostic"] = "recorded"
        response = web.json_response({"error": message}, status=status, headers=headers)
        if not request.content.at_eof():
            response.force_close()
        return response

    async def dispatch(self, req):
        host = req.headers.get("Host", "")
        valid = (
            self.origin == "https://" + host
            if self.origin
            else re.fullmatch(r"(?:localhost|127\.0\.0\.1)(?::\d{1,5})?", host, re.IGNORECASE)
        )
        require(valid, "Недопустимый адрес сайта.", 403)
        origin = self.origin or "http://" + host
        route = req.path
        method = req.method
        model = req.query.get("model", "default")
        public_auth = route in ("/api/auth/login", "/api/auth/logout")
        private = route.startswith(("/image/", "/api/")) and not public_auth
        delivery = route == "/api/generations/upload"
        if delivery:
            require(method == "POST" and not req.query_string, "Нужен POST без параметров.", 400)
            req["run"] = generations.authorize(self.db, req)
            model = req["run"]["model"]
        login = self.auth.session(req) if private and not delivery else None
        if public_auth or route in ("/api/models/table", "/api/model/apple-id", "/api/generations", "/api/tokens", "/api/update", "/api/admin/runpod"):
            require("Authorization" not in req.headers, "Доступно только через сайт.", 403)

        def check():
            if delivery:
                require(generations.authorize(self.db, req) == req["run"], "Приём закрыт.", 401)
                self.vault.record(model)
                return
            require(self.auth.session(req) == login, "Войдите в архив.", 401)

        if (
            method != "GET"
            or route in ("/api/events", "/api/update", "/api/tokens")
            or route.startswith("/api/admin")
        ):
            require(req.headers.get("Origin", origin) == origin, "Запрос отклонён.", 403)
        if route == "/api/update":
            require(not req.query_string, "Запрос отклонён.", 403)
            if method == "GET":
                return web.json_response(self.updates.state())
            if method != "POST":
                raise Problem(405, "Метод запроса не поддерживается.", Allow="GET, POST")
            require(
                req.headers.get("Origin") == origin and req.content_type == "application/json",
                "Запрос отклонён.",
                403,
            )
            data = await body(req, 256)
            require(data.keys() == {"confirm"} and data["confirm"] is True, "Подтвердите обновление архива.")
            check()
            return web.json_response(self.updates.queue(), status=202)
        if method == "GET" or method == "HEAD" and route.startswith(("/image/", "/api/feed/media/", "/api/photo-feed/media/")):
            return await self.get(req, login, model, check)
        require(method == "POST", "Запрос отклонён.", 403)
        telegram = route == "/api/admin/telegram"
        video = delivery or route in ("/api/videos", "/api/feed/videos")
        meta = re.fullmatch("/api/metadata/(info|preview|apply|restore)", route)
        item = route == "/api/items" or route.startswith("/api/items/")
        if telegram:
            req["telegram_store"] = self.admin_store
            record_telegram_upload(req, "HTTP-запрос импорта получен")
            require(req.content_type == "multipart/form-data", "Выберите папку tdata.", 415)
        elif video:
            require(req.content_type == "video/mp4", "Выберите файл MP4.", 415)
        else:
            content_type = "application/octet-stream" if meta and meta[1] == "preview" else "application/json"
            require(req.content_type == content_type, "Запрос отклонён.", 403)
        if public_auth:
            response = web.json_response({"ok": True})
            if route.endswith("/login"):
                await self.auth.login(await body(req, 8192), response)
            else:
                self.auth.logout(req, response)
            return response
        require(route in LIMITS or telegram or video or meta or item, "Материал не найден.", 404)
        if route in ("/api/models/table", "/api/generations", "/api/admin", "/api/admin/logs", "/api/admin/runpod", "/api/tokens"):
            require(req.headers.get("Origin") == origin, "Запрос отклонён.", 403)
        if self.updates.busy(self.updates.state()):
            raise Problem(
                503, "Архив обновляется. Повторите сохранение через несколько секунд.", **{"Retry-After": "5"}
            )
        photo = route == "/api/photo-feed"
        if photo and self.photo_uploads >= 4:
            raise Problem(503, "Загружаются четыре пачки фото. Попробуйте позже.", **{"Retry-After": "5"})
        upload = bool(item or video or meta or telegram or route == "/api/feed/use")
        if upload and self.updates.uploading:
            raise Problem(503, "Архив обрабатывает другую загрузку. Попробуйте позже.", **{"Retry-After": "5"})
        if upload:
            self.updates.uploading = True
        if photo:
            self.photo_uploads += 1
        self.updates.writes += 1
        try:
            return await self.post(req, login, model, check, meta, video)
        finally:
            if upload:
                self.updates.uploading = False
            if photo:
                self.photo_uploads -= 1
            self.updates.writes -= 1

    async def get(self, req, login, model, check):
        route = req.path
        if route == "/api/tokens":
            return web.json_response({"tokens": self.auth.tokens(login)})
        if route == "/api/events":
            return await self.events.stream(req, check)
        if route == "/api/admin":
            return web.json_response(admin.run(self.admin_store, {"action": "state"}))
        if route == "/api/admin/logs":
            return web.json_response(self.admin_store.diagnostics())
        photo = re.fullmatch(r"/api/admin/photo/([0-9]{1,15})", route)
        if photo:
            mime, raw = self.admin_store.photo(int(photo[1]))
            return web.Response(
                body=raw, content_type=mime, headers={"Cross-Origin-Resource-Policy": "same-origin"}
            )
        if route == "/api/models/table":
            if "model" in req.query:
                return web.json_response(model_table.profile(self.vault, self.model_accounts, model))
            return web.json_response(model_table.directory(self.vault, self.model_accounts))
        if route in ("/api/models", "/api/models/trash"):
            return web.json_response(self.vault.catalog(route.endswith("/trash")))
        if route == "/api/tasks":
            return web.json_response(board.tasks(self.db, login))
        if route == "/api/photo-feed":
            return web.json_response(self.photos.photos(login))
        if route.startswith("/api/photo-feed/media/"):
            return await serve_file(req, self.photos.file(route.removeprefix("/api/photo-feed/media/")))
        if route == "/api/feed":
            return web.json_response(self.feed.videos(login, req.query.get("includeCompleted") == "1"))
        if route.startswith("/api/feed/media/"):
            return await serve_file(req, self.feed.file(route.removeprefix("/api/feed/media/")))
        if route == "/api/guideline":
            self.vault.record(model)
            return web.json_response(board.guideline(self.db, model))
        if route == "/api/model/apple-id":
            self.vault.record(model)
            key = "apple-id:" + model
            account = self.model_accounts.load(key)
            require(key not in self.model_accounts.unreadable, "Не удалось прочитать данные Apple ID.", 503)
            return web.json_response(account or {}, headers={"Cache-Control": "no-store"})
        if route == "/api/vault":
            base, profile = self.vault.record(model)
            return web.json_response(
                {
                    "model": profile,
                    "items": [e.item for e in archive.entries(base)],
                    "favorites": self.auth.favorites(login, model),
                    "generations": generations.runs(self.db, model),
                }
            )
        if route.startswith("/image/"):
            base, _ = self.vault.record(model)
            ident, _, name = route[7:].partition("/")
            entry = archive.find(base, ident)
            return await serve_file(req, entry.media(name or entry.item.get("file")))
        name = "index.html" if route == "/" else route[1:]
        require(name in PUBLIC, "Материал не найден.", 404)
        return await serve_file(req, ROOT / "public" / name)

    async def post(self, req, login, model, check, meta, video):
        route = req.path

        async def upload(file):
            await receive(req, file)
            check()

        if route == "/api/admin/telegram":
            # Multipart is consumed by receive_telegram; the secret session is
            # never sent back to the browser or written to request logs.
            result = await receive_telegram(req, self.admin_store, check, "", "")
            self.events.changed()
            return web.json_response(result, status=201)

        if route == "/api/feed/videos":
            result = await self.feed.upload(login, req.query.get("title"), upload, req.query.get("uploadKey"))
            self.events.changed()
            return web.json_response(result, status=201)
        if meta or video:
            base, _ = self.vault.record(model)
            if route == "/api/generations/upload":
                receipt = await generations.deliver(base, req["run"], req, upload)
                self.events.changed()
                return web.json_response(receipt, status=200)
            if video:
                result = await archive.save_video(base, req.query, upload)
                self.events.changed()
                return web.json_response(result, status=200 if "item" in req.query else 201)
            entry = archive.find(base, req.query.get("item"))
            require(not entry.item.get("generation") or meta[1] == "info",
                    "Сохраните отдельную копию для изменения метаданных.", 409)
            target = entry.media(req.query.get("file"))
            if meta[1] == "preview":
                with tempfile.TemporaryDirectory(prefix="muse-sample-") as directory:
                    sample = Path(directory) / "sample"
                    await upload(sample)
                    result = await self.media.transfer("preview", target, login, {}, check, sample)
            else:
                data = await body(req, 4096)
                check()
                result = await self.media.transfer(meta[1], target, login, data, check)
            if result.get("ok"):
                entry.item["updated"] = timestamp()
                archive.write(entry.folder / "item.json", entry.item)
                self.events.changed()
            return web.json_response(result)

        data = await body(req, LIMITS.get(route, 65 * MIB))
        check()
        if route == "/api/generations":
            self.vault.record(model)
            result = generations.change(self.db, model, data)
            self.events.changed()
            return web.json_response(result)
        if route == "/api/admin/runpod":
            result = await self.runpod.handle(data, check, login)
            return web.json_response(result, headers={"Cache-Control": "no-store"})
        if route == "/api/admin/logs":
            report_telegram_failure(self.admin_store, data)
            return web.json_response({"ok": True})
        if route == "/api/tokens":
            if data.get("action") == "create":
                ident, token = self.auth.create_token(login, data.get("name"))
                return web.json_response(
                    {"id": ident, "token": token, "tokens": self.auth.tokens(login)}, status=201
                )
            require(data.get("action") == "revoke", "Неизвестное действие.")
            self.auth.revoke_token(login, data.get("id"))
            return web.json_response({"tokens": self.auth.tokens(login)})
        created, changed = False, True
        if route == "/api/admin":
            require(data.get("action") not in ("state", "photo"), "Неизвестное действие.")
            try:
                result = admin.run(self.admin_store, data)
            except sqlite3.IntegrityError:
                raise Problem(409, "Имя или @username уже заняты.") from None
            except ValueError:
                raise Problem(422, "Проверьте данные профиля.") from None
            if data.get("action") != "preview":
                self.events.changed()
            return web.json_response(result)
        if route == "/api/tasks":
            result = board.save_task(self.db, login, data)
            created = data["action"] == "create"
        elif route == "/api/photo-feed":
            if "items" in data:
                items = data["items"]
                require(isinstance(items, list) and 1 <= len(items) <= 32, "От 1 до 32 фото за запрос.")
                results = []
                for item in items:
                    try:
                        require(isinstance(item, dict))
                        results.append(self.photos.upload(login, item))
                    except Problem as exc:
                        results.append({"error": str(exc)})
                result = {"results": results}
                created = changed = any("id" in r and not r.get("duplicate") for r in results)
            else:
                result = self.photos.upload(login, data)
                created = changed = not result.get("duplicate")
        elif route == "/api/photo-feed/review":
            changed = self.photos.review(login, data)
            result = {"ok": True}
        elif route == "/api/feed/review":
            changed = self.feed.review(login, data)
            result = {"ok": True}
        elif route == "/api/feed/completion":
            changed = self.feed.set_completed(data)
            result = {"ok": True}
        elif route == "/api/feed/use":
            require(data.keys() == {"id"})
            base, _ = self.vault.record(model)
            source, title = self.feed.source(data["id"])

            async def copy_source(file):
                await asyncio.to_thread(shutil.copyfile, source, file)
                check()

            result = await archive.save_video(base, {"title": title}, copy_source, source_id=data["id"])
        elif route == "/api/guideline":
            self.vault.record(model)
            result = board.save_guideline(self.db, model, data)
        elif route == "/api/models/table":
            if data.get("action") == "copy-password":
                ident = data.get("id")
                require(isinstance(ident, str))
                secret = model_table.password(self.vault, self.model_accounts, ident)
                require(secret.get("password"), "Пароль не задан.", 404)
                return web.json_response({"password": secret["password"]}, headers={"Cache-Control": "no-store"})
            model_table.change(self.vault, self.model_accounts, data)
            result = {"ok": True}
        elif route in ("/api/models/trash", "/api/models/restore"):
            require(self.updates.writes == 1, "Идёт сохранение. Попробуйте позже.", 409)
            result = self.vault.trash(data, route.endswith("/restore"))
        elif route == "/api/model/apple-id":
            result = self.vault.save_apple_id(model, data, self.model_accounts)
        elif route in ("/api/model", "/api/models"):
            created = route == "/api/models"
            result = self.vault.model(data, None if created else model)
        elif route == "/api/favorites":
            ident, enabled = data.get("id"), data.get("enabled")
            require(isinstance(ident, str) and type(enabled) is bool)
            archive.find(self.vault.record(model)[0], ident)
            changed = self.auth.favorite(login, model, ident, enabled)
            result = {"id": ident, "enabled": enabled}
        else:
            created = route == "/api/items"
            ident = None if created else route.removeprefix("/api/items/")
            result = archive.save_item(self.vault.record(model)[0], data, ident)
        if changed:
            self.events.changed()
        return web.json_response(result, status=201 if created else 200)


async def headers(request, response):
    response.headers.setdefault("Cache-Control", "no-store")
    response.headers["X-Content-Type-Options"] = "nosniff"


async def serve(database):
    vault = Path(os.getenv("MODEL_VAULT_DIR") or ROOT / "vault").resolve()
    muse = Muse(database, vault, normalize_origin(os.getenv("MUSE_PUBLIC_ORIGIN")))
    app = web.Application(client_max_size=TELEGRAM_UPLOAD_LIMIT + 16 * MIB, handler_args={"auto_decompress": False})
    app.on_response_prepare.append(headers)
    app.router.add_route("*", "/{path:.*}", muse.handle)
    runner = web.AppRunner(app, access_log=None, shutdown_timeout=2)
    await runner.setup()
    site = web.TCPSite(runner, "127.0.0.1", int(os.getenv("PORT") or "4173"))
    await site.start()
    print(f"Muse Archive — http://127.0.0.1:{runner.addresses[0][1]}", flush=True)
    job = asyncio.create_task(muse.updates.poll()) if muse.updates.info else None
    try:
        await asyncio.Event().wait()
    finally:
        if job:
            job.cancel()
        await runner.cleanup()
        muse.db.close()


def check_installation():
    with tempfile.TemporaryDirectory() as directory:
        root = Path(directory)
        vault = archive.Vault(root / "vault")
        with closing(accounts.connect(root / "accounts.sqlite")) as db:
            board.initialize(db)
            require(not feed.Feed(db, vault.path).videos("test"), "Ошибка проверки ленты.")
            require(board.guideline(db, "default")["master"], "Ошибка проверки гайдлайна.")
        store = admin.Store(root / "admin.sqlite")
        revision = admin.run(store, {"action": "state"})["revision"]
        store.write("create", {"first": "test"}, revision)
        accounts.password_hash("test", "test")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--env-file", type=Path)
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument("--init-accounts", action="store_true")
    modes.add_argument("--verify-db", type=Path)
    modes.add_argument("--check", action="store_true")
    modes.add_argument("--normalize-origin")
    args = parser.parse_args()
    if args.env_file:
        require(args.env_file.is_file(), "Файл настроек не найден.")
        load_dotenv(args.env_file, interpolate=False)
    metadata.TOOL = [os.getenv("MUSE_EXIFTOOL") or "exiftool"]
    path = Path(os.getenv("MUSE_DB_PATH") or ".muse-data/accounts.sqlite").resolve()
    if args.init_accounts:
        accounts.provision(path)
        print("Два аккаунта готовы к входу.")
    elif args.verify_db:
        accounts.verify(args.verify_db)
    elif args.check:
        check_installation()
    elif args.normalize_origin is not None:
        print(normalize_origin(args.normalize_origin))
    else:
        asyncio.run(serve(path))


if __name__ == "__main__":
    os.umask(0o077)
    try:
        main()
    except Problem as error:
        raise SystemExit(str(error)) from None
    except KeyboardInterrupt:
        pass

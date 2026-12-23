"""File layout shared with existing Muse Archive installations."""

import base64
import json
import re
import shutil
import struct
from dataclasses import dataclass
from datetime import date
from pathlib import Path
from urllib.parse import urlsplit

from yarl import URL

from common import MIB, Problem, require, timestamp, uid

FOLDERS = {
    "photo": "master-photos",
    "lore": "lore",
    "prompt": "master-spec/prompts",
    "set": "photosets",
    "post": "posts",
    "idea": "ideas",
    "video": "videos",
}
UUID = re.compile(r"[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}")
IMAGES = {".png", ".jpg", ".jpeg", ".webp"}
NETWORKS = {
    "instagram": "instagram.com",
    "x": "x.com",
    "tiktok": "tiktok.com",
    "telegram": "t.me",
    "youtube": "youtube.com",
    "vk": "vk.com",
    "threads": "threads.com",
    "site": "",
}


def text(value, limit):
    require(isinstance(value, str) and len(value) <= limit, "Проверьте длину текстовых полей.")
    return value.strip()


def social(key, value):
    require(key in NETWORKS, "Проверьте соцсеть.")
    domain, raw = NETWORKS[key], text(value, 2048)
    message = "Проверьте ник или ссылку на профиль."
    require(raw and not re.search(r"[\s\\]", raw), message)
    hosts = [domain, {"x": "twitter.com", "threads": "threads.net"}.get(key, domain)]
    if domain and "/" not in raw and raw.lower().removeprefix("www.") not in hosts:
        handle = raw.removeprefix("@")
        require(re.fullmatch(r"[\w-][\w.-]{0,99}", handle), message)
        prefix = "@" if key in ("tiktok", "threads", "youtube") else ""
        return str(URL(f"https://{domain}/{prefix}{handle}"))
    try:
        url = URL(raw if re.match("https?://", raw, re.IGNORECASE) else "https://" + raw)
        require(
            not url.user
            and not url.password
            and "." in (url.host or "")
            and url.port == (443 if url.scheme == "https" else 80),
            message,
        )
        if domain:
            require(url.host.removeprefix("www.") in hosts and url.path != "/", message)
            url = url.with_host(domain).with_query(None).with_fragment(None)
        result = str(url.with_scheme("https").with_port(None))
        if not url.query and not url.fragment and url.path == "/" and not result.endswith("/"):
            result += "/"
        require(len(result) <= 2048, message)
        return result
    except (ValueError, UnicodeError):
        raise Problem(400, message) from None


def write(file, value):
    temp = file.with_name(uid() + ".tmp")
    try:
        temp.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        temp.replace(file)
    finally:
        temp.unlink(missing_ok=True)


def read(file):
    return json.loads(file.read_text(encoding="utf-8"))


def spec(base):
    return base / "master-spec" / "model.json"


def initialize(base):
    for folder in FOLDERS.values():
        (base / folder).mkdir(parents=True, exist_ok=True)


@dataclass
class Entry:
    folder: Path
    item: dict

    def media(self, name):
        require(
            isinstance(name, str)
            and name
            and "/" not in name
            and "\\" not in name
            and ":" not in name
            and "\0" not in name
            and Path(name).suffix.lower() in IMAGES | {".mp4"}
            and (self.item.get("file") == name or name in self.item.get("gallery", [])),
            "Файл не найден.",
            404,
        )
        file = self.folder / name
        require(file.is_file() and not file.is_symlink(), "Файл не найден.", 404)
        return file


def entries(base):
    dirs = [folder for name in FOLDERS.values() for folder in sorted((base / name).iterdir())]
    linked = base / "linked-uploads"
    if linked.is_dir():
        dirs.extend(
            pair / kind
            for pair in sorted(linked.iterdir())
            if UUID.fullmatch(pair.name)
            for kind in ("photo", "prompt")
        )
    for folder in dirs:
        file = folder / "item.json"
        if not file.is_file():
            continue
        item = read(file)
        if item["kind"] == "set":
            images = sorted(p.name for p in folder.iterdir() if p.suffix.lower() in IMAGES and p.is_file())
            ordered = [item.get("file"), *item.get("gallery", []), *images]
            gallery = list(dict.fromkeys(n for n in ordered if n in images))
            item.update(file=gallery[0] if gallery else "", gallery=gallery)
        yield Entry(folder, item)


def find(base, ident):
    for entry in entries(base):
        if entry.item["id"] == ident:
            return entry
    raise Problem(404, "Материал не найден.")


class Vault:
    def __init__(self, path):
        self.path = path
        self.models = path / "models"
        initialize(path)
        if not spec(path).exists():
            write(spec(path), {"name": "Модель 01", "body": ""})
        for base in self.bases():
            for directory in (base / "linked-uploads", base / "videos"):
                for stage in directory.glob(".stage-*"):
                    if UUID.fullmatch(stage.name[7:]) and stage.is_dir() and not stage.is_symlink():
                        shutil.rmtree(stage)

    def bases(self):
        yield self.path
        if self.models.is_dir():
            for folder in sorted(self.models.iterdir()):
                if UUID.fullmatch(folder.name) and spec(folder).is_file():
                    yield folder

    def record(self, ident, include_trash=False):
        if ident == "default":
            base = self.path
        else:
            require(isinstance(ident, str) and UUID.fullmatch(ident), "Модель не найдена.", 404)
            base = self.models / ident
        require(spec(base).is_file(), "Модель не найдена.", 404)
        model = read(spec(base))
        require(
            include_trash or not model.get("trashedAt"),
            "Модель в корзине. Восстановите её в разделе «Модели».",
            410,
        )
        return base, model

    def catalog(self, trash):
        result = []
        for base in self.bases():
            model = read(spec(base))
            if bool(model.get("trashedAt")) != trash:
                continue
            row = {"id": "default" if base == self.path else base.name, "name": model["name"]}
            if trash:
                row.update(trashedAt=model["trashedAt"], count=model["trashedCount"])
            else:
                items = [e.item for e in entries(base)]
                cover = next((i for i in items if i["kind"] == "photo" and i.get("file")), {})
                row.update(count=len(items), portrait=cover.get("id", ""), updated=cover.get("updated", ""))
                if "socials" in model:
                    row["socials"] = model["socials"]
            result.append(row)
        return result

    def trash(self, data, restore):
        ident, name = data.get("id"), data.get("name")
        require(
            data.get("confirm") is True and ident and isinstance(name, str), "Подтвердите действие с моделью."
        )
        base, model = self.record(ident, True)
        require(
            model["name"] == name and bool(model.get("trashedAt")) == restore, "Данные модели изменились.", 409
        )
        if restore:
            require(data.get("trashedAt") == model["trashedAt"], "Проверьте дату удаления модели.", 409)
            del model["trashedAt"], model["trashedCount"]
        else:
            count = sum(1 for _ in entries(base))
            require(
                type(data.get("count")) is int and data["count"] == count,
                "Количество материалов изменилось.",
                409,
            )
            model.update(trashedAt=timestamp(), trashedCount=count)
        write(spec(base), model)
        return {"id": ident, "name": name, "trashedAt": model.get("trashedAt")}

    def save_apple_id(self, ident, data, store):
        self.record(ident)
        limits = {"email": 254, "phone": 40, "name": 160, "birthDate": 10,
                  "region": 80, "twoFactor": 3, "notes": 4000, "vpn": 8192}
        require(data.keys() == limits.keys())
        account = {key: text(data[key], limit) for key, limit in limits.items()}
        require(account["twoFactor"] in ("", "on", "off"))
        if account["birthDate"]:
            try:
                birthday = date.fromisoformat(account["birthDate"])
            except ValueError:
                raise Problem(400, "Проверьте дату рождения.") from None
            require(birthday.isoformat() == account["birthDate"] and birthday <= date.today(),
                    "Проверьте дату рождения.")
        require(not account["vpn"] or re.fullmatch(r"vless://[^\s]+", account["vpn"], re.I),
                "Вставьте одну ссылку vless:// без пробелов.")
        key = "apple-id:" + ident
        if any(account.values()):
            store.save(key, **account)
        else:
            store.remove(key)
        return {"ok": True}

    def model(self, data, ident=None):
        name = text(data.get("name"), 160)
        require(name, "Добавьте имя модели.")
        base, old = (None, {}) if ident is None else self.record(ident)
        links = data.get("socials", old.get("socials", {}))
        require(isinstance(links, dict), "Проверьте ссылки.")
        model = {
            "name": name,
            "body": text(data.get("body", ""), 100000),
            "socials": {k: social(k, v) for k, v in links.items()} if "socials" in data else links,
        }
        if base is None:
            base = self.models / uid()
            initialize(base)
        write(spec(base), model)
        return dict(model, id=base.name) if ident is None else model


def decode_image(value):
    require(isinstance(value, str), "Выберите PNG, JPEG или WebP.")
    header, _, payload = value.partition(",")
    kind = header.removeprefix("data:image/").removesuffix(";base64")
    signatures = {"jpeg": b"\xff\xd8\xff", "png": b"\x89PNG\r\n\x1a\n", "webp": b"RIFF"}
    require(kind in signatures and header == f"data:image/{kind};base64", "Выберите PNG, JPEG или WebP.")
    try:
        raw = base64.b64decode(payload, validate=True)
    except ValueError:
        raise Problem(400, "Проверьте изображение.") from None
    require(
        raw.startswith(signatures[kind]) and (kind != "webp" or raw[8:12] == b"WEBP"),
        "Файл не соответствует указанному формату изображения.",
    )
    require(len(raw) <= 16 * MIB, "Максимальный размер файла — 16 МБ.", 413)
    return uid() + (".jpg" if kind == "jpeg" else "." + kind), raw


def save_item(base, data, ident):
    existing = {e.item["id"]: e for e in entries(base)}
    entry = existing.get(ident)
    require(ident is None or entry, "Материал не найден.", 404)
    old = entry.item if entry else {}
    kind = old.get("kind", data.get("kind"))
    require(isinstance(kind, str) and kind in FOLDERS, "Неизвестный тип материала.")
    ident = ident or uid()
    title, body, url = text(data.get("title"), 160), text(data.get("body"), 100000), text(data.get("url"), 4000)
    require(title, "Добавьте название.")
    if url:
        try:
            parsed = urlsplit(url)
            require(
                parsed.scheme in ("https", "http")
                and parsed.hostname
                and not any(c.isspace() for c in parsed.hostname),
                "Проверьте ссылку.",
            )
            _ = parsed.port  # Accessing the port validates its syntax and range.
        except ValueError:
            raise Problem(400, "Проверьте ссылку.") from None
    links = data.get("links")
    require(
        isinstance(links, list) and all(isinstance(k, str) and k != ident and k in existing for k in links),
        "Проверьте связи.",
    )
    images = data.get("images", [data["image"]] if data.get("image") else [])
    require(isinstance(images, list) and (kind == "set" or len(images) <= 1), "Проверьте список изображений.")
    prompt = text(data.get("prompt", ""), 100000)
    require(
        not prompt or (not entry and kind in ("photo", "set") and images),
        "Новый промпт можно сохранить вместе с загружаемым фото или фотосетом.",
    )
    refs = data.get("photoIds", old.get("photoIds", []))
    photos = {k for k, e in existing.items() if e.item["kind"] == "photo" and e.item.get("file")}
    require(
        isinstance(refs, list) and all(isinstance(k, str) and k in photos for k in refs),
        "Проверьте выбранные мастер-фото.",
    )
    stage = base / "linked-uploads" / (".stage-" + ident) if prompt else None
    folder = stage / "photo" if stage else entry.folder if entry else base / FOLDERS[kind] / ident
    created = []
    total = 0
    try:
        folder.mkdir(parents=True, exist_ok=True)
        for image in images:
            name, raw = decode_image(image)
            total += len(raw)
            require(total <= 48 * MIB, "За один раз можно добавить до 48 МБ изображений.", 413)
            created.append(folder / name)
            created[-1].write_bytes(raw)
        item = {
            "kind": kind,
            "id": ident,
            "title": title,
            "body": body,
            "url": url,
            "links": list(dict.fromkeys(links)),
            "updated": timestamp(),
            "file": created[0].name if created else old.get("file", ""),
        }
        if old.get("generation"):
            require(not created, "Файл генерации нельзя заменить.", 409)
            item["generation"] = old["generation"]
        if kind == "set":
            gallery = old.get("gallery", []) + [p.name for p in created]
            item.update(gallery=gallery, photoIds=list(dict.fromkeys(refs)), file=gallery[0] if gallery else "")
        if stage:
            (stage / "prompt").mkdir()
            write(
                stage / "prompt" / "item.json",
                {
                    "kind": "prompt",
                    "id": uid(),
                    "title": title,
                    "body": prompt,
                    "links": [ident],
                    "url": "",
                    "file": "",
                    "updated": item["updated"],
                },
            )
        write(folder / "item.json", item)
        if stage:
            stage.rename(stage.parent / ident)
        return item
    except Exception:
        if stage:
            shutil.rmtree(stage, ignore_errors=True)
        else:
            for file in created:
                file.unlink(missing_ok=True)
        raise


def is_mp4(path):
    size = path.stat().st_size
    seen = set()
    offset = 0
    with path.open("rb") as stream:
        while offset + 8 <= size:
            stream.seek(offset)
            length, kind = struct.unpack(">I4s", stream.read(8))
            header = 8
            if length == 1:
                if offset + 16 > size:
                    return False
                length, header = int.from_bytes(stream.read(8), "big"), 16
            elif length == 0:
                length = size - offset
            if length < header or offset + length > size:
                return False
            if kind == b"ftyp":
                brand = stream.read(4)
                if (
                    length < header + 8
                    or length % 4
                    or not re.fullmatch(rb"[ -~]{4}", brand)
                    or brand in (b"qt  ", b"avif", b"avis", b"heic", b"heix", b"mif1", b"msf1")
                ):
                    return False
                seen.add(kind)
            if kind in (b"moov", b"mdat") and length > header:
                seen.add(kind)
            if len(seen) == 3:
                return True
            offset += length
    return False


async def save_video(base, query, receive, *, source_id=None, generation=None):
    # Each model has its own video directory. A retry should reopen its existing
    # working copy, even if the team has since replaced the MP4 with a final cut.
    if source_id and not generation:
        existing = base / "videos" / source_id / "item.json"
        if existing.is_file():
            return read(existing)
    entry = find(base, query["item"]) if "item" in query else None
    require(not entry or entry.item["kind"] == "video", "Видео не найдено.", 404)
    require(not entry or not entry.item.get("generation"), "Сохраните новый вариант отдельным файлом.", 409)
    old = entry.item if entry else {"kind": "video", "id": source_id or uid(), "body": "", "url": "", "links": []}
    title = text(query.get("title", old.get("title", "")), 160)
    require(title, "Добавьте название.")
    stage = base / "videos" / (".stage-" + uid())
    stage.mkdir()
    try:
        file = stage / (uid() + ".mp4")
        await receive(file)
        require(is_mp4(file), "Файл не соответствует формату MP4.")
        item = dict(old, title=title, file=file.name, updated=timestamp())
        if generation:
            previous = stage.parent / item["id"] / "item.json"
            if previous.is_file():
                return read(previous)
            item["generation"] = generation
        if not entry:
            write(stage / "item.json", item)
            stage.rename(stage.parent / item["id"])
        else:
            replacement = file.rename(entry.folder / file.name)
            try:
                write(entry.folder / "item.json", item)
            except Exception:
                replacement.unlink(missing_ok=True)
                raise
            if old["file"].endswith(".mp4") and UUID.fullmatch(old["file"][:-4]):
                try:
                    (entry.folder / old["file"]).unlink(missing_ok=True)
                except OSError:
                    pass  # Another client may still be streaming the previous version.
        return item
    finally:
        shutil.rmtree(stage, ignore_errors=True)

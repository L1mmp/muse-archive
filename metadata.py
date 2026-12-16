"""ExifTool previews are short lived, private to the login and tied to the exact file."""

import asyncio
import hashlib
import json
import os
import re
import shutil
import subprocess
import tempfile
import time
from datetime import UTC, datetime
from pathlib import Path

from common import Problem, require, uid

FIELDS = {
    "make": ("Производитель", "Make", "Make"),
    "model": ("Модель устройства", "Model", "Model"),
    "date": ("Дата съёмки", "DateTimeOriginal", "CreationDate"),
    "software": ("Программа", "Software", "Software"),
    "lens": ("Объектив", "LensModel", None),
    "focal": ("Фокусное расстояние, мм", "FocalLength", None),
    "aperture": ("Диафрагма", "FNumber", None),
    "exposure": ("Выдержка, с", "ExposureTime", None),
    "iso": ("ISO", "ISO", None),
    "author": ("Автор", "Artist", "Author"),
    "copyright": ("Авторские права", "Copyright", "Copyright"),
    "description": ("Описание файла", "ImageDescription", "Description"),
    "gps": ("Координаты GPS", None, "GPSCoordinates"),
}
EXTRA = [
    "FileType",
    "CreationDate",
    "CreateDate",
    "OffsetTimeOriginal",
    "Creator",
    "Author",
    "Description",
    "GPSLatitude",
    "GPSLongitude",
    "GPSLatitudeRef",
    "GPSLongitudeRef",
    "CreatorTool",
    "ImageWidth",
    "ImageHeight",
    "Duration",
]
DATE = re.compile(r"([1-9]\d{3}:\d\d:\d\d \d\d:\d\d:\d\d)(?:\.\d+)?(Z|[+-]\d\d:\d\d)?")
TOOL = [os.getenv("MUSE_EXIFTOOL") or "exiftool"]


async def exif(*args):
    try:
        proc = await asyncio.to_thread(
            subprocess.run,
            [*TOOL, "-config", "", "-charset", "filename=UTF8", *map(str, args)],
            capture_output=True,
            timeout=35,
            check=True,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        return proc.stdout
    except FileNotFoundError:
        raise Problem(503, "На сервере не установлен ExifTool.") from None
    except (OSError, subprocess.SubprocessError):
        raise Problem(422, "ExifTool не смог обработать файл. Проверьте формат и целостность.") from None


async def inspect(file):
    keys = [field for _, field, _ in FIELDS.values() if field] + EXTRA
    raw = await exif("-j", "-n", "-charset", "exif=UTF8", *("-" + key for key in keys), file)
    tags = json.loads(raw)[0]
    require(
        tags.get("FileType") in ("JPEG", "PNG", "WEBP", "HEIC", "HEIF", "MOV", "MP4", "M4V"),
        "Поддерживаются JPEG, PNG, WebP, HEIC, MOV и MP4.",
        415,
    )
    fields = {key: tags.get(tag) for key, (_, tag, _) in FIELDS.items() if tag}
    fields["author"] = fields["author"] or tags.get("Author") or tags.get("Creator")
    fields["description"] = fields["description"] or tags.get("Description")
    fields["software"] = fields["software"] or tags.get("CreatorTool")
    fields["date"] = None
    for key in ("DateTimeOriginal", "CreationDate", "CreateDate"):
        parsed = DATE.fullmatch(str(tags.get(key)))
        if parsed:
            zone = tags.get("OffsetTimeOriginal") if key == "DateTimeOriginal" else None
            fields["date"] = parsed[1] + (
                parsed[2] or (zone if re.fullmatch(r"[+-]\d\d:\d\d", str(zone)) else "")
            )
            break
    try:
        lat, lon = float(tags.get("GPSLatitude")), float(tags.get("GPSLongitude"))
        if abs(lat) <= 90 and abs(lon) <= 180:
            if tags.get("GPSLatitudeRef") == "S":
                lat = -abs(lat)
            if tags.get("GPSLongitudeRef") == "W":
                lon = -abs(lon)
            fields["gps"] = f"{lat:.6f}, {lon:.6f}"
    except (TypeError, ValueError):
        pass
    clean = {
        key: str(v)
        for key, v in fields.items()
        if type(v) in (str, int, float) and str(v).strip() and len(str(v)) <= 1024 and "\0" not in str(v)
    }
    return clean, tuple(tags.get(k) for k in ("FileType", "ImageWidth", "ImageHeight", "Duration"))


def assignments(fields, selected, video):
    for key in selected:
        value = fields[key]
        if key == "gps":
            lat, lon = map(float, value.split(", "))
            if video:
                yield f"-Keys:GPSCoordinates={lat} {lon}"
            else:
                yield f"-GPSLatitude={abs(lat)}"
                yield f"-GPSLongitude={abs(lon)}"
                yield "-GPSLatitudeRef=" + ("S" if lat < 0 else "N")
                yield "-GPSLongitudeRef=" + ("W" if lon < 0 else "E")
        elif key == "date":
            stamp, zone = DATE.fullmatch(value).groups("")
            if video:
                yield "-Keys:CreationDate=" + value
                if zone:
                    try:
                        dt = datetime.strptime(value, "%Y:%m:%d %H:%M:%S%z")
                        stamp = dt.astimezone(UTC).strftime("%Y:%m:%d %H:%M:%S")
                    except ValueError:
                        pass
                yield "-QuickTime:CreateDate=" + stamp
            else:
                yield "-EXIF:DateTimeOriginal=" + stamp
                yield "-EXIF:CreateDate=" + stamp
                yield "-EXIF:OffsetTimeOriginal=" + ("+00:00" if zone == "Z" else zone)
        else:
            tag = "Keys:" + FIELDS[key][2] if video else "EXIF:" + FIELDS[key][1]
            yield f"-{tag}={value}"


def matches(key, expected, actual):
    if not actual:
        return False
    if key == "date":
        return expected.replace("Z", "+00:00") == actual.replace("Z", "+00:00")
    if key == "gps":
        return all(
            abs(float(a) - float(b)) <= 0.000002
            for a, b in zip(expected.split(", "), actual.split(", "), strict=True)
        )
    if key in ("focal", "aperture", "exposure", "iso"):
        try:
            return abs(float(expected) - float(actual)) <= 0.00001
        except ValueError:
            return False
    return expected == actual


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


class Metadata:
    def __init__(self):
        self.previews = {}

    async def transfer(self, action, target, login, data, check_session, sample=None):
        backup = target.parent / ".originals" / target.name
        version = await asyncio.to_thread(digest, target)
        video = target.suffix.lower() == ".mp4"
        current, shape = await inspect(target)
        if action in ("info", "preview"):
            source = None
            if action == "preview":
                with sample.open("rb") as stream:
                    head = stream.read(12)
                require(
                    head.startswith((b"\xff\xd8\xff", b"\x89PNG\r\n\x1a\n"))
                    or head[4:8] == b"ftyp"
                    or head.startswith(b"RIFF")
                    and head[8:12] == b"WEBP",
                    "Выберите JPEG, PNG, WebP, HEIC, MOV или MP4.",
                    415,
                )
                source, _ = await inspect(sample)
            rows = []
            for key, (label, _, movie) in FIELDS.items():
                if video and not movie:
                    continue
                if key not in (source if source is not None else current):
                    continue
                row = {"key": key, "label": label}
                if key in current:
                    row["before"] = current[key]
                if source is not None:
                    row["after"] = source[key]
                rows.append(row)
            result = {"rows": rows, "canRestore": backup.exists(), "version": version}
            if source is not None:
                token = uid()
                if len(self.previews) >= 50:
                    self.previews.pop(next(iter(self.previews)))
                self.previews[token] = (target, login, version, time.monotonic() + 300, rows, source)
                asyncio.get_running_loop().call_later(300, self.previews.pop, token, None)
                result["token"] = token
            return result
        require(data.get("version") == version, "Файл изменился. Откройте метаданные заново.", 409)
        with tempfile.TemporaryDirectory(dir=target.parent, prefix=".edit-") as directory:
            output = Path(directory) / target.name
            if action == "restore":
                require(data.get("confirm") is True, "Подтвердите восстановление оригинала.")
                require(backup.is_file(), "Исходный файл уже восстановлен или резервной копии нет.", 409)
                await asyncio.to_thread(shutil.copyfile, backup, output)
            else:
                token = data.get("token")
                preview = self.previews.get(token) if isinstance(token, str) else None
                require(
                    preview and preview[:3] == (target, login, version) and time.monotonic() < preview[3],
                    "Образец устарел. Выберите его заново.",
                    409,
                )
                rows, source = preview[4:]
                allowed = {r["key"] for r in rows}
                selected = data.get("selected")
                require(
                    isinstance(selected, list)
                    and 0 < len(selected) <= len(rows)
                    and all(isinstance(k, str) and k in allowed for k in selected)
                    and ("gps" not in selected or data.get("gps") is True),
                    "Проверьте выбранные поля.",
                )
                await exif(
                    "-charset", "exif=UTF8", "-n", *assignments(source, selected, video), "-o", output, target
                )
                fields, changed_shape = await inspect(output)
                require(shape == changed_shape, "Параметры медиа изменились. Исходный файл сохранён.", 422)
                failed = [FIELDS[k][0] for k in selected if not matches(k, source[k], fields.get(k))]
                require(
                    not failed,
                    "Не удалось записать поля «" + "», «".join(failed) + "». Оригинал сохранён.",
                    422,
                )
                backup.parent.mkdir(exist_ok=True, mode=0o700)
                try:
                    backup.hardlink_to(target)
                except FileExistsError:
                    pass
                self.previews.pop(token, None)
            output.chmod(0o600)
            check_session()
            output.replace(target)
            if action == "restore":
                backup.unlink()
        return {"ok": True}

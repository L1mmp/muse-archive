"""Time-limited, append-only delivery of a source clip and 15 ComfyUI variants."""
import base64
import hashlib
import json
import re
import sqlite3
import time
from uuid import UUID, uuid5

import archive
from accounts import token_hash
from common import Problem, require, timestamp, uid


def initialize(db):
    db.execute("""CREATE TABLE IF NOT EXISTS generation_runs (
        id TEXT PRIMARY KEY, model TEXT NOT NULL, label TEXT NOT NULL,
        digest TEXT UNIQUE NOT NULL, created INTEGER NOT NULL, expires INTEGER NOT NULL
    ) STRICT""")


def runs(db, model):
    return [dict(id=r["id"], label=r["label"], created=timestamp(r["created"]), expires=timestamp(r["expires"]))
            for r in db.execute("SELECT id,label,created,expires FROM generation_runs WHERE model=? ORDER BY rowid DESC",
                                (model,))]


def change(db, model, data):
    now = int(time.time())
    with db:
        if data.get("action") == "close":
            ident = archive.text(data.get("id"), 36)
            require(db.execute("UPDATE generation_runs SET expires=? WHERE model=? AND id=? AND expires>?",
                               (now, model, ident, now)).rowcount, "Приём уже закрыт.", 409)
        else:
            require(data.get("action") == "connect")
            code = archive.text(data.get("code"), 64)
            label = archive.text(data.get("label"), 64)
            require(label and label.isprintable() and re.fullmatch("[0-9a-f]{64}", code),
                    "Проверьте название серии и код подключения.")
            ident = uid()
            try:
                db.execute("INSERT INTO generation_runs VALUES (?,?,?,?,?,?)",
                           (ident, model, label, code, now, now + 12 * 3600))
            except sqlite3.IntegrityError:
                raise Problem(409, "Код уже использован. Создайте новый код для этой серии.") from None
    return {"id": ident}


def authorize(db, req):
    auth = req.headers.getall("Authorization", [])
    match = re.fullmatch(r"Bearer (mgen_[a-f0-9]{64})", auth[0]) if len(auth) == 1 else None
    row = match and db.execute("SELECT id,model,label FROM generation_runs WHERE digest=? AND expires>?",
                               (token_hash(match[1]), int(time.time()))).fetchone()
    require(row, "Ключ недействителен или приём закрыт.", 401)
    return dict(row)


def metadata(encoded):
    require(encoded and len(encoded) <= 4096)
    try:
        record = json.loads(base64.b64decode(encoded, validate=True).decode())
    except (ValueError, RecursionError):
        raise Problem(400, "Проверьте параметры генерации.") from None
    require(isinstance(record, dict))
    index = record.get("index")
    require(type(index) is int and 0 <= index <= 15)
    require(re.fullmatch("[a-f0-9]{64}", archive.text(record.get("sha256"), 64)))
    limits = {"fps": (1, 240), "seconds": (0, 86400), "cost": (0, 10000), "vram": (0, 1024)}
    for key, (low, high) in limits.items():
        value = record.get(key)
        require(type(value) in (float, int) and low <= value <= high)
    params = record.get("settings", {})
    require(isinstance(params, dict) and len(params) <= 24)
    require(all(k.isprintable() and 0 < len(k) <= 36 and isinstance(v, str) and v.isprintable()
                and 0 < len(v) <= 128 for k, v in params.items()))
    return dict(index=index, sha256=record["sha256"], settings=params, **{k: record[k] for k in limits})


async def deliver(base, run, req, upload):
    info = metadata(req.headers.get("X-Muse-Generation"))
    index = info["index"]
    ident = str(uuid5(UUID(run["id"]), str(index)))
    name = f"Вариант {index:02d}" if index else "Исходник"
    info["run"] = run["id"]

    async def verified(file):
        await upload(file)
        with file.open("rb") as stream:
            actual = hashlib.file_digest(stream, "sha256").hexdigest()
        require(actual == info["sha256"], "Не совпала контрольная сумма MP4.", 422)

    item = await archive.save_video(base, {"title": f"{run['label']} · {name}"}, verified,
                                    source_id=ident, generation=info)
    require(item.get("generation") == info, "Этот вариант уже был принят с другими данными.", 409)
    return {"id": ident, "run": run["id"], "index": index, "sha256": info["sha256"]}

"""Muse Admin storage, adapted from fifepls/muse-admin store.py (3f10335).

Called by the archive server after session and origin checks.
"""

import base64
import hashlib
import json
import re
import sqlite3
from contextlib import closing, contextmanager
from datetime import datetime, timezone
from pathlib import Path

from common import Problem

FIELDS = """id, first, last, user, bio, prompt, ai, meta, kind, photo_rev, channels,
    EXISTS(SELECT 1 FROM telegram_connections c WHERE c.account=accounts.id) AS telegram"""


def require(condition, message="Проверьте поля запроса"):
    if not condition:
        raise Problem(422, message)


def string(value, limit):
    require(
        isinstance(value, str) and len(value) <= limit and "\0" not in value,
        f"Нужна строка длиной до {limit} символов",
    )
    value.encode("utf-8")
    return value


def labels(items):
    require(isinstance(items, list) and len(items) <= 250, "Можно добавить до 250 записей")
    values = (string(item, 100).strip() for item in items)
    return list(dict.fromkeys(item for item in values if item))


def display(first, last):
    return " ".join((first + " " + last).split()).casefold()


def parse_photo(value):
    if not value:
        require(value is None or value == "")
        return None, None
    require(isinstance(value, str), "Неверное фото")
    header, _, payload = value.partition(",")
    signatures = {"jpeg": b"\xff\xd8\xff", "png": b"\x89PNG\r\n\x1a\n", "webp": b"RIFF"}
    kind = header.removeprefix("data:image/").removesuffix(";base64")
    require(kind in signatures and header == f"data:image/{kind};base64", "Нужен JPEG, PNG или WebP")
    raw = base64.b64decode(payload, validate=True)
    require(
        len(raw) <= 5_000_000 and raw.startswith(signatures[kind]) and (kind != "webp" or raw[8:12] == b"WEBP"),
        "Неверный формат или размер фото",
    )
    return kind, raw


def minutes(value):
    require(
        isinstance(value, str) and re.fullmatch(r"(?:[01][0-9]|2[0-3]):[0-5][0-9]", value),
        "Нужно время в формате ЧЧ:ММ",
    )
    return int(value[:2]) * 60 + int(value[3:])


def clock(value):
    return f"{value // 60 % 24:02}:{value % 60:02}"


def segments(start, length):
    start %= 1440
    end = start + length
    if length <= 0:
        return []
    if end <= 1440:
        return [(start, end)]
    return [(0, end - 1440), (start, 1440)]


def schedule(data):
    require(isinstance(data, dict) and data.keys() == {"start", "end", "warm"})
    start, end, warm = minutes(data["start"]), minutes(data["end"]), data["warm"]
    length = (end - start) % 1440
    require(
        type(warm) is int and 0 <= warm < length,
        "Начало и конец должны отличаться, прогрев должен быть короче интервала",
    )
    return dict(
        data,
        overnight=end < start,
        preparation=segments(start, warm),
        active=segments(start + warm, length - warm),
        summary=f"Основное время с {clock(start + warm)} до {clock(end)} · {length - warm} мин",
    )


def shared_hours(accounts, limit):
    if len(accounts) < 2:
        return None
    first, second = [a["schedule"]["active"] if a["schedule"] else [(0, 1440)] for a in accounts[:2]]
    common = sorted((max(a, c), min(b, d)) for a, b in first for c, d in second if max(a, c) < min(b, d))
    if not common:
        return "Нет общих часов для переписки"
    if len(common) > 1 and common[0][0] == 0 and common[-1][1] == 1440:
        midnight_end = common.pop(0)[1]
        common[-1] = (common[-1][0], 1440 + midnight_end)
    start, end = common[0]
    duration = min(limit, end - start)
    return f"{clock(start)} – {clock(start + duration)} · {duration} мин"


def available_identity(db, first, last, handle):
    if handle and db.execute("SELECT 1 FROM accounts WHERE lower(user)=lower(?)", (handle,)).fetchone():
        handle = ""
    original = first
    suffix = 1
    while db.execute("SELECT 1 FROM accounts WHERE name_key=?", (display(first, last),)).fetchone():
        suffix += 1
        ending = f" ({suffix})"
        first = original[:32 - len(ending)] + ending
    return first, handle


def shared_store(directory, logins):
    legacy = [directory / (hashlib.sha256(login.encode()).hexdigest() + ".sqlite") for login in logins]
    return Store(directory / "shared.sqlite", legacy=legacy)


def migrate_workspaces(db, paths):
    """Merge only the two archive members' databases, once, in the schema transaction."""
    tags, logs = {}, []
    settings = None
    for index, path in enumerate(paths):
        if not path.is_file():
            continue
        source = f"legacy{index}"
        db.execute(f"ATTACH DATABASE ? AS {source}", (path.resolve().as_uri() + "?mode=ro",))
        tables = {r[0] for r in db.execute(f"SELECT name FROM {source}.sqlite_schema WHERE type='table'")}
        old = db.execute(f"SELECT * FROM {source}.settings").fetchone()
        tags.update(dict.fromkeys(json.loads(old["tags"])))
        if settings is None or (not settings["revision"] and old["revision"]):
            settings = old
        if "diagnostics" in tables:
            logs.extend(db.execute(f"SELECT created_at,event,detail FROM {source}.diagnostics ORDER BY id"))

        for row in db.execute(f"SELECT id,first,last,user FROM {source}.accounts ORDER BY id"):
            first, handle = available_identity(db, row["first"], row["last"], row["user"])
            old_id = row["id"]
            ident = db.execute(
                f"""INSERT INTO accounts(id,first,last,name_key,user,bio,prompt,ai,photo,kind,photo_rev,meta,channels)
                    SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM main.accounts WHERE id=?) THEN id END,
                           ?,last,?,?,bio,prompt,ai,photo,kind,photo_rev,meta,channels
                    FROM {source}.accounts WHERE id=?""",
                (old_id, first, display(first, row["last"]), handle, old_id),
            ).lastrowid
            db.execute(
                f"INSERT INTO schedules SELECT ?,start,end,warm FROM {source}.schedules WHERE account=?",
                (ident, old_id),
            )
            if "telegram_connections" in tables:
                db.execute(
                    f"""INSERT INTO telegram_connections(account,telegram_id,session,connected_at)
                        SELECT ?,telegram_id,session,connected_at FROM {source}.telegram_connections
                        WHERE account=? ON CONFLICT(telegram_id) DO NOTHING""",
                    (ident, old_id),
                )
    if settings is not None:
        db.execute(
            "UPDATE settings SET duration=?,compact=?,tags=?",
            (settings["duration"], settings["compact"], json.dumps(list(tags))),
        )
    db.executemany(
        "INSERT INTO diagnostics(created_at,event,detail) VALUES(?,?,?)",
        sorted(logs, key=lambda row: row["created_at"])[-100:],
    )
    db.execute("PRAGMA main.user_version=1")


class Store:
    def __init__(self, path, *, legacy=None):
        self.path = Path(path)
        self.path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        self.telegram_upload_root = self.path.with_name(self.path.name + ".telegram")
        self.telegram_upload_root.mkdir(mode=0o700, parents=True, exist_ok=True)
        with closing(sqlite3.connect(self.path, uri=True)) as db:
            db.row_factory = sqlite3.Row
            db.executescript("""
                PRAGMA journal_mode=WAL;
                PRAGMA foreign_keys=ON;
                BEGIN IMMEDIATE;
                CREATE TABLE IF NOT EXISTS accounts(
                    id INTEGER PRIMARY KEY AUTOINCREMENT, first TEXT NOT NULL, last TEXT NOT NULL DEFAULT '',
                    name_key TEXT NOT NULL UNIQUE, user TEXT NOT NULL DEFAULT '',
                    bio TEXT NOT NULL DEFAULT '', prompt TEXT NOT NULL DEFAULT 'Пиши коротко по теме поста. Отметь одну конкретную деталь и задай уточняющий вопрос.', ai INTEGER NOT NULL DEFAULT 0,
                    photo BLOB, kind TEXT, photo_rev INTEGER DEFAULT 0, meta TEXT,
                    channels TEXT NOT NULL DEFAULT '[]'
                );
                CREATE UNIQUE INDEX IF NOT EXISTS handles ON accounts(lower(user)) WHERE user <> '';
                CREATE TABLE IF NOT EXISTS schedules(
                    account INTEGER PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
                    start TEXT NOT NULL, end TEXT NOT NULL, warm INTEGER NOT NULL CHECK(warm>=0)
                );
                CREATE TABLE IF NOT EXISTS settings(
                    id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL DEFAULT 0,
                    duration INTEGER NOT NULL DEFAULT 10 CHECK(duration BETWEEN 1 AND 1440),
                    compact INTEGER NOT NULL DEFAULT 0, tags TEXT NOT NULL DEFAULT '[]',
                    workspace TEXT NOT NULL DEFAULT (lower(hex(randomblob(16))))
                );
                CREATE TABLE IF NOT EXISTS telegram_connections(
                    account INTEGER PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
                    telegram_id INTEGER NOT NULL UNIQUE,
                    session BLOB NOT NULL,
                    connected_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS diagnostics(
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    created_at TEXT NOT NULL,
                    event TEXT NOT NULL,
                    detail TEXT NOT NULL
                );
                INSERT OR IGNORE INTO settings(id) VALUES(1);
            """)
            if legacy is not None and db.execute("PRAGMA main.user_version").fetchone()[0] == 0:
                migrate_workspaces(db, legacy)
            db.commit()

    @contextmanager
    def transaction(self, expected=None):
        with closing(sqlite3.connect(self.path, timeout=5)) as db:
            db.row_factory = sqlite3.Row
            db.execute("PRAGMA foreign_keys=ON")
            with db:
                db.execute("BEGIN" if expected is None else "BEGIN IMMEDIATE")
                if expected is not None:
                    changed = db.execute(
                        "UPDATE settings SET revision=revision+1 WHERE workspace || '-' || revision=?",
                        (expected,),
                    )
                    if not changed.rowcount:
                        raise Problem(409, "Данные в общей админке изменились. Обновите страницу перед сохранением.")
                yield db

    @staticmethod
    def account(db, ident):
        row = db.execute(f"SELECT {FIELDS} FROM accounts WHERE id=?", (ident,)).fetchone()
        if not row:
            raise Problem(404, "Аккаунт не найден")
        return serialize(row)

    @staticmethod
    def state(db):
        settings = db.execute("SELECT * FROM settings").fetchone()
        rows = db.execute(f"SELECT {FIELDS} FROM accounts ORDER BY id")
        hours = {
            r["account"]: schedule({"start": r["start"], "end": r["end"], "warm": r["warm"]})
            for r in db.execute("SELECT * FROM schedules")
        }
        accounts = [dict(serialize(r), schedule=hours.get(r["id"])) for r in rows]
        return {
            "revision": f"{settings['workspace']}-{settings['revision']}",
            "accounts": accounts,
            "shared": shared_hours(accounts, settings["duration"]),
            "duration": settings["duration"],
            "tags": json.loads(settings["tags"]),
            "compact": bool(settings["compact"]),
        }

    def photo(self, ident):
        with self.transaction() as db:
            row = db.execute("SELECT kind,photo FROM accounts WHERE id=?", (ident,)).fetchone()
            if not row or not row["kind"]:
                raise Problem(404, "Фото не найдено")
            return "image/" + row["kind"], row["photo"]

    def diagnostic(self, event, detail, *, workspace=None):
        with self.transaction() as db:
            if workspace is not None and workspace != db.execute("SELECT workspace FROM settings").fetchone()[0]:
                raise Problem(409, "Аккаунт изменился. Обновите страницу.")
            db.execute(
                "INSERT INTO diagnostics(created_at,event,detail) VALUES(?,?,?)",
                (datetime.now(timezone.utc).isoformat(), str(event)[:80], str(detail)[:800]),
            )
            db.execute(
                "DELETE FROM diagnostics WHERE id NOT IN "
                "(SELECT id FROM diagnostics ORDER BY id DESC LIMIT 100)"
            )

    def diagnostics(self):
        with self.transaction() as db:
            return [
                {"createdAt": row["created_at"], "event": row["event"], "detail": row["detail"]}
                for row in db.execute(
                    "SELECT created_at,event,detail FROM diagnostics ORDER BY id DESC LIMIT 100"
                )
            ]

    def write(self, route, payload, revision, ident=None):
        require(isinstance(payload, dict) and isinstance(revision, str))
        if route in ("profile", "delete", "channel"):
            require(type(ident) is int and 0 < ident < 2**63)
        with self.transaction(revision) as db:
            selected = None
            if route == "create":
                require(payload.keys() == {"first"})
                first = string(payload["first"], 32).strip()
                require(first, "Введите имя")
                ident = db.execute(
                    "INSERT INTO accounts(first,name_key) VALUES(?,?)", (first, display(first, ""))
                ).lastrowid
                selected = ident
            elif route == "profile":
                self.update_profile(db, ident, payload)
            elif route == "delete":
                if not db.execute("DELETE FROM accounts WHERE id=?", (ident,)).rowcount:
                    raise Problem(404, "Аккаунт не найден")
            elif route == "tags":
                tags = json.loads(db.execute("SELECT tags FROM settings").fetchone()[0])
                if "remove" in payload:
                    tags = [t for t in tags if t != payload["remove"]]
                else:
                    tags = labels(tags + re.split(r"[,;#\s]+", string(payload.get("add"), 90).lower()))
                db.execute("UPDATE settings SET tags=?", (json.dumps(tags),))
            elif route == "channel":
                channels = self.account(db, ident)["channels"]
                if "remove" in payload:
                    channels = [c for c in channels if c != payload["remove"]]
                else:
                    match = re.fullmatch(
                        r"(?:(?:https?://)?t\.me/|@)?([a-z0-9_+-]+)/?",
                        string(payload.get("add"), 100).strip(),
                        re.IGNORECASE,
                    )
                    require(match, "Проверьте ссылку на канал")
                    channels = labels(channels + ["@" + match[1].lower()])
                db.execute("UPDATE accounts SET channels=? WHERE id=?", (json.dumps(channels), ident))
            elif route == "suggestions":
                tags = labels(payload.get("tags"))
                available = json.loads(db.execute("SELECT tags FROM settings").fetchone()[0])
                require(tags and set(tags) <= set(available), "Выберите теги")
                names = ["Дайджест · " + tag for tag in tags]
                for row in db.execute("SELECT id, channels FROM accounts").fetchall():
                    channels = labels(json.loads(row["channels"]) + names)
                    db.execute("UPDATE accounts SET channels=? WHERE id=?", (json.dumps(channels), row["id"]))
            elif route == "schedule":
                self.update_schedule(db, payload)
            elif route == "settings":
                require(payload and payload.keys() <= {"duration", "compact"})
                for key, value in payload.items():
                    if key == "duration":
                        require(type(value) is int and 1 <= value <= 1440, "Лимит от 1 до 1440 минут")
                    else:
                        require(type(value) is bool)
                    db.execute(f"UPDATE settings SET {key}=?", (value,))
            else:
                raise Problem(404, "Нет такого раздела")
            return dict(self.state(db), selected=selected)

    def update_profile(self, db, ident, data):
        require(data and data.keys() <= {"first", "last", "bio", "user", "ai", "photo", "meta", "prompt"})
        current = self.account(db, ident)
        if "prompt" in data:
            db.execute("UPDATE accounts SET prompt=? WHERE id=?", (string(data["prompt"], 4000), ident))
        if "ai" in data:
            require(type(data["ai"]) is bool)
            db.execute("UPDATE accounts SET ai=? WHERE id=?", (data["ai"], ident))
        first = string(data.get("first", current["first"]), 32).strip()
        last = string(data.get("last", current["last"]), 32).strip()
        user = string(data.get("user", current["user"]), 33).strip().removeprefix("@")
        bio = string(data.get("bio", current["bio"]), 140)
        require(first, "Имя не может быть пустым")
        require(re.fullmatch("[a-zA-Z0-9_]{0,32}", user), "В имени пользователя допустимы латиница, цифры и _")
        db.execute(
            "UPDATE accounts SET first=?,last=?,name_key=?,user=?,bio=? WHERE id=?",
            (first, last, display(first, last), user, bio, ident),
        )
        if "photo" in data:
            kind, raw = parse_photo(data["photo"])
            meta = data.get("meta") if raw else None
            if meta is not None:
                require(isinstance(meta, dict) and meta.keys() == {"name", "version"})
                string(meta["name"], 512)
                require(type(meta["version"]) is int and 0 <= meta["version"] <= 2147483647)
            db.execute(
                "UPDATE accounts SET kind=?,photo=?,photo_rev=photo_rev+1,meta=? WHERE id=?",
                (kind, raw, json.dumps(meta), ident),
            )
        else:
            require("meta" not in data)

    @staticmethod
    def update_schedule(db, data):
        require(data.keys() == {"accounts", "schedule"})
        ids, h = data["accounts"], data["schedule"]
        require(
            isinstance(ids, list)
            and 1 <= len(ids) <= 10000
            and all(type(i) is int and 0 < i < 2**63 for i in ids)
            and len(set(ids)) == len(ids),
            "Выберите аккаунты без повторов",
        )
        if not set(ids).issubset(r[0] for r in db.execute("SELECT id FROM accounts")):
            raise Problem(404, "Один из аккаунтов не найден")
        if h is None:
            db.executemany("DELETE FROM schedules WHERE account=?", [(i,) for i in ids])
            return
        schedule(h)
        db.executemany(
            "INSERT OR REPLACE INTO schedules VALUES(?,?,?,?)",
            [(i, h["start"], h["end"], h["warm"]) for i in ids],
        )


def serialize(row):
    d = dict(row)
    d["channels"] = json.loads(d["channels"])
    d["ai"] = bool(d["ai"])
    d["name"] = (d["first"] + " " + d["last"]).strip()
    d["meta"] = json.loads(d["meta"] or "null")
    d["telegram"] = bool(d["telegram"])
    rev = d.pop("photo_rev")
    d["photo"] = f"/api/admin/photo/{d['id']}?v={rev}" if d.pop("kind") else ""
    return d


def register_telegram(store, user, session, revision):
    """Store the server-side Telegram session and expose only its status to the UI."""
    require(user and not getattr(user, "bot", False), "Нужен обычный аккаунт Telegram")
    telegram_id = getattr(user, "id", None)
    require(type(telegram_id) is int and 0 < telegram_id < 2**63, "Не удалось определить аккаунт Telegram")
    require(isinstance(session, (bytes, bytearray)) and session, "Сеанс Telegram не получен")
    with store.transaction(revision) as db:
        existing = db.execute(
            "SELECT account FROM telegram_connections WHERE telegram_id=?", (telegram_id,)
        ).fetchone()
        connected_at = datetime.now(timezone.utc).isoformat()
        if existing:
            ident = existing["account"]
            db.execute(
                "UPDATE telegram_connections SET session=?, connected_at=? WHERE account=?",
                (bytes(session), connected_at, ident),
            )
        else:
            first = (getattr(user, "first_name", None) or getattr(user, "username", None) or "Telegram")[:32]
            last = (getattr(user, "last_name", None) or "")[:32]
            handle = (getattr(user, "username", None) or "")[:33]
            first, handle = available_identity(db, first, last, handle)
            ident = db.execute(
                "INSERT INTO accounts(first,last,user,name_key) VALUES(?,?,?,?)",
                (first, last, handle, display(first, last)),
            ).lastrowid
            db.execute(
                "INSERT INTO telegram_connections(account,telegram_id,session,connected_at) VALUES(?,?,?,?)",
                (ident, telegram_id, bytes(session), connected_at),
            )
        return dict(store.state(db), selected=ident)


def run(store, request):
    require(isinstance(request, dict))
    if request.get("action") == "preview":
        return schedule(request.get("payload"))
    if request.get("action") == "state":
        with store.transaction() as db:
            return store.state(db)
    return store.write(
        request.get("action"), request.get("payload", {}), request.get("revision"), request.get("id")
    )

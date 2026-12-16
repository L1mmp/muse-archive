"""Archive authentication. The on-disk hashes and tokens match existing installations."""

import asyncio
import hashlib
import hmac
import os
import re
import secrets
import sqlite3
import time
from contextlib import closing
from pathlib import Path

from common import Problem, require, timestamp, uid

LIFETIME = 7 * 86400
API_TOKEN_LIFETIME = 365 * 86400
COOKIE = "muse_session"


def connect(path):
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    db = sqlite3.connect(path)
    db.row_factory = sqlite3.Row
    db.executescript("""
        PRAGMA foreign_keys=ON;
        CREATE TABLE IF NOT EXISTS accounts (
            login TEXT PRIMARY KEY, salt TEXT NOT NULL, password_hash TEXT NOT NULL
        ) STRICT;
        CREATE TABLE IF NOT EXISTS sessions (
            token_hash TEXT PRIMARY KEY, login TEXT NOT NULL REFERENCES accounts(login),
            expires_at INTEGER NOT NULL
        ) STRICT;
        CREATE TABLE IF NOT EXISTS api_tokens (
            id TEXT PRIMARY KEY, login TEXT NOT NULL REFERENCES accounts(login),
            name TEXT NOT NULL, token_hash TEXT UNIQUE NOT NULL, expires_at INTEGER NOT NULL
        ) STRICT;
        CREATE TABLE IF NOT EXISTS favorites (
            login TEXT NOT NULL REFERENCES accounts(login), model TEXT NOT NULL, item TEXT NOT NULL,
            PRIMARY KEY (login,model,item)
        ) STRICT;
    """)
    return db


def password_hash(password, salt):
    # The original archive used the hexadecimal salt as a UTF-8 string.
    return hashlib.scrypt(password.encode(), salt=salt.encode(), n=16384, r=8, p=1, dklen=64).hex()


def provision(path):
    pairs = [(os.getenv(f"MUSE_LOGIN_{i}", "").strip(), os.getenv(f"MUSE_PASSWORD_{i}", "")) for i in (1, 2)]
    names = {login for login, _ in pairs}
    require(
        len(names) == 2 and all(0 < len(n) <= 128 and 0 < len(p) <= 1024 for n, p in pairs),
        "Задайте два разных логина и оба пароля в переменных MUSE_LOGIN_1/2 и MUSE_PASSWORD_1/2.",
    )
    with closing(connect(path)) as db, db:
        db.execute("BEGIN IMMEDIATE")
        existing = {row[0] for row in db.execute("SELECT login FROM accounts")}
        require(
            not existing or existing == names,
            "В базе уже настроены другие аккаунты. Проверьте путь SQLite и логины.",
        )
        if not existing:
            for login, password in pairs:
                salt = secrets.token_hex(16)
                db.execute("INSERT INTO accounts VALUES (?,?,?)", (login, salt, password_hash(password, salt)))


def verify(path):
    with closing(sqlite3.connect(Path(path).resolve().as_uri() + "?mode=ro", uri=True)) as db:
        require(db.execute("SELECT count(*) FROM accounts").fetchone()[0] == 2, "Ожидаются два аккаунта.")
        db.execute("SELECT token_hash,login,expires_at FROM sessions LIMIT 0")


def token_hash(token):
    return hashlib.sha256(token.encode()).hexdigest()


class Auth:
    def __init__(self, db, secure):
        self.db = db
        self.secure = secure
        self.lock = asyncio.Lock()
        self.failures = self.retry_at = 0
        self.dummy_salt = secrets.token_hex(16)

    def session(self, request):
        if "Authorization" in request.headers:
            headers = request.headers.getall("Authorization")
            match = re.fullmatch(r"(?i:Bearer) +(muse_[a-f0-9]{64})", headers[0])
            if len(headers) == 1 and match:
                row = self.db.execute(
                    "SELECT login FROM api_tokens WHERE token_hash=? AND expires_at>?",
                    (token_hash(match[1]), int(time.time())),
                ).fetchone()
                if row:
                    return row[0]
            raise Problem(
                401,
                "Токен API недействителен или истёк.",
                **{"WWW-Authenticate": 'Bearer error="invalid_token"'},
            )

        token = request.cookies.get(COOKIE, "")
        if re.fullmatch("[a-f0-9]{64}", token):
            row = self.db.execute(
                "SELECT login FROM sessions WHERE token_hash=? AND expires_at>?",
                (token_hash(token), int(time.time())),
            ).fetchone()
            if row:
                return row[0]
        raise Problem(401, "Войдите в архив.")

    def tokens(self, login):
        rows = self.db.execute(
            "SELECT id,name,expires_at FROM api_tokens WHERE login=? AND expires_at>? ORDER BY rowid DESC",
            (login, int(time.time())),
        )
        return [{"id": r["id"], "name": r["name"], "expiresAt": timestamp(r["expires_at"])} for r in rows]

    def create_token(self, login, name):
        require(isinstance(name, str) and 0 < len(name.strip()) <= 64, "Введите название до 64 символов.")
        token = "muse_" + secrets.token_hex(32)
        ident = uid()
        now = int(time.time())
        with self.db:
            self.db.execute("DELETE FROM api_tokens WHERE expires_at<=?", (now,))
            self.db.execute(
                "INSERT INTO api_tokens (id,login,name,token_hash,expires_at) VALUES (?,?,?,?,?)",
                (ident, login, name.strip(), token_hash(token), now + API_TOKEN_LIFETIME),
            )
        return ident, token

    def revoke_token(self, login, ident):
        require(isinstance(ident, str))
        with self.db:
            deleted = self.db.execute("DELETE FROM api_tokens WHERE id=? AND login=?", (ident, login))
            require(deleted.rowcount, "Токен не найден.", 404)

    def cookie(self, response, token, age):
        response.set_cookie(COOKIE, token, max_age=age, httponly=True, secure=self.secure, samesite="Lax")

    async def login(self, data, response):
        async with self.lock:
            now = int(time.time())
            if now >= self.retry_at:
                self.failures, self.retry_at = 0, now + 60
            if self.failures >= 10:
                raise Problem(
                    429,
                    "Слишком много попыток. Попробуйте через минуту.",
                    **{"Retry-After": str(self.retry_at - now)},
                )
            name, password = data.get("login"), data.get("password")
            name = name.strip() if isinstance(name, str) else ""
            row = self.db.execute("SELECT salt,password_hash FROM accounts WHERE login=?", (name,)).fetchone()
            if isinstance(password, str) and 0 < len(password) <= 1024:
                actual = await asyncio.to_thread(
                    password_hash, password, row["salt"] if row else self.dummy_salt
                )
                if hmac.compare_digest(actual, row["password_hash"] if row else "0" * 128) and row:
                    token = secrets.token_hex(32)
                    with self.db:
                        self.db.execute("DELETE FROM sessions WHERE expires_at<=?", (now,))
                        self.db.execute(
                            "INSERT INTO sessions VALUES (?,?,?)", (token_hash(token), name, now + LIFETIME)
                        )
                    self.cookie(response, token, LIFETIME)
                    return
            self.failures += 1
            raise Problem(401, "Неверный логин или пароль.")

    def logout(self, request, response):
        with self.db:
            self.db.execute(
                "DELETE FROM sessions WHERE token_hash=?", (token_hash(request.cookies.get(COOKIE, "")),)
            )
        self.cookie(response, "", 0)

    def favorites(self, login, model):
        return [
            r[0]
            for r in self.db.execute("SELECT item FROM favorites WHERE login=? AND model=?", (login, model))
        ]

    def favorite(self, login, model, item, enabled):
        sql = (
            "INSERT OR IGNORE INTO favorites VALUES (?,?,?)"
            if enabled
            else "DELETE FROM favorites WHERE login=? AND model=? AND item=?"
        )
        with self.db:
            return self.db.execute(sql, (login, model, item)).rowcount

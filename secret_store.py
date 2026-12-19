"""Shared provider credentials. Only encrypted blobs go into the archive database."""
import json
import os
from pathlib import Path
import sqlite3

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from common import Problem

STORAGE_ERRORS = (OSError, ValueError, InvalidTag, sqlite3.Error)
if os.name == "nt":
    import pywintypes
    import win32crypt
    STORAGE_ERRORS += (pywintypes.error,)


class SecretStore:
    def __init__(self, db):
        self.db = db
        self.unreadable = set()
        db.execute("""CREATE TABLE IF NOT EXISTS provider_secrets (
            provider TEXT PRIMARY KEY, encrypted BLOB NOT NULL
        ) STRICT""")
        configured = os.getenv("MUSE_CONNECTION_KEY_FILE")
        self.key_file = Path(configured) if configured else None
        self.local_key = not configured and os.name != "nt"
        if self.local_key:
            path = Path(db.execute("PRAGMA database_list").fetchone()[2])
            self.key_file = path.with_name(path.name + ".connections.key")

    def _cipher(self, create=False):
        if create and self.local_key and not self.key_file.exists():
            if self.db.execute("SELECT 1 FROM provider_secrets LIMIT 1").fetchone():
                raise ValueError("Missing connection key")
            with os.fdopen(os.open(self.key_file, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), "wb") as out:
                out.write(AESGCM.generate_key(bit_length=256))
                out.flush()
                os.fsync(out.fileno())
        if self.key_file.is_symlink() or not self.key_file.is_file():
            raise ValueError("Invalid connection key file")
        if os.name != "nt" and self.key_file.stat().st_mode & (0o077 if self.local_key else 0o027):
            raise ValueError("Unsafe connection key permissions")
        key = self.key_file.read_bytes()
        if len(key) != 32:
            raise ValueError("Invalid connection key")
        return AESGCM(key)

    def load(self, provider):
        row = self.db.execute("SELECT encrypted FROM provider_secrets WHERE provider=?", (provider,)).fetchone()
        if row is None:
            return None
        context = ("muse-connections-v1:" + provider).encode()
        blob = row[0]
        try:
            if self.key_file is None:
                _, raw = win32crypt.CryptUnprotectData(blob, context, None, None, 1)
            else:
                raw = self._cipher().decrypt(blob[:12], blob[12:], context)
            return json.loads(raw)
        except STORAGE_ERRORS:
            self.unreadable.add(provider)
            return None

    def save(self, provider, **values):
        context = ("muse-connections-v1:" + provider).encode()
        raw = json.dumps(values).encode()
        try:
            if self.key_file is None:
                # User-scoped DPAPI, no interactive prompts.
                blob = win32crypt.CryptProtectData(raw, None, context, None, None, 1)
            else:
                nonce = os.urandom(12)
                blob = nonce + self._cipher(create=True).encrypt(nonce, raw, context)
            with self.db:
                self.db.execute("INSERT OR REPLACE INTO provider_secrets VALUES (?,?)", (provider, blob))
        except STORAGE_ERRORS:
            raise Problem(500, "Не удалось сохранить ключ. Проверьте хранилище подключений Muse.") from None
        self.unreadable.discard(provider)

    def remove(self, provider):
        with self.db:
            self.db.execute("DELETE FROM provider_secrets WHERE provider=?", (provider,))
        self.unreadable.discard(provider)

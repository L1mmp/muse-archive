"""Shared videos with a separate review from each archive account."""

import tempfile
from pathlib import Path
from uuid import NAMESPACE_URL, uuid5

from archive import UUID, is_mp4, text
from common import require, timestamp, uid


class Feed:
    def __init__(self, db, vault):
        self.db = db
        self.directory = vault / "feed-videos"
        self.directory.mkdir(exist_ok=True)
        db.executescript("""
            CREATE TABLE IF NOT EXISTS feed_videos (
                id TEXT PRIMARY KEY, title TEXT NOT NULL, created_at TEXT NOT NULL,
                author TEXT NOT NULL REFERENCES accounts(login)
            ) STRICT;
            CREATE TABLE IF NOT EXISTS feed_reviews (
                video TEXT NOT NULL REFERENCES feed_videos(id),
                login TEXT NOT NULL REFERENCES accounts(login),
                vote TEXT CHECK (vote IN ('like', 'dislike')),
                PRIMARY KEY (video, login)
            ) STRICT;
        """)

    def videos(self, login):
        return [
            {
                "id": row["id"],
                "title": row["title"],
                "author": row["author"],
                "mine": row["author"] == login,
                "createdAt": row["created_at"],
                "watched": bool(row["watched"]),
                "vote": row["vote"],
                "approved": bool(row["approved"]),
            }
            for row in self.db.execute("""
                SELECT v.*, r.login IS NOT NULL AS watched, r.vote,
                       (SELECT count(*) FROM feed_reviews
                         WHERE video = v.id AND vote = 'like') = 2 AS approved
                  FROM feed_videos AS v
                  LEFT JOIN feed_reviews AS r ON r.video = v.id AND r.login = ?
                 ORDER BY v.created_at DESC, v.rowid DESC
            """, (login,))
        ]

    async def upload(self, login, title, receive, upload_key=None):
        title = text(title, 160)
        require(title, "Добавьте название.")
        if upload_key is None:
            ident = uid()
        else:
            require(UUID.fullmatch(upload_key), "Некорректный идентификатор загрузки.")
            # A retry after a lost response must refer to the same user's original upload.
            ident = str(uuid5(NAMESPACE_URL, f"muse-feed/{login}/{upload_key}"))
        with tempfile.TemporaryDirectory(prefix=".stage-", dir=self.directory) as directory:
            file = Path(directory) / "upload.mp4"
            await receive(file)
            if self.db.execute("SELECT 1 FROM feed_videos WHERE id = ?", (ident,)).fetchone():
                return {"id": ident}
            require(is_mp4(file), "Файл не соответствует формату MP4.")
            destination = file.rename(self.directory / (ident + ".mp4"))
            try:
                with self.db:
                    self.db.execute(
                        "INSERT INTO feed_videos VALUES (?, ?, ?, ?)",
                        (ident, title, timestamp(), login),
                    )
            except Exception:
                destination.unlink(missing_ok=True)
                raise
        return {"id": ident}

    def file(self, ident):
        self.require_video(ident)
        file = self.directory / (ident + ".mp4")
        require(not file.is_symlink(), "Видео не найдено.", 404)
        return file

    def require_video(self, ident):
        require(
            isinstance(ident, str) and UUID.fullmatch(ident)
            and self.db.execute("SELECT 1 FROM feed_videos WHERE id = ?", (ident,)).fetchone(),
            "Видео не найдено.",
            404,
        )

    def review(self, login, data):
        ident = data.get("id")
        vote = data.get("vote")
        require(data.keys() <= {"id", "vote"} and ("vote" not in data or vote in ("like", "dislike")))
        self.require_video(ident)
        with self.db:
            changed = self.db.execute("""
                INSERT INTO feed_reviews (video, login, vote) VALUES (?, ?, ?)
                ON CONFLICT (video, login) DO UPDATE SET vote = excluded.vote
                  WHERE excluded.vote IS NOT NULL AND feed_reviews.vote IS NOT excluded.vote
            """, (ident, login, vote)).rowcount
        return bool(changed)

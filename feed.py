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
            CREATE TABLE IF NOT EXISTS feed_completed (
                video TEXT PRIMARY KEY REFERENCES feed_videos(id),
                completed_at TEXT NOT NULL
            ) STRICT;
            CREATE VIEW IF NOT EXISTS feed_approved AS
                SELECT video FROM feed_reviews WHERE vote = 'like'
                GROUP BY video HAVING count(*) = 2;
        """)

    def videos(self, login, include_completed=False):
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
                "completedAt": row["completed_at"],
            }
            for row in self.db.execute("""
                SELECT v.*, r.login IS NOT NULL AS watched, r.vote,
                       a.video IS NOT NULL AND c.video IS NULL AS approved, c.completed_at
                  FROM feed_videos AS v
                  LEFT JOIN feed_reviews AS r ON r.video = v.id AND r.login = ?
                  LEFT JOIN feed_approved AS a ON a.video = v.id
                  LEFT JOIN feed_completed AS c ON c.video = v.id
                 WHERE ? OR c.video IS NULL
                 ORDER BY v.created_at DESC, v.rowid DESC
            """, (login, include_completed))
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

    def source(self, ident):
        file = self.file(ident)
        row = self.db.execute("""
            SELECT title FROM feed_videos v JOIN feed_completed c ON c.video = v.id
            WHERE v.id = ?
        """, (ident,)).fetchone()
        require(row, "Исходник уже вернули в Approve.", 409)
        require(file.is_file(), "Файл исходника не найден.", 404)
        return file, row["title"]

    def require_video(self, ident):
        require(
            isinstance(ident, str) and UUID.fullmatch(ident)
            and self.db.execute("SELECT 1 FROM feed_videos WHERE id = ?", (ident,)).fetchone(),
            "Видео не найдено.",
            404,
        )

    def set_completed(self, data):
        ident = data.get("id")
        require(data.keys() == {"id", "completed"} and type(data["completed"]) is bool)
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            self.require_video(ident)
            if not data["completed"]:
                return bool(self.db.execute("DELETE FROM feed_completed WHERE video = ?", (ident,)).rowcount)
            require(
                self.db.execute("SELECT 1 FROM feed_approved WHERE video = ?", (ident,)).fetchone(),
                "В «Готово» можно перенести только видео с двумя лайками.",
                409,
            )
            return bool(self.db.execute(
                "INSERT INTO feed_completed VALUES (?, ?) ON CONFLICT(video) DO NOTHING",
                (ident, timestamp()),
            ).rowcount)

    def review(self, login, data):
        ident = data.get("id")
        vote = data.get("vote")
        require(data.keys() <= {"id", "vote"} and ("vote" not in data or vote in ("like", "dislike")))
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            self.require_video(ident)
            require(
                not self.db.execute("SELECT 1 FROM feed_completed WHERE video = ?", (ident,)).fetchone(),
                "Видео уже в «Готово». Верните его в Approve, чтобы изменить оценку.",
                409,
            )
            changed = self.db.execute("""
                INSERT INTO feed_reviews (video, login, vote) VALUES (?, ?, ?)
                ON CONFLICT (video, login) DO UPDATE SET vote = excluded.vote
                  WHERE excluded.vote IS NOT NULL AND feed_reviews.vote IS NOT excluded.vote
            """, (ident, login, vote)).rowcount
        return bool(changed)

from datetime import UTC, datetime
from pathlib import Path
from uuid import uuid4

ROOT = Path(__file__).resolve().parent
MIB = 1024 * 1024


class Problem(Exception):
    def __init__(self, status, message, **headers):
        super().__init__(message)
        self.status = status
        self.headers = headers


def require(condition, message="Проверьте данные запроса.", status=400):
    if not condition:
        raise Problem(status, message)


def uid():
    return str(uuid4())


def timestamp(seconds=None):
    value = datetime.now(UTC) if seconds is None else datetime.fromtimestamp(seconds, UTC)
    return value.isoformat(timespec="milliseconds").replace("+00:00", "Z")

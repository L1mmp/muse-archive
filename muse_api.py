"""Local Muse Archive API client. Reads the token without putting it on the command line."""

import argparse
import re
import shutil
import sys
from contextlib import ExitStack
from http.client import HTTPConnection, HTTPException, HTTPSConnection
from pathlib import Path

from dotenv import dotenv_values
from yarl import URL


def settings(path):
    env = dotenv_values(path, interpolate=False, encoding="utf-8-sig")
    origin = URL(env.get("MUSE_API_URL") or "")
    token = env.get("MUSE_API_TOKEN") or ""
    local = origin.scheme == "http" and origin.host in ("127.0.0.1", "localhost")
    if not (origin.scheme == "https" or local) or not origin.host or origin != origin.origin():
        raise ValueError("Укажите в MUSE_API_URL HTTPS-адрес сайта без пути или локальный адрес сервера.")
    if not re.fullmatch("muse_[a-f0-9]{64}", token):
        raise ValueError("Скопируйте MUSE_API_TOKEN из настроек сайта в .env.")
    return origin.origin(), token


def main():
    parser = argparse.ArgumentParser(description="Запрос к Muse Archive с токеном из .env")
    parser.add_argument("path", nargs="?", default="/api/models", help="Путь /api/... или /image/...")
    parser.add_argument("--env-file", type=Path, default=Path(__file__).with_name(".env"))
    post = parser.add_mutually_exclusive_group()
    post.add_argument("--json", type=Path, help="Отправить файл JSON методом POST")
    post.add_argument("--video", type=Path, help="Отправить файл MP4 методом POST")
    parser.add_argument("--output", type=Path, help="Записать ответ в новый файл")
    args = parser.parse_args()
    if not args.path.startswith(("/api/", "/image/")):
        parser.error("Нужен путь на сайте, например /api/models.")
    origin, token = settings(args.env_file)
    headers = {"Authorization": "Bearer " + token, "Origin": str(origin)}
    connection = HTTPSConnection if origin.scheme == "https" else HTTPConnection
    with ExitStack() as stack:
        client = connection(origin.raw_host, origin.port, timeout=120)
        stack.callback(client.close)
        source = args.json or args.video
        body = None
        if source:
            body = stack.enter_context(source.open("rb"))
            headers["Content-Type"] = "application/json" if args.json else "video/mp4"
            headers["Content-Length"] = str(source.stat().st_size)
        client.request("POST" if source else "GET", str(URL(args.path)), body, headers)
        response = stack.enter_context(client.getresponse())
        if response.status == 401:
            raise SystemExit("HTTP 401. Проверьте адрес сайта и срок действия токена в настройках.")
        if not 200 <= response.status < 300:
            raise SystemExit(f"HTTP {response.status} {response.reason}")
        output = stack.enter_context(args.output.open("xb")) if args.output else sys.stdout.buffer
        shutil.copyfileobj(response, output)


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, HTTPException) as error:
        raise SystemExit(str(error)) from None

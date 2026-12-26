"""Shared model directory. Only the selected profile can return a VPN credential."""
import re
from urllib.parse import unquote

from archive import spec, text, write
from common import require, uid

KEY = "model-table"
DEFAULT = {"name": "Имя", "vpn": "VPN", "gmail": "Gmail", "password": "Пароль"}
CONFLICT = "Данные уже изменились. Обновите таблицу и повторите правку."


def load(store, key):
    value = store.load(key)
    require(key not in store.unreadable, "Не удалось прочитать данные модели.", 503)
    return value or {}


def layout(store):
    return load(store, KEY) or {"columns": DEFAULT.copy(), "order": [], "cells": {}}


def profile(vault, store, ident):
    vault.record(ident)
    return {"vpn": load(store, "apple-id:" + ident).get("vpn", "")}


def password(vault, store, ident):
    vault.record(ident)
    return load(store, "model-password:" + ident)


def directory(vault, store):
    table = layout(store)
    rows = []
    order = {ident: index for index, ident in enumerate(table["order"])}
    for item in vault.catalog(False):
        ident = item["id"]
        account = load(store, "apple-id:" + ident)
        vpn = account.get("vpn", "")
        label = unquote(vpn.partition("#")[2]).strip()[:100] if vpn else ""
        revision = password(vault, store, ident).get("revision", "")
        rows.append({**item, "accountName": account.get("name", ""), "passwordRevision": revision,
                     "values": table["cells"].get(ident, {}),
                     "vpn": (label or "VLESS") if vpn else ""})
    rows.sort(key=lambda row: (order.get(row["id"], len(order)), row["name"].casefold()))
    return {"rows": rows, "columns": table["columns"]}


def change(vault, store, data):
    table = layout(store)
    cols = table["columns"]
    action = data.get("action")
    field = data.get("field")
    require(isinstance(field, str))
    if action == "cell":
        ident = data.get("id")
        require(isinstance(ident, str) and (field in cols or field == "accountName"), CONFLICT, 409)
        base, model = vault.record(ident)
        value = text(data.get("value"), {"vpn": 8192, "name": 160, "accountName": 160, "gmail": 254}.get(field, 2000))
        previous = data.get("previous")
        if field == "password":
            value = data["value"]
            require(previous == password(vault, store, ident).get("revision", ""), CONFLICT, 409)
            require(value or data.get("confirm") is True, "Подтвердите удаление пароля.")
            if value:
                store.save("model-password:" + ident, password=value, revision=uid())
            else:
                store.remove("model-password:" + ident)
            return
        if field == "name":
            require(value, "Добавьте имя модели.")
            require(previous == model["name"], CONFLICT, 409)
            write(spec(base), {**model, "name": value})
            return
        if field in ("vpn", "accountName"):
            key = "apple-id:" + ident
            account = load(store, key)
            attr = "name" if field == "accountName" else "vpn"
            require(previous == account.get(attr, ""), CONFLICT, 409)
            if attr == "vpn":
                require(not value or re.fullmatch(r"vless://\S+", value, re.I), "Вставьте одну ссылку VLESS.")
            account[attr] = value
            if any(account.values()):
                store.save(key, **account)
            else:
                store.remove(key)
            return
        if field == "gmail":
            require(not value or re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", value), "Проверьте адрес почты.")
        row = table["cells"].setdefault(ident, {})
        require(previous == row.get(field, ""), CONFLICT, 409)
        row[field] = value
    elif action == "move":
        require(field in ("rows", "columns"))
        order = data.get("value")
        require(isinstance(order, list) and all(isinstance(v, str) for v in order))
        current = list(cols) if field == "columns" else [r["id"] for r in directory(vault, store)["rows"]]
        require(current == data.get("previous") and sorted(current) == sorted(order), CONFLICT, 409)
        if field == "columns":
            table["columns"] = {k: cols[k] for k in order}
        else:
            table["order"] = order
    elif action == "remove":
        require(field in cols and field not in DEFAULT and data.get("confirm") is True)
        require(cols[field] == data.get("previous"), CONFLICT, 409)
        del cols[field]
        for row in table["cells"].values():
            row.pop(field, None)
    else:
        require(action in ("add", "rename"))
        label = text(data.get("value"), 48)
        require(label and all(k == field or v.casefold() != label.casefold() for k, v in cols.items()),
                "Введите уникальное название столбца.")
        if action == "add":
            require(not field and len(cols) < 24, "Можно добавить до 24 столбцов.")
            field = uid()
        else:
            require(field in cols and data.get("previous") == cols[field], CONFLICT, 409)
        cols[field] = label
    store.save(KEY, **table)

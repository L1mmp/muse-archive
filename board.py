"""Shared tasks and per-model versions of the team's checklist."""

import json
import re
import time
from datetime import date

from common import ROOT, Problem, require, uid


TASK_ORDER = """done, position,
    CASE WHEN done=0 THEN coalesce(nullif(due,''),'9999-12-31') END,
    CASE WHEN done=0 THEN coalesce(nullif(time,''),'24:00') END, updated DESC, rowid DESC"""


def initialize(db):
    db.executescript("""
        CREATE TABLE IF NOT EXISTS tasks (
            id TEXT PRIMARY KEY, title TEXT NOT NULL, note TEXT NOT NULL,
            assignee TEXT REFERENCES accounts(login), due TEXT NOT NULL, time TEXT NOT NULL,
            done INTEGER NOT NULL DEFAULT 0, revision INTEGER NOT NULL DEFAULT 1,
            updated INTEGER NOT NULL, position INTEGER
        ) STRICT;
        CREATE TABLE IF NOT EXISTS guidelines (
            scope TEXT PRIMARY KEY, version INTEGER NOT NULL, tree TEXT NOT NULL, marks TEXT NOT NULL
        ) STRICT;
    """)
    if not any(row["name"] == "position" for row in db.execute("PRAGMA table_info(tasks)")):
        db.execute("ALTER TABLE tasks ADD COLUMN position INTEGER")
    if not db.execute("SELECT 1 FROM guidelines WHERE scope='master'").fetchone():
        with db:
            db.execute(
                "INSERT OR IGNORE INTO guidelines VALUES ('master',1,?,'{}')",
                (json.dumps(initial_tree(), ensure_ascii=False),),
            )


def tasks(db, login):
    rows = db.execute(f"SELECT id,title,note,assignee,due,time,done,revision FROM tasks ORDER BY {TASK_ORDER}")
    result = []
    for row in rows:
        owner = row["assignee"]
        label = "both" if owner is None else "me" if owner == login else "partner"
        result.append(dict(dict(row), assignee=label, done=bool(row["done"])))
    return result


def task_fields(db, login, data):
    title, note = data.get("title"), data.get("note", "")
    due, clock = data.get("due", ""), data.get("time", "")
    require(
        isinstance(title, str) and title.strip() and len(title) <= 200,
        "Введите название задачи до 200 символов.",
    )
    require(isinstance(note, str) and len(note) <= 8000, "Заметка может содержать до 8000 символов.")
    try:
        require(
            isinstance(due, str) and (not due or date.fromisoformat(due).isoformat() == due), "Проверьте дату."
        )
    except ValueError:
        raise Problem(400, "Проверьте дату.") from None
    require(
        isinstance(clock, str) and (not clock or due and re.fullmatch(r"(?:[01]\d|2[0-3]):[0-5]\d", clock)),
        "Для времени нужна дата.",
    )
    choice = data.get("assignee", "me")
    require(choice in ("me", "partner", "both"), "Выберите исполнителя.")
    owner = login if choice == "me" else None
    if choice == "partner":
        row = db.execute("SELECT login FROM accounts WHERE login<>? LIMIT 1", (login,)).fetchone()
        require(row, "Нет второго участника.")
        owner = row[0]
    return title.strip(), note.strip(), owner, due, clock


def place_task(db, ident, done, before):
    # Resolve the visible neighbour against the full lane, including filtered-out tasks.
    rows = db.execute(
        f"SELECT id,position FROM tasks WHERE done=? AND id<>? ORDER BY {TASK_ORDER}", (done, ident)
    )
    positions = {row["id"]: row["position"] for row in rows}
    ids = list(positions)
    require(before is None or isinstance(before, str), "Проверьте позицию задачи.")
    require(before is None or before in positions, "Список задач изменился. Повторите перенос.", 409)
    ids.insert(len(ids) if before is None else ids.index(before), ident)
    db.executemany(
        "UPDATE tasks SET position=? WHERE id=?",
        ((index, key) for index, key in enumerate(ids) if positions.get(key) != index),
    )


def save_task(db, login, data):
    action = data.get("action")
    require(action in ("create", "edit", "toggle", "move", "remove"), "Неизвестное действие.")
    ident = uid() if action == "create" else data.get("id")
    revision = data.get("revision")
    require(
        isinstance(ident, str) and (action == "create" or type(revision) is int and 0 < revision < 2**53),
        "Проверьте версию задачи.",
    )
    now = time.time_ns() // 1_000_000
    with db:
        if action in ("toggle", "move"):
            require(type(data.get("done")) is bool, "Укажите статус задачи.")
            result = db.execute(
                "UPDATE tasks SET done=?,position=NULL,updated=?,revision=revision+1 WHERE id=? AND revision=?",
                (data["done"], now, ident, revision),
            )
        elif action == "remove":
            require(data.get("confirm") is True, "Подтвердите удаление задачи.")
            result = db.execute("DELETE FROM tasks WHERE id=? AND revision=?", (ident, revision))
        else:
            fields = (*task_fields(db, login, data), now)
            if action == "create":
                result = db.execute(
                    "INSERT INTO tasks (id,title,note,assignee,due,time,updated) VALUES (?,?,?,?,?,?,?)",
                    (ident, *fields),
                )
            else:
                result = db.execute(
                    """UPDATE tasks SET title=?,note=?,assignee=?,due=?,time=?,updated=?,
                                     revision=revision+1 WHERE id=? AND revision=?""",
                    (*fields, ident, revision),
                )
        require(result.rowcount, "Задача уже изменена или удалена. Проверьте её в списке.", 409)
        if action == "move":
            place_task(db, ident, data["done"], data.get("before"))
    return {"id": ident}


def initial_tree():
    source = (ROOT / "Instagram-launch-checklist.md").read_text(encoding="utf-8")
    sections = []
    for line in source.splitlines():
        if line.startswith("## "):
            section = {"id": uid(), "title": re.sub(r"^## (?:\d+\. )?", "", line), "note": "", "children": []}
            sections.append(section)
        elif line.startswith("> "):
            section["note"] = line[2:]
        elif line.startswith("### "):
            group = {"id": uid(), "title": line[4:], "note": "", "children": []}
            section["children"].append(group)
        elif line.startswith("- [ ] "):
            parts = re.split(r"(?<=\.) ", line[6:], maxsplit=1)
            group["children"].append(
                {"id": uid(), "title": parts[0], "note": parts[1] if len(parts) > 1 else ""}
            )
    return validate(sections)


def validate(tree):
    ids = set()

    def level(nodes, depth):
        require(isinstance(nodes, list), "Проверьте структуру чеклиста.")
        result = []
        for node in nodes:
            require(isinstance(node, dict), "Проверьте пункт чеклиста.")
            ident, title, note = node.get("id"), node.get("title"), node.get("note", "")
            require(
                isinstance(ident, str)
                and re.fullmatch("[a-f0-9-]{36}", ident)
                and ident not in ids
                and len(ids) < 500,
                "Нужны уникальные пункты, не более 500 элементов.",
            )
            ids.add(ident)
            require(
                isinstance(title, str)
                and title.strip()
                and len(title) <= 300
                and isinstance(note, str)
                and len(note) <= 2000
                and (depth < 2 or "children" not in node),
                "Проверьте название и описание пункта.",
            )
            value = {"id": ident, "title": title.strip(), "note": note.strip()}
            if depth < 2:
                value["children"] = level(node.get("children"), depth + 1)
            result.append(value)
        return result

    return level(tree, 0)


def steps(tree):
    return {item["id"] for section in tree for group in section["children"] for item in group["children"]}


def guideline(db, model):
    def get(scope):
        row = db.execute("SELECT * FROM guidelines WHERE scope=?", (scope,)).fetchone()
        return (
            {"version": row["version"], "tree": json.loads(row["tree"]), "marks": json.loads(row["marks"])}
            if row
            else None
        )

    return {"master": get("master"), "instance": get(model)}


def save_guideline(db, model, data):
    action, version = data.get("action"), data.get("version")
    with db:
        db.execute("BEGIN IMMEDIATE")
        current = guideline(db, model)
        master, instance = current["master"], current["instance"]
        if action == "mark":
            require(
                instance and type(version) is int and instance["version"] == version,
                "Чеклист модели изменился. Проверьте пункт.",
                409,
            )
            ident, status = data.get("id"), data.get("status")
            require(
                isinstance(ident, str)
                and ident in steps(instance["tree"])
                and status in ("done", "skip", "open"),
                "Проверьте пункт и его статус.",
            )
            marks = instance["marks"]
            if status == "open":
                marks.pop(ident, None)
            else:
                marks[ident] = status
            db.execute("UPDATE guidelines SET marks=? WHERE scope=?", (json.dumps(marks), model))
        elif action in ("edit", "apply"):
            require(
                type(version) is int and master["version"] == version,
                "Мастер-чеклист изменился. Откройте свежую версию.",
                409,
            )
            if action == "edit":
                db.execute(
                    "UPDATE guidelines SET version=?,tree=?,marks='{}' WHERE scope='master'",
                    (version + 1, json.dumps(validate(data.get("tree")), ensure_ascii=False)),
                )
            else:
                ids = steps(master["tree"])
                require(ids, "Сначала добавьте пункт в мастер-чеклист.")
                marks = {k: v for k, v in (instance or {}).get("marks", {}).items() if k in ids}
                db.execute(
                    "INSERT OR REPLACE INTO guidelines VALUES (?,?,?,?)",
                    (model, version, json.dumps(master["tree"], ensure_ascii=False), json.dumps(marks)),
                )
        else:
            raise Problem(400, "Неизвестное действие.")
    return guideline(db, model)

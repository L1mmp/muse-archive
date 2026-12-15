import { randomUUID } from 'node:crypto';

function reject(status, message) {
  throw Object.assign(new Error(message), { status });
}

function details(data) {
  const title = data.title;
  const { note = '', due = '', time = '', assignee = 'me' } = data;
  if (typeof title !== 'string' || !title.trim() || title.length > 200)
    reject(400, 'Введите название задачи до 200 символов.');
  if (typeof note !== 'string' || note.length > 8000)
    reject(400, 'Заметка может содержать до 8000 символов.');
  if (typeof due !== 'string' || (due && (!/^\d{4}-\d{2}-\d{2}$/.test(due) ||
      !Number.isFinite(Date.parse(due)) || new Date(due).toISOString().slice(0,10) !== due)))
    reject(400, 'Проверьте дату.');
  if (typeof time !== 'string' || (time && (!due || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time))))
    reject(400, 'Для времени нужна дата.');
  if (!['me','partner','both'].includes(assignee)) reject(400, 'Выберите исполнителя.');
  return { title: title.trim(), note: note.trim(), due, time, assignee };
}

// One shared board across all model profiles. Account logins stay on the server.
export function createTasks(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS tasks (
    id TEXT PRIMARY KEY, title TEXT NOT NULL, note TEXT NOT NULL,
    assignee TEXT REFERENCES accounts(login), due TEXT NOT NULL, time TEXT NOT NULL,
    done INTEGER NOT NULL DEFAULT 0, revision INTEGER NOT NULL DEFAULT 1,
    updated INTEGER NOT NULL
  ) STRICT`);
  const partner = db.prepare('SELECT login FROM accounts WHERE login <> ? LIMIT 1');
  const list = db.prepare(`SELECT * FROM tasks ORDER BY done,
    CASE WHEN done = 0 THEN coalesce(nullif(due,''),'9999-12-31') END,
    CASE WHEN done = 0 THEN coalesce(nullif(time,''),'24:00') END, updated DESC, rowid DESC`);
  const add = db.prepare('INSERT INTO tasks (id,title,note,assignee,due,time,updated) VALUES (?,?,?,?,?,?,?)');
  const edit = db.prepare('UPDATE tasks SET title=?,note=?,assignee=?,due=?,time=?,updated=?,revision=revision+1 WHERE id=? AND revision=?');
  const toggle = db.prepare('UPDATE tasks SET done=?,updated=?,revision=revision+1 WHERE id=? AND revision=?');
  const remove = db.prepare('DELETE FROM tasks WHERE id=? AND revision=?');
  return {
    list(login) {
      return list.all().map(({assignee,done,updated,...task})=>({
        ...task, done:!!done, assignee:assignee===null?'both':assignee===login?'me':'partner'
      }));
    },
    save(login,data) {
      if (!data || !['create','edit','toggle','remove'].includes(data.action)) reject(400,'Неизвестное действие.');
      const { action, revision } = data;
      const id = action === 'create' ? randomUUID() : data.id;
      if (typeof id !== 'string' || (action !== 'create' && !Number.isSafeInteger(revision)))
        reject(400, 'Проверьте версию задачи.');
      let result;
      if (action === 'toggle') {
        if (typeof data.done !== 'boolean') reject(400,'Укажите статус задачи.');
        result = toggle.run(Number(data.done), Date.now(), id, revision);
      } else if (action === 'remove') {
        if (data.confirm !== true) reject(400, 'Подтвердите удаление задачи.');
        result = remove.run(id,revision);
      } else {
        const {title,note,due,time,assignee} = details(data);
        const owner = assignee==='both' ? null : assignee==='me' ? login : partner.get(login)?.login;
        if (owner === undefined) reject(400,'Нет второго участника.');
        const fields = [title,note,owner,due,time,Date.now()];
        result = action === 'create' ? add.run(id,...fields) : edit.run(...fields,id,revision);
      }
      if (!result.changes) reject(409,'Задача уже изменена или удалена. Проверьте её в списке.');
      return {id};
    }
  };
}

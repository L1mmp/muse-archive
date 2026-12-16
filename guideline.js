import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

function reject(status, message) {
  throw Object.assign(new Error(message), { status });
}

// Only seed a new archive. Future installations must preserve the team's edits.
function initialTree() {
  const source = readFileSync(new URL('./Instagram-launch-checklist.md', import.meta.url), 'utf8');
  const sections = [];
  const warmup = [];
  let section, group;
  for (const line of source.split(/\r?\n/)) {
    if (line.startsWith('## ')) {
      section = { id: randomUUID(), title: line.replace(/^## \d+\. /, ''), note: '', children: [] };
      sections.push(section);
    } else if (!section?.children.length && line.startsWith('| ') && !line.startsWith('| Когда')) {
      warmup.push(line.split('|')[2].trim());
    } else if (line.startsWith('### ')) {
      group = { id: randomUUID(), title: line.slice(4), note: '', children: [] };
      section.children.push(group);
    } else if (line.startsWith('В [начале ролика]') || line.startsWith('Прокси —')) {
      section.note = line;
    } else if (line.startsWith('- [ ] ')) {
      const [title, ...rest] = line.slice(6).split(/(?<=\.) /);
      group.children.push({ id: randomUUID(), title, note: rest.join(' ') });
    }
  }
  const active = sections.filter(s => s.children.length);
  active[2].note = '[Прогрев по видео](https://youtu.be/2430S6Q7ufY?t=739) · Личный опыт автора. ' + warmup.join(' ');
  return validate(active);
}

function validate(tree) {
  const ids = new Set();
  function level(nodes, depth) {
    if (!Array.isArray(nodes)) reject(400, 'Проверьте структуру чеклиста.');
    return nodes.map(node => {
      const { id, title, note = '', children } = node || {};
      if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id) || ids.has(id) || ids.size >= 500)
        reject(400, 'Нужны уникальные пункты, не более 500 элементов.');
      ids.add(id);
      if (typeof title !== 'string' || !title.trim() || title.length > 300 ||
          typeof note !== 'string' || note.length > 2000 || (depth === 2 && children !== undefined))
        reject(400, 'Проверьте название и описание пункта.');
      const result = { id, title: title.trim(), note: note.trim() };
      if (depth < 2) result.children = level(children, depth + 1);
      return result;
    });
  }
  return level(tree, 0);
}

function steps(tree) {
  return new Set(tree.flatMap(s => s.children.flatMap(g => g.children.map(n => n.id))));
}

export function createGuideline(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS guidelines (
    scope TEXT PRIMARY KEY, version INTEGER NOT NULL, tree TEXT NOT NULL, marks TEXT NOT NULL
  ) STRICT`);
  const read = db.prepare('SELECT version,tree,marks FROM guidelines WHERE scope=?');
  const write = db.prepare('INSERT OR REPLACE INTO guidelines VALUES (?,?,?,?)');
  if (!read.get('master')) write.run('master', 1, JSON.stringify(initialTree()), '{}');
  function get(scope) {
    const row = read.get(scope);
    return row ? { version: row.version, tree: JSON.parse(row.tree), marks: JSON.parse(row.marks) } : null;
  }
  function view(model) {
    return { master: get('master'), instance: get(model) };
  }
  function save(model, data) {
    const { action, version, id, status } = data || {};
    const { master, instance } = view(model);
    if (action === 'mark') {
      if (!instance || instance.version !== version) reject(409, 'Чеклист модели изменился. Проверьте пункт.');
      if (!steps(instance.tree).has(id) || !['done','skip','open'].includes(status))
        reject(400, 'Проверьте пункт и его статус.');
      if (status === 'open') delete instance.marks[id];
      else instance.marks[id] = status;
      db.prepare('UPDATE guidelines SET marks=? WHERE scope=?').run(JSON.stringify(instance.marks), model);
    } else if (action === 'edit' || action === 'apply') {
      if (master.version !== version) reject(409, 'Мастер-чеклист изменился. Откройте свежую версию.');
      if (action === 'edit') {
        write.run('master', version + 1, JSON.stringify(validate(data.tree)), '{}');
      } else {
        const ids = steps(master.tree);
        if (!ids.size) reject(400, 'Сначала добавьте пункт в мастер-чеклист.');
        const marks = Object.entries(instance?.marks || {}).filter(([key]) => ids.has(key));
        write.run(model, version, JSON.stringify(master.tree), JSON.stringify(Object.fromEntries(marks)));
      }
    } else reject(400, 'Неизвестное действие.');
    return view(model);
  }
  return { view, save };
}

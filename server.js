import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createAuth } from './auth.js';

const root = path.dirname(fileURLToPath(import.meta.url));
const vault = process.env.MODEL_VAULT_DIR || path.join(root, 'vault');
const port = Number(process.env.PORT || 4173);
const publicUrl = process.env.MUSE_PUBLIC_ORIGIN ? new URL(process.env.MUSE_PUBLIC_ORIGIN) : null;
if (publicUrl && (publicUrl.protocol !== 'https:' || publicUrl.href !== publicUrl.origin + '/')) {
  throw new Error('MUSE_PUBLIC_ORIGIN должен быть HTTPS-адресом сайта без пути.');
}
const auth = createAuth(!!publicUrl);
let uploadInProgress = false;
const folders = { photo: 'master-photos', lore: 'lore', prompt: 'master-spec/prompts', set: 'photosets', post: 'posts', idea: 'ideas', video: 'videos' };
const modelsDir = path.join(vault, 'models');
const specFile = base => path.join(base, 'master-spec', 'model.json');
const folder = (base, kind) => path.join(base, folders[kind]);
const linkedUploads = base => path.join(base, 'linked-uploads');
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
function modelDirectory(id) {
  if (id === 'default') return vault;
  if (!uuid.test(id)) fail(404, 'Модель не найдена.');
  const base = path.join(modelsDir, id);
  if (!fs.existsSync(specFile(base))) fail(404, 'Модель не найдена.');
  return base;
}
function initializeFolders(base) {
  for (const kind of Object.keys(folders)) fs.mkdirSync(folder(base, kind), { recursive: true });
}
const mime = { '.woff2': 'font/woff2', '.txt': 'text/plain', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.css': 'text/css', '.js': 'text/javascript', '.html': 'text/html' };
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
function write(file, value) {
  const tmp = file + '.' + randomUUID() + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n');
  fs.renameSync(tmp, file);
}
initializeFolders(vault);
const spec = specFile(vault);
if (!fs.existsSync(spec)) write(spec, { name: 'Модель 01', body: '' });
function readItems(base) {
  return readEntries(base).map(entry => entry.item);
}
function readEntries(base) {
  const dirs = Object.keys(folders).flatMap(kind => fs.readdirSync(folder(base, kind))
    .map(id => path.join(folder(base, kind), id)));
  if (fs.existsSync(linkedUploads(base))) {
    for (const id of fs.readdirSync(linkedUploads(base)).filter(id => uuid.test(id))) {
      dirs.push(path.join(linkedUploads(base), id, 'photo'), path.join(linkedUploads(base), id, 'prompt'));
    }
  }
  return dirs.flatMap(dir => {
    const file = path.join(dir, 'item.json');
    if (!fs.existsSync(file)) return [];
    const item = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (item.kind === 'set') {
      const images = fs.readdirSync(dir, { withFileTypes: true })
        .filter(entry => entry.isFile() && /\.(png|jpe?g|webp)$/i.test(entry.name))
        .map(entry => entry.name).sort();
      const ordered = [item.file, ...(item.gallery || []), ...images];
      item.gallery = [...new Set(ordered.filter(name => images.includes(name)))];
      item.file = item.gallery[0] || '';
    }
    return [{ item, dir }];
  });
}
function clearStaging(base) {
  const uploads = linkedUploads(base);
  if (!fs.existsSync(uploads)) return;
  for (const name of fs.readdirSync(uploads)) {
    if (name.startsWith('.stage-') && uuid.test(name.slice(7))) {
      fs.rmSync(path.join(uploads, name), { recursive: true, force: true });
    }
  }
}
clearStaging(vault);
if (fs.existsSync(modelsDir)) {
  for (const id of fs.readdirSync(modelsDir).filter(id => uuid.test(id))) {
    clearStaging(path.join(modelsDir, id));
  }
}
async function json(req, limit = 65 * 1024 * 1024) {
  if (Number(req.headers['content-length']) > limit) fail(413, 'Превышен размер запроса.');
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > limit) fail(413, 'Превышен размер запроса.');
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString()); }
  catch { fail(400, 'Не удалось прочитать данные.'); }
}
function str(value, limit) {
  if (typeof value !== 'string' || value.length > limit) fail(400, 'Проверьте длину текстовых полей.');
  return value.trim();
}
function listModels() {
  const ids = fs.existsSync(modelsDir) ? fs.readdirSync(modelsDir).filter(id =>
    uuid.test(id) && fs.existsSync(specFile(path.join(modelsDir,id)))) : [];
  return ['default', ...ids].map(id => {
    const base = modelDirectory(id);
    const profile = JSON.parse(fs.readFileSync(specFile(base), 'utf8'));
    const items = readItems(base);
    const portrait = items.find(i=>i.kind === 'photo' && i.file);
    return { id, name: profile.name, count: items.length, portrait: portrait?.id || '', updated: portrait?.updated || '' };
  });
}
function save(base, data, entry, items) {
  const existing = entry?.item;
  const kind = existing?.kind || data.kind;
  if (!Object.hasOwn(folders, kind)) fail(400, 'Неизвестный тип материала.');
  const id = existing?.id || randomUUID();
  const title = str(data.title, 160), body = str(data.body, 100000), url = str(data.url, 4000);
  if (!title) fail(400, 'Добавьте название.');
  if (url && !/^https?:\/\//i.test(url)) fail(400, 'Укажите ссылку с https:// или http://.');
  if (url) { try { new URL(url); } catch { fail(400, 'Проверьте ссылку.'); } }
  if (!Array.isArray(data.links) || !data.links.every(l => l !== id && items.some(i => i.id === l))) fail(400, 'Проверьте связи.');
  const images = data.images ?? (data.image ? [data.image] : []);
  if (!Array.isArray(images) || (kind !== 'set' && images.length > 1)) fail(400, 'Проверьте список изображений.');
  const prompt = str(data.prompt ?? '', 100000);
  if (prompt && (existing || !['photo', 'set'].includes(kind) || !images.length)) {
    fail(400, 'Новый промпт можно сохранить вместе с загружаемым фото или фотосетом.');
  }
  const refs = data.photoIds ?? existing?.photoIds ?? [];
  if (!Array.isArray(refs) || !refs.every(ref => items.some(i => i.id === ref && i.kind === 'photo' && i.file))) fail(400, 'Проверьте выбранные мастер-фото.');
  let total = 0;
  const uploads = images.map(image => {
    const match = typeof image === 'string' && /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(image);
    if (!match) fail(400, 'Выберите PNG, JPEG или WebP.');
    const bytes = Buffer.from(match[2], 'base64');
    const valid = {
      png: bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')),
      jpeg: bytes.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex')),
      webp: bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP'
    };
    if (!valid[match[1]]) fail(400, 'Файл не соответствует указанному формату изображения.');
    if (bytes.length > 16 * 1024 * 1024) fail(413, 'Максимальный размер файла — 16 МБ.');
    total += bytes.length;
    if (total > 48 * 1024 * 1024) fail(413, 'За один раз можно добавить до 48 МБ изображений.');
    return { name: randomUUID() + '.' + (match[1] === 'jpeg' ? 'jpg' : match[1]), bytes };
  });
  const staging = prompt ? path.join(linkedUploads(base), '.stage-' + id) : null;
  const dir = staging ? path.join(staging, 'photo') : entry?.dir || path.join(folder(base, kind), id);
  const gallery = [...(existing?.gallery || []), ...uploads.map(upload => upload.name)];
  const file = kind === 'set' ? gallery[0] || '' : uploads[0]?.name || existing?.file || '';
  const item = { kind, id, title, body, url, file, links: [...new Set(data.links)], updated: new Date().toISOString() };
  if (kind === 'set') Object.assign(item, { gallery, photoIds: [...new Set(refs)] });
  const created = [];
  try {
    fs.mkdirSync(dir, { recursive: true });
    for (const upload of uploads) {
      const filename = path.join(dir, upload.name);
      created.push(filename);
      fs.writeFileSync(filename, upload.bytes);
    }
    if (prompt) {
      const promptDir = path.join(staging, 'prompt');
      fs.mkdirSync(promptDir);
      write(path.join(promptDir, 'item.json'), {
        kind: 'prompt', id: randomUUID(), title, body: prompt,
        links: [item.id], url: '', file: '', updated: item.updated
      });
    }
    write(path.join(dir, 'item.json'), item);
    if (staging) fs.renameSync(staging, path.join(linkedUploads(base), id));
  } catch (error) {
    if (staging) fs.rmSync(staging, { recursive: true, force: true });
    else for (const filename of created) fs.rmSync(filename, { force: true });
    throw error;
  }
  return item;
}
http.createServer({ requestTimeout: 120000 }, async (req, res) => {
  function reply(status, value) { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(value)); }
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  let holdsUploadSlot = false;
  try {
    const host = req.headers.host;
    const validHost = publicUrl ? host === publicUrl.host : /^(?:localhost|127\.0\.0\.1)(?::[0-9]{1,5})?$/i.test(host || '');
    if (!validHost) fail(403, 'Недопустимый адрес сайта.');
    const origin = publicUrl?.origin || 'http://' + host;
    const url = new URL(req.url, origin);
    const route = url.pathname;
    const modelId = url.searchParams.get('model') ?? 'default';
    const archiveRoute = route.startsWith('/image/') || (route.startsWith('/api/') && !route.startsWith('/api/auth/'));
    if (archiveRoute && !auth.hasSession(req)) fail(401, 'Войдите в архив.');
    if (req.method === 'GET') {
      if (route === '/api/models') return reply(200, listModels());
      if (route === '/api/vault') {
        const base = modelDirectory(modelId);
        return reply(200, { model: JSON.parse(fs.readFileSync(specFile(base))), items: readItems(base) });
      }
      let file;
      if (['/', '/style.css', '/app.js', '/inter.woff2', '/Inter-LICENSE.txt'].includes(route)) file = path.join(root, 'public', route === '/' ? 'index.html' : route.slice(1));
      else if (route.startsWith('/image/')) {
        const [id, ...parts] = route.slice(7).split('/');
        const base = modelDirectory(modelId);
        const entry = readEntries(base).find(entry => entry.item.id === id);
        const item = entry?.item;
        const name = parts.length ? decodeURIComponent(parts[0]) : item?.file;
        if (item && name && parts.length <= 1 && (name === item.file || item.gallery?.includes(name))) {
          file = path.join(entry.dir, name);
        }
      }
      if (!file || !fs.existsSync(file)) fail(404, 'Материал не найден.');
      res.writeHead(200, { 'Content-Type': mime[path.extname(file).toLowerCase()] });
      return fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
    }
    if (req.method !== 'POST' || req.headers['content-type']?.split(';')[0] !== 'application/json' ||
        (req.headers.origin && req.headers.origin !== origin)) fail(403, 'Запрос отклонён.');
    if (route === '/api/auth/login') {
      const result = auth.login(await json(req, 8192));
      if (result.cookie) {
        res.setHeader('Set-Cookie', result.cookie);
        return reply(200, { ok: true });
      }
      if (result.retryAfter) res.setHeader('Retry-After', result.retryAfter);
      fail(result.status, result.status === 429 ? 'Слишком много попыток. Попробуйте через минуту.' : 'Неверный логин или пароль.');
    }
    if (route === '/api/auth/logout') {
      res.setHeader('Set-Cookie', auth.logout(req));
      return reply(200, { ok: true });
    }
    const itemRoute = route === '/api/items' || route.startsWith('/api/items/');
    if (!itemRoute && route !== '/api/model' && route !== '/api/models') fail(404, 'Материал не найден.');
    if (itemRoute) {
      if (uploadInProgress) {
        res.setHeader('Retry-After', '5');
        fail(503, 'Архив обрабатывает другую загрузку. Попробуйте ещё раз через несколько секунд.');
      }
      uploadInProgress = holdsUploadSlot = true;
    }
    const data = await json(req, itemRoute ? undefined : 512 * 1024);
    if (!data || typeof data !== 'object' || Array.isArray(data)) fail(400, 'Проверьте данные запроса.');
    if (route === '/api/model' || route === '/api/models') {
      const name = str(data.name, 160), body = str(data.body ?? '', 100000);
      if (!name) fail(400, 'Добавьте имя модели.');
      if (route === '/api/models') {
        const id = randomUUID();
        const base = path.join(modelsDir, id);
        initializeFolders(base);
        write(specFile(base), { name, body });
        return reply(201, { id, name, body });
      }
      write(specFile(modelDirectory(modelId)), { name, body });
      return reply(200, { name, body });
    }
    const base = modelDirectory(modelId);
    const entries = readEntries(base);
    const existing = entries.find(entry => route === '/api/items/' + entry.item.id);
    if (!existing && route !== '/api/items') fail(404, 'Материал не найден.');
    reply(existing ? 200 : 201, save(base, data, existing, entries.map(entry => entry.item)));
  } catch (error) { reply(error.status || 500, { error: error.status ? error.message : 'Не удалось прочитать или сохранить архив.' }); }
  finally { if (holdsUploadSlot) uploadInProgress = false; }
}).listen(port, '127.0.0.1', () => console.log('Muse Archive — http://127.0.0.1:' + port));

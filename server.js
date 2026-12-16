import { normalizeSocials } from './public/social.js';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createAuth } from './auth.js';
import { metadata } from './metadata.js';
import { autoUpdater } from './auto-update.js';

const root = path.dirname(fileURLToPath(import.meta.url));
const vault = process.env.MODEL_VAULT_DIR || path.join(root, 'vault');
const port = Number(process.env.PORT || 4173);
const publicUrl = process.env.MUSE_PUBLIC_ORIGIN ? new URL(process.env.MUSE_PUBLIC_ORIGIN) : null;
if (publicUrl && (publicUrl.protocol !== 'https:' || publicUrl.href !== publicUrl.origin + '/')) {
  throw new Error('MUSE_PUBLIC_ORIGIN должен быть HTTPS-адресом сайта без пути.');
}
const auth = createAuth(!!publicUrl);
let uploadInProgress = false;
let archiveWritesInProgress = 0;
const updateDir = process.env.MUSE_UPDATE_DIR;
const updateInbox = updateDir && path.join(updateDir, 'inbox');
const updateRequest = updateInbox && path.join(updateInbox, 'request');
const updateStatus = updateDir && path.join(updateDir, 'status.json');
// The worker rejects requests older than 20 minutes and has a 15-minute start timeout.
const queuedUpdateLimit = 22 * 60 * 1000;
const runningUpdateLimit = 20 * 60 * 1000;
const commitHash = /^[0-9a-f]{40}$/;
const currentVersion = readCurrentVersion();
const updater = updateDir && process.env.MUSE_AUTO_UPDATE === '1' ? autoUpdater({
  currentVersion, readState: readUpdateState, busy: updateBusy, enqueue: queueUpdate
}) : null;
const videoLimit = 64 * 1024 * 1024;
const archiveInstance = randomUUID();
let archiveRevision = 0;
const eventClients = new Set();
const folders = { photo: 'master-photos', lore: 'lore', prompt: 'master-spec/prompts', set: 'photosets', post: 'posts', idea: 'ideas', video: 'videos' };
const modelsDir = path.join(vault, 'models');
const specFile = base => path.join(base, 'master-spec', 'model.json');
const folder = (base, kind) => path.join(base, folders[kind]);
const linkedUploads = base => path.join(base, 'linked-uploads');
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
function modelRecord(id) {
  if (id !== 'default' && (typeof id !== 'string' || !uuid.test(id))) fail(404, 'Модель не найдена.');
  const base = id === 'default' ? vault : path.join(modelsDir, id);
  if (!fs.existsSync(specFile(base))) fail(404, 'Модель не найдена.');
  return { base, profile: JSON.parse(fs.readFileSync(specFile(base), 'utf8')) };
}
function modelDirectory(id) {
  const { base, profile } = modelRecord(id);
  if (profile.trashedAt) fail(410, 'Модель в корзине. Восстановите её в разделе «Модели».');
  return base;
}
function initializeFolders(base) {
  for (const kind of Object.keys(folders)) fs.mkdirSync(folder(base, kind), { recursive: true });
}
const mime = { '.woff2': 'font/woff2', '.txt': 'text/plain', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.mp4': 'video/mp4', '.css': 'text/css', '.js': 'text/javascript', '.html': 'text/html' };
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };

function readCurrentVersion() {
  try {
    const version = fs.readFileSync(path.join(root, 'version'), 'utf8').trim();
    return commitHash.test(version) ? version : null;
  } catch { return null; }
}

function readUpdateState() {
  let status = { state: 'idle' };
  if (!updateDir) return { available: false, status };
  try {
    const pending = fs.lstatSync(updateRequest, { throwIfNoEntry: false });
    const now = Date.now();
    const staleRequest = pending && now - pending.mtimeMs > queuedUpdateLimit;
    if (pending) status = { state: staleRequest ? 'failed' : 'queued', updatedAt: pending.mtime.toISOString() };
    let saved;
    try { saved = JSON.parse(fs.readFileSync(updateStatus, 'utf8')); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (saved !== undefined) {
      if (!['idle', 'running', 'succeeded', 'failed'].includes(saved?.state)) return { available: false, status };
      if (!pending || saved.state === 'running') {
        status = { state: saved.state };
        const updatedAt = typeof saved.updatedAt === 'string' ? Date.parse(saved.updatedAt) : NaN;
        if (!Number.isNaN(updatedAt)) status.updatedAt = new Date(updatedAt).toISOString();
        if (saved.state === 'running' && (!pending || now - (Number.isNaN(updatedAt) ? pending.mtimeMs : updatedAt) > runningUpdateLimit)) {
          return { available: false, status: { ...status, state: 'failed' } };
        }
        if (typeof saved.commit === 'string' && commitHash.test(saved.commit)) status.version = saved.commit;
        if (saved.state === 'succeeded' && saved.result === 'already-current') status.result = saved.result;
      }
    }
    if (staleRequest || !fs.statSync(updateInbox).isDirectory()) return { available: false, status };
    fs.accessSync(updateInbox, fs.constants.W_OK | fs.constants.X_OK);
    return { available: true, status };
  } catch { return { available: false, status }; }
}

function updateBusy(status) {
  return status.state === 'queued' || status.state === 'running';
}

function queueUpdate() {
  const { available, status } = readUpdateState();
  if (updateBusy(status)) fail(409, 'Обновление архива уже выполняется.');
  if (!available) fail(503, 'Обновление с сайта недоступно.');
  if (archiveWritesInProgress) fail(409, 'Архив сохраняет изменения. Дождитесь окончания и попробуйте снова.');
  try { fs.closeSync(fs.openSync(updateRequest, 'wx', 0o600)); }
  catch (error) {
    if (error.code === 'EEXIST') fail(409, 'Обновление архива уже выполняется.');
    fail(503, 'Не удалось запустить обновление архива.');
  }
  return { state: 'queued', updatedAt: new Date().toISOString() };
}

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
  for (const uploads of [linkedUploads(base), folder(base, 'video')]) {
    if (!fs.existsSync(uploads)) continue;
    for (const name of fs.readdirSync(uploads)) {
      if (name.startsWith('.stage-') && uuid.test(name.slice(7))) {
        fs.rmSync(path.join(uploads, name), { recursive: true, force: true });
      }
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
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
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
function listModels(trashed = false) {
  const ids = fs.existsSync(modelsDir) ? fs.readdirSync(modelsDir).filter(id =>
    uuid.test(id) && fs.existsSync(specFile(path.join(modelsDir,id)))) : [];
  return ['default', ...ids].flatMap(id => {
    const { base, profile } = modelRecord(id);
    if (!!profile.trashedAt !== trashed) return [];
    if (trashed) return { id, name: profile.name, count: profile.trashedCount, trashedAt: profile.trashedAt };
    const items = readItems(base);
    const portrait = items.find(i=>i.kind === 'photo' && i.file);
    return { id, name: profile.name, socials: profile.socials, count: items.length, portrait: portrait?.id || '', updated: portrait?.updated || '' };
  });
}
function changeTrash(data, restore) {
  const { id, name, confirm } = data;
  if (confirm !== true || !id || typeof name !== 'string') fail(400, 'Подтвердите действие с моделью.');
  const { base, profile } = modelRecord(id);
  if (profile.name !== name || !!profile.trashedAt !== restore) fail(409, 'Данные модели изменились. Проверьте список моделей.');
  if (restore) {
    if (data.trashedAt !== profile.trashedAt) fail(409, 'Проверьте дату удаления модели.');
    delete profile.trashedAt;
    delete profile.trashedCount;
  } else {
    const count = readItems(base).length;
    if (data.count !== count) fail(409, 'Количество материалов изменилось. Откройте подтверждение заново.');
    profile.trashedAt = new Date().toISOString();
    profile.trashedCount = count;
  }
  write(specFile(base), profile);
  notifyArchiveChanged();
  return { id, name, trashedAt: profile.trashedAt || null };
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

const archiveEvent = () => `data: ${archiveInstance}:${archiveRevision}\n\n`;
function sendEvent(client, message) {
  try {
    if (!auth.hasSession(client.req)) return client.res.end();
    if (client.res.write(message)) return;
  } catch { /* The other subscribers can still receive the event. */ }
  client.res.destroy();
}
function notifyArchiveChanged() {
  archiveRevision++;
  const message = archiveEvent();
  for (const client of eventClients) sendEvent(client, message);
}
function subscribe(req, res) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-store, no-transform',
    'X-Accel-Buffering': 'no'
  });
  const client = { req, res };
  eventClients.add(client);
  res.once('close', () => eventClients.delete(client));
  sendEvent(client, archiveEvent());
}
setInterval(() => {
  for (const client of eventClients) sendEvent(client, ': keepalive\n\n');
}, 15000).unref();

async function isMp4(file, bytes) {
  const buffer = Buffer.alloc(64 * 1024);
  let offset = 0;
  let bufferStart = 0, bufferEnd = 0;
  let fileType = false, movie = false, media = false;
  while (offset + 8 <= bytes) {
    if (offset + 24 > bufferEnd) {
      const { bytesRead } = await file.read(buffer, 0, buffer.length, offset);
      bufferStart = offset;
      bufferEnd = offset + bytesRead;
    }
    if (offset + 8 > bufferEnd) return false;
    const position = offset - bufferStart;
    let size = buffer.readUInt32BE(position);
    const headerSize = size === 1 ? 16 : 8;
    if (headerSize === 16) {
      if (offset + 16 > bufferEnd) return false;
      size = Number(buffer.readBigUInt64BE(position + 8));
    } else if (size === 0) {
      size = bytes - offset;
    }
    if (size < headerSize || offset + size > bytes) return false;
    const type = buffer.toString('latin1', position + 4, position + 8);
    if (type === 'ftyp') {
      const brand = buffer.toString('latin1', position + headerSize, position + headerSize + 4);
      if (size < headerSize + 8 || size % 4 !== 0 || !/^[\x20-\x7e]{4}$/.test(brand) ||
          /^(qt  |avif|avis|heic|heix|mif1|msf1)$/.test(brand)) return false;
      fileType = true;
    }
    if (type === 'moov' && size > headerSize) movie = true;
    if (type === 'mdat' && size > headerSize) media = true;
    if (fileType && movie && media) return true;
    offset += size;
  }
  return false;
}

async function receiveVideo(req, filename) {
  if (Number(req.headers['content-length']) > videoLimit) fail(413, 'Максимальный размер видео — 64 МиБ.');
  const file = await fs.promises.open(filename, 'wx+', 0o600);
  try {
    let bytes = 0;
    for await (const chunk of req.iterator({ destroyOnReturn: false })) {
      bytes += chunk.length;
      if (bytes > videoLimit) fail(413, 'Максимальный размер видео — 64 МиБ.');
      await file.writeFile(chunk);
    }
    if (!await isMp4(file, bytes)) fail(400, 'Файл не соответствует формату MP4.');
  } finally {
    await file.close();
  }
}

async function saveVideo(req, base, titleParam, itemId) {
  const entry = itemId === null ? undefined : readEntries(base).find(({ item }) => item.id === itemId && item.kind === 'video');
  if (itemId !== null && !entry) fail(404, 'Видео не найдено.');
  const existing = entry?.item;
  const title = titleParam === null && existing ? existing.title : str(titleParam ?? '', 160);
  if (!title) fail(400, 'Добавьте название.');
  const dir = folder(base, 'video');
  const stage = path.join(dir, '.stage-' + randomUUID());
  const name = randomUUID() + '.mp4';
  fs.mkdirSync(stage);
  try {
    const uploaded = path.join(stage, name);
    await receiveVideo(req, uploaded);
    const item = {
      ...(existing ?? { kind: 'video', id: randomUUID(), body: '', url: '', links: [] }),
      title, file: name, updated: new Date().toISOString()
    };
    if (!entry) {
      write(path.join(stage, 'item.json'), item);
      fs.renameSync(stage, path.join(dir, item.id));
      return item;
    }
    const replacement = path.join(entry.dir, name);
    fs.renameSync(uploaded, replacement);
    try { write(path.join(entry.dir, 'item.json'), item); }
    catch (error) {
      fs.rmSync(replacement, { force: true });
      throw error;
    }
    if (existing.file?.endsWith('.mp4') && uuid.test(existing.file.slice(0, -4))) {
      await fs.promises.rm(path.join(entry.dir, existing.file), { force: true }).catch(console.warn);
    }
    return item;
  } finally {
    await fs.promises.rm(stage, { recursive: true, force: true }).catch(console.warn);
  }
}

function videoRange(header, size) {
  if (!/^bytes=/i.test(header ?? '') || header.includes(',')) return undefined;
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header);
  if (!match || (!match[1] && !match[2]) || size === 0) return null;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  return start <= end ? { start, end } : null;
}

function streamVideo(req, res, file) {
  let fd = fs.openSync(file, 'r');
  try {
    const info = fs.fstatSync(fd);
    const size = info.size;
    const etag = '"' + info.ino.toString(16) + '-' + size.toString(16) + '-' + info.mtimeMs.toString(16) + '"';
    const range = req.method === 'GET' && (!req.headers['if-range'] || req.headers['if-range'] === etag)
      ? videoRange(req.headers.range, size) : undefined;
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('ETag', etag);
    if (range === null) {
      res.writeHead(416, { 'Content-Range': `bytes */${size}`, 'Content-Length': 0 });
      return res.end();
    }
    if (range) res.setHeader('Content-Range', `bytes ${range.start}-${range.end}/${size}`);
    res.writeHead(range ? 206 : 200, {
      'Content-Type': mime['.mp4'],
      'Content-Length': range ? range.end - range.start + 1 : size
    });
    if (req.method === 'HEAD') return res.end();
    const stream = fs.createReadStream(file, { fd, ...range });
    fd = undefined; // The stream owns the open file descriptor.
    stream.on('error', () => res.destroy());
    res.once('close', () => stream.destroy());
    return stream.pipe(res);
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

const server = http.createServer({ requestTimeout: 120000 }, async (req, res) => {
  function reply(status, value) { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(value)); }
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  let holdsUploadSlot = false;
  let writesArchive = false;
  try {
    const host = req.headers.host;
    const validHost = publicUrl ? host === publicUrl.host : /^(?:localhost|127\.0\.0\.1)(?::[0-9]{1,5})?$/i.test(host || '');
    if (!validHost) fail(403, 'Недопустимый адрес сайта.');
    const origin = publicUrl?.origin || 'http://' + host;
    const url = new URL(req.url, origin);
    const route = url.pathname;
    const modelId = url.searchParams.get('model') ?? 'default';
    const archiveRoute = route.startsWith('/image/') || (route.startsWith('/api/') && !route.startsWith('/api/auth/'));
    const sessionLogin = archiveRoute && auth.sessionLogin(req);
    if (archiveRoute && !sessionLogin) fail(401, 'Войдите в архив.');
    if (route === '/api/update') {
      if ((req.headers.origin && req.headers.origin !== origin) || url.search) fail(403, 'Запрос отклонён.');
      if (req.method === 'GET') {
        return reply(200, { allowed: true, currentVersion, automatic: updater?.info, ...readUpdateState() });
      }
      if (req.method !== 'POST') {
        res.setHeader('Allow', 'GET, POST');
        fail(405, 'Метод запроса не поддерживается.');
      }
      if (req.headers.origin !== origin || req.headers['content-type']?.split(';')[0] !== 'application/json') {
        fail(403, 'Запрос отклонён.');
      }
      const data = await json(req, 256);
      if (data?.confirm !== true || Object.keys(data).length !== 1) fail(400, 'Подтвердите обновление архива.');
      if (!auth.hasSession(req)) fail(401, 'Войдите в архив.');
      return reply(202, { allowed: true, available: true, currentVersion, status: queueUpdate() });
    }
    if (req.method === 'GET' || (req.method === 'HEAD' && route.startsWith('/image/'))) {
      if (route === '/api/events') {
        if (req.headers.origin && req.headers.origin !== origin) fail(403, 'Запрос отклонён.');
        return subscribe(req, res);
      }
      if (route === '/api/models') return reply(200, listModels());
      if (route === '/api/tasks') return reply(200, auth.tasks.list(sessionLogin));
      if (route === '/api/guideline') {
        modelDirectory(modelId);
        return reply(200, auth.guideline.view(modelId));
      }
      if (route === '/api/models/trash') return reply(200, listModels(true));
      if (route === '/api/vault') {
        const base = modelDirectory(modelId);
        return reply(200, {
          model: JSON.parse(fs.readFileSync(specFile(base))),
          items: readItems(base),
          favorites: auth.favorites(sessionLogin, modelId)
        });
      }
      let file;
      if (['/', '/style.css', '/app.js', '/social.js', '/guideline.js', '/markdown-it.js', '/markdown-it-LICENSE.txt', '/inter.woff2', '/Inter-LICENSE.txt'].includes(route)) file = path.join(root, 'public', route === '/' ? 'index.html' : route.slice(1));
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
      const ext = path.extname(file).toLowerCase();
      if (ext === '.mp4') return streamVideo(req, res, file);
      res.writeHead(200, { 'Content-Type': mime[ext] });
      if (req.method === 'HEAD') return res.end();
      return fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
    }
    const videoRoute = route === '/api/videos';
    const metaAction = /^\/api\/metadata\/(info|preview|apply|restore)$/.exec(route)?.[1];
    const contentType = req.headers['content-type']?.split(';')[0];
    if (req.method !== 'POST' || (req.headers.origin && req.headers.origin !== origin) ||
        (!videoRoute && contentType !== (metaAction==='preview'?'application/octet-stream':'application/json'))) fail(403, 'Запрос отклонён.');
    if (videoRoute && contentType !== 'video/mp4') fail(415, 'Выберите файл MP4.');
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
    const trashRoute = route === '/api/models/trash' || route === '/api/models/restore';
    if (!itemRoute && !videoRoute && !trashRoute && !metaAction && route !== '/api/model' && route !== '/api/models' && route !== '/api/favorites' && route !== '/api/tasks' && route !== '/api/guideline') fail(404, 'Материал не найден.');
    if (updateBusy(readUpdateState().status)) {
      res.setHeader('Retry-After', '5');
      fail(503, 'Архив обновляется. Повторите сохранение через несколько секунд.');
    }
    if (itemRoute || videoRoute || metaAction) {
      if (uploadInProgress) {
        res.setHeader('Retry-After', '5');
        fail(503, 'Архив обрабатывает другую загрузку. Попробуйте ещё раз через несколько секунд.');
      }
      uploadInProgress = holdsUploadSlot = true;
    }
    archiveWritesInProgress++;
    writesArchive = true;
    if (route === '/api/guideline') {
      const data = await json(req, 1024 * 1024);
      if (!auth.hasSession(req)) fail(401, 'Войдите в архив.');
      modelDirectory(modelId);
      const result = auth.guideline.save(modelId, data);
      notifyArchiveChanged();
      return reply(200, result);
    }
    if (route === '/api/tasks') {
      const data = await json(req, 64 * 1024);
      if (!auth.hasSession(req)) fail(401, 'Войдите в архив.');
      const result = auth.tasks.save(sessionLogin, data);
      notifyArchiveChanged();
      return reply(data.action==='create'?201:200, result);
    }
    if (metaAction) {
      const base = modelDirectory(modelId);
      const entry = readEntries(base).find(({item})=>item.id===url.searchParams.get('item'));
      const data = metaAction==='preview' ? null : await json(req, 4096);
      const result = await metadata({
        req, action:metaAction, entry, name:url.searchParams.get('file'), login:sessionLogin, data,
        checkSession() { if (!auth.hasSession(req)) fail(401, 'Войдите в архив.'); }
      });
      if (result.ok) {
        entry.item.updated = new Date().toISOString();
        write(path.join(entry.dir,'item.json'),entry.item);
        notifyArchiveChanged();
      }
      return reply(200,result);
    }
    if (trashRoute) {
      const data = await json(req, 4096);
      if (!auth.hasSession(req)) fail(401, 'Войдите в архив.');
      if (archiveWritesInProgress > 1) fail(409, 'Идёт сохранение. Попробуйте ещё раз через несколько секунд.');
      return reply(200, changeTrash(data ?? {}, route === '/api/models/restore'));
    }
    if (route === '/api/favorites') {
      const { id, enabled } = await json(req, 1024) ?? {};
      const login = auth.sessionLogin(req);
      if (!login) fail(401, 'Войдите в архив.');
      if (typeof id !== 'string' || typeof enabled !== 'boolean') fail(400, 'Проверьте данные запроса.');
      if (!readItems(modelDirectory(modelId)).some(item => item.id === id)) fail(404, 'Материал не найден.');
      if (auth.setFavorite(login, modelId, id, enabled)) notifyArchiveChanged();
      return reply(200, { id, enabled });
    }
    if (videoRoute) {
      const itemId = url.searchParams.get('item');
      const item = await saveVideo(req, modelDirectory(modelId), url.searchParams.get('title'), itemId);
      notifyArchiveChanged();
      return reply(itemId === null ? 201 : 200, item);
    }
    const data = await json(req, itemRoute ? undefined : 512 * 1024);
    if (!data || typeof data !== 'object' || Array.isArray(data)) fail(400, 'Проверьте данные запроса.');
    if (route === '/api/model' || route === '/api/models') {
      const name = str(data.name, 160), body = str(data.body ?? '', 100000);
      if (!name) fail(400, 'Добавьте имя модели.');
      const base = route === '/api/model' ? modelDirectory(modelId) : null;
      let socials;
      try {
        socials = data.socials === undefined && base
          ? JSON.parse(fs.readFileSync(specFile(base))).socials ?? {}
          : normalizeSocials(data.socials === undefined ? {} : data.socials);
      } catch (error) { fail(400, error.message); }
      if (route === '/api/models') {
        const id = randomUUID();
        const base = path.join(modelsDir, id);
        initializeFolders(base);
        write(specFile(base), { name, body, socials });
        notifyArchiveChanged();
        return reply(201, { id, name, body, socials });
      }
      write(specFile(base), { name, body, socials });
      notifyArchiveChanged();
      return reply(200, { name, body, socials });
    }
    const base = modelDirectory(modelId);
    const entries = readEntries(base);
    const existing = entries.find(entry => route === '/api/items/' + entry.item.id);
    if (!existing && route !== '/api/items') fail(404, 'Материал не найден.');
    const item = save(base, data, existing, entries.map(entry => entry.item));
    notifyArchiveChanged();
    reply(existing ? 200 : 201, item);
  } catch (error) {
    if (!req.complete) {
      res.setHeader('Connection', 'close');
      req.resume();
    }
    if (!res.headersSent) reply(error.status || 500, { error: error.status ? error.message : 'Не удалось прочитать или сохранить архив.' });
    else res.destroy();
  }
  finally {
    if (holdsUploadSlot) uploadInProgress = false;
    if (writesArchive) archiveWritesInProgress--;
  }
});
server.listen(port, '127.0.0.1', () => {
  console.log('Muse Archive — http://127.0.0.1:' + server.address().port);
  if (updater) server.once('close', updater.start());
});

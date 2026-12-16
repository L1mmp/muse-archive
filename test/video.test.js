import { python, serverArgs } from '../test/python.js';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));

async function startArchive(env) {
  const child = spawn(python, serverArgs, { cwd: root, env });
  const closed = once(child, 'close');
  let errors = '';
  child.stderr.setEncoding('utf8').on('data', chunk => { errors += chunk; });
  const lines = createInterface({ input: child.stdout });
  try {
    for await (const line of lines) {
      const base = line.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
      if (base) return { base, async stop() { child.kill(); await closed; } };
    }
  } finally {
    lines.close();
  }
  await closed;
  assert.fail('Archive server could not start\n' + errors);
}

function post(base, route, body, cookie, extraHeaders) {
  return fetch(base + route, {
    method: 'POST',
    headers: {
      'Content-Type': Buffer.isBuffer(body) ? 'video/mp4' : 'application/json',
      ...(cookie && { Cookie: cookie }),
      ...extraHeaders
    },
    body: Buffer.isBuffer(body) ? body : JSON.stringify(body)
  });
}

async function login(base, name) {
  const result = await post(base, '/api/auth/login', { login: name, password: name + '-password' });
  assert.equal(result.status, 200);
  return result.headers.get('set-cookie').split(';')[0];
}

async function watchArchive(base, cookie) {
  const controller = new AbortController();
  const response = await fetch(base + '/api/events', { headers: { Cookie: cookie }, signal: controller.signal });
  assert.equal(response.status, 200);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffered = '';
  return {
    close: () => controller.abort(),
    async next() {
      while (true) {
        const separator = buffered.indexOf('\n\n');
        if (separator !== -1) {
          const event = buffered.slice(0, separator);
          buffered = buffered.slice(separator + 2);
          if (event.startsWith('data: ')) return event.slice(6);
        } else {
          const { done, value } = await reader.read();
          assert.equal(done, false, 'Event stream closed');
          buffered += decoder.decode(value, { stream: true });
        }
      }
    }
  };
}

function mp4Fixture(content) {
  function box(type, body) {
    const header = Buffer.alloc(8);
    header.writeUInt32BE(header.length + body.length);
    header.write(type, 4);
    return Buffer.concat([header, body]);
  }
  const fileType = box('ftyp', Buffer.from('isom\0\0\0\0mp41'));
  const metadata = box('moov', box('free', Buffer.alloc(0)));
  return Buffer.concat([fileType, metadata, box('mdat', Buffer.from(content))]);
}

function oversizeStatus(base, route, cookie) {
  return new Promise((resolve, reject) => {
    const upload = request(base + route, {
      method: 'POST',
      headers: { 'Content-Type': 'video/mp4', 'Content-Length': 64 * 1024 * 1024 + 1, Cookie: cookie }
    }, response => {
      response.resume();
      response.once('end', () => {
        resolve(response.statusCode);
        upload.destroy();
      });
    });
    upload.on('error', reject);
    upload.flushHeaders();
  });
}

test('authenticated MP4 upload, live changes and streaming survive an archive restart', { timeout: 30000 }, async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'muse-video-test-'));
  const env = {
    ...process.env,
    PORT: '0',
    MUSE_PUBLIC_ORIGIN: '',
    MODEL_VAULT_DIR: path.join(directory, 'vault'),
    MUSE_DB_PATH: path.join(directory, 'accounts.sqlite'),
    MUSE_LOGIN_1: 'first', MUSE_PASSWORD_1: 'first-password',
    MUSE_LOGIN_2: 'second', MUSE_PASSWORD_2: 'second-password'
  };
  let archive, events;
  t.after(async () => {
    events?.close();
    await archive?.stop();
    await rm(directory, { recursive: true, force: true });
  });
  execFileSync(python, [...serverArgs, '--init-accounts'], { cwd: root, env, stdio: 'pipe' });
  archive = await startArchive(env);
  let { base } = archive;
  const first = await login(base, 'first');
  const second = await login(base, 'second');
  assert.equal((await fetch(base + '/api/events')).status, 401);
  assert.equal((await fetch(base + '/api/events', { headers: { Cookie: second, Origin: 'https://other.invalid' } })).status, 403);
  events = await watchArchive(base, second);
  const initial = await events.next();
  const modelResponse = await post(base, '/api/models', { name: 'Model', body: 'Original profile', socials: {instagram:'@muse'} }, first);
  assert.equal(modelResponse.status, 201);
  const { id } = await modelResponse.json();
  const model = '?model=' + id;
  const instance = initial.split(':')[0];
  assert.equal(await events.next(), instance + ':1');
  assert.equal((await post(base, '/api/model' + model, { name: 'Model', body: 'Updated profile' }, first)).status, 200);
  assert.equal(await events.next(), instance + ':2');

  const catalog = await (await fetch(base + '/api/models', {headers:{Cookie:second}})).json();
  assert.equal(catalog.find(m=>m.id===id).socials.instagram,'https://instagram.com/muse');
  assert.equal((await post(base, '/api/model'+model, {name:'Model', socials:{x:'https://example.com/name'}}, first)).status,400);

  const linked = { kind: 'video', title: 'Linked video', body: 'Saved description', url: 'https://example.com/previous.mp4', links: [] };
  const linkedResponse = await post(base, '/api/items' + model, linked, first);
  assert.equal(linkedResponse.status, 201);
  const linkedItem = await linkedResponse.json();
  assert.equal(await events.next(), instance + ':3');

  const upload = '/api/videos' + model + '&title=Direct+MP4';
  const bytes = mp4Fixture('some video bytes');
  assert.equal((await post(base, upload, bytes)).status, 401);
  assert.equal((await post(base, upload, bytes, first, { Origin: 'https://other.invalid' })).status, 403);
  assert.equal((await post(base, upload, bytes, first, { 'Content-Type': 'image/png' })).status, 415);
  assert.equal(await oversizeStatus(base, upload, first), 413);
  assert.equal((await post(base, upload, Buffer.from('This is not a video.'), first)).status, 400);
  const uploaded = await post(base, upload, bytes, first);
  assert.equal(uploaded.status, 201);
  const created = await uploaded.json();
  assert.equal(created.kind, 'video');
  assert.equal(created.title, 'Direct MP4');
  assert.match(created.file, /^[\da-f-]+\.mp4$/);
  assert.equal(await events.next(), instance + ':4');
  const media = '/image/' + created.id;
  assert.equal((await fetch(base + media + model)).status, 401);
  assert.equal((await fetch(base + media + '/../../accounts.sqlite' + model, { headers: { Cookie: first } })).status, 404);
  const head = await fetch(base + media + model, { method: 'HEAD', headers: { Cookie: second } });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get('content-type'), 'video/mp4');
  assert.equal(head.headers.get('content-length'), String(bytes.length));
  assert.equal(head.headers.get('accept-ranges'), 'bytes');

  for (const [range, start, end] of [['bytes=0-7', 0, 7], ['bytes=10-', 10, bytes.length - 1], ['bytes=-8', bytes.length - 8, bytes.length - 1]]) {
    const response = await fetch(base + media + '/' + created.file + model, { headers: { Cookie: second, Range: range } });
    assert.equal(response.status, 206);
    assert.equal(response.headers.get('content-range'), `bytes ${start}-${end}/${bytes.length}`);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes.subarray(start, end + 1));
  }
  const unsatisfied = await fetch(base + media + model, { headers: { Cookie: second, Range: 'bytes=1000-' } });
  assert.equal(unsatisfied.status, 416);
  assert.equal(unsatisfied.headers.get('content-range'), `bytes */${bytes.length}`);

  const linkedUpload = '/api/videos' + model + '&item=' + linkedItem.id;
  const attached = await post(base, linkedUpload, bytes, first);
  assert.equal(attached.status, 200);
  const attachedItem = await attached.json();
  assert.deepEqual({ ...attachedItem, file: linkedItem.file, updated: linkedItem.updated }, linkedItem);
  assert.equal(await events.next(), instance + ':5');
  assert.equal((await post(base, linkedUpload, Buffer.from('Broken replacement'), first)).status, 400);
  const existingMedia = '/image/' + linkedItem.id;
  const original = await fetch(base + existingMedia + model, { headers: { Cookie: second } });
  assert.deepEqual(Buffer.from(await original.arrayBuffer()), bytes);

  const replacement = mp4Fixture('replaced video bytes');
  const replaced = await post(base, linkedUpload, replacement, first);
  assert.equal(replaced.status, 200);
  const replacedItem = await replaced.json();
  assert.notEqual(replacedItem.file, attachedItem.file);
  assert.deepEqual({ ...replacedItem, file: linkedItem.file, updated: linkedItem.updated }, linkedItem);
  assert.equal(await events.next(), instance + ':6');
  assert.equal((await fetch(base + existingMedia + '/' + attachedItem.file + model, { headers: { Cookie: second } })).status, 404);
  const changedRange = await fetch(base + existingMedia + model, {
    headers: { Cookie: first, Range: 'bytes=0-7', 'If-Range': original.headers.get('etag') }
  });
  assert.equal(changedRange.status, 200);
  assert.deepEqual(Buffer.from(await changedRange.arrayBuffer()), replacement);
  const linkOnly = await post(base, '/api/items' + model, { ...linked, title: 'Link only' }, first);
  assert.equal(linkOnly.status, 201);
  const linkOnlyItem = await linkOnly.json();
  assert.equal(await events.next(), instance + ':7');

  const favorite = { id: linkedItem.id, enabled: true };
  const endpoint = '/api/favorites' + model;
  assert.equal((await post(base, endpoint, favorite)).status, 401);
  assert.equal((await post(base, '/api/favorites', favorite, first)).status, 404);
  assert.equal((await post(base, endpoint, { ...favorite, enabled: 'yes' }, first)).status, 400);
  assert.equal((await post(base, endpoint, favorite, first)).status, 200);
  assert.equal(await events.next(), instance + ':8');
  assert.equal((await post(base, endpoint, favorite, first)).status, 200);
  const otherVault = await fetch(base + '/api/vault' + model, { headers: { Cookie: second } });
  assert.deepEqual((await otherVault.json()).favorites, []);

  const videoDir = path.join(env.MODEL_VAULT_DIR, 'models', id, 'videos');
  assert.deepEqual((await readdir(videoDir)).sort(), [created.id, linkedItem.id, linkOnlyItem.id].sort());
  assert.deepEqual((await readdir(path.join(videoDir, linkedItem.id))).sort(), [replacedItem.file, 'item.json'].sort());

  events.close();
  await archive.stop();
  archive = await startArchive(env);
  ({ base } = archive);
  assert.notEqual(await login(base, 'first'), first);
  events = await watchArchive(base, second);
  assert.notEqual((await events.next()).split(':')[0], instance);
  const checked = await fetch(base + '/api/vault' + model, { headers: { Cookie: first } });
  assert.equal(checked.status, 200);
  const vault = await checked.json();
  assert.deepEqual(vault.favorites, [linkedItem.id]);
  assert.equal((await post(base, endpoint, { ...favorite, enabled: false }, first)).status, 200);
  const refreshed = await fetch(base + '/api/vault' + model, { headers: { Cookie: first } });
  assert.deepEqual((await refreshed.json()).favorites, []);
  assert.equal(vault.model.body, 'Updated profile');
  assert.deepEqual(vault.items.find(item => item.id === linkedItem.id), replacedItem);
  assert.deepEqual(vault.items.find(item => item.id === linkOnlyItem.id), linkOnlyItem);
  const afterRestart = await fetch(base + existingMedia + model, { headers: { Cookie: second } });
  assert.equal(afterRestart.status, 200);
  assert.deepEqual(Buffer.from(await afterRestart.arrayBuffer()), replacement);
  const trash = '/api/models/trash';
  const get = async route => (await fetch(base + route, { headers: { Cookie: second } })).json();
  const target = { id, name: vault.model.name, count: vault.items.length, confirm: true };
  assert.equal((await post(base, trash, target)).status, 401);
  for (const invalid of [{name:'Other'}, {confirm:false}, {count:-1}]) {
    assert.ok(!(await post(base, trash, {...target,...invalid}, first)).ok);
  }
  assert.equal((await post(base, endpoint, favorite, first)).status, 200);
  assert.equal((await post(base, trash, target, first)).status, 200);
  assert.deepEqual((await get('/api/models')).map(m=>m.id), ['default']);
  const [removed] = await get(trash);
  assert.equal(removed.id, id);
  assert.equal((await fetch(base + existingMedia + model, { headers: { Cookie: second } })).status, 410);
  assert.equal((await post(base, '/api/model'+model, {name:'Unexpected'}, second)).status, 410);
  const starter = (await get('/api/models'))[0];
  assert.equal((await post(base, trash, {...starter,confirm:true}, second)).status, 200);
  events.close();
  await archive.stop();
  archive = await startArchive(env);
  ({base} = archive);
  assert.deepEqual(await get('/api/models'), []);
  assert.equal((await get(trash)).length, 2);
  assert.equal((await post(base, '/api/models/restore', {...removed,confirm:true}, second)).status, 200);
  const restored = await (await fetch(base + '/api/vault'+model, {headers:{Cookie:first}})).json();
  assert.deepEqual(restored, vault);
  assert.deepEqual(Buffer.from(await (await fetch(base+existingMedia+model,{headers:{Cookie:first}})).arrayBuffer()),replacement);
});

test('shared tasks enforce revisions and persist across restarts', async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'muse-tasks-'));
  const env = {
    ...process.env, PORT: '0', MUSE_PUBLIC_ORIGIN: '',
    MODEL_VAULT_DIR: path.join(directory, 'vault'),
    MUSE_DB_PATH: path.join(directory, 'accounts.sqlite'),
    MUSE_LOGIN_1: 'first', MUSE_PASSWORD_1: 'first-password',
    MUSE_LOGIN_2: 'second', MUSE_PASSWORD_2: 'second-password'
  };
  let archive;
  t.after(async () => {
    await archive?.stop();
    await rm(directory, { recursive: true, force: true });
  });
  execFileSync(python, [...serverArgs, '--init-accounts'], { cwd: root, env, stdio: 'pipe' });
  archive = await startArchive(env);
  const route = '/api/tasks';
  const save = (cookie, body) => post(archive.base, route, body, cookie);
  const list = async cookie => (await fetch(archive.base + route, { headers: { Cookie: cookie } })).json();
  assert.equal((await fetch(archive.base + route)).status, 401);
  const a = await login(archive.base, 'first');
  const b = await login(archive.base, 'second');
  const lesson = { action:'create', title:'Lesson', note:'Examples', due:'2027-02-28', time:'14:30' };
  assert.equal((await save(a,{ ...lesson, due:'2027-02-29' })).status,400);
  assert.equal((await save(a,lesson)).status,201);
  const [task] = await list(b);
  assert.equal(task.assignee,'partner');
  assert.equal((await list(a))[0].assignee,'me');
  assert.equal((await save(b,{ ...task, action:'toggle', done:true })).status,200);
  assert.equal((await save(a,{ ...task, action:'edit' })).status,409);
  await archive.stop();
  archive = await startArchive(env);
  const fresh = await login(archive.base, 'first');
  const [saved] = await list(fresh);
  assert.equal(saved.done,true);
  assert.equal(saved.note,lesson.note);
  const removal = { ...saved, action:'remove' };
  assert.equal((await save(fresh,removal)).status,400);
  assert.equal((await save(fresh,{ ...removal, confirm:true })).status,200);
  assert.deepEqual(await list(fresh),[]);
});

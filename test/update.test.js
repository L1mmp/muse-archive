import { python, serverArgs } from '../test/python.js';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const originalVersion = 'a'.repeat(40);
const deployedVersion = 'b'.repeat(40);

async function startArchive(directory, env) {
  const child = spawn(python, serverArgs, { cwd: directory, env });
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

function send(base, route, body, headers = {}) {
  return fetch(base + route, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body)
  });
}

async function login(base, name) {
  const response = await send(base, '/api/auth/login', { login: name, password: name + '-password' });
  assert.equal(response.status, 200);
  return response.headers.get('set-cookie').split(';')[0];
}

test('both archive accounts can queue a fixed update and monitor it across restarts', { timeout: 30000 }, async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'muse-update-test-'));
  const updateDir = path.join(directory, 'update');
  const inbox = path.join(updateDir, 'inbox');
  const marker = path.join(inbox, 'request');
  const statusFile = path.join(updateDir, 'status.json');
  const versionFile = path.join(directory, 'version');
  const env = {
    ...process.env,
    PORT: '0', MUSE_PUBLIC_ORIGIN: '', MUSE_UPDATE_DIR: updateDir, MUSE_AUTO_UPDATE: '0',
    MODEL_VAULT_DIR: path.join(directory, 'vault'),
    MUSE_DB_PATH: path.join(directory, 'accounts.sqlite'),
    MUSE_LOGIN_1: 'owner', MUSE_PASSWORD_1: 'owner-password',
    MUSE_LOGIN_2: 'collaborator', MUSE_PASSWORD_2: 'collaborator-password'
  };
  let archive, upload;
  t.after(async () => {
    upload?.destroy();
    await archive?.stop();
    await rm(directory, { recursive: true, force: true });
  });
  await mkdir(path.join(directory, 'public'), { recursive: true });
  await Promise.all(['server.py', 'model_table.py', 'generations.py', 'runpod.py', 'secret_store.py', 'admin.py', 'accounts.py', 'archive.py', 'common.py', 'board.py', 'feed.py', 'metadata.py', 'updates.py', 'Instagram-launch-checklist.md'].map(file => copyFile(path.join(root, file), path.join(directory, file))));
  await writeFile(versionFile, originalVersion + '\n');
  execFileSync(python, [...serverArgs, '--init-accounts'], { cwd: root, env, stdio: 'pipe' });
  archive = await startArchive(directory, env);
  const owner = await login(archive.base, 'owner');
  const collaborator = await login(archive.base, 'collaborator');
  const get = (cookie, headers = {}) => fetch(archive.base + '/api/update', { headers: { Cookie: cookie, ...headers } });
  const queue = (cookie, body = { confirm: true }, headers = {}, query = '') =>
    send(archive.base, '/api/update' + query, body, { Cookie: cookie, Origin: archive.base, ...headers });

  assert.equal((await fetch(archive.base + '/api/update')).status, 401);
  assert.equal((await send(archive.base, '/api/update', { confirm: true }, { Origin: archive.base })).status, 401);
  assert.equal((await queue(owner)).status, 503);
  await mkdir(inbox, { recursive: true });
  for (const cookie of [owner, collaborator]) {
    assert.deepEqual(await (await get(cookie)).json(), {
      allowed: true, available: true, currentVersion: originalVersion, status: { state: 'idle' }
    });
  }
  assert.equal((await get(owner, { Origin: 'https://other.invalid' })).status, 403);
  assert.equal((await queue(owner, undefined, { Origin: 'https://other.invalid' })).status, 403);
  assert.equal((await send(archive.base, '/api/update', { confirm: true }, { Cookie: owner })).status, 403);
  assert.equal((await queue(owner, undefined, { 'Content-Type': 'text/plain' })).status, 403);
  assert.equal((await queue(owner, undefined, {}, '?ref=other')).status, 403);
  assert.equal((await queue(owner, [true])).status, 400);
  assert.equal((await queue(owner, { confirm: false })).status, 400);
  assert.equal((await queue(owner, { confirm: true, ref: 'other' })).status, 400);
  assert.equal((await queue(owner, { confirm: true, ref: 'a'.repeat(256) })).status, 413);
  assert.deepEqual(await readdir(inbox), []);

  upload = request(archive.base + '/api/videos?title=Active', {
    method: 'POST', headers: { Cookie: collaborator, 'Content-Type': 'video/mp4', 'Content-Length': 2 }
  });
  const uploadResponse = once(upload, 'response');
  upload.write('a');
  const videos = path.join(env.MODEL_VAULT_DIR, 'videos');
  const deadline = Date.now() + 5000;
  while (!(await readdir(videos)).some(name => name.startsWith('.stage-'))) {
    assert.ok(Date.now() < deadline, 'Active upload never started');
    await delay(20);
  }
  assert.equal((await queue(owner)).status, 409);
  assert.deepEqual(await readdir(inbox), []);
  upload.end('b');
  const [invalidUpload] = await uploadResponse;
  invalidUpload.resume();
  assert.equal(invalidUpload.statusCode, 400);

  const accounts = [owner, collaborator];
  const responses = await Promise.all(accounts.map(cookie => queue(cookie)));
  assert.deepEqual(responses.map(response => response.status).sort(), [202, 409]);
  assert.equal((await responses.find(response => response.status === 202).json()).status.state, 'queued');
  const blockedAccount = accounts[responses.findIndex(response => response.status === 409)];
  assert.equal((await readFile(marker)).length, 0);
  assert.equal((await (await get(owner)).json()).status.state, 'queued');
  assert.equal((await send(archive.base, '/api/model', { name: 'Blocked' }, { Cookie: collaborator })).status, 503);

  const updatedAt = new Date().toISOString();
  await writeFile(statusFile, JSON.stringify({ state: 'running', commit: deployedVersion, updatedAt, secret: 'private' }));
  assert.deepEqual((await (await get(owner)).json()).status, { state: 'running', version: deployedVersion, updatedAt });
  await writeFile(versionFile, deployedVersion + '\n');
  assert.equal((await (await get(owner)).json()).currentVersion, originalVersion);
  await archive.stop();
  archive = await startArchive(directory, env);
  assert.equal((await queue(owner)).status, 409);
  assert.equal((await (await get(owner)).json()).currentVersion, deployedVersion);

  await writeFile(statusFile, JSON.stringify({ state: 'succeeded', result: 'already-current', commit: deployedVersion, updatedAt }));
  await rm(marker);
  assert.deepEqual((await (await get(owner)).json()).status, {
    state: 'succeeded', version: deployedVersion, result: 'already-current', updatedAt
  });
  assert.equal((await queue(blockedAccount)).status, 202);
  assert.equal((await (await get(owner)).json()).status.state, 'queued');
  await writeFile(statusFile, JSON.stringify({ state: 'failed', commit: null, updatedAt }));
  await rm(marker);
  assert.deepEqual((await (await get(owner)).json()).status, { state: 'failed', updatedAt });
  await writeFile(statusFile, JSON.stringify({
    state: 'failed', commit: deployedVersion, updatedAt, step: 'check', reason: 'permission',
    exitCode: 1, location: 'ubuntu.sh 155', rollback: 'restored', stderr: 'private', invocation: 'c'.repeat(32)
  }));
  const failure = (await (await get(owner)).json()).status;
  assert.equal(failure.version, deployedVersion);
  assert.match(failure.error, /server\.py --check/);
  assert.match(failure.error, /Отказано в доступе/);
  assert.match(failure.error, /ubuntu\.sh, строка 155/);
  assert.match(failure.error, /Код выхода 1/);
  assert.match(failure.error, /journalctl _SYSTEMD_INVOCATION_ID=c{32}/);
  assert.match(failure.error, /Предыдущая версия восстановлена/);
  assert.doesNotMatch(JSON.stringify(failure), /private/);
  await writeFile(statusFile, JSON.stringify({
    state: 'failed', updatedAt, step: 'pip', reason: 'python-headers', stderr: 'private'
  }));
  const pipFailure = (await (await get(owner)).json()).status;
  assert.match(pipFailure.error, /requirements\.txt.*\n.*Python\.h.*python3-dev/);
  assert.doesNotMatch(JSON.stringify(pipFailure), /private/);
  await writeFile(statusFile, JSON.stringify({
    state: 'failed', updatedAt, step: ['check'], reason: 'private', exitCode: true, location: 'private', invocation: 'private'
  }));
  assert.deepEqual((await (await get(owner)).json()).status, { state: 'failed', updatedAt });

  const staleDate = new Date(Date.now() - 23 * 60 * 1000);
  const saveModel = () => send(archive.base, '/api/model', { name: 'Saved' }, { Cookie: collaborator });
  await writeFile(marker, '');
  await utimes(marker, staleDate, staleDate);
  assert.equal((await (await get(owner)).json()).status.state, 'failed');
  assert.equal((await saveModel()).status, 200);
  assert.equal((await queue(owner)).status, 503);
  assert.deepEqual(await readdir(inbox), ['request']);
  await writeFile(statusFile, JSON.stringify({ state: 'running', updatedAt: staleDate.toISOString() }));
  assert.equal((await (await get(owner)).json()).status.state, 'failed');
  assert.equal((await saveModel()).status, 200);
  await rm(marker);
  assert.equal((await (await get(owner)).json()).status.state, 'failed');
  assert.equal((await saveModel()).status, 200);
  await writeFile(statusFile, JSON.stringify({ state: 'failed', commit: null, updatedAt }));

  assert.equal((await send(archive.base, '/api/auth/logout', {}, { Cookie: owner })).status, 200);
  assert.equal((await get(owner)).status, 401);
  assert.equal((await queue(owner)).status, 401);
  assert.equal((await queue(collaborator)).status, 202);
});

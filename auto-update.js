import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);
const intervalSeconds = 30;

async function githubMain() {
  const { stdout } = await run('git', [
    '-c', 'http.followRedirects=false', 'ls-remote', '--exit-code', '--refs',
    'https://github.com/L1mmp/muse-archive.git', 'refs/heads/main'
  ], {
    timeout: 15000, maxBuffer: 4096, windowsHide: true,
    env: { PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_TERMINAL_PROMPT: '0' }
  });
  return stdout;
}

// The unprivileged server can only request a check. The installer resolves main independently.
export function autoUpdater({ currentVersion, readState, busy, enqueue, lookup = githubMain }) {
  const info = { intervalSeconds, checkedAt: null, latest: null, state: 'waiting' };
  let checking = false;
  async function check() {
    if (checking) return;
    const before = readState();
    if (!before.available || busy(before.status)) return;
    checking = true;
    try {
      const match = /^([0-9a-f]{40})\trefs\/heads\/main$/.exec((await lookup()).trim());
      if (!match) throw new Error('Invalid main revision');
      info.latest = match[1];
      info.checkedAt = new Date().toISOString();
      const {available, status} = readState();
      if (info.latest === currentVersion) info.state = 'current';
      else if (!available || busy(status)) info.state = 'deferred';
      else if (status.state === 'failed' && status.version === info.latest) info.state = 'paused';
      else {
        try {
          enqueue();
          info.state = 'requested';
        } catch (error) {
          if (error.status !== 409 && error.status !== 503) throw error;
          info.state = 'deferred';
        }
      }
    } catch {
      if (info.state !== 'unreachable') console.warn('Muse Archive: could not check GitHub main. Will retry.');
      info.state = 'unreachable';
    } finally { checking = false; }
  }
  return {
    info, check,
    start() {
      const timer = setInterval(check, intervalSeconds * 1000);
      timer.unref();
      return () => clearInterval(timer);
    }
  };
}

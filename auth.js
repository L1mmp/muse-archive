import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createTasks } from './tasks.js';
import { createGuideline } from './guideline.js';

const sessionLifetime = 7 * 24 * 60 * 60;
const cookieName = 'muse_session';
const tokenHash = token => createHash('sha256').update(token).digest('hex');
const passwordHash = (password, salt) => scryptSync(password, salt, 64);

function openDatabase() {
  const file = resolve(process.env.MUSE_DB_PATH || '.muse-data/accounts.sqlite');
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS accounts (
      login TEXT PRIMARY KEY, salt TEXT NOT NULL, password_hash TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      login TEXT NOT NULL REFERENCES accounts(login),
      expires_at INTEGER NOT NULL
    ) STRICT;
  `);
  return db;
}

export function provisionAccounts(env) {
  const accounts = [1, 2].map(number => ({
    login: env['MUSE_LOGIN_' + number]?.trim(),
    password: env['MUSE_PASSWORD_' + number]
  }));
  if (accounts.some(({ login, password }) => !login || login.length > 128 ||
      !password || password.length > 1024) || accounts[0].login === accounts[1].login) {
    throw new Error('Задайте два разных логина и оба пароля в переменных MUSE_LOGIN_1/2 и MUSE_PASSWORD_1/2.');
  }
  const db = openDatabase();
  try {
    db.exec('BEGIN IMMEDIATE');
    const existing = db.prepare('SELECT login FROM accounts').all();
    if (existing.length && (existing.length !== 2 ||
        !accounts.every(account => existing.some(row => row.login === account.login)))) {
      throw new Error('В базе уже настроены другие аккаунты. Проверьте путь SQLite и логины.');
    }
    if (!existing.length) {
      const insert = db.prepare('INSERT INTO accounts VALUES (?, ?, ?)');
      for (const { login, password } of accounts) {
        const salt = randomBytes(16).toString('hex');
        insert.run(login, salt, passwordHash(password, salt).toString('hex'));
      }
    }
    db.exec('COMMIT');
  } finally {
    db.close();
  }
}

export function createAuth(secure) {
  const db = openDatabase();
  const findAccount = db.prepare('SELECT salt, password_hash FROM accounts WHERE login = ?');
  db.exec(`CREATE TABLE IF NOT EXISTS favorites (
    login TEXT NOT NULL REFERENCES accounts(login),
    model TEXT NOT NULL, item TEXT NOT NULL,
    PRIMARY KEY (login, model, item)
  ) STRICT`);
  const findSession = db.prepare('SELECT login FROM sessions WHERE token_hash = ? AND expires_at > ?');
  const listFavorites = db.prepare('SELECT item FROM favorites WHERE login = ? AND model = ?');
  const addFavorite = db.prepare('INSERT OR IGNORE INTO favorites VALUES (?, ?, ?)');
  const removeFavorite = db.prepare('DELETE FROM favorites WHERE login = ? AND model = ? AND item = ?');
  const insertSession = db.prepare('INSERT INTO sessions VALUES (?, ?, ?)');
  const deleteSession = db.prepare('DELETE FROM sessions WHERE token_hash = ?');
  const pruneSessions = db.prepare('DELETE FROM sessions WHERE expires_at <= ?');
  const dummySalt = randomBytes(16).toString('hex');
  const now = () => Math.floor(Date.now() / 1000);
  let failures = 0;
  let retryAt = 0;

  function requestToken(req) {
    const match = /(?:^|;\s*)muse_session=([\da-f]{64})(?=;|$)/.exec(req.headers.cookie || '');
    return match?.[1];
  }

  function cookie(token, maxAge) {
    return cookieName + '=' + token + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' + maxAge +
      (secure ? '; Secure' : '');
  }

  return {
    tasks: createTasks(db),
    guideline: createGuideline(db),
    sessionLogin(req) {
      const token = requestToken(req);
      return token && findSession.get(tokenHash(token), now())?.login;
    },
    hasSession(req) {
      return !!this.sessionLogin(req);
    },
    favorites(login, model) {
      return listFavorites.all(login, model).map(row => row.item);
    },
    setFavorite(login, model, item, enabled) {
      return (enabled ? addFavorite : removeFavorite).run(login, model, item).changes;
    },
    login(data) {
      const time = now();
      if (time >= retryAt) {
        failures = 0;
        retryAt = time + 60;
      }
      if (failures >= 10) return { status: 429, retryAfter: retryAt - time };
      const login = typeof data?.login === 'string' ? data.login.trim() : '';
      const password = typeof data?.password === 'string' ? data.password : '';
      const account = login.length <= 128 && findAccount.get(login);
      if (!password || password.length > 1024) {
        failures++;
        return { status: 401 };
      }
      const actual = passwordHash(password, account?.salt || dummySalt);
      const expected = account ? Buffer.from(account.password_hash, 'hex') : Buffer.alloc(64);
      if (!timingSafeEqual(actual, expected) || !account) {
        failures++;
        return { status: 401 };
      }
      pruneSessions.run(time);
      const token = randomBytes(32).toString('hex');
      insertSession.run(tokenHash(token), login, time + sessionLifetime);
      return { status: 200, cookie: cookie(token, sessionLifetime) };
    },
    logout(req) {
      const token = requestToken(req);
      if (token) deleteSession.run(tokenHash(token));
      return cookie('', 0);
    }
  };
}

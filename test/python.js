import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const windows = process.platform === 'win32';
const local = fileURLToPath(new URL(windows ? '../.venv/Scripts/python.exe' : '../.venv/bin/python',import.meta.url));
export const python = process.env.MUSE_PYTHON || (existsSync(local) ? local : windows ? 'python' : 'python3');
export const serverArgs = ['-B','-X','utf8','server.py'];

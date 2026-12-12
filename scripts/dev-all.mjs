// npm run dev:all: starts clearvault-backend (8787) and Vite (5173) together; Ctrl+C stops both.
// First run: creates clearvault-backend/.env from .env.example (MOCK_MODE=true, no ACRCloud keys needed)
// and installs the backend's dependencies.
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync } from 'node:fs';

const backend = new URL('../clearvault-backend/', import.meta.url);
const env = new URL('.env', backend);
if (!existsSync(env)) {
  copyFileSync(new URL('.env.example', backend), env);
  console.log('[dev:all] created clearvault-backend/.env from .env.example (MOCK_MODE=true)');
}
if (!existsSync(new URL('node_modules', backend))) {
  console.log('[dev:all] installing clearvault-backend dependencies…');
  if (spawnSync('npm install', { cwd: backend, shell: true, stdio: 'inherit' }).status !== 0) process.exit(1);
}

const children = [
  spawn('npm run dev', { cwd: backend, shell: true, stdio: 'inherit' }),
  spawn('npx vite', { shell: true, stdio: 'inherit' }),
];
// shell: true wraps each server in a shell; on Windows only taskkill /T reaches the node process inside it.
const stopAll = (code) => {
  for (const c of children) {
    if (c.exitCode !== null) continue;
    if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(c.pid), '/T', '/F'], { stdio: 'ignore' });
    else c.kill('SIGTERM');
  }
  process.exit(code ?? 0);
};
for (const c of children) c.on('exit', (code) => stopAll(code));
process.on('SIGINT', () => stopAll(0));
process.on('SIGTERM', () => stopAll(0));

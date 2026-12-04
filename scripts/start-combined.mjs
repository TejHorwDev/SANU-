import { spawn } from 'node:child_process';
import path from 'node:path';
import dotenv from 'dotenv';

dotenv.config({ path: path.resolve(process.cwd(), '.env'), quiet: true });

const publicPort = process.env.PORT?.trim() || '10000';
const botPort = process.env.BOT_INTERNAL_PORT?.trim() || '3000';
const rootDir = process.cwd();
const webDir = path.resolve(rootDir, 'web');
const nextBin = path.resolve(webDir, 'node_modules', 'next', 'dist', 'bin', 'next');

console.log(`[Launcher] Starting SANU Bot (internal port ${botPort}) + Dashboard (public port ${publicPort})...`);

const botChild = spawn(process.execPath, ['--max-old-space-size=224', path.resolve(rootDir, 'dist', 'index.js')], {
  cwd: rootDir,
  stdio: 'inherit',
  env: {
    ...process.env,
    PORT: botPort,
    ENABLE_HEALTH_SERVER: 'true',
  },
});

const webChild = spawn(
  process.execPath,
  ['--max-old-space-size=224', nextBin, 'start', '-H', '0.0.0.0', '-p', publicPort],
  {
    cwd: webDir,
    stdio: 'inherit',
    env: {
      ...process.env,
      PORT: publicPort,
      BOT_PORT: botPort,
      DASHBOARD_BOT_URL: `http://127.0.0.1:${botPort}`,
      NODE_ENV: 'production',
    },
  },
);

let shuttingDown = false;
function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  if (!botChild.killed) botChild.kill('SIGTERM');
  if (!webChild.killed) webChild.kill('SIGTERM');
  setTimeout(() => process.exit(code), 800).unref();
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

botChild.on('exit', (code, signal) => {
  console.error(`[Launcher] SANU Bot exited (code=${code}, signal=${signal})`);
  shutdown(code === 0 ? 0 : 1);
});

webChild.on('exit', (code, signal) => {
  console.error(`[Launcher] SANU Dashboard exited (code=${code}, signal=${signal})`);
  shutdown(code === 0 ? 0 : 1);
});

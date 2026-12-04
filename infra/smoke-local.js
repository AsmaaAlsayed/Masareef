// Runs the smoke test on the build that a deploy would upload: `wrangler dev` in local mode serving
// the bundle in apps/api/dist and the web build, with the staging settings of infra/wrangler.jsonc
// and an empty local database. Needs `npm run build` and Playwright's Chromium, and no account.
// Usage: npm run smoke:local
import console from 'node:console';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import process from 'node:process';
import { URL, fileURLToPath } from 'node:url';
import { runSmoke } from './smoke.js';

/** Not wrangler's default 8787 nor the end-to-end run's 8790. */
const PORT = '8791';
const RELEASE = 'smoke-local';
const START_AND_CHECK_MS = 60_000;

const onWindows = process.platform === 'win32';

const stack = spawn(
  process.execPath,
  [
    'node_modules/wrangler/bin/wrangler.js',
    'dev',
    'apps/api/dist/index.js',
    '--no-bundle',
    '--config=infra/wrangler.jsonc',
    '--env=staging',
    '--local',
    '--ip=127.0.0.1',
    `--port=${PORT}`,
    `--var=RELEASE:${RELEASE}`,
    '--persist-to=infra/.wrangler/smoke',
    '--show-interactive-dev-session=false',
    '--log-level=warn',
  ],
  {
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    stdio: ['ignore', 'ignore', 'inherit'],
    // A process group of its own, so that the runtime Wrangler starts is stopped with it.
    detached: !onWindows,
  },
);

async function stop() {
  if (stack.exitCode !== null || stack.signalCode !== null) return;
  const exited = once(stack, 'exit');
  if (onWindows) spawnSync('taskkill', ['/pid', String(stack.pid), '/T', '/F']);
  else process.kill(-stack.pid, 'SIGTERM');
  await exited;
}

try {
  const passed = await runSmoke({
    url: `http://127.0.0.1:${PORT}`,
    release: RELEASE,
    skipRedirect: true,
    timeoutMs: START_AND_CHECK_MS,
  });
  if (!passed) process.exitCode = 1;
} finally {
  await stop();
}
console.log('local stack stopped');

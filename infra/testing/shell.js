// Runs the shell scripts of this folder against fake-wrangler.js.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { URL, fileURLToPath } from 'node:url';

const FAKE_WRANGLER = fileURLToPath(new URL('./fake-wrangler.js', import.meta.url));

/** On Windows a plain `bash` may be the one of WSL, so this takes the one Git came with. */
const BASH =
  process.platform === 'win32'
    ? resolve(
        execFileSync('git', ['--exec-path'], { encoding: 'utf8' }).trim(),
        '../../../bin/bash',
      )
    : 'bash';

/** Under node_modules, so that a script copied here still finds the installed packages. */
const TEMPORARY = fileURLToPath(
  new URL('../../node_modules/.cache/masareef-infra/', import.meta.url),
);

const directories = [];

/** For `afterEach`. */
export function removeFakeAccounts() {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true });
}

/** A Cloudflare account that exists only in a temporary file. */
export function createFakeAccount(initial = {}) {
  mkdirSync(TEMPORARY, { recursive: true });
  const directory = mkdtempSync(TEMPORARY);
  directories.push(directory);
  const file = join(directory, 'state.json');
  const read = () => JSON.parse(readFileSync(file, 'utf8'));
  writeFileSync(
    file,
    JSON.stringify({ databases: [], buckets: [], calls: [], failOn: null, ...initial }),
  );

  return {
    directory,
    resources() {
      const { databases, buckets } = read();
      return { databases, buckets };
    },
    calls: () => read().calls.map((call) => call.join(' ')),
    forgetCalls: () => writeFileSync(file, JSON.stringify({ ...read(), calls: [] })),
    run(script, args, env = {}) {
      const result = spawnSync(BASH, [script, ...args], {
        encoding: 'utf8',
        env: {
          ...process.env,
          CLOUDFLARE_ACCOUNT_ID: '',
          CLOUDFLARE_API_TOKEN: '',
          WRANGLER: FAKE_WRANGLER.replaceAll('\\', '/'),
          FAKE_WRANGLER_STATE: file,
          ...env,
        },
      });
      return { status: result.status, stdout: result.stdout, stderr: result.stderr };
    },
  };
}

/** Clearly not a real account or token. */
export const TEST_ACCOUNT_ID = '0'.repeat(32);
export const TEST_TOKEN = 'not-a-token';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { URL, fileURLToPath } from 'node:url';
import {
  TEST_ACCOUNT_ID,
  TEST_TOKEN,
  createFakeAccount,
  removeFakeAccounts,
} from './testing/shell.js';

const here = (relative) => fileURLToPath(new URL(relative, import.meta.url));
const COMMIT = '0123456789abcdef0123456789abcdef01234567';
const DATABASE_ID = '00000000-0000-4000-8000-000000000000';
const CREDENTIALS = { CLOUDFLARE_ACCOUNT_ID: TEST_ACCOUNT_ID, CLOUDFLARE_API_TOKEN: TEST_TOKEN };

// Each case starts Node and Bash several times, which is slow on a loaded Windows machine.
describe('deploy.sh staging', { timeout: 60_000 }, () => {
  let account;
  let repository;

  const deploy = (args = ['staging', COMMIT], env = CREDENTIALS) =>
    account.run(join(repository, 'infra/deploy.sh'), args, env);

  afterEach(removeFakeAccounts);

  // A copy of the repository's deploy files with the placeholders filled in and a stored build.
  beforeEach(() => {
    account = createFakeAccount();
    repository = join(account.directory, 'repository');
    for (const directory of ['infra', 'apps/api/dist', 'apps/web/dist']) {
      mkdirSync(join(repository, directory), { recursive: true });
    }
    for (const file of ['deploy.sh', 'deploy-config.js']) {
      cpSync(here(file), join(repository, 'infra', file));
    }
    writeFileSync(join(repository, 'package.json'), '{ "type": "module" }');
    writeFileSync(
      join(repository, 'infra/wrangler.jsonc'),
      readFileSync(here('./wrangler.jsonc'), 'utf8')
        .replace(/"pattern": "[^"]*"/, '"pattern": "staging.example.test"')
        .replace(/"database_id": "[^"]*"/, `"database_id": "${DATABASE_ID}"`),
    );
    writeFileSync(join(repository, 'apps/api/dist/index.js'), 'export default {};');
    writeFileSync(join(repository, 'apps/web/dist/index.html'), '<!doctype html>');
  });

  it('applies the pending migrations, then deploys the stored bundle without building it', () => {
    const result = deploy();

    expect(result).toMatchObject({ status: 0, stderr: '' });
    const [migrations, deployment, ...others] = account.calls();
    expect(others).toEqual([]);
    expect(migrations).toMatch(/^d1 migrations apply DB --remote .*--env staging/);
    expect(deployment).toMatch(/^deploy apps\/api\/dist\/index\.js --no-bundle .*--env staging/);
    expect(deployment).toContain(`--var RELEASE:${COMMIT}`);
  });

  it('does not deploy when a migration fails', () => {
    account = createFakeAccount({ failOn: 'd1 migrations apply' });

    expect(deploy().status).not.toBe(0);
    expect(account.calls()).toHaveLength(1);
  });

  it('fails when the deploy fails', () => {
    account = createFakeAccount({ failOn: 'deploy' });

    expect(deploy().status).not.toBe(0);
  });

  it('contacts nothing while a placeholder remains', () => {
    const file = join(repository, 'infra/wrangler.jsonc');
    const config = readFileSync(file, 'utf8');
    writeFileSync(file, config.replace(DATABASE_ID, 'REPLACE_WITH_D1_DATABASE_ID'));

    const result = deploy();

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('REPLACE_WITH_D1_DATABASE_ID');
    expect(account.calls()).toEqual([]);
  });

  it.each(['CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_API_TOKEN'])(
    'contacts nothing without %s',
    (name) => {
      const result = deploy(undefined, { ...CREDENTIALS, [name]: '' });

      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain(name);
      expect(account.calls()).toEqual([]);
    },
  );

  it.each(['apps/api/dist/index.js', 'apps/web/dist/index.html'])(
    'contacts nothing when the stored build lacks %s',
    (file) => {
      rmSync(join(repository, file));

      const result = deploy();

      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain(file);
      expect(account.calls()).toEqual([]);
    },
  );

  it.each([[['staging']], [['staging', 'main']], [['production', COMMIT]], [[]]])(
    'refuses the arguments %j',
    (args) => {
      expect(deploy(args).status).not.toBe(0);
      expect(account.calls()).toEqual([]);
    },
  );
});

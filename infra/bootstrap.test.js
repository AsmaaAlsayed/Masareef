import { afterEach, describe, expect, it } from 'vitest';
import { unstable_readConfig as readConfig } from 'wrangler';
import { URL, fileURLToPath } from 'node:url';
import { TEST_ACCOUNT_ID, createFakeAccount, removeFakeAccounts } from './testing/shell.js';

const SCRIPT = fileURLToPath(new URL('./bootstrap.sh', import.meta.url));
const CONFIG = fileURLToPath(new URL('./wrangler.jsonc', import.meta.url));

const bootstrap = (account, environment = 'staging', env = {}) =>
  account.run(SCRIPT, [environment], { CLOUDFLARE_ACCOUNT_ID: TEST_ACCOUNT_ID, ...env });
const changes = (account) => account.calls().filter((call) => / (create|add) /.test(call));

const DATABASE = { uuid: '00000000-0000-4000-8000-000000000000', name: 'masareef-staging' };
const RULE = { name: 'expire-after-30-days', days: 30 };

// Each case starts Node and Bash several times, which is slow on a loaded Windows machine.
describe('bootstrap.sh staging', { timeout: 60_000 }, () => {
  afterEach(removeFakeAccounts);

  it('creates the database, the buckets and the 30-day rule where the architecture puts them', () => {
    const account = createFakeAccount();

    const result = bootstrap(account);

    expect(result).toMatchObject({ status: 0, stderr: '' });
    expect(account.resources()).toEqual({
      databases: [{ name: 'masareef-staging', uuid: expect.any(String), jurisdiction: 'eu' }],
      buckets: [
        { name: 'masareef-downloads-staging', jurisdiction: 'default', rules: [] },
        { name: 'masareef-backups-staging', jurisdiction: 'eu', rules: [RULE] },
      ],
    });
    expect(result.stdout).toContain('4 created');
    expect(result.stdout).toContain(account.resources().databases[0].uuid);
  });

  it('makes no change the second time', () => {
    const account = createFakeAccount();
    bootstrap(account);
    const afterFirstRun = account.resources();
    account.forgetCalls();

    const second = bootstrap(account);

    expect(second.status).toBe(0);
    expect(account.calls()).not.toEqual([]);
    expect(changes(account)).toEqual([]);
    expect(account.resources()).toEqual(afterFirstRun);
    expect(second.stdout).toContain('0 created');
    expect(second.stdout).toContain(afterFirstRun.databases[0].uuid);
  });

  it('creates only what an interrupted run left out', () => {
    const account = createFakeAccount({
      databases: [{ ...DATABASE, jurisdiction: 'eu' }],
      buckets: [{ name: 'masareef-backups-staging', jurisdiction: 'eu', rules: [] }],
    });

    expect(bootstrap(account).status).toBe(0);

    expect(changes(account)).toEqual([
      expect.stringContaining('r2 bucket create masareef-downloads-staging'),
      expect.stringContaining('r2 bucket lifecycle add masareef-backups-staging'),
    ]);
  });

  it('is not misled by resources with similar names', () => {
    const account = createFakeAccount({
      databases: [{ ...DATABASE, name: 'masareef-staging-old', jurisdiction: 'eu' }],
      buckets: [{ name: 'masareef-downloads-staging-old', jurisdiction: 'default', rules: [] }],
    });

    expect(bootstrap(account).stdout).toContain('4 created');
  });

  it('refuses a database outside the EU, because a jurisdiction cannot be changed (ADR 0009)', () => {
    const account = createFakeAccount({ databases: [{ ...DATABASE, jurisdiction: 'us' }] });

    const result = bootstrap(account);

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('masareef-staging');
    expect(result.stderr).toContain('jurisdiction');
    expect(changes(account)).toEqual([]);
  });

  it('asks for a manual check when Wrangler does not report the jurisdiction', () => {
    const account = createFakeAccount({ databases: [DATABASE] });

    const result = bootstrap(account);

    expect(result.status).toBe(0);
    expect(result.stderr).toContain('check in the dashboard');
  });

  it('refuses a lifecycle rule that keeps backups for another time', () => {
    const account = createFakeAccount({
      buckets: [
        { name: 'masareef-backups-staging', jurisdiction: 'eu', rules: [{ ...RULE, days: 300 }] },
      ],
    });

    const result = bootstrap(account);

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('expire-after-30-days');
  });

  it.each(['d1 list', 'r2 bucket list', 'r2 bucket lifecycle list'])(
    'stops when "%s" fails instead of taking the resource as missing',
    (failOn) => {
      const account = createFakeAccount({
        databases: [{ ...DATABASE, jurisdiction: 'eu' }],
        buckets: [
          { name: 'masareef-downloads-staging', jurisdiction: 'default', rules: [] },
          { name: 'masareef-backups-staging', jurisdiction: 'eu', rules: [] },
        ],
        failOn,
      });

      const result = bootstrap(account);

      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain('Authentication error');
      expect(changes(account)).toEqual([]);
    },
  );

  it('refuses to run without an account id or for an environment that is not set up', () => {
    const account = createFakeAccount();

    const withoutAccount = bootstrap(account, 'staging', { CLOUDFLARE_ACCOUNT_ID: '' });
    const production = bootstrap(account, 'production');

    expect(withoutAccount.status).not.toBe(0);
    expect(withoutAccount.stderr).toContain('CLOUDFLARE_ACCOUNT_ID');
    expect(production.status).not.toBe(0);
    expect(production.stderr).toContain('staging');
    expect(account.calls()).toEqual([]);
  });

  it('creates the database that the deployed configuration names', () => {
    const { d1_databases } = readConfig({ config: CONFIG, env: 'staging' });
    const account = createFakeAccount();
    bootstrap(account);

    expect(account.resources().databases.map(({ name }) => name)).toEqual(
      d1_databases.map(({ database_name }) => database_name),
    );
  });
});

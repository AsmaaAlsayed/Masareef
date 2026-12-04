import { describe, expect, it } from 'vitest';
import { deployProblems, readDeployConfig, siteUrl } from './deploy-config.js';
import { TEST_ACCOUNT_ID } from './testing/shell.js';

const DATABASE_ID = '00000000-0000-4000-8000-000000000000';

const config = ({ host = 'staging.example.test', databaseId = DATABASE_ID } = {}) => ({
  routes: [{ pattern: host, custom_domain: true }],
  d1_databases: [{ binding: 'DB', database_name: 'masareef-staging', database_id: databaseId }],
});

describe('deployProblems', () => {
  it('finds none once every value is filled in', () => {
    expect(deployProblems(config(), TEST_ACCOUNT_ID)).toEqual([]);
  });

  it('names each placeholder that remains, and the file it is in', () => {
    const problems = deployProblems(
      config({ host: 'staging.REPLACE_WITH_DOMAIN', databaseId: 'REPLACE_WITH_D1_DATABASE_ID' }),
      TEST_ACCOUNT_ID,
    );

    expect(problems).toHaveLength(2);
    expect(problems[0]).toContain('REPLACE_WITH_DOMAIN');
    expect(problems[1]).toContain('REPLACE_WITH_D1_DATABASE_ID');
    problems.forEach((problem) => expect(problem).toContain('infra/wrangler.jsonc'));
  });

  it.each([
    'staging.example',
    'https://staging.example.test',
    'staging.example.test/*',
    'staging.',
  ])('refuses %j as the host name', (host) => {
    expect(deployProblems(config({ host }), TEST_ACCOUNT_ID)).toEqual([
      expect.stringContaining('host name'),
    ]);
  });

  it.each([undefined, '', 'masareef-staging'])('refuses %j as the database id', (databaseId) => {
    const broken = { ...config(), d1_databases: [{ binding: 'DB', database_id: databaseId }] };
    expect(deployProblems(broken, TEST_ACCOUNT_ID)).toEqual([
      expect.stringContaining('database id'),
    ]);
  });

  it.each([undefined, '', 'my-account'])('refuses %j as the account id', (accountId) => {
    expect(deployProblems(config(), accountId)).toEqual([
      expect.stringContaining('CLOUDFLARE_ACCOUNT_ID'),
    ]);
  });

  it('refuses a configuration without a custom domain or a database', () => {
    expect(deployProblems({ routes: undefined, d1_databases: [] }, TEST_ACCOUNT_ID)).toHaveLength(
      2,
    );
  });
});

describe('the committed configuration', () => {
  it('is either ready to deploy or still has exactly the documented placeholders', () => {
    // Keeps this suite green before and after the operator fills the values in.
    const problems = deployProblems(readDeployConfig('staging'), TEST_ACCOUNT_ID);
    problems.forEach((problem) => expect(problem).toMatch(/REPLACE_WITH_(DOMAIN|D1_DATABASE_ID)/));
  });

  it('refuses an environment it does not declare', () => {
    expect(() => readDeployConfig('production')).toThrow('production');
  });
});

describe('siteUrl', () => {
  it('is the custom domain over HTTPS', () => {
    expect(siteUrl(config())).toBe('https://staging.example.test');
  });
});

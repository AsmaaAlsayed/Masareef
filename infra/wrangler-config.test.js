import { describe, expect, it } from 'vitest';
import { unstable_readConfig as readConfig } from 'wrangler';
import { URL, fileURLToPath } from 'node:url';

const path = (relative) => fileURLToPath(new URL(relative, import.meta.url));

const local = readConfig({ config: path('../apps/api/wrangler.jsonc') });
const staging = readConfig({ config: path('./wrangler.jsonc'), env: 'staging' });

// Wrangler resolves these against the file that declares them, so the two files can only agree on
// the absolute path.
const resolvedFrom = (file, relative) =>
  fileURLToPath(new URL(relative, new URL(file, import.meta.url)));

describe('infra/wrangler.jsonc repeats what apps/api/wrangler.jsonc sets (CR-11, CR-13)', () => {
  it.each(['main', 'compatibility_date', 'compatibility_flags', 'rules'])(
    'has the same %s',
    (key) => {
      expect(staging[key]).toEqual(local[key]);
    },
  );

  it('serves the web build through the Worker with the same asset settings', () => {
    const { directory: stagingDirectory, ...stagingAssets } = staging.assets;
    const { directory: localDirectory, ...localAssets } = local.assets;

    expect(stagingAssets).toEqual(localAssets);
    expect(stagingAssets.run_worker_first).toBe(true);
    expect(resolvedFrom('./wrangler.jsonc', stagingDirectory)).toBe(
      resolvedFrom('../apps/api/wrangler.jsonc', localDirectory),
    );
  });

  it('bundles the same workspace sources', () => {
    const sources = (config, file) =>
      Object.fromEntries(
        Object.entries(config.alias).map(([name, target]) => [name, resolvedFrom(file, target)]),
      );

    expect(sources(staging, './wrangler.jsonc')).toEqual(
      sources(local, '../apps/api/wrangler.jsonc'),
    );
    expect(Object.keys(staging.alias)).toContain('@masareef/core');
  });

  it('binds the same databases, with the same migrations', () => {
    const databases = (config, file) =>
      config.d1_databases.map(({ binding, migrations_dir, migrations_table }) => ({
        binding,
        migrations: resolvedFrom(file, migrations_dir),
        migrations_table,
      }));

    expect(databases(staging, './wrangler.jsonc')).toEqual(
      databases(local, '../apps/api/wrangler.jsonc'),
    );
  });
});

describe('the staging Worker', () => {
  it('answers on its custom domain only', () => {
    expect(staging.routes).toEqual([
      { pattern: expect.stringMatching(/^staging\./), custom_domain: true },
    ]);
    expect(staging.workers_dev).toBe(false);
    expect(staging.preview_urls).toBe(false);
  });

  it('has its own name and database', () => {
    expect(staging.name).toBe('masareef-staging');
    expect(staging.d1_databases.map((database) => database.database_name)).toEqual([
      'masareef-staging',
    ]);
  });

  it('runs near its database (Smart Placement, NFR-011)', () => {
    expect(staging.placement).toEqual({ mode: 'smart' });
  });

  it('keeps the allow-listed log lines and not the request metadata of invocation logs', () => {
    expect(staging.observability.enabled).toBe(true);
    expect(staging.observability.logs).toMatchObject({ enabled: true, invocation_logs: false });
  });

  it('declares no cron trigger while the Worker has no scheduled handler', () => {
    expect(staging.triggers.crons ?? []).toEqual([]);
  });

  it('leaves RELEASE to the deploy, so a deploy without a commit SHA serves nothing', () => {
    expect(staging.vars).toEqual({});
  });
});

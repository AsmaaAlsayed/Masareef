import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeEach } from 'vitest';

// Each test file starts from the schema the committed migration files build, never from a schema
// written for the tests.
await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);

// Rows written by one test would otherwise be seen by the next: the plugin keeps one database per
// test file. Children first, although the cascade would remove them anyway.
beforeEach(async () => {
  await env.DB.batch(
    ['session', 'account', 'verification', 'user'].map((table) =>
      env.DB.prepare(`DELETE FROM "${table}"`),
    ),
  );
});

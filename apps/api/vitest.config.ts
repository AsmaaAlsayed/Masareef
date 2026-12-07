import { randomBytes } from 'node:crypto';
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// The schema the tests run on is the one the migration files build, applied by src/test-support/setup.ts.
const migrations = await readD1Migrations(
  fileURLToPath(new URL('./migrations', import.meta.url).href),
);

// Runs inside workerd with a local D1 database, so it is separate from the root configuration:
// the Workers runtime does not support V8 coverage, and a Vitest run has one coverage provider.
export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: './wrangler.jsonc' },
      miniflare: {
        bindings: {
          RELEASE: 'test-release',
          // Test-only values: the secret is generated for each run, so none is ever committed.
          BETTER_AUTH_SECRET: randomBytes(32).toString('base64url'),
          BETTER_AUTH_URL: 'https://api.example.test',
          // Emails are kept in memory, never sent (T-024); accepted only for a local or .test site.
          EMAIL_CAPTURE: 'true',
          TEST_MIGRATIONS: migrations,
        },
        // A small stand-in for apps/web/dist, so these tests do not depend on the web build.
        // The other asset settings (binding, run_worker_first, fallback) come from wrangler.jsonc.
        assets: { directory: './test-assets' },
      },
    }),
  ],
  resolve: {
    // Tests run before the build (see .github/workflows/ci.yml), so @masareef/core is loaded from
    // its sources, as in the root configuration and in wrangler.jsonc's `alias`.
    alias: {
      '@masareef/core': fileURLToPath(
        new URL('../../packages/core/src/index.ts', import.meta.url).href,
      ),
    },
  },
  test: {
    include: ['src/**/*.test.ts'],
    // Each Argon2id hash is real CPU work (NFR-017: about 0.4 to 0.6 s here), and several test
    // files hash in parallel, so a test that signs up and signs in can pass 5 s on a busy machine.
    testTimeout: 20_000,
    setupFiles: ['src/test-support/setup.ts'],
    coverage: {
      provider: 'istanbul',
      include: ['src/**/*.ts'],
      exclude: ['src/**/*.test.ts', 'src/**/*.d.ts', 'src/test-support/**'],
      reporter: ['text', 'json-summary', 'lcov'],
      reportsDirectory: 'coverage',
      thresholds: {
        lines: 80,
      },
    },
  },
});

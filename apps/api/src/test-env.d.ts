import type { D1Migration } from 'cloudflare:test';
import type { WorkerBindings } from './platform.js';

declare global {
  namespace Cloudflare {
    interface GlobalProps {
      mainModule: typeof import('./index.js');
    }
    interface Env extends WorkerBindings {
      DB: D1Database;
      RELEASE: string;
      ASSETS: Fetcher;
      BETTER_AUTH_SECRET: string;
      BETTER_AUTH_URL: string;
      EMAIL_CAPTURE: string;
      /** The migration files, read by vitest.config.ts and applied by test-support/setup.ts. */
      TEST_MIGRATIONS: D1Migration[];
    }
  }
}

import { env } from 'cloudflare:workers';
import type { WorkerBindings } from '../platform.js';

/**
 * The configuration every request needs besides the database, from vitest.config.ts: a secret
 * generated for this run and the test origin. Tests spread it into the bindings they build.
 */
export function authBindings(): Pick<WorkerBindings, 'BETTER_AUTH_SECRET' | 'BETTER_AUTH_URL'> {
  return { BETTER_AUTH_SECRET: env.BETTER_AUTH_SECRET, BETTER_AUTH_URL: env.BETTER_AUTH_URL };
}

/** The bindings of a correctly configured Worker on the local test database; emails are captured. */
export function testBindings(
  overrides: WorkerBindings & Record<string, unknown> = {},
): WorkerBindings & Record<string, unknown> {
  return {
    DB: env.DB,
    RELEASE: 'r1',
    ...authBindings(),
    EMAIL_CAPTURE: env.EMAIL_CAPTURE,
    ...overrides,
  };
}

// The only module that knows the application runs on Cloudflare Workers (ADR 0004 exit path).
// Running on Node with a SQLite file means writing another implementation of Platform.
import { drizzle } from 'drizzle-orm/d1';
import type { BaseSQLiteDatabase } from 'drizzle-orm/sqlite-core';

export type Database = BaseSQLiteDatabase<'async', unknown>;

export interface WorkerBindings {
  DB?: D1Database;
  RELEASE?: string;
  GOOGLE_CLIENT_ID?: string;
  /** A Worker secret (architecture, "Secrets"); checked by loadConfig, never logged. */
  BETTER_AUTH_SECRET?: string;
  /** The site's own origin, for links in emails and the trusted origin of authentication. */
  BETTER_AUTH_URL?: string;
  /** A Worker secret, optional until Resend is set up (P-06); checked by loadConfig, never logged. */
  RESEND_API_KEY?: string;
  /** The address emails are sent from, on the domain verified with Resend. */
  EMAIL_FROM?: string;
  /** `true` only in tests and local development: emails are kept in memory, not sent. */
  EMAIL_CAPTURE?: string;
  /** The web build (Workers Static Assets). Absent in tests that exercise the API alone. */
  ASSETS?: Fetcher;
}

export interface Deadline {
  readonly expired: Promise<void>;
  cancel(): void;
}

/** An HTTPS request to an outside service (Resend, Have I Been Pwned; later Google's keys). */
export type OutboundFetch = (url: string, init: RequestInit) => Promise<Response>;

/** Work that may finish after the response is sent: on Workers, the request's `waitUntil`. */
export interface BackgroundTasks {
  waitUntil(task: Promise<unknown>): void;
}

/** Builds the platform for one request; `background` is absent where the runtime has none. */
export type PlatformFactory = (bindings: WorkerBindings, background?: BackgroundTasks) => Platform;

export interface Platform {
  /** Raw configuration values by name, validated by loadConfig. */
  readonly configuration: Readonly<Record<string, unknown>>;
  database(): Database;
  now(): number;
  newRequestId(): string;
  startDeadline(milliseconds: number): Deadline;
  /** Every call is given a deadline by its caller (architecture C5: 3 seconds, "Interfaces"). */
  readonly fetch: OutboundFetch;
  readonly writeLog: (line: string) => void;
  /**
   * Keeps the request alive for a task that finishes after the response (T-025: the verification
   * email, so that sign-up answers as fast for a new address as for a registered one). `undefined`
   * when there is no such facility; callers then wait for the task before answering.
   */
  readonly waitUntil: ((task: Promise<unknown>) => void) | undefined;
  /**
   * Answers a page or file request from the web build, falling back to index.html for client-side
   * routes. `undefined` when no web build is attached. The response's headers can be changed.
   */
  readonly serveStatic: ((request: Request) => Promise<Response>) | undefined;
}

function startTimerDeadline(milliseconds: number): Deadline {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, milliseconds);
  });
  return { expired, cancel: () => clearTimeout(timer) };
}

/**
 * The binding applies `not_found_handling` from wrangler.jsonc. Its response is copied, because the
 * security headers are added afterwards and a fetched response's headers may be immutable.
 */
function serveFrom(assets: Fetcher): (request: Request) => Promise<Response> {
  return async (request) => {
    const response = await assets.fetch(request);
    return new Response(response.body, response);
  };
}

export function createWorkersPlatform(
  bindings: WorkerBindings,
  background?: BackgroundTasks,
  overrides: Partial<Pick<Platform, 'startDeadline'>> = {},
): Platform {
  return {
    configuration: {
      DB: bindings.DB,
      RELEASE: bindings.RELEASE,
      GOOGLE_CLIENT_ID: bindings.GOOGLE_CLIENT_ID,
      BETTER_AUTH_SECRET: bindings.BETTER_AUTH_SECRET,
      BETTER_AUTH_URL: bindings.BETTER_AUTH_URL,
      RESEND_API_KEY: bindings.RESEND_API_KEY,
      EMAIL_FROM: bindings.EMAIL_FROM,
      EMAIL_CAPTURE: bindings.EMAIL_CAPTURE,
    },
    database() {
      if (!bindings.DB) throw new Error('The DB binding is not configured');
      return drizzle(bindings.DB);
    },
    now: () => Date.now(),
    newRequestId: () => crypto.randomUUID(),
    startDeadline: overrides.startDeadline ?? startTimerDeadline,
    fetch: (url, init) => fetch(url, init),
    writeLog: (line) => console.log(line),
    waitUntil: background === undefined ? undefined : (task) => background.waitUntil(task),
    serveStatic: bindings.ASSETS ? serveFrom(bindings.ASSETS) : undefined,
  };
}

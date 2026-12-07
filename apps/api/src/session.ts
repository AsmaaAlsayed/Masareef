import { createAuth } from './auth/auth.js';
import type { Auth } from './auth/auth.js';
import { loadConfig } from './config.js';
import type { Platform } from './platform.js';
import { emailSenderFor } from './services/email/index.js';

export interface Session {
  readonly userId: string;
}

/** Finds the session a request proves, or null. */
export type Authenticator = (request: Request, platform: Platform) => Promise<Session | null>;

/** Proves nothing: for tests and tools that must run without any session system. */
export const noSession: Authenticator = () => Promise.resolve(null);

/** One library instance per request: the platform is made for each request (request-context.ts). */
const instances = new WeakMap<Platform, Auth>();

/**
 * The library for this request. `requestId` goes on the log line of a failed email; routes that can
 * send email pass it. The first call for a request creates the instance, and the authenticator,
 * which sends nothing, runs only for routes that are not public, so the two never share a request
 * in which an email is sent.
 */
export function authFor(platform: Platform, requestId?: string): Auth {
  let auth = instances.get(platform);
  if (auth === undefined) {
    const config = loadConfig(platform.configuration);
    auth = createAuth({
      database: platform.database(),
      config: config.auth,
      writeLog: platform.writeLog,
      emailSender: emailSenderFor(platform, config.email, requestId),
      waitUntil: platform.waitUntil,
    });
    instances.set(platform, auth);
  }
  return auth;
}

/**
 * The session cookie (web) or `Authorization: Bearer` token (Android), checked against the
 * `session` table on every request: the cookie cache is off, so a tampered, expired or deleted
 * session is refused (FR-019 criterion 2, NFR-018). Only the token's signature and the database row
 * count; nothing else the client sends is trusted.
 */
export const betterAuthSession: Authenticator = async (request, platform) => {
  const found = await authFor(platform).api.getSession({ headers: request.headers });
  return found === null ? null : { userId: found.user.id };
};

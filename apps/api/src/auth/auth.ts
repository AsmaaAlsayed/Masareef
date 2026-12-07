// Better Auth configured for Masareef (ADR 0005; architecture, "Authentication" and "Data model").
// Platform-neutral: it is given a Drizzle database and the validated configuration, so the same
// code runs on Workers and, on the exit path, on Node with a SQLite file.
import { betterAuth } from 'better-auth/minimal';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { APIError } from 'better-auth/api';
import { bearer } from 'better-auth/plugins/bearer';
import { isLanguage } from '@masareef/core';
import type { AuthConfig } from '../config.js';
import { createLogger } from '../logger.js';
import type { Database } from '../platform.js';
import { POLICY_VERSIONS } from '../policies.js';
import { LANGUAGES, authSchema } from '../repositories/schema.js';
import { VERIFICATION_LINK_LIFETIME_HOURS, renderEmail } from '../services/email/index.js';
import type { EmailSender } from '../services/email/index.js';
import { hashPassword, verifyPassword } from './password.js';
import { LIBRARY_PASSWORD_LENGTH } from './password-rules.js';

/** The library's URLs (verification links, later callbacks) are built under this path. */
export const AUTH_BASE_PATH = '/api/v1/auth';

/** NFR-018: a session ends after 30 days without activity. */
export const SESSION_LIFETIME_SECONDS = 30 * 24 * 60 * 60;

/** Architecture, "Sessions": expiry is pushed forward when the stored value is over 60 s old. */
export const SESSION_REFRESH_AFTER_SECONDS = 60;

export { PASSWORD_LENGTH } from './password-rules.js';

export interface AuthDependencies {
  readonly database: Database;
  readonly config: AuthConfig;
  readonly writeLog: (line: string) => void;
  /** Sends the verification email (T-024's sender for this request). Never throws. */
  readonly emailSender: EmailSender;
  /**
   * Where emails are sent after the response (Workers `waitUntil`), so that sign-up for a new
   * address takes no longer than for a registered one (threat T-03). Without it, sending is awaited.
   */
  readonly waitUntil?: ((task: Promise<unknown>) => void) | undefined;
}

interface TermsInput {
  readonly termsVersion: string;
  readonly language: (typeof LANGUAGES)[number];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/**
 * The terms confirmation travels in the request body: at the top level for email sign-up, and in
 * `additionalData` for Google sign-in, whose body schema keeps nothing else (architecture D-09).
 */
function readTermsInput(body: unknown): TermsInput | undefined {
  if (!isRecord(body)) return undefined;
  const source = isRecord(body['additionalData']) ? { ...body, ...body['additionalData'] } : body;
  const { termsAccepted, termsVersion, language } = source;
  if (termsAccepted !== true || termsVersion !== POLICY_VERSIONS.terms) return undefined;
  if (!LANGUAGES.some((known) => known === language)) return undefined;
  return { termsVersion, language: language as TermsInput['language'] };
}

const TERMS_REQUIRED = { code: 'TERMS_REQUIRED', message: 'Terms must be accepted' };

/**
 * Library messages can quote an email address or a callback URL, so none is written. An error is
 * logged as a fixed code and the frames of its stack, through the same allow-list as every other
 * log line (NFR-023).
 */
function libraryLogger(writeLog: (line: string) => void) {
  const log = createLogger(writeLog);
  return {
    level: 'error' as const,
    log(level: string, _message: string, ...details: unknown[]) {
      if (level !== 'error') return;
      const cause = details.find((detail) => detail instanceof Error);
      log({
        ts: new Date().toISOString(),
        level: 'error',
        error_code: 'auth_library_error',
        stack: cause instanceof Error ? cause.stack : undefined,
      });
    },
  };
}

/** The language stored with the account; it is never missing (NOT NULL), English if it were. */
function languageOf(user: object): 'en' | 'ar' {
  const language = (user as { language?: unknown }).language;
  return isLanguage(language) ? language : 'en';
}

export function createAuth({
  database,
  config,
  writeLog,
  emailSender,
  waitUntil,
}: AuthDependencies) {
  return betterAuth({
    appName: 'Masareef',
    baseURL: config.baseURL,
    basePath: AUTH_BASE_PATH,
    secret: config.secret,
    trustedOrigins: [config.baseURL],
    database: drizzleAdapter(database, { provider: 'sqlite', schema: authSchema }),
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      autoSignIn: false,
      // Our routes apply NFR-017 first, in characters (password-rules.ts); these are a backstop.
      minPasswordLength: LIBRARY_PASSWORD_LENGTH.min,
      maxPasswordLength: LIBRARY_PASSWORD_LENGTH.max,
      password: { hash: hashPassword, verify: verifyPassword },
    },
    emailVerification: {
      // FR-002: the email goes out when the account is created, in the sign-up screen's language,
      // with a link on BETTER_AUTH_URL under AUTH_BASE_PATH (`/verify-email`, served by T-026).
      sendOnSignUp: true,
      expiresIn: VERIFICATION_LINK_LIFETIME_HOURS * 60 * 60,
      async sendVerificationEmail({ user, url }) {
        const content = renderEmail(
          'verification',
          { language: languageOf(user), link: url },
          config.baseURL,
        );
        // A failed send is logged by the sender and never fails sign-up (architecture, Resend row).
        await emailSender.send({ to: user.email, ...content });
      },
    },
    session: {
      expiresIn: SESSION_LIFETIME_SECONDS,
      updateAge: SESSION_REFRESH_AFTER_SECONDS,
      // Every request reads the session row, so a deleted session is refused at once (NFR-018).
      cookieCache: { enabled: false },
    },
    user: {
      additionalFields: {
        // Set only by the create hook below, from the confirmation in the request.
        termsAcceptedAt: { type: 'date', required: false, input: false },
        termsVersion: { type: 'string', required: false, input: true },
        language: { type: 'string', required: false, input: true },
        defaultCurrency: { type: 'string', required: false, input: false, defaultValue: 'EGP' },
      },
      changeEmail: { enabled: false },
      deleteUser: { enabled: false },
    },
    account: {
      // Google's tokens are never kept (architecture, "Data model"); linking is decided in T-034.
      updateAccountOnSignIn: false,
      accountLinking: { enabled: false },
    },
    advanced: {
      // `__Secure-` cookie with Secure, HttpOnly, SameSite=Strict and path / (architecture, "Web").
      useSecureCookies: true,
      defaultCookieAttributes: { secure: true, httpOnly: true, sameSite: 'strict', path: '/' },
      ipAddress: { disableIpTracking: true },
      ...(waitUntil === undefined ? {} : { backgroundTasks: { handler: waitUntil } }),
    },
    // Rate limits and lockout are our own middleware (T-029, T-030): with IP tracking off, the
    // library's limiter would put every caller in one shared bucket per path.
    rateLimit: { enabled: false },
    telemetry: { enabled: false },
    logger: libraryLogger(writeLog),
    // Android sends the session token as `Authorization: Bearer`; only signed tokens are accepted.
    plugins: [bearer({ requireSignature: true })],
    databaseHooks: {
      user: {
        create: {
          before(user, context) {
            const terms = readTermsInput(context?.body);
            if (terms === undefined)
              return Promise.reject(APIError.from('BAD_REQUEST', TERMS_REQUIRED));
            return Promise.resolve({
              data: {
                ...user,
                name: '',
                image: null,
                termsAcceptedAt: new Date(),
                termsVersion: terms.termsVersion,
                language: terms.language,
              },
            });
          },
        },
      },
      session: {
        create: {
          before(session) {
            return Promise.resolve({ data: { ...session, ipAddress: null, userAgent: null } });
          },
        },
      },
      account: {
        create: {
          before(account) {
            return Promise.resolve({
              data: {
                ...account,
                accessToken: null,
                refreshToken: null,
                idToken: null,
                scope: null,
                accessTokenExpiresAt: null,
                refreshTokenExpiresAt: null,
              },
            });
          },
        },
      },
    },
  });
}

export type Auth = ReturnType<typeof createAuth>;

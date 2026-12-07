// T-025: `POST /auth/sign-up/email` (architecture, "Interfaces"; FR-001, FR-003, NFR-017). Our
// route in front of the library's sign-up: it validates the body, applies the password rules and
// the breached-password check, then lets Better Auth create the account and send the verification
// email. The library's `{ message, code }` errors never reach the client.
import { createRoute, z } from '@hono/zod-openapi';
import { APIError } from 'better-auth/api';
import type { Context } from 'hono';
import { checkBreachedPassword } from '../auth/breached-password.js';
import { PASSWORD_LENGTH, passwordLengthProblem } from '../auth/password-rules.js';
import { problem } from '../http.js';
import type { AppEnv, ProblemCode } from '../http.js';
import { createLogger } from '../logger.js';
import { ProblemSchema, createRouter, problemResponses } from '../openapi.js';
import { POLICY_VERSIONS } from '../policies.js';
import { LANGUAGES } from '../repositories/schema.js';
import { authFor } from '../session.js';

/** FR-001 criterion 3: an address longer than this is malformed. */
export const MAX_EMAIL_LENGTH = 254;

export const SignUpRequestSchema = z
  .strictObject({
    // Refused, not repaired: surrounding spaces make the address malformed. The library stores it
    // lower-cased (architecture, "Data model").
    email: z.email().max(MAX_EMAIL_LENGTH).openapi({ description: 'At most 254 characters' }),
    password: z.string().openapi({
      description: `${PASSWORD_LENGTH.min} to ${PASSWORD_LENGTH.max} characters, any Unicode including spaces; refused if found in the breached-password corpus`,
    }),
    termsAccepted: z.literal(true).openapi({
      description: 'The 18-or-older and terms confirmation (FR-003); must be true',
    }),
    termsVersion: z.literal(POLICY_VERSIONS.terms).openapi({
      description: 'The terms version shown, which must be the current one from GET /config',
    }),
    language: z.enum(LANGUAGES).openapi({
      description: 'The sign-up screen language; the verification email is sent in it',
    }),
  })
  .openapi('SignUpRequest');

/** The same body whether or not the address was registered (FR-001 criterion 4, threat T-03). */
export const SignUpResponseSchema = z
  .strictObject({
    result: z.literal('check_inbox').openapi({
      description: 'Tell the person to check their inbox; says nothing about the account',
    }),
  })
  .openapi('SignUpResponse');

const signUpEmail = createRoute({
  method: 'post',
  path: '/auth/sign-up/email',
  operationId: 'signUpWithEmail',
  tags: ['auth'],
  summary: 'Create an account with email and password',
  description:
    'Public. Answers 200 with the same body whether or not the address already has an account; a new account is unverified until the emailed link is opened.',
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: SignUpRequestSchema } },
    },
  },
  responses: {
    200: {
      description: 'Check your inbox',
      content: { 'application/json': { schema: SignUpResponseSchema } },
    },
    400: {
      description:
        'Bad Request: validation_failed (with errors per field), password_too_short, password_too_long or password_compromised',
      content: { 'application/problem+json': { schema: ProblemSchema } },
    },
    ...problemResponses(500),
  },
});

const CHECK_INBOX = { result: 'check_inbox' } as const;

function refused(
  c: Context<AppEnv>,
  code: ProblemCode,
  errors?: { field: string; code: string }[],
) {
  c.set('failure', { errorCode: code });
  return problem(c, 400, code, errors);
}

/** The library's refusals that our own checks should already have made, as our codes. */
const LIBRARY_REFUSALS: Readonly<
  Record<string, () => [ProblemCode, { field: string; code: string }[]?]>
> = {
  PASSWORD_TOO_SHORT: () => ['password_too_short'],
  PASSWORD_TOO_LONG: () => ['password_too_long'],
  INVALID_EMAIL: () => ['validation_failed', [{ field: 'email', code: 'invalid_format' }]],
  TERMS_REQUIRED: () => ['validation_failed', [{ field: 'termsAccepted', code: 'invalid_value' }]],
};

export const authRoutes = createRouter().openapi(signUpEmail, async (c) => {
  const body = c.req.valid('json');
  const lengthProblem = passwordLengthProblem(body.password);
  if (lengthProblem !== undefined) return refused(c, lengthProblem);

  const platform = c.get('platform');
  const requestId = c.get('requestId');
  const breach = await checkBreachedPassword(body.password, {
    fetch: platform.fetch,
    startDeadline: (milliseconds) => platform.startDeadline(milliseconds),
  });
  if (breach.result === 'breached') return refused(c, 'password_compromised');
  if (breach.result === 'unavailable') {
    // Fails open (architecture D-07): the length rules passed, so the password is accepted.
    createLogger(platform.writeLog)({
      ts: new Date(platform.now()).toISOString(),
      level: 'warn',
      request_id: requestId,
      error_code: `breach_check_${breach.reason}`,
      provider_status: breach.providerStatus,
    });
  }

  try {
    // For a registered address the library creates nothing, sends nothing and still hashes the
    // password, so both cases take about as long (better-auth 1.7.29, sign-up.mjs).
    await authFor(platform, requestId).api.signUpEmail({
      body: { ...body, name: '' },
      headers: c.req.raw.headers,
    });
  } catch (error) {
    const code =
      error instanceof APIError ? (error.body as { code?: unknown } | undefined)?.code : undefined;
    const mapped = typeof code === 'string' ? LIBRARY_REFUSALS[code] : undefined;
    if (mapped === undefined) throw error;
    const [problemCode, errors] = mapped();
    return refused(c, problemCode, errors);
  }
  return c.json(CHECK_INBOX, 200);
});

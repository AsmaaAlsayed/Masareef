// T-025: POST /api/v1/auth/sign-up/email (FR-001 criteria 1 to 4, FR-003 criteria 2 and 4,
// NFR-017, NFR-023; architecture "Interfaces" and threat T-03). The real application in workerd
// with the local D1 database; the Have I Been Pwned range API is stubbed and emails are captured.
import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app.js';
import { sha1Hex } from '../auth/breached-password.js';
import { createWorkersPlatform } from '../platform.js';
import type { OutboundFetch, WorkerBindings } from '../platform.js';
import { POLICY_VERSIONS } from '../policies.js';
import { PUBLIC_ROUTES } from '../public-routes.js';
import { capturedEmails, clearCapturedEmails } from '../services/email/index.js';
import { betterAuthSession } from '../session.js';
import { testBindings } from '../test-support/bindings.js';
import { ManualClock } from '../test-support/manual-clock.js';

const ORIGIN = env.BETTER_AUTH_URL;
const SIGN_UP = '/api/v1/auth/sign-up/email';
const EMAIL = 'new.person@example.test';
const LETTERS = 'abcdefghijklmnopqrstuvwxyz';

/** A random passphrase of exactly `length` code points, so no credential literal is committed. */
function passphrase(length: number, alphabet = LETTERS): string {
  const characters = [...alphabet];
  const random = crypto.getRandomValues(new Uint32Array(length));
  return Array.from(random, (value) => characters[value % characters.length]).join('');
}

function validBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    email: EMAIL,
    password: passphrase(20),
    termsAccepted: true,
    termsVersion: POLICY_VERSIONS.terms,
    language: 'ar',
    ...overrides,
  };
}

interface Call {
  readonly url: string;
  readonly init: RequestInit;
}

/** Answers like the range API for a password that is not in the corpus, with padding entries. */
const notBreached: OutboundFetch = () =>
  Promise.resolve(
    new Response(
      '0018A45C4D1DEF81644B54AB7F969B88D65:1\r\n00D4F6E8FA6EECAD2A3AA415EEC418D38EC:0\r\n',
    ),
  );

function harness(rangeApi: OutboundFetch = notBreached, bindings: Record<string, unknown> = {}) {
  const calls: Call[] = [];
  const lines: string[] = [];
  const clock = new ManualClock();
  const app = createApp(
    (current: WorkerBindings, background) => ({
      ...createWorkersPlatform(current, background),
      fetch: (url, init) => {
        calls.push({ url, init });
        return rangeApi(url, init);
      },
      startDeadline: (ms) => clock.startDeadline(ms),
      writeLog: (line) => lines.push(line),
    }),
    betterAuthSession,
  );

  async function send(body: unknown, init: RequestInit = {}): Promise<Response> {
    const context = createExecutionContext();
    const response = await app.fetch(
      new Request(`${ORIGIN}${SIGN_UP}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: typeof body === 'string' ? body : JSON.stringify(body),
        ...init,
      }),
      testBindings(bindings),
      context,
    );
    // The verification email is sent after the response, as on Workers (waitUntil).
    await waitOnExecutionContext(context);
    return response;
  }

  return { send, calls, lines, clock };
}

async function count(table: string): Promise<number> {
  const row = await env.DB.prepare(`SELECT count(*) AS n FROM "${table}"`).first<{ n: number }>();
  return row?.n ?? -1;
}

async function storedHash(email = EMAIL): Promise<string | undefined> {
  const row = await env.DB.prepare(
    "SELECT a.password FROM account a JOIN user u ON u.id = a.user_id WHERE u.email = ? AND a.provider_id = 'credential'",
  )
    .bind(email)
    .first<{ password: string }>();
  return row?.password;
}

async function expectNothingCreated(): Promise<void> {
  expect(await count('user')).toBe(0);
  expect(await count('account')).toBe(0);
  expect(await count('verification')).toBe(0);
  expect(capturedEmails()).toEqual([]);
}

async function expectCheckInbox(response: Response): Promise<void> {
  expect(response.status).toBe(200);
  expect(response.headers.get('Content-Type')).toMatch(/^application\/json/);
  expect(await response.json()).toEqual({ result: 'check_inbox' });
}

async function expectProblem(
  response: Response,
  code: string,
  errors?: { field: string; code: string }[],
): Promise<void> {
  expect(response.status).toBe(400);
  expect(response.headers.get('Content-Type')).toBe('application/problem+json');
  const body = await response.json<Record<string, unknown>>();
  expect(body).toMatchObject({ type: 'about:blank', title: 'Bad Request', status: 400, code });
  expect(body['request_id']).toBe(response.headers.get('X-Request-Id'));
  // Never the library's own `{ message, code }` body.
  expect(body).not.toHaveProperty('message');
  if (errors === undefined) expect(body).not.toHaveProperty('errors');
  else expect(body['errors']).toEqual(errors);
}

beforeEach(() => {
  clearCapturedEmails();
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('POST /api/v1/auth/sign-up/email: new account (FR-001 criterion 1)', () => {
  it('valid_sign_up_creates_unverified_account_and_sends_email', async () => {
    const { send } = harness();
    const response = await send(validBody());
    await expectCheckInbox(response);

    const user = await env.DB.prepare('SELECT email, email_verified, language FROM user').first();
    expect(user).toEqual({ email: EMAIL, email_verified: 0, language: 'ar' });
    expect(await count('account')).toBe(1);
    expect(await count('session')).toBe(0);
    expect(response.headers.getSetCookie()).toEqual([]);
    expect(response.headers.get('set-auth-token')).toBeNull();

    const emails = capturedEmails();
    expect(emails).toHaveLength(1);
    const [email] = emails;
    expect(email?.to).toBe(EMAIL);
    // The language of the sign-up screen (FR-002 note).
    expect(email?.html).toContain('<html lang="ar" dir="rtl">');
    const link = /https:\/\/\S+?verify-email\?token=[^\s"<]+/.exec(email?.text ?? '')?.[0] ?? '';
    const url = new URL(link);
    expect(url.origin).toBe(ORIGIN);
    expect(url.pathname).toBe('/api/v1/auth/verify-email');
    expect(url.searchParams.get('token')).toMatch(/\S{20,}/);
  });

  it('the_email_is_in_english_when_the_sign_up_screen_was_english', async () => {
    const { send } = harness();
    await expectCheckInbox(await send(validBody({ language: 'en' })));
    expect(capturedEmails()[0]?.html).toContain('<html lang="en" dir="ltr">');
  });

  it('a_failed_email_send_still_answers_check_inbox_and_is_logged', async () => {
    // No sender configured in this environment: the send fails as `not_configured`.
    const { send, lines } = harness(notBreached, { EMAIL_CAPTURE: undefined });
    await expectCheckInbox(await send(validBody()));
    expect(await count('user')).toBe(1);
    const entries = lines.map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(entries).toContainEqual(
      expect.objectContaining({ level: 'error', error_code: 'email_not_configured' }),
    );
    expect(lines.join('\n')).not.toContain(EMAIL);
  });

  it('the_route_is_public_post_only', () => {
    expect(PUBLIC_ROUTES).toContainEqual({ method: 'POST', path: SIGN_UP });
    expect(PUBLIC_ROUTES.filter((route) => route.path === SIGN_UP)).toHaveLength(1);
  });

  it('a_get_on_the_sign_up_path_is_refused', async () => {
    const { send } = harness();
    const response = await send(undefined, { method: 'GET', body: null });
    expect(response.status).toBe(401);
  });
});

describe('password rules (NFR-017, FR-001 criterion 2)', () => {
  it('password_of_14_refused_and_15_accepted', async () => {
    const { send, calls } = harness();
    await expectProblem(await send(validBody({ password: passphrase(14) })), 'password_too_short');
    await expectNothingCreated();
    // The cheap rules come first: nothing is sent to the breach service for a refused length.
    expect(calls).toEqual([]);

    await expectCheckInbox(await send(validBody({ password: passphrase(15) })));
    expect(await count('user')).toBe(1);
  });

  it('an_empty_password_is_too_short', async () => {
    const { send } = harness();
    await expectProblem(await send(validBody({ password: '' })), 'password_too_short');
    await expectNothingCreated();
  });

  it('password_of_64_and_128_accepted', async () => {
    const { send } = harness();
    await expectCheckInbox(
      await send(validBody({ email: 'sixty-four@example.test', password: passphrase(64) })),
    );
    await expectCheckInbox(
      await send(validBody({ email: 'one-two-eight@example.test', password: passphrase(128) })),
    );
    expect(await count('user')).toBe(2);
  });

  it('password_of_129_refused_with_password_too_long', async () => {
    const { send, calls } = harness();
    await expectProblem(await send(validBody({ password: passphrase(129) })), 'password_too_long');
    await expectNothingCreated();
    expect(calls).toEqual([]);
  });

  it('arabic_passphrase_with_spaces_accepted', async () => {
    const { send } = harness();
    const arabic = `${passphrase(6, 'ابتثجحخدذرزسشصضطظعغفقكلمنهوي')} ${passphrase(6, 'ابتثجحخدذرزسشصضطظعغفقكلمنهوي')} ${passphrase(6, 'ابتثجحخدذرزسشصضطظعغفقكلمنهوي')}`;
    expect([...arabic]).toHaveLength(20);
    await expectCheckInbox(await send(validBody({ password: arabic })));
    expect(await storedHash()).toMatch(/^\$argon2id\$/);
  });

  it('length_counts_characters_not_utf16_units', async () => {
    const { send } = harness();
    // Each of these is one character and two UTF-16 units.
    const astral = '\u{1F600}\u{1F601}\u{1F602}\u{1F603}\u{1F604}\u{1F605}\u{1F606}\u{1F607}';
    await expectProblem(await send(validBody({ password: astral })), 'password_too_short');
    const many = Array.from({ length: 128 }, (_, index) =>
      String.fromCodePoint(0x1f600 + (index % 64)),
    ).join('');
    expect(many.length).toBe(256);
    await expectCheckInbox(await send(validBody({ password: many })));
  });

  it('no_composition_rules', async () => {
    const { send } = harness();
    await expectCheckInbox(await send(validBody({ password: passphrase(15, 'a') })));
  });

  it('a_password_that_is_not_a_string_is_validation_failed', async () => {
    const { send } = harness();
    await expectProblem(await send(validBody({ password: 123456789012345 })), 'validation_failed', [
      { field: 'password', code: 'invalid_type' },
    ]);
  });
});

describe('breached passwords (NFR-017; architecture "External services")', () => {
  it('breached_password_refused_with_password_compromised', async () => {
    const password = passphrase(20);
    const hash = await sha1Hex(password);
    const listed: OutboundFetch = () =>
      Promise.resolve(new Response(`0018A45C4D1DEF81644B54AB7F969B88D65:1\r\n${hash.slice(5)}:7`));
    const { send, calls, lines } = harness(listed);

    await expectProblem(await send(validBody({ password })), 'password_compromised');
    await expectNothingCreated();

    // k-anonymity: only the five-character prefix leaves the Worker.
    expect(calls).toHaveLength(1);
    const [call] = calls;
    expect(call?.url).toBe(`https://api.pwnedpasswords.com/range/${hash.slice(0, 5)}`);
    const outbound = JSON.stringify({
      url: call?.url,
      headers: [...new Headers(call?.init.headers)],
      body: call?.init.body ?? null,
    });
    expect(outbound).not.toContain(hash.slice(5));
    expect(outbound).not.toContain(password);
    expect(outbound).not.toContain(EMAIL);
    expect(lines.join('\n')).not.toContain(password);
    expect(lines.join('\n')).not.toContain(hash.slice(0, 5));
  });

  it('a_breached_password_is_refused_for_an_existing_email_too', async () => {
    await harness().send(validBody());
    const password = passphrase(20);
    const hash = await sha1Hex(password);
    const listed: OutboundFetch = () => Promise.resolve(new Response(`${hash.slice(5)}:2`));
    await expectProblem(
      await harness(listed).send(validBody({ password })),
      'password_compromised',
    );
  });

  it('a_padding_entry_for_the_password_is_not_a_breach', async () => {
    const password = passphrase(20);
    const hash = await sha1Hex(password);
    const padded: OutboundFetch = () => Promise.resolve(new Response(`${hash.slice(5)}:0`));
    await expectCheckInbox(await harness(padded).send(validBody({ password })));
  });

  it('breach_service_timeout_accepts_password_and_logs_warning', async () => {
    const hanging: OutboundFetch = (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => {
          reject(new DOMException('aborted', 'AbortError'));
        });
      });
    const { send, calls, clock, lines } = harness(hanging);
    const password = passphrase(20);
    const pending = send(validBody({ password }));
    await vi.waitFor(() => {
      expect(calls).toHaveLength(1);
    });
    expect(clock.started).toContain(3000);
    clock.advance(3000);

    await expectCheckInbox(await pending);
    expect(await count('user')).toBe(1);
    const entries = lines.map((line) => JSON.parse(line) as Record<string, unknown>);
    const warning = entries.find((entry) => entry['level'] === 'warn');
    expect(warning).toEqual({
      ts: expect.any(String) as string,
      level: 'warn',
      request_id: expect.stringMatching(/^[0-9a-f-]{36}$/) as string,
      error_code: 'breach_check_timeout',
    });
    const all = lines.join('\n');
    for (const secret of [password, EMAIL, (await sha1Hex(password)).slice(0, 5)]) {
      expect(all).not.toContain(secret);
    }
  });

  it.each([
    ['an error status', () => Promise.resolve(new Response('busy', { status: 503 }))],
    ['a network failure', () => Promise.reject(new TypeError('Network connection lost'))],
  ] as [string, OutboundFetch][])('the_check_fails_open_on_%s', async (_label, rangeApi) => {
    const { send, lines } = harness(rangeApi);
    await expectCheckInbox(await send(validBody()));
    expect(await count('user')).toBe(1);
    const warning = lines
      .map((line) => JSON.parse(line) as Record<string, unknown>)
      .find((entry) => entry['level'] === 'warn');
    expect(String(warning?.['error_code'])).toMatch(/^breach_check_/);
  });
});

describe('input validation (FR-001 criterion 3, FR-003 criterion 2)', () => {
  it('malformed_email_and_255_characters_refused', async () => {
    const { send, calls } = harness();
    for (const email of [
      'user@',
      'no-at-sign.example.test',
      '@example.test',
      '',
      'a b@example.test',
    ]) {
      await expectProblem(await send(validBody({ email })), 'validation_failed', [
        { field: 'email', code: expect.any(String) as string },
      ]);
    }
    const domain = '@example.test';
    const long = `${'a'.repeat(64)}.${'b'.repeat(255 - 65 - domain.length)}${domain}`;
    expect(long).toHaveLength(255);
    await expectProblem(await send(validBody({ email: long })), 'validation_failed', [
      { field: 'email', code: 'too_big' },
    ]);
    await expectNothingCreated();
    expect(calls).toEqual([]);
  });

  it('an_email_of_254_characters_is_accepted', async () => {
    const domain = '@example.test';
    const email = `${'a'.repeat(64)}.${'b'.repeat(254 - 65 - domain.length)}${domain}`;
    expect(email).toHaveLength(254);
    await expectCheckInbox(await harness().send(validBody({ email })));
    expect(await count('user')).toBe(1);
  });

  it('an_email_with_surrounding_spaces_is_refused_not_trimmed', async () => {
    const { send } = harness();
    await expectProblem(await send(validBody({ email: ` ${EMAIL} ` })), 'validation_failed', [
      { field: 'email', code: 'invalid_format' },
    ]);
    await expectNothingCreated();
  });

  it('terms_not_accepted_refused', async () => {
    const { send } = harness();
    for (const termsAccepted of [false, undefined, 'true', 1]) {
      await expectProblem(await send(validBody({ termsAccepted })), 'validation_failed', [
        { field: 'termsAccepted', code: expect.any(String) as string },
      ]);
    }
    await expectNothingCreated();
  });

  it('a_wrong_or_missing_terms_version_is_refused', async () => {
    const { send } = harness();
    for (const termsVersion of ['0', undefined, `${POLICY_VERSIONS.terms}x`]) {
      await expectProblem(await send(validBody({ termsVersion })), 'validation_failed', [
        { field: 'termsVersion', code: expect.any(String) as string },
      ]);
    }
    await expectNothingCreated();
  });

  it('an_unknown_or_missing_language_is_refused', async () => {
    const { send } = harness();
    for (const language of ['fr', 'AR', undefined]) {
      await expectProblem(await send(validBody({ language })), 'validation_failed', [
        { field: 'language', code: expect.any(String) as string },
      ]);
    }
    await expectNothingCreated();
  });

  it('unknown_fields_are_refused', async () => {
    const { send } = harness();
    for (const extra of [
      { name: 'Someone' },
      { image: 'https://example.test/x.png' },
      { callbackURL: 'https://elsewhere.example.test/' },
      { termsAcceptedAt: 1 },
      { birthDate: '2000-01-01' },
    ]) {
      const field = Object.keys(extra)[0] ?? '';
      await expectProblem(await send(validBody(extra)), 'validation_failed', [
        { field, code: 'unrecognized_keys' },
      ]);
    }
    await expectNothingCreated();
  });

  it('a_body_that_is_not_json_is_validation_failed', async () => {
    const { send } = harness();
    await expectProblem(await send('{"email":'), 'validation_failed', [
      { field: 'body', code: 'invalid_json' },
    ]);
    await expectNothingCreated();
  });

  it('a_form_encoded_body_is_refused', async () => {
    const { send } = harness();
    const response = await send(
      new URLSearchParams(validBody() as Record<string, string>).toString(),
      {
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      },
    );
    await expectProblem(response, 'validation_failed', [
      { field: 'body', code: 'unsupported_media_type' },
    ]);
    await expectNothingCreated();
  });

  it('a_body_without_a_content_type_is_refused', async () => {
    const { send } = harness();
    const response = await send(JSON.stringify(validBody()), { headers: {} });
    await expectProblem(response, 'validation_failed', [
      { field: 'body', code: 'unsupported_media_type' },
    ]);
    await expectNothingCreated();
  });
});

describe('existing email (FR-001 criterion 4, threat T-03)', () => {
  it('existing_email_returns_same_body_and_changes_nothing', async () => {
    const { send } = harness();
    const first = await send(validBody());
    const firstBody = await first.text();
    const hashBefore = await storedHash();
    const userBefore = await env.DB.prepare('SELECT * FROM user').first();
    clearCapturedEmails();

    const second = await send(validBody({ password: passphrase(30), language: 'en' }));
    expect(second.status).toBe(first.status);
    expect(await second.text()).toBe(firstBody);
    expect(second.headers.get('Content-Type')).toBe(first.headers.get('Content-Type'));

    expect(await count('user')).toBe(1);
    expect(await count('account')).toBe(1);
    expect(await storedHash()).toBe(hashBefore);
    expect(await env.DB.prepare('SELECT * FROM user').first()).toEqual(userBefore);
    // Nothing is sent to the address's owner (resending is T-026's route).
    expect(capturedEmails()).toEqual([]);
  });

  it('a_verified_existing_account_gets_the_same_body_and_no_email', async () => {
    const { send } = harness();
    await send(validBody());
    await env.DB.prepare('UPDATE user SET email_verified = 1').run();
    clearCapturedEmails();
    await expectCheckInbox(await send(validBody({ email: EMAIL.toUpperCase() })));
    expect(await count('user')).toBe(1);
    expect(capturedEmails()).toEqual([]);
  });

  it('the_existing_email_path_still_checks_the_password_rules', async () => {
    const { send } = harness();
    await send(validBody());
    await expectProblem(await send(validBody({ password: passphrase(3) })), 'password_too_short');
  });
});

describe('stored data (FR-003 criterion 4, NFR-023)', () => {
  it('account_stores_terms_time_and_version_and_no_birth_date', async () => {
    const before = Date.now();
    await expectCheckInbox(await harness().send(validBody()));
    const row = await env.DB.prepare('SELECT * FROM user').first<Record<string, unknown>>();
    expect(row?.['terms_version']).toBe(POLICY_VERSIONS.terms);
    expect(row?.['terms_accepted_at']).toBeGreaterThanOrEqual(before);
    expect(row?.['terms_accepted_at']).toBeLessThanOrEqual(Date.now());
    expect(row?.['name']).toBe('');
    expect(row?.['image']).toBeNull();
    expect(Object.keys(row ?? {}).sort()).toEqual([
      'created_at',
      'default_currency',
      'email',
      'email_verified',
      'id',
      'image',
      'language',
      'name',
      'terms_accepted_at',
      'terms_version',
      'updated_at',
    ]);
    expect(Object.keys(row ?? {}).some((column) => /birth|^dob$|^age$/i.test(column))).toBe(false);
  });

  it('email_stored_lower_cased', async () => {
    await expectCheckInbox(await harness().send(validBody({ email: 'New.Person@Example.TEST' })));
    expect(await env.DB.prepare('SELECT email FROM user').first()).toEqual({ email: EMAIL });
  });

  it('only_the_argon2id_hash_of_the_password_is_stored_and_nothing_is_logged', async () => {
    const password = passphrase(20);
    const { send, lines } = harness();
    await send(validBody({ password }));
    expect(await storedHash()).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    for (const table of ['user', 'account', 'session', 'verification']) {
      const { results } = await env.DB.prepare(`SELECT * FROM "${table}"`).all();
      expect(JSON.stringify(results), table).not.toContain(password);
    }
    const logged = lines.join('\n');
    expect(logged).not.toContain(password);
    expect(logged).not.toContain(EMAIL);
  });
});

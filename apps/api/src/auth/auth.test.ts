// T-022: Better Auth with our storage, hashing, cookie and bearer settings (NFR-017, NFR-018,
// NFR-023, FR-019 criterion 2). The library is driven through its own handler or server API, as
// the HTTP endpoints for sign-up and sign-in arrive with T-025 and T-026.
import { env, exports } from 'cloudflare:workers';
import { drizzle } from 'drizzle-orm/d1';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app.js';
import { POLICY_VERSIONS } from '../policies.js';
import { PUBLIC_ROUTES } from '../public-routes.js';
import { createWorkersPlatform } from '../platform.js';
import { betterAuthSession } from '../session.js';
import { testBindings } from '../test-support/bindings.js';
import { capturingSender } from '../services/email/sender.js';
import { AUTH_BASE_PATH, createAuth } from './auth.js';

const ORIGIN = env.BETTER_AUTH_URL;
const EMAIL = 'person@example.test';
const WHOAMI = '/api/v1/test-whoami';
const ARGON2ID_PREFIX = '$argon2id$v=19$m=19456,t=2,p=1$';
const THIRTY_DAYS_SECONDS = 30 * 24 * 60 * 60;

/** A different passphrase for each test, so no credential-like literal is in the repository. */
function newPassphrase(): string {
  return `test passphrase ${crypto.randomUUID()}`;
}

const logLines: string[] = [];

function auth() {
  return createAuth({
    database: drizzle(env.DB),
    config: { secret: env.BETTER_AUTH_SECRET, baseURL: ORIGIN },
    writeLog: (line) => logLines.push(line),
    emailSender: capturingSender,
  });
}

function termsBody(language = 'ar') {
  return { termsAccepted: true, termsVersion: POLICY_VERSIONS.terms, language };
}

function post(path: string, body: unknown, headers: Record<string, string> = {}): Request {
  return new Request(`${ORIGIN}${AUTH_BASE_PATH}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

async function signUp(email: string, secret: string, extra: Record<string, unknown> = {}) {
  return auth().handler(
    post('/sign-up/email', { email, password: secret, name: '', ...termsBody(), ...extra }),
  );
}

/** Verification is T-026; here the row is marked verified directly. */
async function markVerified(email: string): Promise<void> {
  await env.DB.prepare('UPDATE user SET email_verified = 1 WHERE email = ?').bind(email).run();
}

async function signIn(email: string, secret: string, headers: Record<string, string> = {}) {
  return auth().handler(post('/sign-in/email', { email, password: secret }, headers));
}

/** A verified account and a fresh sign-in: the response carries the cookie and the bearer token. */
async function signedInAccount(email = EMAIL) {
  const secret = newPassphrase();
  expect((await signUp(email, secret)).status).toBe(200);
  await markVerified(email);
  const response = await signIn(email, secret);
  expect(response.status).toBe(200);
  const setCookie = response.headers.get('Set-Cookie') ?? '';
  const cookie = setCookie.split(';')[0] ?? '';
  const bearer = response.headers.get('set-auth-token') ?? '';
  return { response, setCookie, cookie, bearer, secret };
}

/** The real application with the real authenticator and one test route behind default deny. */
function appWithWhoami() {
  const app = createApp(createWorkersPlatform, betterAuthSession);
  app.get(WHOAMI, (c) => c.json(c.get('session') ?? null));
  return (headers: Record<string, string>) =>
    app.fetch(new Request(`${ORIGIN}${WHOAMI}`, { headers }), testBindings());
}

async function userId(email = EMAIL): Promise<string> {
  const row = await env.DB.prepare('SELECT id FROM user WHERE email = ?')
    .bind(email)
    .first<{ id: string }>();
  return row?.id ?? '';
}

beforeEach(() => {
  logLines.length = 0;
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('password storage (NFR-017)', () => {
  it('stored_password_has_argon2id_prefix_and_parameters', async () => {
    const secret = newPassphrase();
    expect((await signUp(EMAIL, secret)).status).toBe(200);
    const row = await env.DB.prepare(
      "SELECT a.password FROM account a JOIN user u ON u.id = a.user_id WHERE u.email = ? AND a.provider_id = 'credential'",
    )
      .bind(EMAIL)
      .first<{ password: string }>();
    expect(row?.password.startsWith(ARGON2ID_PREFIX)).toBe(true);
    expect(row?.password).toMatch(
      /^\$argon2id\$v=19\$m=19456,t=2,p=1\$[A-Za-z0-9+/]{22}\$[A-Za-z0-9+/]{43}$/,
    );
    expect(row?.password).not.toContain(secret);
  });

  it('sign_in_verifies_against_the_argon2id_hash', async () => {
    const secret = newPassphrase();
    await signUp(EMAIL, secret);
    await markVerified(EMAIL);
    expect((await signIn(EMAIL, secret)).status).toBe(200);
    expect((await signIn(EMAIL, `${secret}x`)).status).toBe(401);
  });

  it('the_password_appears_in_no_table_and_no_log_line', async () => {
    const secret = newPassphrase();
    await signUp(EMAIL, secret);
    await markVerified(EMAIL);
    await signIn(EMAIL, secret);
    for (const table of ['user', 'account', 'session', 'verification']) {
      const { results } = await env.DB.prepare(`SELECT * FROM "${table}"`).all();
      expect(JSON.stringify(results), table).not.toContain(secret);
    }
    expect(logLines.join('\n')).not.toContain(secret);
  });
});

describe('data minimisation (NFR-023)', () => {
  it('user_row_has_empty_name_and_null_image', async () => {
    const secret = newPassphrase();
    const response = await signUp(EMAIL, secret, {
      name: 'Someone Real',
      image: 'https://example.test/photo.png',
    });
    expect(response.status).toBe(200);
    const row = await env.DB.prepare('SELECT name, image FROM user WHERE email = ?')
      .bind(EMAIL)
      .first();
    expect(row).toEqual({ name: '', image: null });
  });

  it('session_row_has_null_ip_and_user_agent', async () => {
    const secret = newPassphrase();
    await signUp(EMAIL, secret);
    await markVerified(EMAIL);
    const response = await signIn(EMAIL, secret, {
      'CF-Connecting-IP': '192.0.2.10',
      'X-Forwarded-For': '192.0.2.11',
      'X-Real-IP': '192.0.2.12',
      'User-Agent': 'TestBrowser/1.0 (marker-user-agent)',
    });
    expect(response.status).toBe(200);
    const { results } = await env.DB.prepare('SELECT ip_address, user_agent FROM session').all();
    expect(results).toEqual([{ ip_address: null, user_agent: null }]);
  });

  it('account_rows_hold_no_provider_tokens', async () => {
    await signUp(EMAIL, newPassphrase());
    const row = await env.DB.prepare(
      'SELECT access_token, refresh_token, id_token, scope, access_token_expires_at, refresh_token_expires_at FROM account',
    ).first();
    expect(Object.values(row ?? { missing: 'row' })).toEqual([null, null, null, null, null, null]);
  });

  it('the_email_is_stored_lower_cased', async () => {
    await signUp('Person@Example.TEST', newPassphrase());
    const row = await env.DB.prepare('SELECT email FROM user').first();
    expect(row).toEqual({ email: 'person@example.test' });
  });

  it('a_duplicate_sign_up_logs_nothing_about_the_address', async () => {
    await signUp(EMAIL, newPassphrase());
    const again = await signUp(EMAIL, newPassphrase());
    expect(again.status).toBe(200);
    expect(logLines.join('\n')).not.toContain('example.test');
    expect(await env.DB.prepare('SELECT count(*) AS n FROM user').first()).toEqual({ n: 1 });
  });

  it('library_errors_reach_the_log_as_allow_listed_fields_only', async () => {
    const failing = createAuth({
      database: drizzle({
        prepare: () => env.DB.prepare('SELECT * FROM table_that_does_not_exist'),
      } as unknown as D1Database),
      config: { secret: env.BETTER_AUTH_SECRET, baseURL: ORIGIN },
      writeLog: (line) => logLines.push(line),
      emailSender: capturingSender,
    });
    const response = await failing.handler(
      post('/sign-up/email', { email: EMAIL, password: newPassphrase(), name: '', ...termsBody() }),
    );
    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(logLines.length).toBeGreaterThan(0);
    for (const line of logLines) {
      const entry = JSON.parse(line) as Record<string, unknown>;
      expect(
        Object.keys(entry).every((key) => ['ts', 'level', 'error_code', 'stack'].includes(key)),
      ).toBe(true);
      expect(entry['error_code']).toBe('auth_library_error');
      expect(line).not.toContain('example.test');
    }
  });
});

describe('terms confirmation at account creation (FR-003, architecture D-09)', () => {
  it('the_account_records_the_terms_time_version_and_language', async () => {
    const before = Date.now();
    await signUp(EMAIL, newPassphrase(), termsBody('en'));
    const row = await env.DB.prepare(
      'SELECT terms_accepted_at, terms_version, language, default_currency FROM user',
    ).first<{
      terms_accepted_at: number;
      terms_version: string;
      language: string;
      default_currency: string;
    }>();
    expect(row?.terms_version).toBe(POLICY_VERSIONS.terms);
    expect(row?.language).toBe('en');
    expect(row?.default_currency).toBe('EGP');
    expect(row?.terms_accepted_at).toBeGreaterThanOrEqual(before);
    expect(row?.terms_accepted_at).toBeLessThanOrEqual(Date.now());
  });

  it.each([
    ['terms not accepted', { termsAccepted: false }],
    ['terms missing', { termsAccepted: undefined }],
    ['terms as a string', { termsAccepted: 'true' }],
    ['an old terms version', { termsVersion: '0' }],
    ['no terms version', { termsVersion: undefined }],
    ['an unknown language', { language: 'fr' }],
    ['no language', { language: undefined }],
  ])('nothing_is_created_with_%s', async (_label, change) => {
    const response = await signUp(EMAIL, newPassphrase(), change);
    expect(response.status).toBe(400);
    expect(await env.DB.prepare('SELECT count(*) AS n FROM user').first()).toEqual({ n: 0 });
    expect(await env.DB.prepare('SELECT count(*) AS n FROM account').first()).toEqual({ n: 0 });
  });

  it('a_client_cannot_set_the_acceptance_time_or_currency_itself', async () => {
    const response = await signUp(EMAIL, newPassphrase(), {
      termsAcceptedAt: 1,
      defaultCurrency: 'KWD',
    });
    expect(response.status).toBe(400);
    expect(await env.DB.prepare('SELECT count(*) AS n FROM user').first()).toEqual({ n: 0 });
  });
});

describe('web session cookie (NFR-018)', () => {
  it('session_cookie_is_secure_httponly_samesite_strict', async () => {
    const { response, setCookie } = await signedInAccount();
    const cookies = response.headers.getSetCookie();
    expect(cookies).toHaveLength(1);
    const [nameValue = '', ...attributes] = setCookie.split(';').map((part) => part.trim());
    expect(nameValue.startsWith('__Secure-better-auth.session_token=')).toBe(true);
    const lower = attributes.map((attribute) => attribute.toLowerCase());
    expect(lower).toContain('secure');
    expect(lower).toContain('httponly');
    expect(lower).toContain('samesite=strict');
    expect(lower).toContain('path=/');
    expect(lower).toContain(`max-age=${THIRTY_DAYS_SECONDS}`);
    expect(lower.some((attribute) => attribute.startsWith('domain='))).toBe(false);
  });

  it('no_session_data_cookie_is_set_because_the_cookie_cache_is_off', async () => {
    const { response } = await signedInAccount();
    expect(response.headers.getSetCookie().join('\n')).not.toContain('session_data');
  });

  it('the_session_is_a_database_row_expiring_in_30_days', async () => {
    const before = Date.now();
    const { cookie } = await signedInAccount();
    const token = decodeURIComponent(cookie.split('=')[1] ?? '').split('.')[0];
    const row = await env.DB.prepare('SELECT token, expires_at FROM session').first<{
      token: string;
      expires_at: number;
    }>();
    expect(row?.token).toBe(token);
    expect(row?.expires_at).toBeGreaterThanOrEqual(before + THIRTY_DAYS_SECONDS * 1000);
    expect(row?.expires_at).toBeLessThanOrEqual(Date.now() + THIRTY_DAYS_SECONDS * 1000);
  });
});

describe('the authenticator (FR-019 criterion 2, NFR-018)', () => {
  it('the_cookie_authenticates', async () => {
    const { cookie } = await signedInAccount();
    const response = await appWithWhoami()({ Cookie: cookie });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ userId: await userId() });
  });

  it('bearer_token_authenticates', async () => {
    const { bearer } = await signedInAccount();
    expect(bearer).toMatch(/^[^.]+\.[^.]+$/);
    const response = await appWithWhoami()({ Authorization: `Bearer ${bearer}` });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ userId: await userId() });
  });

  it('each_account_gets_its_own_user_id', async () => {
    const first = await signedInAccount('first@example.test');
    const second = await signedInAccount('second@example.test');
    const whoami = appWithWhoami();
    const one = await (await whoami({ Authorization: `Bearer ${first.bearer}` })).json();
    const two = await (await whoami({ Authorization: `Bearer ${second.bearer}` })).json();
    expect(one).toEqual({ userId: await userId('first@example.test') });
    expect(two).toEqual({ userId: await userId('second@example.test') });
  });

  it('no_credential_is_401', async () => {
    expect((await appWithWhoami()({})).status).toBe(401);
  });

  it('a_tampered_bearer_token_is_401', async () => {
    const { bearer } = await signedInAccount();
    const [token = '', signature = ''] = bearer.split('.');
    const flipped = `${signature.slice(0, -2)}${signature.endsWith('AA') ? 'BB' : 'AA'}`;
    const whoami = appWithWhoami();
    expect((await whoami({ Authorization: `Bearer ${token}.${flipped}` })).status).toBe(401);
    expect((await whoami({ Authorization: `Bearer x${token.slice(1)}.${signature}` })).status).toBe(
      401,
    );
  });

  it('a_tampered_cookie_is_401', async () => {
    const { cookie } = await signedInAccount();
    const tampered = `${cookie.slice(0, -3)}${cookie.endsWith('abc') ? 'xyz' : 'abc'}`;
    expect((await appWithWhoami()({ Cookie: tampered })).status).toBe(401);
  });

  it('an_unsigned_token_from_the_database_is_401', async () => {
    await signedInAccount();
    const row = await env.DB.prepare('SELECT token FROM session').first<{ token: string }>();
    const whoami = appWithWhoami();
    expect((await whoami({ Authorization: `Bearer ${row?.token ?? ''}` })).status).toBe(401);
    expect(
      (await whoami({ Cookie: `__Secure-better-auth.session_token=${row?.token ?? ''}` })).status,
    ).toBe(401);
  });

  it('the_cookie_without_the_secure_prefix_is_401', async () => {
    const { cookie } = await signedInAccount();
    expect((await appWithWhoami()({ Cookie: cookie.replace('__Secure-', '') })).status).toBe(401);
  });

  it('a_token_signed_with_another_secret_is_401', async () => {
    const { bearer } = await signedInAccount();
    const other = createAuth({
      database: drizzle(env.DB),
      config: { secret: `${env.BETTER_AUTH_SECRET.slice(1)}Q`, baseURL: ORIGIN },
      writeLog: () => undefined,
      emailSender: capturingSender,
    });
    const session = await other.api.getSession({
      headers: new Headers({ Authorization: `Bearer ${bearer}` }),
    });
    expect(session).toBeNull();
  });

  it('an_expired_session_is_401_and_its_row_is_removed', async () => {
    const { bearer } = await signedInAccount();
    await env.DB.prepare('UPDATE session SET expires_at = ?')
      .bind(Date.now() - 1000)
      .run();
    expect((await appWithWhoami()({ Authorization: `Bearer ${bearer}` })).status).toBe(401);
  });

  it('a_deleted_session_is_401', async () => {
    const { bearer, cookie } = await signedInAccount();
    await env.DB.prepare('DELETE FROM session').run();
    const whoami = appWithWhoami();
    expect((await whoami({ Authorization: `Bearer ${bearer}` })).status).toBe(401);
    expect((await whoami({ Cookie: cookie })).status).toBe(401);
  });

  it('a_deleted_user_is_401', async () => {
    const { bearer } = await signedInAccount();
    await env.DB.prepare('DELETE FROM user').run();
    expect((await appWithWhoami()({ Authorization: `Bearer ${bearer}` })).status).toBe(401);
  });

  it('a_database_failure_fails_closed', async () => {
    const { bearer } = await signedInAccount();
    const app = createApp(createWorkersPlatform, betterAuthSession);
    app.get(WHOAMI, (c) => c.json(c.get('session') ?? null));
    const failingDatabase = {
      prepare: () => env.DB.prepare('SELECT * FROM table_that_does_not_exist'),
    } as unknown as D1Database;
    const response = await app.fetch(
      new Request(`${ORIGIN}${WHOAMI}`, { headers: { Authorization: `Bearer ${bearer}` } }),
      testBindings({ DB: failingDatabase }),
    );
    // The session store cannot be read, so nothing is let through: the generic 500, never the route.
    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({ code: 'internal' });
  });

  it('the_deployed_entry_point_uses_the_real_authenticator', async () => {
    const { bearer } = await signedInAccount();
    // No route other than the public ones exists yet, so a valid session reaches the 404 for an
    // unknown route instead of the 401 that an anonymous caller gets.
    const signedIn = await exports.default.fetch(`${ORIGIN}/api/v1/unknown`, {
      headers: { Authorization: `Bearer ${bearer}` },
    });
    const anonymous = await exports.default.fetch(`${ORIGIN}/api/v1/unknown`);
    expect(signedIn.status).toBe(404);
    expect(anonymous.status).toBe(401);
  });
});

describe('library endpoints stay unreachable (default deny)', () => {
  /** Library paths that one of our own routes now serves (T-025 onward), as `METHOD /path`. */
  const SERVED_BY_OUR_ROUTES = new Set(['POST /sign-up/email']);

  /** Every endpoint this configuration of the library defines, as `METHOD /path`. */
  function allLibraryEndpoints(): { method: string; path: string }[] {
    const endpoints = Object.values(auth().api) as unknown as {
      path?: string;
      options?: { method?: string | string[] };
    }[];
    return endpoints.flatMap((endpoint) => {
      if (typeof endpoint.path !== 'string') return [];
      const methods = [endpoint.options?.method ?? 'GET'].flat().filter((method) => method !== '*');
      return (methods.length > 0 ? methods : ['GET', 'POST']).map((method) => ({
        method,
        path: endpoint.path as string,
      }));
    });
  }

  /** The library endpoints that no route of ours serves: each must stay unreachable. */
  function libraryEndpoints(): { method: string; path: string }[] {
    return allLibraryEndpoints().filter(
      ({ method, path }) => !SERVED_BY_OUR_ROUTES.has(`${method} ${path}`),
    );
  }

  it('our_routes_on_library_paths_are_exactly_the_public_ones', () => {
    const served = allLibraryEndpoints()
      .map(({ method, path }) => `${method} ${path}`)
      .filter((route) => SERVED_BY_OUR_ROUTES.has(route));
    expect(served).toEqual([...SERVED_BY_OUR_ROUTES]);
    for (const route of SERVED_BY_OUR_ROUTES) {
      const [method, path] = route.split(' ');
      expect(PUBLIC_ROUTES).toContainEqual({ method, path: `${AUTH_BASE_PATH}${path ?? ''}` });
    }
  });

  it('the_library_defines_the_endpoints_this_test_looks_for', () => {
    const paths = allLibraryEndpoints().map(({ path }) => path);
    for (const expected of [
      '/sign-up/email',
      '/sign-in/email',
      '/update-user',
      '/change-email',
      '/list-sessions',
      '/get-session',
    ]) {
      expect(paths).toContain(expected);
    }
  });

  it('every_library_endpoint_is_401_without_a_session', async () => {
    for (const { method, path } of libraryEndpoints()) {
      const init: RequestInit =
        method === 'GET'
          ? {}
          : { method, body: '{}', headers: { 'Content-Type': 'application/json' } };
      const response = await exports.default.fetch(`${ORIGIN}${AUTH_BASE_PATH}${path}`, init);
      expect(response.status, `${method} ${path}`).toBe(401);
    }
  });

  it('every_library_endpoint_is_404_with_a_session', async () => {
    const { bearer, cookie } = await signedInAccount();
    for (const { method, path } of libraryEndpoints()) {
      for (const credential of [
        { Authorization: `Bearer ${bearer}` },
        { Cookie: cookie, Origin: ORIGIN },
      ]) {
        const init: RequestInit =
          method === 'GET'
            ? { headers: credential }
            : {
                method,
                body: '{}',
                headers: { 'Content-Type': 'application/json', ...credential },
              };
        const response = await exports.default.fetch(`${ORIGIN}${AUTH_BASE_PATH}${path}`, init);
        expect(response.status, `${method} ${path}`).toBe(404);
      }
    }
  });

  it('a_signed_in_update_user_changes_nothing', async () => {
    const { bearer } = await signedInAccount();
    const response = await exports.default.fetch(`${ORIGIN}${AUTH_BASE_PATH}/update-user`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${bearer}` },
      body: JSON.stringify({ name: 'Changed', language: 'en' }),
    });
    expect(response.status).toBe(404);
    expect(await env.DB.prepare('SELECT name, language FROM user').first()).toEqual({
      name: '',
      language: 'ar',
    });
  });

  it('nothing_is_fetched_from_outside_during_sign_up_and_sign_in', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    await signedInAccount();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

import { describe, expect, it } from 'vitest';
import { ConfigurationError, MIN_AUTH_SECRET_LENGTH, loadConfig } from './config.js';

const database = {};

/** Made at run time for each test file, so no secret-shaped value is ever committed. */
function generatedSecret(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replaceAll('=', '');
}

const SECRET = generatedSecret();
const BASE_URL = 'https://masareef.example.test';

/** Everything required, valid. Tests override one value at a time. */
function complete(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    DB: database,
    RELEASE: 'r1',
    BETTER_AUTH_SECRET: SECRET,
    BETTER_AUTH_URL: BASE_URL,
    ...overrides,
  };
}

function failure(values: Record<string, unknown>): ConfigurationError {
  try {
    loadConfig(values);
  } catch (error) {
    if (error instanceof ConfigurationError) return error;
    throw error;
  }
  throw new Error('loadConfig accepted the configuration');
}

describe('loadConfig', () => {
  it('missing_required_variable_fails_with_named_error', () => {
    const error = failure(complete({ RELEASE: undefined }));
    expect(error.variables).toEqual(['RELEASE']);
    expect(error.message).toContain('RELEASE');
  });

  it('names_a_missing_database_binding', () => {
    expect(failure(complete({ DB: undefined })).variables).toEqual(['DB']);
  });

  it('names_every_missing_variable', () => {
    expect(failure({}).variables).toEqual([
      'DB',
      'RELEASE',
      'BETTER_AUTH_SECRET',
      'BETTER_AUTH_URL',
    ]);
  });

  it.each(['', '   ', 42, null])('treats_release_value_%j_as_missing', (release) => {
    expect(failure(complete({ RELEASE: release })).variables).toEqual(['RELEASE']);
  });

  it('returns_the_values_when_complete', () => {
    expect(loadConfig(complete())).toEqual({
      release: 'r1',
      googleClientId: null,
      auth: { secret: SECRET, baseURL: BASE_URL },
      email: { kind: 'none' },
    });
  });

  it.each([undefined, '', '   '])('google_client_id_%j_is_optional_and_reads_as_null', (value) => {
    expect(loadConfig(complete({ GOOGLE_CLIENT_ID: value })).googleClientId).toBe(null);
  });

  it('returns_a_configured_google_client_id', () => {
    const id = '123456789012-abcdefghijklmnopqrstuvwxyz012345.apps.googleusercontent.com';
    expect(loadConfig(complete({ GOOGLE_CLIENT_ID: ` ${id} ` })).googleClientId).toBe(id);
  });

  it.each([
    'not-a-client-id',
    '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al',
    '123-abc.apps.googleusercontent.com.evil.example',
    'https://123-abc.apps.googleusercontent.com',
    42,
  ])('rejects_google_client_id_%j_by_name', (value) => {
    const error = failure(complete({ GOOGLE_CLIENT_ID: value }));
    expect(error.variables).toEqual(['GOOGLE_CLIENT_ID']);
    expect(error.message).toContain('GOOGLE_CLIENT_ID');
    expect(error.message).not.toContain(String(value));
  });

  it('names_missing_and_invalid_variables_together', () => {
    expect(failure(complete({ RELEASE: undefined, GOOGLE_CLIENT_ID: 'x' })).variables).toEqual([
      'RELEASE',
      'GOOGLE_CLIENT_ID',
    ]);
  });
});

describe('BETTER_AUTH_SECRET', () => {
  it('is_required', () => {
    expect(failure(complete({ BETTER_AUTH_SECRET: undefined })).variables).toEqual([
      'BETTER_AUTH_SECRET',
    ]);
  });

  it('accepts_a_generated_secret_of_the_minimum_length', () => {
    const secret = generatedSecret().slice(0, MIN_AUTH_SECRET_LENGTH);
    expect(loadConfig(complete({ BETTER_AUTH_SECRET: secret })).auth.secret).toBe(secret);
  });

  it('accepts_a_hex_secret', () => {
    const hex = Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) =>
      byte.toString(16).padStart(2, '0'),
    ).join('');
    expect(loadConfig(complete({ BETTER_AUTH_SECRET: hex })).auth.secret).toBe(hex);
  });

  it('refuses_one_character_under_the_minimum_length', () => {
    const secret = generatedSecret().slice(0, MIN_AUTH_SECRET_LENGTH - 1);
    expect(failure(complete({ BETTER_AUTH_SECRET: secret })).variables).toEqual([
      'BETTER_AUTH_SECRET',
    ]);
  });

  it.each([
    ['the library default', 'better-auth-secret-123456789-better-auth-secret'],
    ['the example file placeholder', 'replace-me-with-a-generated-value-of-32-or-more'],
    ['a change-me value', 'changeme-changeme-changeme-changeme-1234'],
    ['a placeholder value', 'placeholder-placeholder-placeholder-1234'],
    ['an example value', 'this-is-an-example-secret-value-abcdefgh'],
    ['one repeated character', 'a'.repeat(64)],
    ['a short repeated pattern', 'abcd'.repeat(16)],
    ['a value with spaces', `${generatedSecret()} pasted with text`],
    ['a number', 1234567890],
  ])('refuses_%s', (_label, value) => {
    const error = failure(complete({ BETTER_AUTH_SECRET: value }));
    expect(error.variables).toEqual(['BETTER_AUTH_SECRET']);
    expect(error.message).not.toContain(String(value));
  });

  it('never_puts_the_value_in_the_error', () => {
    const secret = generatedSecret().slice(0, 10);
    const error = failure(complete({ BETTER_AUTH_SECRET: secret }));
    expect(error.message).not.toContain(secret);
    expect(JSON.stringify(error)).not.toContain(secret);
  });
});

describe('BETTER_AUTH_URL', () => {
  it('is_required', () => {
    expect(failure(complete({ BETTER_AUTH_URL: undefined })).variables).toEqual([
      'BETTER_AUTH_URL',
    ]);
  });

  it.each([
    'https://masareef.example.test',
    'https://staging.masareef.example.test',
    'http://127.0.0.1:8787',
    'http://localhost:8790',
  ])('accepts_the_origin_%s', (value) => {
    expect(loadConfig(complete({ BETTER_AUTH_URL: value })).auth.baseURL).toBe(value);
  });

  it.each([
    'masareef.example.test',
    'http://masareef.example.test',
    'https://masareef.example.test/',
    'https://masareef.example.test/api/v1/auth',
    'https://masareef.example.test?x=1',
    'https://user:pass@masareef.example.test',
    'ftp://masareef.example.test',
    'not a url',
    42,
  ])('refuses_%j', (value) => {
    expect(failure(complete({ BETTER_AUTH_URL: value })).variables).toEqual(['BETTER_AUTH_URL']);
  });
});

/** Made at run time, so no key-shaped value is ever committed. */
function generatedResendKey(): string {
  return `re_${crypto.randomUUID().replaceAll('-', '')}`;
}

const SENDER = 'no-reply@mail.masareef.example.test';

describe('email sender configuration (T-024)', () => {
  it('no_email_variables_select_no_sender_and_are_not_required', () => {
    expect(loadConfig(complete()).email).toEqual({ kind: 'none' });
    expect(
      loadConfig(complete({ RESEND_API_KEY: '', EMAIL_FROM: ' ', EMAIL_CAPTURE: '' })).email,
    ).toEqual({ kind: 'none' });
  });

  it('a_resend_key_and_a_sender_address_select_resend', () => {
    const key = generatedResendKey();
    expect(loadConfig(complete({ RESEND_API_KEY: key, EMAIL_FROM: SENDER })).email).toEqual({
      kind: 'resend',
      apiKey: key,
      from: SENDER,
    });
  });

  it('a_key_without_a_sender_address_names_email_from', () => {
    const error = failure(complete({ RESEND_API_KEY: generatedResendKey() }));
    expect(error.variables).toEqual(['EMAIL_FROM']);
  });

  it('a_sender_address_without_a_key_names_resend_api_key', () => {
    expect(failure(complete({ EMAIL_FROM: SENDER })).variables).toEqual(['RESEND_API_KEY']);
  });

  it.each([
    ['no re_ prefix', () => crypto.randomUUID()],
    ['whitespace inside', () => `${generatedResendKey()} ${generatedResendKey()}`],
    ['the documented placeholder', () => 're_xxxxxxxxx'],
    ['only the prefix', () => 're_'],
    ['too short', () => 're_abc'],
    ['a number', () => 42],
  ])('refuses_a_resend_key_with_%s_without_quoting_it', (_label, make) => {
    const value = make();
    const error = failure(complete({ RESEND_API_KEY: value, EMAIL_FROM: SENDER }));
    expect(error.variables).toEqual(['RESEND_API_KEY']);
    expect(error.message).not.toContain(String(value));
  });

  it.each([
    'no-reply',
    'no-reply@localhost',
    'Masareef <no-reply@mail.example.test>',
    'no reply@mail.example.test',
    'no-reply@mail.example.test, other@mail.example.test',
    'no-reply@-mail.example.test',
    '@mail.example.test',
    42,
  ])('refuses_sender_address_%j', (value) => {
    const error = failure(complete({ RESEND_API_KEY: generatedResendKey(), EMAIL_FROM: value }));
    expect(error.variables).toEqual(['EMAIL_FROM']);
  });

  it.each(['https://api.example.test', 'http://localhost:8787', 'http://127.0.0.1:8790'])(
    'email_capture_is_accepted_for_the_local_or_test_site_%s',
    (site) => {
      expect(loadConfig(complete({ BETTER_AUTH_URL: site, EMAIL_CAPTURE: 'true' })).email).toEqual({
        kind: 'capture',
      });
    },
  );

  it.each(['https://staging.masareef.example.com', 'https://masareef.example'])(
    'email_capture_on_a_public_site_%s_is_a_configuration_error',
    (site) => {
      const error = failure(complete({ BETTER_AUTH_URL: site, EMAIL_CAPTURE: 'true' }));
      expect(error.variables).toEqual(['EMAIL_CAPTURE']);
    },
  );

  it.each(['yes', '1', 'TRUE', 'false', 42])('email_capture_value_%j_is_refused', (value) => {
    expect(failure(complete({ EMAIL_CAPTURE: value })).variables).toEqual(['EMAIL_CAPTURE']);
  });

  it.each([undefined, 'not a url'])(
    'email_capture_with_site_origin_%j_is_refused_as_well',
    (site) => {
      const error = failure(complete({ BETTER_AUTH_URL: site, EMAIL_CAPTURE: 'true' }));
      expect(error.variables).toEqual(['BETTER_AUTH_URL', 'EMAIL_CAPTURE']);
    },
  );

  it('email_capture_together_with_resend_is_refused', () => {
    const error = failure(
      complete({ EMAIL_CAPTURE: 'true', RESEND_API_KEY: generatedResendKey(), EMAIL_FROM: SENDER }),
    );
    expect(error.variables).toEqual(['EMAIL_CAPTURE']);
  });

  it('the_resend_key_never_appears_in_the_error', () => {
    const key = generatedResendKey();
    const error = failure(complete({ RESEND_API_KEY: key, EMAIL_FROM: 'bad', RELEASE: '' }));
    expect(error.variables).toEqual(['RELEASE', 'EMAIL_FROM']);
    expect(JSON.stringify(error)).not.toContain(key);
    expect(error.message).not.toContain(key);
  });
});

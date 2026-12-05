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

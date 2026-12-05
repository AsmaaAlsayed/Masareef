import { argon2id } from '@noble/hashes/argon2.js';
import { describe, expect, it } from 'vitest';
import { ARGON2ID_PARAMETERS, hashPassword, verifyPassword } from './password.js';

/** `$argon2id$v=19$m=19456,t=2,p=1$<16-byte salt>$<32-byte hash>`, base64 without padding. */
const ENCODED = /^\$argon2id\$v=19\$m=19456,t=2,p=1\$([A-Za-z0-9+/]{22})\$([A-Za-z0-9+/]{43})$/;

/** 64 Arabic letters: 128 bytes in UTF-8, past bcrypt's 72-byte limit (ADR 0005). */
const ARABIC_64 = 'كلمة سر طويلة جدا للتجربة '.repeat(3).slice(0, 64);

function fromBase64(text: string): Uint8Array {
  return Uint8Array.from(atob(text), (character) => character.charCodeAt(0));
}

function toBase64(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replaceAll('=', '');
}

describe('password hashing (NFR-017, ADR 0005)', () => {
  it('uses_owasp_minimum_parameters', () => {
    expect(ARGON2ID_PARAMETERS).toEqual({ m: 19_456, t: 2, p: 1, saltBytes: 16, hashBytes: 32 });
  });

  it('hash_is_the_standard_encoded_argon2id_string', async () => {
    expect(await hashPassword('correct horse battery staple')).toMatch(ENCODED);
  });

  it('hash_is_argon2id_of_the_utf8_password_with_the_stored_salt', async () => {
    const encoded = await hashPassword(ARABIC_64);
    const [, salt = '', hash = ''] = ENCODED.exec(encoded) ?? [];
    const expected = argon2id(new TextEncoder().encode(ARABIC_64), fromBase64(salt), {
      m: 19_456,
      t: 2,
      p: 1,
      dkLen: 32,
    });
    expect(hash).toBe(toBase64(expected));
  });

  it('hash_verify_round_trip_with_64_arabic_characters', async () => {
    expect(ARABIC_64).toHaveLength(64);
    expect(new TextEncoder().encode(ARABIC_64).byteLength).toBeGreaterThan(72);
    const encoded = await hashPassword(ARABIC_64);
    expect(await verifyPassword({ hash: encoded, password: ARABIC_64 })).toBe(true);
    expect(await verifyPassword({ hash: encoded, password: `${ARABIC_64.slice(0, 63)}ب` })).toBe(
      false,
    );
  });

  it('each_hash_has_its_own_random_salt', async () => {
    const first = await hashPassword('the same password twice');
    const second = await hashPassword('the same password twice');
    expect(first).not.toBe(second);
    expect(ENCODED.exec(first)?.[1]).not.toBe(ENCODED.exec(second)?.[1]);
  });

  it('nothing_is_truncated_at_128_characters', async () => {
    const long = 'x'.repeat(127);
    const encoded = await hashPassword(`${long}a`);
    expect(await verifyPassword({ hash: encoded, password: `${long}a` })).toBe(true);
    expect(await verifyPassword({ hash: encoded, password: `${long}b` })).toBe(false);
    expect(await verifyPassword({ hash: encoded, password: long })).toBe(false);
  });

  it('spaces_and_letter_case_matter', async () => {
    const encoded = await hashPassword('Two Words');
    expect(await verifyPassword({ hash: encoded, password: 'Two Words' })).toBe(true);
    expect(await verifyPassword({ hash: encoded, password: 'two words' })).toBe(false);
    expect(await verifyPassword({ hash: encoded, password: 'Two Words ' })).toBe(false);
  });

  it('verifies_with_the_parameters_stored_in_the_hash', async () => {
    // A hash made with stronger settings still verifies, so the parameters can be raised later
    // without locking out existing accounts.
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const hash = argon2id('raised settings', salt, { m: 32_768, t: 3, p: 1, dkLen: 32 });
    const encoded = `$argon2id$v=19$m=32768,t=3,p=1$${toBase64(salt)}$${toBase64(hash)}`;
    expect(await verifyPassword({ hash: encoded, password: 'raised settings' })).toBe(true);
  });

  it.each([
    ['an empty string', ''],
    ['a scrypt hash in the library default format', 'aabbccdd:eeff0011'],
    ['argon2i', '$argon2i$v=19$m=19456,t=2,p=1$c2FsdHNhbHRzYWx0c2FsdA$aGFzaA'],
    ['another version', '$argon2id$v=16$m=19456,t=2,p=1$c2FsdHNhbHRzYWx0c2FsdA$aGFzaA'],
    ['missing parameters', '$argon2id$v=19$c2FsdHNhbHRzYWx0c2FsdA$aGFzaA'],
    ['memory over the bound', '$argon2id$v=19$m=999999999,t=2,p=1$c2FsdHNhbHRzYWx0c2FsdA$aGFzaA'],
    ['time over the bound', '$argon2id$v=19$m=19456,t=99,p=1$c2FsdHNhbHRzYWx0c2FsdA$aGFzaA'],
    ['invalid base64', '$argon2id$v=19$m=19456,t=2,p=1$!!!!$aGFzaA'],
  ])('a_malformed_stored_hash_never_verifies: %s', async (_label, encoded) => {
    expect(await verifyPassword({ hash: encoded, password: 'anything' })).toBe(false);
  });
});

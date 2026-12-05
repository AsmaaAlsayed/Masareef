// Password storage (NFR-017, ADR 0005): Argon2id at OWASP's minimum parameters from @noble/hashes,
// in the standard encoded form `$argon2id$v=19$m=…,t=…,p=…$<salt>$<hash>` (base64, no padding), so
// another Argon2 implementation could verify the stored values. Only the encoding is ours.
import { argon2id } from '@noble/hashes/argon2.js';
import { constantTimeEqual } from 'better-auth/crypto';

export const ARGON2ID_PARAMETERS = {
  /** Memory in KiB (19 MiB). */
  m: 19_456,
  t: 2,
  p: 1,
  saltBytes: 16,
  hashBytes: 32,
} as const;

/** Argon2 version 1.3, the only one written or read. */
const VERSION = 19;

/**
 * Stored hashes are ours, but a hash is still checked before it decides how much work to do, so a
 * damaged row cannot make one sign-in take seconds of CPU or more memory than a Worker has.
 */
const MAX_VERIFY = { m: 65_536, t: 4, p: 1 } as const;

const ENCODED =
  /^\$argon2id\$v=(\d+)\$m=(\d{1,9}),t=(\d{1,3}),p=(\d{1,3})\$([A-Za-z0-9+/]+)\$([A-Za-z0-9+/]+)$/;

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('=', '');
}

function fromBase64(text: string): Uint8Array | undefined {
  try {
    return Uint8Array.from(atob(text), (character) => character.charCodeAt(0));
  } catch {
    return undefined;
  }
}

/**
 * The synchronous variant on purpose: the async one decides when to yield by reading Date.now(),
 * which does not advance during CPU work on Workers, so there it would only add overhead.
 */
function derive(password: string, salt: Uint8Array, m: number, t: number, p: number): Uint8Array {
  return argon2id(new TextEncoder().encode(password), salt, {
    m,
    t,
    p,
    version: VERSION,
    dkLen: ARGON2ID_PARAMETERS.hashBytes,
  });
}

export function hashPassword(password: string): Promise<string> {
  const { m, t, p, saltBytes } = ARGON2ID_PARAMETERS;
  const salt = crypto.getRandomValues(new Uint8Array(saltBytes));
  const hash = derive(password, salt, m, t, p);
  return Promise.resolve(
    `$argon2id$v=${VERSION}$m=${m},t=${t},p=${p}$${toBase64(salt)}$${toBase64(hash)}`,
  );
}

/** False for a wrong password and for anything that is not a hash this module could have made. */
export function verifyPassword({
  hash: encoded,
  password,
}: {
  hash: string;
  password: string;
}): Promise<boolean> {
  const match = ENCODED.exec(encoded);
  if (match === null) return Promise.resolve(false);
  const [, version, memory, time, lanes, saltText = '', hashText = ''] = match;
  const [m, t, p] = [Number(memory), Number(time), Number(lanes)];
  if (Number(version) !== VERSION || m > MAX_VERIFY.m || t > MAX_VERIFY.t || p > MAX_VERIFY.p) {
    return Promise.resolve(false);
  }
  const salt = fromBase64(saltText);
  const stored = fromBase64(hashText);
  if (salt === undefined || stored?.byteLength !== ARGON2ID_PARAMETERS.hashBytes) {
    return Promise.resolve(false);
  }
  if (salt.byteLength < 8 || t < 1 || p < 1 || m < 8 * p) return Promise.resolve(false);
  return Promise.resolve(constantTimeEqual(derive(password, salt, m, t, p), stored));
}

// The breached-password check (NFR-017; architecture "External services": Have I Been Pwned range
// API, k-anonymity, 3-second timeout, fails open). Our own code rather than Better Auth's
// `haveIBeenPwned` plugin: in better-auth 1.7.29 the plugin calls the global fetch with no timeout
// and turns any failure into a 500, which would let an outside service block every sign-up.
//
// Request shape from haveibeenpwned.com/API/v3, "Searching by range" (read 2026-12-07):
// `GET https://api.pwnedpasswords.com/range/{first 5 hex characters of the SHA-1}`, no API key, no
// rate limit; the answer is one `SUFFIX:COUNT` line per hash in the range. With `Add-Padding: true`
// the answer is padded to 800 to 1,000 lines with entries whose count is 0, which "can be
// discarded", so an observer of the encrypted response size learns nothing about the prefix. A
// User-Agent is not required for this endpoint but identifying the application is recommended.
import type { Deadline, OutboundFetch } from '../platform.js';

export const PWNED_RANGE_ENDPOINT = 'https://api.pwnedpasswords.com/range/';

/** Architecture C5: every outbound call has a 3-second timeout. */
export const BREACH_CHECK_TIMEOUT_MS = 3000;

const PREFIX_LENGTH = 5;
const USER_AGENT = 'masareef-api';

export type BreachCheckFailure = 'timeout' | 'provider_error' | 'network_error';

export type BreachCheckResult =
  | { readonly result: 'breached' }
  | { readonly result: 'not_breached' }
  | {
      readonly result: 'unavailable';
      readonly reason: BreachCheckFailure;
      /** The service's HTTP status, for `provider_error` only. */
      readonly providerStatus?: number;
    };

export interface BreachCheckDependencies {
  readonly fetch: OutboundFetch;
  readonly startDeadline: (milliseconds: number) => Deadline;
}

/** SHA-1 of the UTF-8 bytes, as upper-case hex: the form the range API is keyed by. */
export async function sha1Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase();
}

/** Padding entries have a count of 0 and are not breaches. */
function isListed(body: string, suffix: string): boolean {
  for (const line of body.split(/\r?\n/)) {
    const separator = line.indexOf(':');
    if (separator < 0 || line.slice(0, separator).trim().toUpperCase() !== suffix) continue;
    const count = Number(line.slice(separator + 1).trim());
    return Number.isSafeInteger(count) && count > 0;
  }
  return false;
}

const TIMED_OUT: BreachCheckResult = { result: 'unavailable', reason: 'timeout' };

/**
 * Never throws and never sends more than the five-character prefix. The caller decides what an
 * unavailable service means (sign-up: accept and log a warning).
 */
export async function checkBreachedPassword(
  password: string,
  { fetch, startDeadline }: BreachCheckDependencies,
): Promise<BreachCheckResult> {
  const hash = await sha1Hex(password);
  const prefix = hash.slice(0, PREFIX_LENGTH);
  const suffix = hash.slice(PREFIX_LENGTH);

  const controller = new AbortController();
  const deadline = startDeadline(BREACH_CHECK_TIMEOUT_MS);
  const timedOut = deadline.expired.then(() => {
    controller.abort();
    return TIMED_OUT;
  });

  const attempt = async (): Promise<BreachCheckResult> => {
    try {
      const response = await fetch(`${PWNED_RANGE_ENDPOINT}${prefix}`, {
        method: 'GET',
        headers: { 'Add-Padding': 'true', 'User-Agent': USER_AGENT },
        signal: controller.signal,
      });
      if (!response.ok) {
        await response.body?.cancel();
        return { result: 'unavailable', reason: 'provider_error', providerStatus: response.status };
      }
      // Read under the same deadline: a body that never ends counts as a timeout.
      const body = await response.text();
      return isListed(body, suffix) ? { result: 'breached' } : { result: 'not_breached' };
    } catch {
      return controller.signal.aborted
        ? TIMED_OUT
        : { result: 'unavailable', reason: 'network_error' };
    }
  };

  try {
    return await Promise.race([attempt(), timedOut]);
  } finally {
    deadline.cancel();
  }
}

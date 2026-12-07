// T-025: the breached-password check against the Have I Been Pwned range API (NFR-017), with the
// service stubbed: nothing here calls it for real.
import { describe, expect, it, vi } from 'vitest';
import type { OutboundFetch } from '../platform.js';
import { ManualClock } from '../test-support/manual-clock.js';
import {
  BREACH_CHECK_TIMEOUT_MS,
  PWNED_RANGE_ENDPOINT,
  checkBreachedPassword,
  sha1Hex,
} from './breached-password.js';

/** The FIPS 180 test vector for SHA-1("abc"); used as a hash input only, never as a password. */
const ABC_SHA1 = 'A9993E364706816ABA3E25717850C26C9CD0D89D';

interface Call {
  readonly url: string;
  readonly init: RequestInit;
}

function answering(body: () => string, status = 200): { fetch: OutboundFetch; calls: Call[] } {
  const calls: Call[] = [];
  return {
    calls,
    fetch: (url, init) => {
      calls.push({ url, init });
      return Promise.resolve(new Response(body(), { status }));
    },
  };
}

function check(password: string, fetch: OutboundFetch, clock = new ManualClock()) {
  return checkBreachedPassword(password, {
    fetch,
    startDeadline: (ms) => clock.startDeadline(ms),
  });
}

describe('breached-password check (NFR-017, architecture "External services")', () => {
  it('sha1_is_upper_case_hex_of_the_utf8_bytes', async () => {
    expect(await sha1Hex('abc')).toBe(ABC_SHA1);
    // UTF-8, not UTF-16: an Arabic letter is two bytes.
    const utf8 = await crypto.subtle.digest('SHA-1', new Uint8Array([0xd8, 0xa8]));
    const expected = [...new Uint8Array(utf8)]
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase();
    expect(await sha1Hex('ب')).toBe(expected);
  });

  it('only_the_first_five_hex_characters_leave_the_worker', async () => {
    const { fetch, calls } = answering(() => '');
    await check('abc', fetch);
    expect(PWNED_RANGE_ENDPOINT).toBe('https://api.pwnedpasswords.com/range/');
    expect(calls).toHaveLength(1);
    const [call] = calls;
    expect(call?.url).toBe(`https://api.pwnedpasswords.com/range/${ABC_SHA1.slice(0, 5)}`);
    expect(call?.init.method ?? 'GET').toBe('GET');
    expect(call?.init.body ?? null).toBeNull();
    const headers = new Headers(call?.init.headers);
    expect(headers.get('Add-Padding')).toBe('true');
    expect(headers.get('User-Agent')).toMatch(/^masareef/);
    const sent = JSON.stringify({ url: call?.url, headers: [...headers] });
    expect(sent).not.toContain(ABC_SHA1.slice(5));
    expect(sent).not.toContain('abc');
    expect(call?.init.signal).toBeInstanceOf(AbortSignal);
  });

  it('a_listed_suffix_with_a_count_is_breached', async () => {
    const suffix = ABC_SHA1.slice(5);
    const { fetch } = answering(() => `0018A45C4D1DEF81644B54AB7F969B88D65:1\r\n${suffix}:42\r\n`);
    await expect(check('abc', fetch)).resolves.toEqual({ result: 'breached' });
  });

  it('the_suffix_is_compared_without_regard_to_case', async () => {
    const { fetch } = answering(() => `${ABC_SHA1.slice(5).toLowerCase()}:3`);
    await expect(check('abc', fetch)).resolves.toEqual({ result: 'breached' });
  });

  it('a_padding_entry_with_count_zero_is_not_breached', async () => {
    const { fetch } = answering(() => `${ABC_SHA1.slice(5)}:0\r\n`);
    await expect(check('abc', fetch)).resolves.toEqual({ result: 'not_breached' });
  });

  it('an_absent_suffix_is_not_breached_and_the_deadline_is_cancelled', async () => {
    const clock = new ManualClock();
    const { fetch } = answering(() => '0018A45C4D1DEF81644B54AB7F969B88D65:1\n');
    await expect(check('abc', fetch, clock)).resolves.toEqual({ result: 'not_breached' });
    expect(clock.started).toEqual([BREACH_CHECK_TIMEOUT_MS]);
    expect(clock.cancelled).toBe(1);
  });

  it('times_out_after_3_seconds_as_unavailable', async () => {
    expect(BREACH_CHECK_TIMEOUT_MS).toBe(3000);
    const clock = new ManualClock();
    let signal: AbortSignal | undefined;
    const hanging: OutboundFetch = (_url, init) => {
      signal = init.signal ?? undefined;
      return new Promise((_resolve, reject) => {
        signal?.addEventListener('abort', () => {
          reject(new DOMException('aborted', 'AbortError'));
        });
      });
    };
    let settled = false;
    const pending = check('abc', hanging, clock).finally(() => {
      settled = true;
    });
    await vi.waitFor(() => {
      expect(signal).toBeDefined();
    });
    clock.advance(BREACH_CHECK_TIMEOUT_MS - 1);
    await Promise.resolve();
    expect(settled).toBe(false);
    clock.advance(1);
    await expect(pending).resolves.toEqual({ result: 'unavailable', reason: 'timeout' });
    expect(signal?.aborted).toBe(true);
  });

  it('a_body_that_never_ends_also_times_out', async () => {
    const clock = new ManualClock();
    const endless: OutboundFetch = () =>
      Promise.resolve(new Response(new ReadableStream({ start: () => undefined })));
    let called = false;
    const pending = check(
      'abc',
      (url, init) => {
        called = true;
        return endless(url, init);
      },
      clock,
    );
    await vi.waitFor(() => {
      expect(called).toBe(true);
    });
    clock.advance(BREACH_CHECK_TIMEOUT_MS);
    await expect(pending).resolves.toEqual({ result: 'unavailable', reason: 'timeout' });
  });

  it.each([400, 403, 404, 429, 500, 503])('status_%i_is_unavailable', async (status) => {
    const { fetch } = answering(() => `${ABC_SHA1.slice(5)}:9`, status);
    await expect(check('abc', fetch)).resolves.toEqual({
      result: 'unavailable',
      reason: 'provider_error',
      providerStatus: status,
    });
  });

  it('a_failed_connection_is_unavailable', async () => {
    const failing: OutboundFetch = () => Promise.reject(new TypeError('Network connection lost'));
    await expect(check('abc', failing)).resolves.toEqual({
      result: 'unavailable',
      reason: 'network_error',
    });
  });

  it('a_fetch_that_throws_synchronously_is_unavailable', async () => {
    const throwing: OutboundFetch = () => {
      throw new TypeError('bad header');
    };
    await expect(check('abc', throwing)).resolves.toEqual({
      result: 'unavailable',
      reason: 'network_error',
    });
  });
});

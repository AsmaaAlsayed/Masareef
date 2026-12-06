import { describe, expect, it } from 'vitest';
import { ManualClock } from '../../test-support/manual-clock.js';
import { RESEND_ENDPOINT, RESEND_TIMEOUT_MS, createResendSender } from './resend.js';
import type { OutboundFetch } from './resend.js';
import type { EmailMessage } from './sender.js';

/** Made at run time, so no key-shaped value is ever committed. */
const API_KEY = `re_${crypto.randomUUID().replaceAll('-', '')}`;
const FROM = 'no-reply@mail.masareef.example.test';
const MESSAGE: EmailMessage = {
  to: 'seeded.marker@example.test',
  subject: 'Subject',
  text: 'Text body with https://masareef.example.test/v?token=seeded-token-marker',
  html: '<p>HTML body</p>',
};

interface Call {
  readonly url: string;
  readonly init: RequestInit;
}

function respondingWith(response: () => Response): { fetch: OutboundFetch; calls: Call[] } {
  const calls: Call[] = [];
  return {
    calls,
    fetch: (url, init) => {
      calls.push({ url, init });
      return Promise.resolve(response());
    },
  };
}

function sender(fetch: OutboundFetch, clock = new ManualClock()) {
  return createResendSender(
    { apiKey: API_KEY, from: FROM },
    { fetch, startDeadline: (ms) => clock.startDeadline(ms) },
  );
}

const OK = () => Response.json({ id: '49a3999c-0ce1-4ea6-ab68-afcd6dc2e794' }, { status: 200 });

describe('Resend sender', () => {
  it('posts_the_message_to_the_documented_endpoint', async () => {
    const { fetch, calls } = respondingWith(OK);
    await sender(fetch).send(MESSAGE);

    expect(RESEND_ENDPOINT).toBe('https://api.resend.com/emails');
    expect(calls).toHaveLength(1);
    const [call] = calls;
    expect(call?.url).toBe(RESEND_ENDPOINT);
    expect(call?.init.method).toBe('POST');
    const headers = new Headers(call?.init.headers);
    expect(headers.get('Authorization')).toBe(`Bearer ${API_KEY}`);
    expect(headers.get('Content-Type')).toBe('application/json');
    // Resend refuses requests without a User-Agent (403).
    expect(headers.get('User-Agent')).toMatch(/^masareef/);
    expect(JSON.parse(call?.init.body as string)).toEqual({
      from: FROM,
      to: [MESSAGE.to],
      subject: MESSAGE.subject,
      html: MESSAGE.html,
      text: MESSAGE.text,
    });
    expect(call?.init.signal).toBeInstanceOf(AbortSignal);
  });

  it('a_2xx_answer_is_reported_as_sent_and_the_deadline_is_cancelled', async () => {
    const clock = new ManualClock();
    const { fetch } = respondingWith(OK);
    await expect(sender(fetch, clock).send(MESSAGE)).resolves.toEqual({ sent: true });
    expect(clock.started).toEqual([RESEND_TIMEOUT_MS]);
    expect(clock.cancelled).toBe(1);
  });

  it('send_times_out_after_3_seconds_and_reports_failure', async () => {
    expect(RESEND_TIMEOUT_MS).toBe(3000);
    const clock = new ManualClock();
    let signal: AbortSignal | undefined;
    // A provider that never answers; it gives up only when the request is aborted.
    const hanging: OutboundFetch = (_url, init) => {
      signal = init.signal ?? undefined;
      return new Promise((_resolve, reject) => {
        signal?.addEventListener('abort', () => {
          reject(new DOMException('The operation was aborted', 'AbortError'));
        });
      });
    };
    let settled = false;
    const pending = sender(hanging, clock)
      .send(MESSAGE)
      .finally(() => {
        settled = true;
      });

    clock.advance(RESEND_TIMEOUT_MS - 1);
    await Promise.resolve();
    expect(settled).toBe(false);

    clock.advance(1);
    await expect(pending).resolves.toEqual({ sent: false, reason: 'timeout' });
    expect(signal?.aborted).toBe(true);
  });

  it.each([400, 401, 403, 422, 429, 500, 503])(
    'status_%i_is_reported_as_provider_error_with_the_status',
    async (status) => {
      const { fetch } = respondingWith(() =>
        Response.json({ statusCode: status, name: 'error', message: MESSAGE.to }, { status }),
      );
      await expect(sender(fetch).send(MESSAGE)).resolves.toEqual({
        sent: false,
        reason: 'provider_error',
        providerStatus: status,
      });
    },
  );

  it('a_failed_connection_is_reported_as_network_error', async () => {
    const failing: OutboundFetch = () => Promise.reject(new TypeError('Network connection lost'));
    const clock = new ManualClock();
    await expect(sender(failing, clock).send(MESSAGE)).resolves.toEqual({
      sent: false,
      reason: 'network_error',
    });
    expect(clock.cancelled).toBe(1);
  });

  it('a_fetch_that_throws_synchronously_is_reported_as_network_error', async () => {
    const throwing: OutboundFetch = () => {
      throw new TypeError('Invalid header value');
    };
    await expect(sender(throwing).send(MESSAGE)).resolves.toEqual({
      sent: false,
      reason: 'network_error',
    });
  });
});

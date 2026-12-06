import { afterEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../../config.js';
import { createWorkersPlatform } from '../../platform.js';
import type { Platform } from '../../platform.js';
import { testBindings } from '../../test-support/bindings.js';
import { ManualClock } from '../../test-support/manual-clock.js';
import { capturedEmails, clearCapturedEmails, emailSenderFor, renderEmail } from './index.js';
import type { EmailMessage } from './index.js';
import type { OutboundFetch } from './resend.js';

const REQUEST_ID = '6f1c1f0e-7a50-4a53-9c37-0d6a7a3f2b11';
const MARKER_ADDRESS = 'seeded.marker+t024@example.test';
const SITE = 'https://api.example.test';
const LINK = `${SITE}/api/v1/auth/verify-email?token=seeded-token-marker&callbackURL=%2F`;
/** Made at run time, so no key-shaped value is ever committed. */
const API_KEY = `re_${crypto.randomUUID().replaceAll('-', '')}`;
const FROM = 'no-reply@mail.masareef.example.test';

function message(): EmailMessage {
  return {
    to: MARKER_ADDRESS,
    ...renderEmail('verification', { language: 'ar', link: LINK }, SITE),
  };
}

interface Harness {
  readonly platform: Platform;
  readonly lines: string[];
  readonly calls: string[];
}

/** The real Workers adapter with the given configuration; outbound calls and log lines captured. */
function harness(
  variables: Record<string, unknown>,
  fetch: OutboundFetch = () => Promise.reject(new Error('no outbound call expected')),
  clock = new ManualClock(),
): Harness {
  const lines: string[] = [];
  const calls: string[] = [];
  const platform: Platform = {
    ...createWorkersPlatform(testBindings(variables)),
    fetch: (url, init) => {
      calls.push(url);
      return fetch(url, init);
    },
    startDeadline: (ms) => clock.startDeadline(ms),
    writeLog: (line) => lines.push(line),
  };
  return { platform, lines, calls };
}

function sender({ platform }: Harness) {
  return emailSenderFor(platform, loadConfig(platform.configuration).email, REQUEST_ID);
}

const RESEND = { RESEND_API_KEY: API_KEY, EMAIL_FROM: FROM, EMAIL_CAPTURE: undefined };

afterEach(() => {
  clearCapturedEmails();
});

describe('email sender selection and failure logging', () => {
  it('provider_error_is_logged_without_the_address', async () => {
    // The provider's error body quotes the recipient, as an error message might.
    const echo: OutboundFetch = () =>
      Promise.resolve(
        Response.json(
          {
            statusCode: 422,
            name: 'validation_error',
            message: `Invalid \`to\` field: ${MARKER_ADDRESS}`,
          },
          { status: 422 },
        ),
      );
    const h = harness(RESEND, echo);

    await expect(sender(h).send(message())).resolves.toEqual({
      sent: false,
      reason: 'provider_error',
      providerStatus: 422,
    });

    expect(h.lines).toHaveLength(1);
    const line = h.lines[0] ?? '';
    expect(JSON.parse(line)).toMatchObject({
      level: 'error',
      request_id: REQUEST_ID,
      error_code: 'email_provider_error',
      provider_status: 422,
    });
    for (const secret of [MARKER_ADDRESS, 'seeded.marker', 'seeded-token-marker', API_KEY, LINK]) {
      expect(line).not.toContain(secret);
    }
    expect(line).not.toContain('validation_error');
    expect(line).not.toContain('Invalid');
  });

  it('timeout_is_logged_with_the_request_id', async () => {
    const clock = new ManualClock();
    const hanging: OutboundFetch = (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => {
          reject(new DOMException('aborted', 'AbortError'));
        });
      });
    const h = harness(RESEND, hanging, clock);
    const pending = sender(h).send(message());
    clock.advance(3000);

    await expect(pending).resolves.toEqual({ sent: false, reason: 'timeout' });
    expect(h.lines.map((line) => JSON.parse(line) as unknown)).toEqual([
      expect.objectContaining({ request_id: REQUEST_ID, error_code: 'email_timeout' }),
    ]);
    expect(h.lines.join('\n')).not.toContain(MARKER_ADDRESS);
  });

  it('network_error_is_logged', async () => {
    const h = harness(RESEND, () => Promise.reject(new TypeError(`refused ${MARKER_ADDRESS}`)));
    await expect(sender(h).send(message())).resolves.toEqual({
      sent: false,
      reason: 'network_error',
    });
    expect(JSON.parse(h.lines[0] ?? '{}')).toMatchObject({ error_code: 'email_network_error' });
    expect(h.lines.join('\n')).not.toContain(MARKER_ADDRESS);
  });

  it('configured_resend_sends_through_the_platform_and_logs_nothing_on_success', async () => {
    const h = harness(RESEND, () => Promise.resolve(Response.json({ id: 'x' })));
    await expect(sender(h).send(message())).resolves.toEqual({ sent: true });
    expect(h.calls).toEqual(['https://api.resend.com/emails']);
    expect(h.lines).toEqual([]);
    expect(capturedEmails()).toEqual([]);
  });

  it('unconfigured_sender_reports_and_logs_not_configured_and_sends_nothing', async () => {
    const h = harness({ EMAIL_CAPTURE: undefined });
    await expect(sender(h).send(message())).resolves.toEqual({
      sent: false,
      reason: 'not_configured',
    });
    expect(h.calls).toEqual([]);
    expect(capturedEmails()).toEqual([]);
    expect(JSON.parse(h.lines[0] ?? '{}')).toMatchObject({
      level: 'error',
      request_id: REQUEST_ID,
      error_code: 'email_not_configured',
    });
    expect(h.lines.join('\n')).not.toContain(MARKER_ADDRESS);
  });

  it('capturing_sender_keeps_the_message_and_calls_nobody', async () => {
    const h = harness({ EMAIL_CAPTURE: 'true' });
    const sent = message();
    await expect(sender(h).send(sent)).resolves.toEqual({ sent: true });
    expect(capturedEmails()).toEqual([sent]);
    expect(h.calls).toEqual([]);
    expect(h.lines).toEqual([]);
  });

  it('captured_emails_are_bounded_to_the_most_recent', async () => {
    const h = harness({ EMAIL_CAPTURE: 'true' });
    const capture = sender(h);
    for (let index = 0; index < 60; index += 1) {
      await capture.send({ ...message(), subject: `s${index}` });
    }
    const kept = capturedEmails();
    expect(kept.length).toBeLessThanOrEqual(50);
    expect(kept.at(-1)?.subject).toBe('s59');
  });

  it('a_log_line_without_a_request_id_is_still_written', async () => {
    const h = harness({ EMAIL_CAPTURE: undefined });
    const config = loadConfig(h.platform.configuration).email;
    await emailSenderFor(h.platform, config).send(message());
    expect(JSON.parse(h.lines[0] ?? '{}')).toMatchObject({ error_code: 'email_not_configured' });
  });
});

// Resend's HTTPS API called with `fetch`, no SDK (architecture, stack table "Transactional email").
// Request shape from resend.com/docs/api-reference/emails/send-email and
// resend.com/docs/api-reference/introduction (read 2026-12-07): POST https://api.resend.com/emails
// with `Authorization: Bearer <key>`, a JSON body and a User-Agent, which Resend requires.
import type { Deadline, OutboundFetch } from '../../platform.js';
import type { EmailMessage, EmailSender, SendResult } from './sender.js';

export type { OutboundFetch } from '../../platform.js';

export const RESEND_ENDPOINT = 'https://api.resend.com/emails';

/** Architecture C5: every outbound call has a 3-second timeout. */
export const RESEND_TIMEOUT_MS = 3000;

const USER_AGENT = 'masareef-api';

export interface ResendSettings {
  readonly apiKey: string;
  /** A plain address on the domain verified with Resend (P-06). */
  readonly from: string;
}

export interface ResendDependencies {
  readonly fetch: OutboundFetch;
  readonly startDeadline: (milliseconds: number) => Deadline;
}

const TIMED_OUT: SendResult = { sent: false, reason: 'timeout' };

export function createResendSender(
  settings: ResendSettings,
  { fetch, startDeadline }: ResendDependencies,
): EmailSender {
  return {
    async send(message: EmailMessage): Promise<SendResult> {
      const controller = new AbortController();
      const deadline = startDeadline(RESEND_TIMEOUT_MS);
      const timedOut = deadline.expired.then(() => {
        controller.abort();
        return TIMED_OUT;
      });

      const attempt = async (): Promise<SendResult> => {
        try {
          const response = await fetch(RESEND_ENDPOINT, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${settings.apiKey}`,
              'Content-Type': 'application/json',
              'User-Agent': USER_AGENT,
            },
            body: JSON.stringify({
              from: settings.from,
              to: [message.to],
              subject: message.subject,
              html: message.html,
              text: message.text,
            }),
            signal: controller.signal,
          });
          // The body is not read: an error body can quote the recipient, and success needs nothing
          // from it. Cancelling releases the connection.
          await response.body?.cancel();
          return response.ok
            ? { sent: true }
            : { sent: false, reason: 'provider_error', providerStatus: response.status };
        } catch {
          return controller.signal.aborted ? TIMED_OUT : { sent: false, reason: 'network_error' };
        }
      };

      try {
        return await Promise.race([attempt(), timedOut]);
      } finally {
        deadline.cancel();
      }
    },
  };
}

import { createLogger } from '../../logger.js';

/** One email to one recipient, built by renderEmail from a fixed template. */
export interface EmailMessage {
  readonly to: string;
  readonly subject: string;
  readonly text: string;
  readonly html: string;
}

/**
 * Why an email was not sent. `provider_error`: Resend answered with an error status;
 * `network_error`: no answer; `timeout`: no answer within 3 seconds; `not_configured`: no sender is
 * set up in this environment (P-06 not done).
 */
export type EmailFailureReason = 'timeout' | 'provider_error' | 'network_error' | 'not_configured';

/**
 * Sending never throws, so a caller such as sign-up can carry on when email is down (architecture,
 * "External services": sign-up still succeeds; reset shows the same neutral message).
 */
export type SendResult =
  | { readonly sent: true }
  | {
      readonly sent: false;
      readonly reason: EmailFailureReason;
      /** The provider's HTTP status, for `provider_error` only. */
      readonly providerStatus?: number;
    };

export interface EmailSender {
  send(message: EmailMessage): Promise<SendResult>;
}

/** Selected when no sender is configured: every attempt fails, visibly. */
export const notConfiguredSender: EmailSender = {
  send: () => Promise.resolve({ sent: false, reason: 'not_configured' }),
};

/** Enough for a developer or an end-to-end test to find the latest links; older ones are dropped. */
export const CAPTURE_LIMIT = 50;

const outbox: EmailMessage[] = [];

/**
 * Keeps messages in memory instead of sending them: for tests and local development only, which
 * loadConfig enforces (EMAIL_CAPTURE is refused for a site that is not local or under `.test`).
 */
export const capturingSender: EmailSender = {
  send(message) {
    outbox.push(message);
    if (outbox.length > CAPTURE_LIMIT) outbox.splice(0, outbox.length - CAPTURE_LIMIT);
    return Promise.resolve({ sent: true });
  },
};

/** The captured messages of this Worker instance, oldest first. */
export function capturedEmails(): readonly EmailMessage[] {
  return [...outbox];
}

export function clearCapturedEmails(): void {
  outbox.length = 0;
}

/**
 * Writes one log line per failed send: the request id, the reason as `email_<reason>` and the
 * provider's status. The message is never passed to the logger, so the address, the link and its
 * token cannot reach a log line; the logger's allow-list is the second guard (NFR-023, T-17).
 */
export function withFailureLogging(
  sender: EmailSender,
  writeLog: (line: string) => void,
  requestId?: string,
): EmailSender {
  const log = createLogger(writeLog);
  return {
    async send(message) {
      const result = await sender.send(message);
      if (!result.sent) {
        log({
          ts: new Date().toISOString(),
          level: 'error',
          ...(requestId === undefined ? {} : { request_id: requestId }),
          error_code: `email_${result.reason}`,
          provider_status: result.providerStatus,
        });
      }
      return result;
    },
  };
}

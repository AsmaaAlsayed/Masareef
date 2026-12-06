// Email sending (T-024): the `EmailSender` interface, the sender chosen by configuration, and the
// fixed templates. Platform-neutral: outbound HTTP, timers and log output come from the Platform,
// so the same code runs on Node on the exit path (ADR 0004).
import type { EmailConfig } from '../../config.js';
import type { Platform } from '../../platform.js';
import { createResendSender } from './resend.js';
import { capturingSender, notConfiguredSender, withFailureLogging } from './sender.js';
import type { EmailSender } from './sender.js';

export { capturedEmails, clearCapturedEmails } from './sender.js';
export type { EmailFailureReason, EmailMessage, EmailSender, SendResult } from './sender.js';
export {
  EMAIL_KINDS,
  InvalidEmailLinkError,
  RESET_LINK_LIFETIME_MINUTES,
  VERIFICATION_LINK_LIFETIME_HOURS,
  renderEmail,
} from './templates.js';
export type { EmailContent, EmailInput, EmailKind } from './templates.js';

function selectSender(platform: Platform, config: EmailConfig): EmailSender {
  switch (config.kind) {
    case 'resend':
      return createResendSender(config, {
        fetch: platform.fetch,
        startDeadline: (milliseconds) => platform.startDeadline(milliseconds),
      });
    case 'capture':
      return capturingSender;
    case 'none':
      return notConfiguredSender;
  }
}

/**
 * The sender for this request. Failures are logged with the request id and never thrown: callers
 * read `sent` and carry on (architecture, "External services").
 */
export function emailSenderFor(
  platform: Platform,
  config: EmailConfig,
  requestId?: string,
): EmailSender {
  return withFailureLogging(selectSender(platform, config), platform.writeLog, requestId);
}

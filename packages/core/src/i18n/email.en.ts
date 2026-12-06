/**
 * English texts of the emails the system sends (FR-002, FR-007, FR-020 criterion 1). Fixed text:
 * the template in apps/api/src/services/email adds the link, the only variable part (architecture,
 * "Input and output"). No placeholders and no personal data, not even the address.
 */
export const emailEn = {
  common: {
    product: 'Masareef',
    copyLink: 'If the button does not work, copy this address into your browser:',
    automated: 'This is an automated message. Please do not reply to it.',
  },
  verification: {
    subject: 'Confirm your email address for Masareef',
    heading: 'Confirm your email address',
    intro:
      'Thank you for signing up for Masareef. To start using your account, confirm that this email address is yours.',
    action: 'Confirm my email address',
    note: 'This link works once and expires in 24 hours.',
    ignore:
      'If you did not create a Masareef account, you can ignore this email. No account will be activated.',
  },
  passwordReset: {
    subject: 'Reset your Masareef password',
    heading: 'Reset your password',
    intro: 'We received a request to reset the password of your Masareef account.',
    action: 'Choose a new password',
    note: 'This link works once and expires in 60 minutes.',
    ignore:
      'If you did not ask to reset your password, you can ignore this email. Your password will not change.',
  },
  /** Sent instead of a reset link when the account has no password (FR-007 note). */
  googleAccount: {
    subject: 'Signing in to Masareef',
    heading: 'Your account signs in with Google',
    intro:
      'We received a request to reset the password of your Masareef account. Your account was created with Google, so it has no Masareef password to reset.',
    action: 'Go to sign in',
    note: 'To sign in, open Masareef and choose to sign in with Google.',
    ignore:
      'If you did not ask to reset your password, you can ignore this email. Nothing in your account has changed.',
  },
} as const;

// Fixed bilingual email templates (architecture, "Input and output": the only variable parts are
// the link and the language). The texts are in packages/core/src/i18n/email.*.ts, checked by
// `npm run i18n:check`. Nothing here loads anything from elsewhere: no images, fonts or pixels.
import { EMAIL_TRANSLATIONS, isLanguage, textDirection } from '@masareef/core';
import type { Language } from '@masareef/core';

export const EMAIL_KINDS = ['verification', 'passwordReset', 'googleAccount'] as const;
export type EmailKind = (typeof EMAIL_KINDS)[number];

/**
 * FR-002 criterion 1. The verification email states this; T-026 must give the same lifetime to the
 * library (`emailVerification.expiresIn`, in seconds).
 */
export const VERIFICATION_LINK_LIFETIME_HOURS = 24;

/**
 * FR-007 criteria 3 and 4. The reset email states this; T-031 must give the same lifetime to the
 * library (`emailAndPassword.resetPasswordTokenExpiresIn`, in seconds).
 */
export const RESET_LINK_LIFETIME_MINUTES = 60;

export interface EmailInput {
  readonly language: Language;
  /** For verification and reset the single-use link; for a Google-only account the sign-in page. */
  readonly link: string;
}

export interface EmailContent {
  readonly subject: string;
  readonly text: string;
  readonly html: string;
}

/** The link is not on the site's own origin. The message never quotes it: it carries a token. */
export class InvalidEmailLinkError extends Error {
  constructor() {
    super('An email link must be an absolute URL on the site origin');
    this.name = 'InvalidEmailLinkError';
  }
}

/**
 * Only links to our own site, so a template can never point a reader elsewhere. The site origin is
 * the validated BETTER_AUTH_URL: https, or http on the developer's own machine.
 */
function checkedLink(link: string, siteOrigin: string): string {
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    throw new InvalidEmailLinkError();
  }
  if (url.origin !== siteOrigin || url.username !== '' || url.password !== '') {
    throw new InvalidEmailLinkError();
  }
  return url.href;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function textBody(paragraphs: readonly string[]): string {
  return `${paragraphs.join('\n\n')}\n`;
}

export function renderEmail(kind: EmailKind, input: EmailInput, siteOrigin: string): EmailContent {
  if (!isLanguage(input.language)) throw new TypeError('Unknown email language');
  const { language } = input;
  const link = checkedLink(input.link, siteOrigin);
  const common = EMAIL_TRANSLATIONS[language].common;
  const texts = EMAIL_TRANSLATIONS[language][kind];
  const direction = textDirection(language);
  const href = escapeHtml(link);
  const align = direction === 'rtl' ? 'right' : 'left';

  const text = textBody([
    texts.heading,
    texts.intro,
    `${texts.action}:\n${link}`,
    texts.note,
    texts.ignore,
    `${common.automated}\n${common.product}`,
  ]);

  const paragraph = (value: string) => `<p style="margin:0 0 16px">${escapeHtml(value)}</p>`;
  const html = [
    '<!DOCTYPE html>',
    `<html lang="${language}" dir="${direction}">`,
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escapeHtml(texts.subject)}</title>`,
    '</head>',
    `<body style="margin:0;padding:24px;background:#ffffff;color:#1a1a1a;font-family:Arial,Tahoma,sans-serif;font-size:16px;line-height:1.6;text-align:${align}">`,
    `<h1 style="margin:0 0 16px;font-size:22px">${escapeHtml(texts.heading)}</h1>`,
    paragraph(texts.intro),
    `<p style="margin:0 0 16px"><a href="${href}" style="display:inline-block;padding:12px 20px;background:#0b5d4b;color:#ffffff;text-decoration:none;border-radius:6px">${escapeHtml(texts.action)}</a></p>`,
    paragraph(texts.note),
    `<p style="margin:0 0 16px">${escapeHtml(common.copyLink)}<br><bdi dir="ltr">${href}</bdi></p>`,
    paragraph(texts.ignore),
    `<p style="margin:24px 0 0;color:#555555;font-size:14px">${escapeHtml(common.automated)}<br>${escapeHtml(common.product)}</p>`,
    '</body>',
    '</html>',
  ].join('\n');

  return { subject: texts.subject, text, html };
}

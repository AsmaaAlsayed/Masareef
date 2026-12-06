import { describe, expect, it } from 'vitest';
import {
  EMAIL_KINDS,
  InvalidEmailLinkError,
  RESET_LINK_LIFETIME_MINUTES,
  VERIFICATION_LINK_LIFETIME_HOURS,
  renderEmail,
} from './templates.js';
import type { EmailContent } from './templates.js';

const SITE = 'https://masareef.example.test';
const LINK = `${SITE}/api/v1/auth/verify-email?token=seeded-token-marker&callbackURL=%2F`;
const OTHER_LINK = `${SITE}/api/v1/auth/reset-password/another-token?callbackURL=%2Freset`;
const LANGUAGES = ['en', 'ar'] as const;

/** The link as it appears in the HTML body: `&` and quotes escaped. */
function escaped(link: string): string {
  return link.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

function withoutLink(content: EmailContent, link: string): EmailContent {
  const strip = (value: string) =>
    value.replaceAll(escaped(link), '@LINK@').replaceAll(link, '@LINK@');
  return { subject: strip(content.subject), text: strip(content.text), html: strip(content.html) };
}

/** What a reader sees in the HTML body: tags removed, the few entities the template uses decoded. */
function visibleHtmlText(html: string): string {
  return html
    .replace(/<!DOCTYPE[^>]*>/i, '')
    .replace(/<[^>]*>/g, ' ')
    .replaceAll('&amp;', '&')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>');
}

describe('email templates', () => {
  it('verification_email_in_arabic_when_language_is_ar', () => {
    const email = withoutLink(
      renderEmail('verification', { language: 'ar', link: LINK }, SITE),
      LINK,
    );
    expect(email.html).toMatch(/<html lang="ar" dir="rtl">/);
    // FR-020 criterion 1: apart from the link, everything the reader sees is Arabic.
    for (const part of [email.subject, email.text, visibleHtmlText(email.html)]) {
      expect(part).toMatch(/[؀-ۿ]/);
      expect(part.replaceAll('@LINK@', '')).not.toMatch(/[A-Za-z]/);
    }
    expect(email.subject).toContain('مصاريف');
    expect(email.text).toContain('24 ساعة');
    expect(email.text).toContain('@LINK@');
    expect(email.html).toContain('href="@LINK@"');
  });

  it('verification_email_in_english_when_language_is_en', () => {
    const email = renderEmail('verification', { language: 'en', link: LINK }, SITE);
    expect(email.html).toMatch(/<html lang="en" dir="ltr">/);
    expect(email.subject).toContain('Masareef');
    expect(email.text).toContain('24 hours');
    expect(email.text).toMatch(/once/);
    expect(email.text).not.toMatch(/[؀-ۿ]/);
    expect(visibleHtmlText(email.html)).not.toMatch(/[؀-ۿ]/);
  });

  it('templates_contain_only_link_and_language_as_variables', () => {
    for (const kind of EMAIL_KINDS) {
      for (const language of LANGUAGES) {
        const first = renderEmail(kind, { language, link: LINK }, SITE);
        const second = renderEmail(kind, { language, link: OTHER_LINK }, SITE);
        // Two different links: once each link is taken out, nothing else differs.
        expect(withoutLink(first, LINK)).toEqual(withoutLink(second, OTHER_LINK));
        // The same inputs always give the same email: no time, counter or random part.
        expect(renderEmail(kind, { language, link: LINK }, SITE)).toEqual(first);
      }
      // The language changes the text, so it is the other variable.
      expect(renderEmail(kind, { language: 'en', link: LINK }, SITE).subject).not.toBe(
        renderEmail(kind, { language: 'ar', link: LINK }, SITE).subject,
      );
    }
  });

  it('every_email_has_subject_text_and_html_with_the_link_in_each_body', () => {
    for (const kind of EMAIL_KINDS) {
      for (const language of LANGUAGES) {
        const email = renderEmail(kind, { language, link: LINK }, SITE);
        expect(email.subject.trim()).not.toBe('');
        expect(email.subject).not.toMatch(/[\r\n]/);
        expect(email.text).toContain(LINK);
        expect(email.html).toContain(`href="${escaped(LINK)}"`);
        expect(email.html.startsWith('<!DOCTYPE html>')).toBe(true);
        expect(email.html).toContain('<meta charset="utf-8">');
      }
    }
  });

  it('link_is_html_escaped_in_the_html_body', () => {
    const link = `${SITE}/reset?token=a'b&next=<x>"y"`;
    const email = renderEmail('passwordReset', { language: 'en', link }, SITE);
    const href = /href="([^"]*)"/.exec(email.html)?.[1] ?? '';
    expect(href).not.toMatch(/[<>"']|&(?!amp;|quot;|#39;|lt;|gt;)/);
    expect(email.html).not.toContain('<x>');
    expect(email.html).toContain('&amp;next=');
  });

  it('html_loads_nothing_from_anywhere', () => {
    for (const kind of EMAIL_KINDS) {
      for (const language of LANGUAGES) {
        const { html } = withoutLink(renderEmail(kind, { language, link: LINK }, SITE), LINK);
        expect(html).not.toMatch(/<img|<link|<script|<iframe|<object|<embed|<form|<style/i);
        expect(html).not.toMatch(/\bsrc=|url\(|@import|https?:/i);
      }
    }
  });

  it('reset_email_states_single_use_and_its_60_minute_lifetime', () => {
    expect(RESET_LINK_LIFETIME_MINUTES).toBe(60);
    const en = renderEmail('passwordReset', { language: 'en', link: LINK }, SITE);
    const ar = renderEmail('passwordReset', { language: 'ar', link: LINK }, SITE);
    expect(en.text).toContain(`${RESET_LINK_LIFETIME_MINUTES} minutes`);
    expect(en.text).toMatch(/once/);
    expect(ar.text).toContain(`${RESET_LINK_LIFETIME_MINUTES} دقيقة`);
    expect(ar.html).toMatch(/<html lang="ar" dir="rtl">/);
  });

  it('verification_lifetime_constant_matches_the_text', () => {
    expect(VERIFICATION_LINK_LIFETIME_HOURS).toBe(24);
    const en = renderEmail('verification', { language: 'en', link: LINK }, SITE);
    expect(en.text).toContain(`${VERIFICATION_LINK_LIFETIME_HOURS} hours`);
  });

  it('google_account_email_explains_google_sign_in_and_offers_no_password_link', () => {
    const en = renderEmail('googleAccount', { language: 'en', link: `${SITE}/sign-in` }, SITE);
    const ar = renderEmail('googleAccount', { language: 'ar', link: `${SITE}/sign-in` }, SITE);
    expect(en.text).toContain('Google');
    expect(en.text).not.toMatch(/expires/);
    expect(ar.text).toContain('جوجل');
    expect(ar.html).toMatch(/<html lang="ar" dir="rtl">/);
  });

  it('the_link_keeps_left_to_right_order_inside_arabic_html', () => {
    const { html } = renderEmail('verification', { language: 'ar', link: LINK }, SITE);
    expect(html).toContain(`<bdi dir="ltr">${escaped(LINK)}</bdi>`);
  });

  it.each([
    ['another origin', 'https://evil.example.test/verify?token=x'],
    ['a look-alike host', 'https://masareef.example.test.evil.test/verify'],
    ['plain http to the https site', 'http://masareef.example.test/verify'],
    ['http localhost on an https site', 'http://localhost:8787/verify'],
    ['user information', 'https://someone@masareef.example.test/verify'],
    ['a script URL', 'javascript:alert(1)'],
    ['a relative path', '/api/v1/auth/verify-email?token=x'],
    ['not a URL', 'not a url'],
    ['an empty string', ''],
  ])('link_with_%s_is_refused', (_case, link) => {
    expect(() => renderEmail('verification', { language: 'en', link }, SITE)).toThrow(
      InvalidEmailLinkError,
    );
  });

  it('refusal_message_does_not_quote_the_link', () => {
    const link = 'https://evil.example.test/verify?token=seeded-token-marker';
    let thrown: unknown;
    try {
      renderEmail('verification', { language: 'en', link }, SITE);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(InvalidEmailLinkError);
    expect(String(thrown)).not.toContain('seeded-token-marker');
    expect(String(thrown)).not.toContain('evil');
  });

  it('http_localhost_link_is_accepted_when_the_site_is_local', () => {
    const local = 'http://localhost:8787';
    const email = renderEmail('verification', { language: 'en', link: `${local}/v?t=1` }, local);
    expect(email.text).toContain(`${local}/v?t=1`);
  });

  it('unknown_language_is_refused', () => {
    expect(() => renderEmail('verification', { language: 'fr' as 'en', link: LINK }, SITE)).toThrow(
      TypeError,
    );
  });
});

import { describe, expect, it } from 'vitest';
import { checkTranslations } from './check.js';
import { EMAIL_TRANSLATIONS } from './index.js';

const KINDS = ['verification', 'passwordReset', 'googleAccount'] as const;

/** Every text of one language, without the keys. */
function texts(language: 'en' | 'ar'): string[] {
  return Object.values(EMAIL_TRANSLATIONS[language]).flatMap((group) => Object.values(group));
}

describe('system email texts (FR-020 criterion 1, NFR-009)', () => {
  it('every_english_email_text_has_an_arabic_one', () => {
    expect(checkTranslations(EMAIL_TRANSLATIONS)).toEqual([]);
  });

  it('each_email_has_the_same_parts_in_both_languages', () => {
    for (const kind of KINDS) {
      expect(Object.keys(EMAIL_TRANSLATIONS.ar[kind]).sort()).toEqual(
        Object.keys(EMAIL_TRANSLATIONS.en[kind]).sort(),
      );
    }
  });

  it('arabic_email_texts_contain_no_latin_letters', () => {
    // FR-020 criterion 1: an email in Arabic is in Arabic throughout; Google is written جوجل.
    expect(texts('ar').length).toBeGreaterThan(0);
    for (const text of texts('ar')) expect(text).not.toMatch(/[A-Za-z]/);
  });

  it('texts_have_no_placeholders_because_the_link_is_placed_by_the_template', () => {
    for (const text of [...texts('en'), ...texts('ar')]) expect(text).not.toMatch(/[{}]/);
  });

  it('link_lifetimes_are_stated_in_both_languages', () => {
    expect(EMAIL_TRANSLATIONS.en.verification.note).toContain('24 hours');
    expect(EMAIL_TRANSLATIONS.ar.verification.note).toContain('24 ساعة');
    expect(EMAIL_TRANSLATIONS.en.passwordReset.note).toContain('60 minutes');
    expect(EMAIL_TRANSLATIONS.ar.passwordReset.note).toContain('60 دقيقة');
  });
});

import type { Language } from '../language.js';
import { ar } from './ar.js';
import { emailAr } from './email.ar.js';
import { emailEn } from './email.en.js';
import { en } from './en.js';
import type { EmailTranslation, Translation } from './types.js';

export { checkTranslations } from './check.js';
export type { TranslationProblem, TranslationProblemKind, TranslationTree } from './check.js';
export type { EmailTranslation, Translation } from './types.js';

/** The interface texts of both languages, for i18next's single `translation` namespace. */
export const TRANSLATIONS: Readonly<Record<Language, Translation>> = Object.freeze({ en, ar });

/** The English resources with their literal texts, from which the web app types its keys. */
export type EnglishTranslation = typeof en;

/**
 * The texts of the system emails, kept apart from the interface texts so that the web app does not
 * ship them; `npm run i18n:check` checks both sets (FR-020 criterion 1).
 */
export const EMAIL_TRANSLATIONS: Readonly<Record<Language, EmailTranslation>> =
  /* @__PURE__ */ Object.freeze({
    en: emailEn,
    ar: emailAr,
  });

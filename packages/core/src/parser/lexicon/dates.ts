/**
 * Date words for the utterance parser (ADR 0003 step 3, FR-027).
 *
 * Every word is written in its normalised form (see `normalize`): no diacritics, alef forms
 * written as ا, ى written as ي, ة written as ه, the definite article dropped ("النهاردة" is
 * read as "نهارده"), Latin in lower case. Phrases are token sequences. This list is the
 * team's draft and is reviewed by a native Egyptian Arabic speaker before release (OQ-03,
 * T-085).
 *
 * Supported in R1 (FR-027): today, yesterday, last night (yesterday), the day before yesterday,
 * N days ago for N from 1 to 30, a week ago (7 days), and last <weekday>. Everything else listed here is recognised only so that it can
 * be flagged for the user's attention (FR-027 criterion 6) and its numbers kept out of the
 * amount.
 */

/**
 * Fixed phrases and how many days before today they mean. "امبارح بالليل" (last night) needs no
 * entry: "امبارح" already says which day, and "أول امبارح بالليل" stays two days ago.
 */
export const RELATIVE_DAY_PHRASES: readonly {
  readonly words: readonly string[];
  readonly daysAgo: number;
}[] = [
  { words: ['today'], daysAgo: 0 },
  { words: ['نهارده'], daysAgo: 0 },
  { words: ['انهارده'], daysAgo: 0 },
  { words: ['نهار', 'ده'], daysAgo: 0 },
  { words: ['yesterday'], daysAgo: 1 },
  { words: ['امبارح'], daysAgo: 1 },
  { words: ['مبارح'], daysAgo: 1 },
  { words: ['امس'], daysAgo: 1 },
  { words: ['بارحه'], daysAgo: 1 },
  { words: ['the', 'day', 'before', 'yesterday'], daysAgo: 2 },
  { words: ['day', 'before', 'yesterday'], daysAgo: 2 },
  { words: ['اول', 'امبارح'], daysAgo: 2 },
  { words: ['اول', 'مبارح'], daysAgo: 2 },
  { words: ['اول', 'امس'], daysAgo: 2 },
];

/** Fixed phrases that refer to the future. */
export const FUTURE_PHRASES: readonly (readonly string[])[] = [
  ['tomorrow'],
  ['the', 'day', 'after', 'tomorrow'],
  ['day', 'after', 'tomorrow'],
  ['بكره'],
  ['بكرا'],
  ['بعد', 'بكره'],
  ['بعد', 'بكرا'],
];

/** Weekday names, Sunday = 0 to Saturday = 6. */
export const WEEKDAY_WORDS: Readonly<Record<string, number>> = Object.freeze({
  sunday: 0,
  monday: 1,
  tuesday: 2,
  wednesday: 3,
  thursday: 4,
  friday: 5,
  saturday: 6,
  حد: 0,
  احد: 0,
  اتنين: 1,
  اثنين: 1,
  تلات: 2,
  ثلاث: 2,
  تلاتاء: 2,
  ثلاثاء: 2,
  اربع: 3,
  اربعاء: 3,
  اربعا: 3,
  خميس: 4,
  جمعه: 5,
  سبت: 6,
});

/**
 * Weekday names that are also numbers ("اتنين" is 2) or common words ("حد" is someone). They
 * are read as a weekday only after "يوم" or before a past or future marker; otherwise they
 * are left to the number grammar.
 */
export const AMBIGUOUS_WEEKDAY_WORDS: ReadonlySet<string> = new Set([
  'حد',
  'احد',
  'اتنين',
  'اثنين',
  'تلات',
  'ثلاث',
  'اربع',
]);

/** "يوم" before a weekday name: "يوم الجمعة". */
export const DAY_PREFIX = 'يوم';

/** Arabic markers after a weekday or period that mean the one before now. */
export const PAST_MARKERS: readonly (readonly string[])[] = [
  ['اللي', 'فات'],
  ['اللي', 'فاتت'],
  ['الي', 'فات'],
  ['الي', 'فاتت'],
  ['ماضي'],
  ['ماضيه'],
];

/** Arabic markers after a weekday or period that mean the next one. */
export const FUTURE_MARKERS: readonly (readonly string[])[] = [
  ['اللي', 'جاي'],
  ['اللي', 'جايه'],
  ['جاي'],
  ['جايه'],
  ['قادم'],
  ['قادمه'],
];

/** English words before a weekday or period. */
export const LAST_WORD = 'last';
export const NEXT_WORD = 'next';

/** "last night" is yesterday (FR-027 criterion 7). */
export const NIGHT_WORD = 'night';

/**
 * "the last night", "our last night in Dahab", "last night of the trip", "before last night":
 * next to these, "last night" is a final night or an earlier one, so it is flagged.
 */
export const WORDS_BEFORE_OTHER_LAST_NIGHT: ReadonlySet<string> = new Set([
  'the',
  'our',
  'my',
  'before',
]);
export const WORD_AFTER_OTHER_LAST_NIGHT = 'of';

/** "the night before last", "a week before yesterday". */
export const BEFORE_WORD = 'before';
export const YESTERDAY_WORD = 'yesterday';

/** "ago" after a count of days or periods. */
export const AGO_WORD = 'ago';

/** Arabic words before a count of days or periods: "من تلات أيام", "قبل يومين". */
export const AGO_PREFIX_WORDS: ReadonlySet<string> = new Set(['من', 'قبل']);

/** Words for a day after a count, singular or plural. */
export const DAY_UNIT_WORDS: ReadonlySet<string> = new Set(['day', 'days', 'يوم', 'ايام', 'يوما']);

/** The Arabic dual "يومين": two days. */
export const TWO_DAYS_WORD = 'يومين';

/**
 * "a week ago" and "من أسبوع" are 7 days ago (FR-027 criterion 8). Only these two phrasings are
 * decided: "one week ago", "من أسبوع واحد" and "قبل أسبوع" are flagged until the native-speaker
 * review (T-085).
 */
export const WEEK_WORD = 'week';
export const WEEK_WORD_ARABIC = 'اسبوع';
export const WEEK_AGO_PREFIX_ARABIC = 'من';

/**
 * "the week", the one word here that keeps its article: "من الأسبوع" (from this or last week)
 * must not be read as "من أسبوع" (a week ago).
 */
export const THE_WEEK_WORD_ARABIC = 'الاسبوع';

/** Before "a week ago" or "من أسبوع", these make it more, less or roughly a week. */
export const INEXACT_WORDS_BEFORE: ReadonlySet<string> = new Set([
  'half',
  'quarter',
  'of',
  'than',
  'over',
  'under',
  'least',
  'most',
  'almost',
  'nearly',
  'about',
  'around',
  'اكتر',
  'اكثر',
  'اقل',
  'حوالي',
  'تقريبا',
]);

/** After "a week ago" or "من أسبوع": "a week ago or so", "a week ago last Friday" (14 days). */
export const INEXACT_WORDS_AFTER: ReadonlySet<string> = new Set(['or', 'last', 'تقريبا']);

/** Words that join more time to a period: "a week and two days ago", "a week or so ago". */
export const JOINING_WORDS: ReadonlySet<string> = new Set(['and', 'or']);
export const SO_WORD = 'so';

/** The same in Arabic: "من أسبوع ويومين", "أو عشر أيام", "إلا يوم", "لأسبوعين". */
export const JOINING_WORDS_ARABIC: ReadonlySet<string> = new Set(['و', 'او', 'الا', 'ل']);
export const OR_WORD_ARABIC = 'او';

/**
 * Periods other than a day, including duals ("اسبوعين"). Counted ("two weeks ago", "من
 * شهر"), after last or next, or before a marker ("الشهر اللي فات"), they are unsupported,
 * except "last night" and "a week ago" above.
 */
export const PERIOD_WORDS: ReadonlySet<string> = new Set([
  WEEK_WORD,
  'weeks',
  'weekend',
  'month',
  'months',
  'year',
  'years',
  NIGHT_WORD,
  'nights',
  'evening',
  WEEK_WORD_ARABIC,
  THE_WEEK_WORD_ARABIC,
  'اسابيع',
  'اسبوعين',
  'شهر',
  'شهور',
  'اشهر',
  'شهرين',
  'سنه',
  'سنين',
  'سنوات',
  'سنتين',
  'ليله',
  'ليالي',
  'ليلتين',
]);

/**
 * Month names. A calendar date is not supported in R1, so a month name is flagged and a day
 * number next to it is kept out of the amount. English "may" is left out: it is far more
 * often the verb.
 */
export const MONTH_WORDS: ReadonlySet<string> = new Set([
  'january',
  'february',
  'march',
  'april',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
  'يناير',
  'فبراير',
  'مارس',
  'ابريل',
  'مايو',
  'يونيو',
  'يونيه',
  'يوليو',
  'يوليه',
  'اغسطس',
  'سبتمبر',
  'اكتوبر',
  'نوفمبر',
  'ديسمبر',
]);

/** English ordinal endings split from a day number by `normalize` ("5th" -> "5", "th"). */
export const ORDINAL_SUFFIXES: ReadonlySet<string> = new Set(['st', 'nd', 'rd', 'th']);

/** Every word above: the vocabulary `normalize` protects and splits particles from. */
export const DATE_VOCABULARY: ReadonlySet<string> = new Set([
  ...RELATIVE_DAY_PHRASES.flatMap(({ words }) => words),
  ...FUTURE_PHRASES.flat(),
  ...Object.keys(WEEKDAY_WORDS),
  DAY_PREFIX,
  ...PAST_MARKERS.flat(),
  ...FUTURE_MARKERS.flat(),
  ...AGO_PREFIX_WORDS,
  ...DAY_UNIT_WORDS,
  TWO_DAYS_WORD,
  ...PERIOD_WORDS,
  ...MONTH_WORDS,
]);

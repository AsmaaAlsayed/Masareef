// NFR-017 length rules, checked by our routes before the library sees a password (T-025 sign-up;
// T-031 reset should call the same function). No composition rules; any Unicode, spaces included;
// never trimmed or truncated.

/** NFR-017 (CR-01): one configuration value each, in characters (Unicode code points). */
export const PASSWORD_LENGTH = { min: 15, max: 128 } as const;

/**
 * The library counts UTF-16 units, where a character outside the Basic Multilingual Plane (most
 * emoji) is two. Its limits are set so that it never refuses what these rules accept: the minimum
 * in units is never less than in characters, and 128 characters are at most 256 units.
 */
export const LIBRARY_PASSWORD_LENGTH = {
  min: PASSWORD_LENGTH.min,
  max: PASSWORD_LENGTH.max * 2,
} as const;

export type PasswordLengthProblem = 'password_too_short' | 'password_too_long';

export function passwordLengthProblem(password: string): PasswordLengthProblem | undefined {
  // Counting code points: a string longer than the maximum is refused before it is iterated.
  if (password.length > LIBRARY_PASSWORD_LENGTH.max) return 'password_too_long';
  const characters = [...password].length;
  if (characters < PASSWORD_LENGTH.min) return 'password_too_short';
  if (characters > PASSWORD_LENGTH.max) return 'password_too_long';
  return undefined;
}

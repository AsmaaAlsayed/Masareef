/** Everything the Worker cannot serve a request without. Later tasks add their own entries. */
export const REQUIRED_VARIABLES = [
  'DB',
  'RELEASE',
  'BETTER_AUTH_SECRET',
  'BETTER_AUTH_URL',
] as const;

/** Every variable the Worker reads; the only names a log line may report as missing or invalid. */
export const CONFIGURATION_VARIABLES = [
  ...REQUIRED_VARIABLES,
  'GOOGLE_CLIENT_ID',
  'RESEND_API_KEY',
  'EMAIL_FROM',
  'EMAIL_CAPTURE',
] as const;

/**
 * Google's public OAuth client id for the web (architecture, "Secrets": public by design). Optional:
 * until the product owner registers one (P-05) Google sign-in is off and `/config` says `null`. When
 * set it must look like a client id, so that a credential pasted into the wrong variable is refused
 * on every request instead of being published by `GET /config`.
 */
const GOOGLE_CLIENT_ID = /^\d+-[0-9a-z]+\.apps\.googleusercontent\.com$/;

/**
 * Better Auth signs session cookies and bearer tokens with this secret (architecture, "Secrets").
 * 32 characters is what 24 random bytes give in base64; `openssl rand -base64 32` gives 44.
 */
export const MIN_AUTH_SECRET_LENGTH = 32;

/** Fewer distinct characters than this is a typed or repeated value, not a generated one. */
const MIN_AUTH_SECRET_DISTINCT_CHARACTERS = 12;

/** Lower-cased fragments of values that people paste instead of generating a secret. */
const PLACEHOLDER_FRAGMENTS = [
  'better-auth-secret',
  'placeholder',
  'changeme',
  'change-me',
  'replace',
  'example',
  'your-secret',
];

/** Hosts where plain HTTP is acceptable: the developer's own machine. */
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * Resend's keys start with `re_` (resend.com/docs/api-reference/introduction). Checked loosely, so
 * that an empty, pasted-with-text or placeholder value is caught: printable ASCII, no whitespace.
 */
const RESEND_API_KEY = /^re_[\x21-\x7e]{16,}$/;

/** A plain address on a domain with a top-level label: no display name, no list, no spaces. */
const EMAIL_ADDRESS =
  /^[A-Za-z0-9._%+-]{1,64}@(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$/;

/** The only value that turns the capturing sender on. */
const EMAIL_CAPTURE_ON = 'true';

export interface AuthConfig {
  /** Never logged, never returned by any route. */
  readonly secret: string;
  /** The site's own origin, e.g. `https://example.com`: links in emails and the trusted origin. */
  readonly baseURL: string;
}

/**
 * Which email sender the Worker uses (T-024). `none` until Resend is set up (P-06): every send then
 * fails as `not_configured` and is logged, never a silent success. `capture` keeps messages in
 * memory and is accepted only for a local or test site, so it cannot be switched on by mistake in a
 * deployed environment.
 */
export type EmailConfig =
  | { readonly kind: 'none' }
  | { readonly kind: 'capture' }
  /** `apiKey` is never logged, never returned by any route. */
  | { readonly kind: 'resend'; readonly apiKey: string; readonly from: string };

export interface Config {
  readonly release: string;
  readonly googleClientId: string | null;
  readonly auth: AuthConfig;
  readonly email: EmailConfig;
}

/** Names the variables that are missing or malformed. Values are never put in the message. */
export class ConfigurationError extends Error {
  constructor(readonly variables: readonly string[]) {
    super(`Missing or invalid configuration: ${variables.join(', ')}`);
    this.name = 'ConfigurationError';
  }
}

function isPresent(value: unknown): boolean {
  if (typeof value === 'string') return value.trim() !== '';
  return typeof value === 'object' && value !== null;
}

/** `undefined` when the value is malformed; `null` when Google sign-in is not configured. */
function readGoogleClientId(value: unknown): string | null | undefined {
  if (value === undefined || (typeof value === 'string' && value.trim() === '')) return null;
  if (typeof value !== 'string' || !GOOGLE_CLIENT_ID.test(value.trim())) return undefined;
  return value.trim();
}

function isUsableSecret(value: string): boolean {
  if (value.length < MIN_AUTH_SECRET_LENGTH || /\s/.test(value)) return false;
  if (new Set(value).size < MIN_AUTH_SECRET_DISTINCT_CHARACTERS) return false;
  const lower = value.toLowerCase();
  return !PLACEHOLDER_FRAGMENTS.some((fragment) => lower.includes(fragment));
}

/** An origin and nothing else: HTTPS, or HTTP on the developer's own machine. */
function isOrigin(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  const secure = url.protocol === 'https:';
  const loopback = url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname);
  return (secure || loopback) && url.origin === value;
}

/**
 * A site that only a developer or a test can reach: loopback, or a name under the reserved `.test`
 * or `.localhost` domains (RFC 2606, RFC 6761), which no public site can have.
 */
function isLocalOrTestSite(origin: unknown): boolean {
  if (typeof origin !== 'string' || !URL.canParse(origin)) return false;
  const { hostname } = new URL(origin);
  return (
    LOOPBACK_HOSTS.has(hostname) || hostname.endsWith('.test') || hostname.endsWith('.localhost')
  );
}

function isSet(value: unknown): boolean {
  return (
    value !== undefined && value !== null && !(typeof value === 'string' && value.trim() === '')
  );
}

/** The email sender, or the names of the email variables that are wrong. */
function readEmailConfig(values: Readonly<Record<string, unknown>>): EmailConfig | string[] {
  const apiKey = values['RESEND_API_KEY'];
  const from = values['EMAIL_FROM'];
  const capture = values['EMAIL_CAPTURE'];
  const invalid: string[] = [];

  if (isSet(capture)) {
    const allowed =
      capture === EMAIL_CAPTURE_ON &&
      !isSet(apiKey) &&
      !isSet(from) &&
      isLocalOrTestSite(values['BETTER_AUTH_URL']);
    return allowed ? { kind: 'capture' } : ['EMAIL_CAPTURE'];
  }
  if (!isSet(apiKey) && !isSet(from)) return { kind: 'none' };

  if (typeof apiKey !== 'string' || !RESEND_API_KEY.test(apiKey) || /x{8}/i.test(apiKey)) {
    invalid.push('RESEND_API_KEY');
  }
  if (typeof from !== 'string' || from.length > 254 || !EMAIL_ADDRESS.test(from)) {
    invalid.push('EMAIL_FROM');
  }
  return invalid.length > 0
    ? invalid
    : { kind: 'resend', apiKey: apiKey as string, from: from as string };
}

/** In the order of CONFIGURATION_VARIABLES, whichever check found them. */
function inDeclaredOrder(names: readonly string[]): string[] {
  return CONFIGURATION_VARIABLES.filter((name) => names.includes(name));
}

export function loadConfig(values: Readonly<Record<string, unknown>>): Config {
  const invalid: string[] = REQUIRED_VARIABLES.filter((name) => !isPresent(values[name]));

  const secret = values['BETTER_AUTH_SECRET'];
  if (isPresent(secret) && (typeof secret !== 'string' || !isUsableSecret(secret))) {
    invalid.push('BETTER_AUTH_SECRET');
  }
  const baseURL = values['BETTER_AUTH_URL'];
  if (isPresent(baseURL) && (typeof baseURL !== 'string' || !isOrigin(baseURL))) {
    invalid.push('BETTER_AUTH_URL');
  }
  const googleClientId = readGoogleClientId(values['GOOGLE_CLIENT_ID']);
  if (googleClientId === undefined) invalid.push('GOOGLE_CLIENT_ID');
  const email = readEmailConfig(values);
  if (Array.isArray(email)) invalid.push(...email);

  if (invalid.length > 0 || googleClientId === undefined || Array.isArray(email)) {
    throw new ConfigurationError(inDeclaredOrder(invalid));
  }
  return {
    release: values['RELEASE'] as string,
    googleClientId,
    auth: { secret: secret as string, baseURL: baseURL as string },
    email,
  };
}

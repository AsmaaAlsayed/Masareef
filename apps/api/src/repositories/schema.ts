// Drizzle table definitions (architecture, "Data model"). The authentication tables have the shape
// Better Auth expects: the property names are the library's field names, the column names ours.
// Constraints that keep data minimal (NFR-023) are database checks, so no code path can bypass them.
// Change this file only together with a migration: `npm run db:generate --workspace @masareef/api`.
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { check, index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import type { AnySQLiteColumn } from 'drizzle-orm/sqlite-core';

export const LANGUAGES = ['en', 'ar'] as const;
export const CURRENCIES = ['EGP', 'USD', 'EUR', 'SAR', 'AED', 'GBP', 'KWD'] as const;
export const PROVIDERS = ['credential', 'google'] as const;

/** The values are constants of this file, written into the migration as SQL literals. */
function oneOf(column: AnySQLiteColumn, values: readonly string[]): SQL {
  return sql`${column} IN (${sql.raw(values.map((value) => `'${value}'`).join(', '))})`;
}

/** Times are integer milliseconds since the epoch in UTC, never text. */
function milliseconds(name: string) {
  return integer(name, { mode: 'timestamp_ms' });
}

function isInteger(column: AnySQLiteColumn): SQL {
  return sql`typeof(${column}) = 'integer'`;
}

function isNull(column: AnySQLiteColumn): SQL {
  return sql`${column} IS NULL`;
}

export const user = sqliteTable(
  'user',
  {
    id: text('id').primaryKey(),
    email: text('email').notNull(),
    emailVerified: integer('email_verified', { mode: 'boolean' }).notNull().default(false),
    /** The library requires the column; Masareef never asks for or stores a name. */
    name: text('name').notNull().default(''),
    /** Never filled. */
    image: text('image'),
    termsAcceptedAt: milliseconds('terms_accepted_at').notNull(),
    termsVersion: text('terms_version').notNull(),
    language: text('language', { enum: LANGUAGES }).notNull(),
    defaultCurrency: text('default_currency', { enum: CURRENCIES }).notNull().default('EGP'),
    createdAt: milliseconds('created_at').notNull(),
    updatedAt: milliseconds('updated_at').notNull(),
  },
  (table) => [
    uniqueIndex('user_email_unique').on(table.email),
    check('user_email_lower_case', sql`${table.email} = lower(${table.email})`),
    check('user_email_verified_boolean', sql`${table.emailVerified} IN (0, 1)`),
    check('user_name_empty', sql`${table.name} = ''`),
    check('user_image_null', isNull(table.image)),
    check('user_language', oneOf(table.language, LANGUAGES)),
    check('user_default_currency', oneOf(table.defaultCurrency, CURRENCIES)),
    check('user_terms_accepted_at_ms', isInteger(table.termsAcceptedAt)),
    check('user_created_at_ms', isInteger(table.createdAt)),
    check('user_updated_at_ms', isInteger(table.updatedAt)),
  ],
);

export const account = sqliteTable(
  'account',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    providerId: text('provider_id', { enum: PROVIDERS }).notNull(),
    /** The user id for credential rows; Google's stable subject identifier for Google rows. */
    accountId: text('account_id').notNull(),
    /** Argon2id encoded hash, credential rows only. */
    password: text('password'),
    // The library defines these; Masareef requests no Google API access and stores no token.
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    idToken: text('id_token'),
    scope: text('scope'),
    accessTokenExpiresAt: milliseconds('access_token_expires_at'),
    refreshTokenExpiresAt: milliseconds('refresh_token_expires_at'),
    createdAt: milliseconds('created_at').notNull(),
    updatedAt: milliseconds('updated_at').notNull(),
  },
  (table) => [
    uniqueIndex('account_provider_account_unique').on(table.providerId, table.accountId),
    index('account_user_id_idx').on(table.userId),
    check('account_provider', oneOf(table.providerId, PROVIDERS)),
    check('account_no_access_token', isNull(table.accessToken)),
    check('account_no_refresh_token', isNull(table.refreshToken)),
    check('account_no_id_token', isNull(table.idToken)),
    check('account_no_scope', isNull(table.scope)),
    check('account_no_access_token_expiry', isNull(table.accessTokenExpiresAt)),
    check('account_no_refresh_token_expiry', isNull(table.refreshTokenExpiresAt)),
    check('account_created_at_ms', isInteger(table.createdAt)),
    check('account_updated_at_ms', isInteger(table.updatedAt)),
  ],
);

export const session = sqliteTable(
  'session',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    /** Random and opaque; the only thing a client presents. */
    token: text('token').notNull(),
    expiresAt: milliseconds('expires_at').notNull(),
    createdAt: milliseconds('created_at').notNull(),
    updatedAt: milliseconds('updated_at').notNull(),
    /** Always null: IP tracking is off in the library and a create hook blanks it. */
    ipAddress: text('ip_address'),
    /** Always null, as above. */
    userAgent: text('user_agent'),
  },
  (table) => [
    uniqueIndex('session_token_unique').on(table.token),
    index('session_expires_at_idx').on(table.expiresAt),
    index('session_user_id_idx').on(table.userId),
    check('session_no_ip_address', isNull(table.ipAddress)),
    check('session_no_user_agent', isNull(table.userAgent)),
    check('session_expires_at_ms', isInteger(table.expiresAt)),
    check('session_created_at_ms', isInteger(table.createdAt)),
    check('session_updated_at_ms', isInteger(table.updatedAt)),
  ],
);

export const verification = sqliteTable(
  'verification',
  {
    id: text('id').primaryKey(),
    identifier: text('identifier').notNull(),
    /** Single-use token for email verification or password reset. */
    value: text('value').notNull(),
    expiresAt: milliseconds('expires_at').notNull(),
    createdAt: milliseconds('created_at').notNull(),
    /** Written by the library on every change. */
    updatedAt: milliseconds('updated_at').notNull(),
  },
  (table) => [
    index('verification_identifier_idx').on(table.identifier),
    index('verification_expires_at_idx').on(table.expiresAt),
    check('verification_expires_at_ms', isInteger(table.expiresAt)),
    check('verification_created_at_ms', isInteger(table.createdAt)),
    check('verification_updated_at_ms', isInteger(table.updatedAt)),
  ],
);

/** What the Better Auth Drizzle adapter is given: model name to table. */
export const authSchema = { user, account, session, verification };

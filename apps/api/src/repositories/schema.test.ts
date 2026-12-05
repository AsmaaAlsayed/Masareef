// The authentication tables as the migration files build them, checked in the database itself
// (architecture, "Data model"; quality standard 8: constraints live in the database as well).
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

const NOW = 1_767_225_600_000;

/** Shaped like a stored hash; it is the hash of nothing, only filler for a credential row. */
const FILLER_HASH = '$argon2id$v=19$m=19456,t=2,p=1$c2FsdA$aGFzaA';

interface Column {
  cid: number;
  name: string;
  type: string;
  notnull: number;
  dflt_value: string | null;
  pk: number;
}

async function columns(table: string): Promise<Record<string, Omit<Column, 'cid' | 'name'>>> {
  const { results } = await env.DB.prepare(`PRAGMA table_info("${table}")`).all<Column>();
  return Object.fromEntries(
    results.map(({ name, type, notnull, dflt_value, pk }) => [
      name,
      { type, notnull, dflt_value, pk },
    ]),
  );
}

async function indexes(table: string): Promise<{ columns: string[]; unique: boolean }[]> {
  const { results } = await env.DB.prepare(`PRAGMA index_list("${table}")`).all<{
    name: string;
    unique: number;
  }>();
  return Promise.all(
    results.map(async ({ name, unique }) => {
      const info = await env.DB.prepare(`PRAGMA index_info("${name}")`).all<{ name: string }>();
      return { columns: info.results.map((column) => column.name), unique: unique === 1 };
    }),
  );
}

const USER = {
  id: 'user-1',
  email: 'person@example.test',
  email_verified: 0,
  name: '',
  image: null,
  terms_accepted_at: NOW,
  terms_version: '1',
  language: 'ar',
  created_at: NOW,
  updated_at: NOW,
};

function insert(table: string, row: Record<string, unknown>): Promise<D1Result> {
  const names = Object.keys(row);
  const placeholders = names.map(() => '?').join(', ');
  const quoted = names.map((name) => `"${name}"`).join(', ');
  return env.DB.prepare(`INSERT INTO "${table}" (${quoted}) VALUES (${placeholders})`)
    .bind(...Object.values(row))
    .run();
}

function insertUser(overrides: Record<string, unknown> = {}): Promise<D1Result> {
  return insert('user', { ...USER, ...overrides });
}

function account(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'account-1',
    user_id: USER.id,
    provider_id: 'credential',
    account_id: USER.id,
    password: FILLER_HASH,
    created_at: NOW,
    updated_at: NOW,
    ...overrides,
  };
}

function session(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'session-1',
    user_id: USER.id,
    token: 'opaque-token-1',
    expires_at: NOW + 1000,
    created_at: NOW,
    updated_at: NOW,
    ...overrides,
  };
}

async function count(table: string): Promise<number> {
  const row = await env.DB.prepare(`SELECT count(*) AS n FROM "${table}"`).first<{ n: number }>();
  return row?.n ?? -1;
}

describe('user table', () => {
  it('has_the_architecture_columns_and_types', async () => {
    expect(await columns('user')).toEqual({
      id: { type: 'TEXT', notnull: 1, dflt_value: null, pk: 1 },
      email: { type: 'TEXT', notnull: 1, dflt_value: null, pk: 0 },
      email_verified: { type: 'INTEGER', notnull: 1, dflt_value: 'false', pk: 0 },
      name: { type: 'TEXT', notnull: 1, dflt_value: "''", pk: 0 },
      image: { type: 'TEXT', notnull: 0, dflt_value: null, pk: 0 },
      terms_accepted_at: { type: 'INTEGER', notnull: 1, dflt_value: null, pk: 0 },
      terms_version: { type: 'TEXT', notnull: 1, dflt_value: null, pk: 0 },
      language: { type: 'TEXT', notnull: 1, dflt_value: null, pk: 0 },
      default_currency: { type: 'TEXT', notnull: 1, dflt_value: "'EGP'", pk: 0 },
      created_at: { type: 'INTEGER', notnull: 1, dflt_value: null, pk: 0 },
      updated_at: { type: 'INTEGER', notnull: 1, dflt_value: null, pk: 0 },
    });
  });

  it('email_is_unique', async () => {
    await insertUser();
    await expect(insertUser({ id: 'user-2' })).rejects.toThrow(/UNIQUE/);
    expect(await indexes('user')).toContainEqual({ columns: ['email'], unique: true });
  });

  it('email_must_be_stored_lower_cased', async () => {
    await expect(insertUser({ email: 'Person@Example.test' })).rejects.toThrow(/CHECK/);
  });

  it('name_can_only_be_empty_and_image_only_null', async () => {
    await expect(insertUser({ name: 'A Name' })).rejects.toThrow(/CHECK/);
    await expect(insertUser({ image: 'https://example.test/me.png' })).rejects.toThrow(/CHECK/);
    await insertUser();
    const row = await env.DB.prepare('SELECT name, image FROM user').first();
    expect(row).toEqual({ name: '', image: null });
  });

  it.each(['en', 'ar'])('language_%s_is_accepted', async (language) => {
    await insertUser({ language });
    expect(await count('user')).toBe(1);
  });

  it.each(['fr', 'EN', ''])('language_%j_is_refused', async (language) => {
    await expect(insertUser({ language })).rejects.toThrow(/CHECK/);
  });

  it('default_currency_is_egp', async () => {
    await insertUser();
    const row = await env.DB.prepare('SELECT default_currency FROM user').first();
    expect(row).toEqual({ default_currency: 'EGP' });
  });

  it.each(['EGP', 'USD', 'EUR', 'SAR', 'AED', 'GBP', 'KWD'])(
    'currency_%s_is_accepted',
    async (currency) => {
      await insertUser({ default_currency: currency });
      expect(await count('user')).toBe(1);
    },
  );

  it.each(['JPY', 'egp', ''])('currency_%j_is_refused', async (currency) => {
    await expect(insertUser({ default_currency: currency })).rejects.toThrow(/CHECK/);
  });

  it('email_verified_is_0_or_1', async () => {
    await expect(insertUser({ email_verified: 2 })).rejects.toThrow(/CHECK/);
  });

  it('terms_time_and_version_are_required', async () => {
    await expect(insertUser({ terms_accepted_at: null })).rejects.toThrow(/NOT NULL/);
    await expect(insertUser({ terms_version: null })).rejects.toThrow(/NOT NULL/);
  });

  it('times_are_integer_milliseconds', async () => {
    await expect(insertUser({ created_at: '2026-01-01' })).rejects.toThrow(/CHECK/);
    await insertUser();
    const row = await env.DB.prepare('SELECT typeof(created_at) AS t FROM user').first();
    expect(row).toEqual({ t: 'integer' });
  });
});

describe('account table', () => {
  it('has_the_architecture_columns_plus_the_library_token_expiry_columns', async () => {
    expect(Object.keys(await columns('account')).sort()).toEqual(
      [
        'id',
        'user_id',
        'provider_id',
        'account_id',
        'password',
        'access_token',
        'refresh_token',
        'id_token',
        'scope',
        'access_token_expires_at',
        'refresh_token_expires_at',
        'created_at',
        'updated_at',
      ].sort(),
    );
  });

  it('provider_and_account_id_are_unique_together', async () => {
    await insertUser();
    await insertUser({ id: 'user-2', email: 'other@example.test' });
    const google = { provider_id: 'google', account_id: 'sub-1' };
    await insert('account', account(google));
    await expect(
      insert('account', account({ ...google, id: 'a2', user_id: 'user-2' })),
    ).rejects.toThrow(/UNIQUE/);
    const found = await indexes('account');
    expect(found).toContainEqual({ columns: ['provider_id', 'account_id'], unique: true });
    expect(found).toContainEqual({ columns: ['user_id'], unique: false });
  });

  it('provider_is_credential_or_google', async () => {
    await insertUser();
    await expect(insert('account', account({ provider_id: 'github' }))).rejects.toThrow(/CHECK/);
  });

  it.each([
    'access_token',
    'refresh_token',
    'id_token',
    'scope',
    'access_token_expires_at',
    'refresh_token_expires_at',
  ])('%s_is_always_null', async (column) => {
    await insertUser();
    await expect(insert('account', account({ [column]: 'x' }))).rejects.toThrow(/CHECK/);
  });

  it('needs_an_existing_user', async () => {
    await expect(insert('account', account({ user_id: 'nobody' }))).rejects.toThrow(/FOREIGN KEY/);
  });
});

describe('session table', () => {
  it('has_the_architecture_columns', async () => {
    expect(Object.keys(await columns('session')).sort()).toEqual(
      [
        'id',
        'user_id',
        'token',
        'expires_at',
        'created_at',
        'updated_at',
        'ip_address',
        'user_agent',
      ].sort(),
    );
  });

  it('ip_address_and_user_agent_are_always_null', async () => {
    await insertUser();
    await expect(insert('session', session({ ip_address: '192.0.2.1' }))).rejects.toThrow(/CHECK/);
    await expect(insert('session', session({ user_agent: 'Browser/1' }))).rejects.toThrow(/CHECK/);
  });

  it('token_is_unique_and_expiry_is_indexed', async () => {
    await insertUser();
    await insert('session', session());
    await expect(insert('session', session({ id: 'session-2' }))).rejects.toThrow(/UNIQUE/);
    const found = await indexes('session');
    expect(found).toContainEqual({ columns: ['token'], unique: true });
    expect(found).toContainEqual({ columns: ['expires_at'], unique: false });
    expect(found).toContainEqual({ columns: ['user_id'], unique: false });
  });
});

describe('verification table', () => {
  it('has_the_architecture_columns_plus_updated_at', async () => {
    expect(Object.keys(await columns('verification')).sort()).toEqual(
      ['id', 'identifier', 'value', 'expires_at', 'created_at', 'updated_at'].sort(),
    );
    const found = await indexes('verification');
    expect(found).toContainEqual({ columns: ['identifier'], unique: false });
    expect(found).toContainEqual({ columns: ['expires_at'], unique: false });
  });
});

describe('deleting a user', () => {
  it('cascades_to_accounts_and_sessions', async () => {
    await insertUser();
    await insertUser({ id: 'user-2', email: 'other@example.test' });
    await insert('account', account());
    await insert('session', session());
    await insert('account', account({ id: 'a2', user_id: 'user-2', account_id: 'user-2' }));
    await insert('session', session({ id: 's2', user_id: 'user-2', token: 'opaque-token-2' }));

    await env.DB.prepare('DELETE FROM user WHERE id = ?').bind(USER.id).run();

    expect(await env.DB.prepare('SELECT user_id FROM account').all()).toMatchObject({
      results: [{ user_id: 'user-2' }],
    });
    expect(await env.DB.prepare('SELECT user_id FROM session').all()).toMatchObject({
      results: [{ user_id: 'user-2' }],
    });
  });
});

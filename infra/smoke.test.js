import { afterEach, describe, expect, it } from 'vitest';
import { TRANSLATIONS } from '@masareef/core';
import { createServer } from 'node:http';
import { PAGES, parseOptions, runSmoke } from './smoke.js';

const RELEASE = '0123456789abcdef0123456789abcdef01234567';
const PATHS = { ready: '/api/v1/health/ready', config: '/api/v1/config' };

const servers = [];
afterEach(() => Promise.all(servers.splice(0).map((server) => server.close())));

const json = (status, body) => (response) => {
  response.writeHead(status, { 'Content-Type': 'application/json' });
  response.end(JSON.stringify(body));
};
const redirectTo = (location) => (response) => {
  response.writeHead(301, { Location: location });
  response.end();
};
const toHttps = (response, request) =>
  redirectTo(`https://${request.headers.host}${request.url}`)(response);

/** A deployed site: every other path redirects to HTTPS, as a zone with Always Use HTTPS does. */
async function site(answers = {}) {
  const all = {
    [PATHS.ready]: json(200, { status: 'ok' }),
    [PATHS.config]: json(200, { release: RELEASE }),
    ...answers,
  };
  const server = createServer((request, response) =>
    (all[request.url] ?? answers.other ?? toHttps)(response, request),
  );
  servers.push(server);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${server.address().port}`;
}

const goodPage = (page) => ({
  status: 200,
  lang: page.lang,
  dir: page.dir,
  heading: page.heading,
  release: RELEASE,
  errors: [],
});

/** Runs the smoke test once per check, with a clock that only moves when the test waits. */
async function smoke(options) {
  const lines = [];
  let clock = 0;
  const passed = await runSmoke({
    release: RELEASE,
    skipRedirect: false,
    timeoutMs: 0,
    readPage: (_url, page) => Promise.resolve(goodPage(page)),
    log: (line) => lines.push(line),
    now: () => clock,
    sleep: (milliseconds) => {
      clock += milliseconds;
      return Promise.resolve();
    },
    ...options,
  });
  const failed = lines
    .filter((line) => line.startsWith('FAIL '))
    .map((line) => /^FAIL (\w+)/.exec(line)[1]);
  return { passed, failed, lines, waited: clock };
}

describe('a healthy deployed site', () => {
  it('passes every check', async () => {
    const result = await smoke({ url: await site() });

    expect(result.passed).toBe(true);
    expect(result.lines).toEqual([
      'ok   deployed_release_is_the_commit',
      'ok   ready_is_200',
      'ok   skeleton_page_loads_in_both_languages',
      'ok   http_redirects_to_https',
    ]);
  });
});

describe('ready_is_200', () => {
  it.each([
    ['503', json(503, { code: 'not_ready' })],
    ['500', json(500, { code: 'internal_error' })],
    ['a page instead of the API', (response) => response.end('<!doctype html>')],
    ['200 with another status', json(200, { status: 'starting' })],
    ['no answer', (response) => response.destroy()],
  ])('fails on %s', async (_name, answer) => {
    const result = await smoke({ url: await site({ [PATHS.ready]: answer }) });

    expect(result.passed).toBe(false);
    expect(result.failed).toEqual(['ready_is_200']);
  });
});

describe('deployed_release_is_the_commit', () => {
  it('fails, naming both, while another release answers', async () => {
    const url = await site({ [PATHS.config]: json(200, { release: 'older' }) });

    const result = await smoke({ url });

    expect(result.failed).toEqual(['deployed_release_is_the_commit']);
    expect(result.lines.join('\n')).toContain('older');
    expect(result.lines.join('\n')).toContain(RELEASE);
  });
});

describe('skeleton_page_loads_in_both_languages', () => {
  it('opens the page as an English and as an Arabic visitor, with the texts of the app', async () => {
    const opened = [];
    await smoke({
      url: await site(),
      readPage: (_url, page) => {
        opened.push(page);
        return Promise.resolve(goodPage(page));
      },
    });

    expect(opened).toEqual(PAGES);
    expect(PAGES.map(({ lang, dir, heading }) => [lang, dir, heading])).toEqual([
      ['en', 'ltr', TRANSLATIONS.en.app.name],
      ['ar', 'rtl', TRANSLATIONS.ar.app.name],
    ]);
  });

  it.each([
    ['status', 500],
    ['lang', 'en'],
    ['dir', 'ltr'],
    ['heading', 'Masareef'],
    ['release', 'older'],
    ['errors', ['Refused to execute inline script']],
  ])('fails when only the Arabic page has a wrong %s', async (field, value) => {
    const result = await smoke({
      url: await site(),
      readPage: (_url, page) =>
        Promise.resolve({ ...goodPage(page), ...(page.lang === 'ar' && { [field]: value }) }),
    });

    expect(result.passed).toBe(false);
    expect(result.failed).toEqual(['skeleton_page_loads_in_both_languages']);
    expect(result.lines.join('\n')).toContain(field);
  });

  it('fails when the page cannot be opened', async () => {
    const result = await smoke({
      url: await site(),
      readPage: () => Promise.reject(new Error('net::ERR_CERT_AUTHORITY_INVALID')),
    });

    expect(result.failed).toEqual(['skeleton_page_loads_in_both_languages']);
    expect(result.lines.join('\n')).toContain('net::ERR_CERT_AUTHORITY_INVALID');
  });
});

describe('http_redirects_to_https', () => {
  it.each([
    ['the page is served over HTTP', (response) => response.end('<!doctype html>')],
    ['the redirect stays on HTTP', redirectTo('http://127.0.0.1/')],
    ['the redirect goes to another host', redirectTo('https://example.test/')],
    ['the redirect loses the path', (r, q) => redirectTo(`https://${q.headers.host}/`)(r)],
  ])('fails when %s', async (_name, other) => {
    const result = await smoke({ url: await site({ other }) });

    expect(result.passed).toBe(false);
    expect(result.failed).toEqual(['http_redirects_to_https']);
  });

  it('is reported as skipped, not as passed, on a local stack', async () => {
    const url = await site({ other: (response) => response.end('<!doctype html>') });

    const result = await smoke({ url, skipRedirect: true });

    expect(result.passed).toBe(true);
    expect(result.lines).toContain(
      'SKIP http_redirects_to_https (--skip-redirect: a local stack has no HTTPS)',
    );
    expect(result.lines).not.toContain('ok   http_redirects_to_https');
  });
});

describe('waiting for a deploy to reach the edge', () => {
  it('tries again until the check passes', async () => {
    let requests = 0;
    const url = await site({
      [PATHS.config]: (response) =>
        json(200, { release: (requests += 1) < 3 ? 'older' : RELEASE })(response),
    });

    const result = await smoke({ url, timeoutMs: 60_000 });

    expect(result.passed).toBe(true);
    expect(requests).toBe(3);
  });

  it('gives up after the time allowed for all the checks together', async () => {
    const broken = json(503, { code: 'not_ready' });
    const url = await site({ [PATHS.ready]: broken, [PATHS.config]: broken });

    const result = await smoke({ url, timeoutMs: 60_000 });

    expect(result.failed).toEqual(['deployed_release_is_the_commit', 'ready_is_200']);
    expect(result.waited).toBeLessThanOrEqual(60_000);
  });
});

describe('parseOptions', () => {
  const required = ['--url', 'https://staging.example.test', '--release', RELEASE];

  it('reads the address, the release and the time allowed', () => {
    expect(parseOptions([...required, '--timeout-seconds', '300'])).toEqual({
      url: 'https://staging.example.test',
      release: RELEASE,
      skipRedirect: false,
      timeoutMs: 300_000,
    });
  });

  it.each([
    ['no address', ['--release', RELEASE]],
    ['no release', ['--url', 'https://staging.example.test']],
    ['an empty release', ['--url', 'https://staging.example.test', '--release', '']],
    ['an unknown option', [...required, '--skip-everything']],
    ['a time that is not a number', [...required, '--timeout-seconds', 'long']],
  ])('refuses %s', (_name, args) => {
    expect(() => parseOptions(args)).toThrow();
  });

  it('skips the redirect check on this machine only', () => {
    const local = ['--url', 'http://127.0.0.1:8787', '--release', RELEASE, '--skip-redirect'];
    expect(parseOptions(local).skipRedirect).toBe(true);
    expect(() => parseOptions([...required, '--skip-redirect'])).toThrow('--skip-redirect');
  });
});

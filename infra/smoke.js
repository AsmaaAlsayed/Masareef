// Smoke test of a running site (architecture, "From commit to production" step 3). The pipeline runs
// it after every deploy; infra/smoke-local.js runs it on a local stack. T-046 adds signing in and
// saving an expense.
//
// Usage: node infra/smoke.js --url https://staging.<domain> --release <commit-sha>
//          [--timeout-seconds 300] [--skip-redirect]
//
// --timeout-seconds is the time all checks together may spend trying again, for a deploy or a new
// certificate to reach the edge; without it each check runs once. --skip-redirect is for a local
// stack, which has no HTTPS: the check is then printed as skipped.
import { chromium } from '@playwright/test';
import console from 'node:console';
import process from 'node:process';
import { setTimeout as wait } from 'node:timers/promises';
import { URL, fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const { AbortSignal, fetch } = globalThis;

const REQUEST_TIMEOUT_MS = 10_000;
const RETRY_EVERY_MS = 5_000;
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

/** The skeleton page as a visitor whose browser asks for each language gets it (FR-021). */
export const PAGES = [
  { locale: 'en-GB', lang: 'en', dir: 'ltr', heading: 'Masareef' },
  { locale: 'ar-EG', lang: 'ar', dir: 'rtl', heading: 'مصاريف' },
];

const request = (url, options) =>
  fetch(url, { ...options, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });

function expectEqual(name, actual, expected) {
  if (actual !== expected) throw new Error(`${name} is ${actual}, expected ${expected}`);
}

async function getJson(url) {
  const response = await request(url);
  expectEqual(`status of ${url.pathname}`, response.status, 200);
  return response.json();
}

const CHECKS = {
  async deployed_release_is_the_commit({ url, release }) {
    const config = await getJson(new URL('/api/v1/config', url));
    expectEqual('release', config.release, release);
  },

  async ready_is_200({ url }) {
    const body = await getJson(new URL('/api/v1/health/ready', url));
    expectEqual('readiness', body.status, 'ok');
  },

  async skeleton_page_loads_in_both_languages({ url, release, readPage }) {
    for (const page of PAGES) {
      const found = await readPage(url, page, release);
      const expected = {
        status: 200,
        lang: page.lang,
        dir: page.dir,
        heading: page.heading,
        release,
      };
      for (const [field, value] of Object.entries(expected)) {
        expectEqual(`${page.lang} page: ${field}`, found[field], value);
      }
      expectEqual(`${page.lang} page: errors`, found.errors.join('; '), '');
    }
  },

  async http_redirects_to_https({ url }) {
    const path = '/privacy?from=smoke';
    const secure = new URL(path, url);
    secure.protocol = 'https:';
    const plain = new URL(secure);
    plain.protocol = 'http:';

    const response = await request(plain, { redirect: 'manual' });
    if (![301, 302, 307, 308].includes(response.status)) {
      throw new Error(`${plain.href} answered ${response.status} instead of a redirect`);
    }
    expectEqual('redirect', response.headers.get('Location'), secure.href);
  },
};

/** Opens the skeleton page in a real browser, so a blocked script or a wrong text is noticed. */
async function readPageInChromium(url, { locale }, release) {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ locale });
    page.setDefaultTimeout(REQUEST_TIMEOUT_MS);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text());
    });

    const response = await page.goto(url);
    const shown = page.getByText(release, { exact: true });
    // The release comes from GET /config, so waiting for it waits for the whole page.
    await shown.waitFor().catch((error) => {
      throw new Error([`the ${locale} page does not show the release`, ...errors].join('; '), {
        cause: error,
      });
    });
    const html = page.locator('html');
    return {
      status: response.status(),
      lang: await html.getAttribute('lang'),
      dir: await html.getAttribute('dir'),
      heading: await page.locator('h1').textContent(),
      release: await shown.textContent(),
      errors,
    };
  } finally {
    await browser.close();
  }
}

/** `fetch` hides the reason of a network failure in `cause`. */
const describeError = (error) =>
  error.cause?.code ? `${error.message}: ${error.cause.code}` : error.message;

/** Runs every check, even after one fails, and says whether all that ran passed. */
export async function runSmoke({
  url,
  release,
  skipRedirect,
  timeoutMs,
  readPage = readPageInChromium,
  log = console.log,
  now = Date.now,
  sleep = wait,
}) {
  const deadline = now() + timeoutMs;
  let passed = true;

  for (const [name, check] of Object.entries(CHECKS)) {
    if (skipRedirect && name === 'http_redirects_to_https') {
      log(`SKIP ${name} (--skip-redirect: a local stack has no HTTPS)`);
      continue;
    }
    for (;;) {
      try {
        await check({ url, release, readPage });
        log(`ok   ${name}`);
        break;
      } catch (error) {
        if (now() + RETRY_EVERY_MS > deadline) {
          log(`FAIL ${name}: ${describeError(error)}`);
          passed = false;
          break;
        }
        await sleep(RETRY_EVERY_MS);
      }
    }
  }
  return passed;
}

export function parseOptions(args) {
  const { values } = parseArgs({
    args,
    options: {
      url: { type: 'string' },
      release: { type: 'string' },
      'timeout-seconds': { type: 'string', default: '0' },
      'skip-redirect': { type: 'boolean', default: false },
    },
  });
  if (!values.url || !values.release) throw new Error('--url and --release are required');
  if (!/^\d+$/.test(values['timeout-seconds'])) {
    throw new Error('--timeout-seconds must be a whole number');
  }
  if (values['skip-redirect'] && !LOOPBACK.has(new URL(values.url).hostname)) {
    throw new Error('--skip-redirect is only for a stack on this machine');
  }
  return {
    url: values.url,
    release: values.release,
    skipRedirect: values['skip-redirect'],
    timeoutMs: Number(values['timeout-seconds']) * 1000,
  };
}

async function main() {
  const options = parseOptions(process.argv.slice(2));
  console.log(`Smoke test of ${options.url}, release ${options.release}`);
  if (!(await runSmoke(options))) process.exitCode = 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();

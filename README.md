# Masareef

A voice-first personal expense tracker: a web app, an Android app and an API in one repository. The product documents are in [`docs/`](docs/); start with [`docs/01-vision.md`](docs/01-vision.md) and [`docs/03-architecture.md`](docs/03-architecture.md).

## Prerequisites

- Node.js 26.13.1, the version in [`.nvmrc`](.nvmrc) (`nvm use` or `fnm use` picks it up). npm ships with Node.
- Git.

## Setup

```sh
npm ci
```

## Everyday commands

| Command                    | What it does                                                                                      |
| -------------------------- | ------------------------------------------------------------------------------------------------- |
| `npm run lint`             | ESLint with type-aware rules; warnings fail                                                       |
| `npm run format:check`     | Prettier check (`npm run format` rewrites files)                                                  |
| `npm run openapi:check`    | Fails when `apps/api/openapi.json` or the generated client types differ from the routes           |
| `npm run i18n:check`       | Fails when an interface text is missing or empty in English or Arabic, or has Arabic-Indic digits |
| `npm run openapi:generate` | Rewrites `apps/api/openapi.json` and `packages/api-types/src/schema.ts` from the routes           |
| `npm run typecheck`        | TypeScript in strict mode, no output                                                              |
| `npm test`                 | Unit tests with coverage; fails under 80% line coverage                                           |
| `npm run build`            | Builds every workspace that has a `build` script                                                  |
| `npm run test:integration` | API tests in the Workers runtime with a local D1 database, with coverage (fails under 80% lines)  |
| `npm run e2e`              | End-to-end, axe and pseudo-locale tests on the local stack (needs `npm run build`; see below)     |
| `npm run audit`            | `npm audit --audit-level=high`                                                                    |
| `npm run voice:validate`   | Validates the voice test-set manifests                                                            |
| `npm run voice:score`      | Writes the parser-only score on typed transcripts                                                 |

Run all of them before opening a pull request; the pipeline runs the same commands.

## Layout

```
apps/        applications; android is added by a later task
  api/       the API: a Hono application on Cloudflare Workers with a D1 database; it also
             serves the web build
  web/       the web app: a React single-page app built with Vite, in English and Arabic
packages/    shared packages
  api-types/ types generated from apps/api/openapi.json (src/schema.ts, committed) and a
             small typed fetch client for the API
  core/      pure TypeScript used by the web app and the API: the category and currency
             lists, digit conversion, money conversion to and from minor units, the
             interface texts in both languages (src/i18n), the privacy policy and terms
             with their versions (src/policies) and the utterance parser (src/parser;
             its word lists are in src/parser/lexicon)
poc/
  voice/     voice proof of concept: the test-set manifests, their validator, and the
             parser-only score on typed transcripts (see poc/voice/README.md)
docs/        vision, requirements, architecture, plan and decision records
.github/     pipeline and pull-request template
```

## Web app

```sh
npm run build --workspace @masareef/web    # apps/web/dist, which the Worker serves
cp apps/api/.dev.vars.example apps/api/.dev.vars    # then set BETTER_AUTH_SECRET (see the API section)
npm run dev --workspace @masareef/api      # http://localhost:8787: the web app and the API
```

The Worker runs first for every request (`run_worker_first` in `apps/api/wrangler.jsonc`), so pages and files carry the same security headers and Content-Security-Policy as the API. A GET or HEAD outside `/api` is handed to the static-assets binding, which answers client-side routes such as `/expenses/new` with `index.html`; any `/api` path, known or not, goes through the API's access control and is never answered with `index.html`. For fast reloads while editing, run `npm run dev --workspace @masareef/web` (Vite on port 5173, `/api` proxied to port 8787); the Vite server does not send the production headers.

All interface text is in `packages/core/src/i18n` (`en.ts` is the key list; `ar.ts` must match it) and is shown with `t()` from react-i18next. Lint refuses literal text in components and in user-visible attributes, physical CSS properties (`margin-left`, `text-align: left`) in style sheets and inline styles, and `dangerouslySetInnerHTML`. The first visit uses the browser's preferred languages (any `ar` variant gives Arabic, anything else English); the language control in the header switches in place and stores the choice under `masareef.language` in the device's local storage. The only other thing the web app stores there is `masareef.policyVersions`, the policy versions the device last saw (see "Privacy policy and terms" below). System fonts only.

### Numbers, dates and user text

Amounts and dates on screen come from the formatters in `packages/core` (`src/format.ts`), never from `Intl` or `toLocale*`, which lint refuses in `packages/core/src` and `apps/web/src` outside tests. They use Western digits in both languages and fixed tables, so the output is the same in every browser and WebView:

| Call                                    | English        | Arabic           |
| --------------------------------------- | -------------- | ---------------- |
| `formatAmount(123450, 'EGP', language)` | `1,234.50 EGP` | `1,234.50 ج.م`   |
| `formatAmount(1250, 'KWD', language)`   | `1.250 KWD`    | `1.250 KWD`      |
| `formatDate('2026-11-16', language)`    | `16 Nov 2026`  | `16 نوفمبر 2026` |

Amounts are integer minor units; the space before the currency label is a no-break space. Month names are interface texts (`date.months` in `src/i18n`). In components, show an amount with `<Amount minor currency />` (the number in `<bdi dir="ltr">`, then the label) and anything a user typed with `<UserText text />` (`<bdi dir="auto">`, shown exactly as typed), both from `apps/web/src/formatting.tsx`.

## End-to-end, accessibility and screenshots

```sh
npm run build                     # the harness serves this build; it builds nothing itself
npx playwright install chromium firefox webkit   # once per Playwright version (downloads browsers)
npm run e2e                       # every engine at 320 and 1,920 CSS pixels
npm run e2e:chromium              # one engine (also e2e:firefox, e2e:webkit)
npm run e2e -- --project=webkit-320 --grep "home"   # any Playwright option after --
```

Playwright ([`apps/web/e2e/playwright.config.ts`](apps/web/e2e/playwright.config.ts)) starts the API Worker with `wrangler dev --local` on `http://127.0.0.1:8790`, serving `apps/web/dist` with `RELEASE=e2e-local`, a `BETTER_AUTH_SECRET` generated for the run (never written to a file), `BETTER_AUTH_URL` set to that address, its own local database under `apps/api/.wrangler/e2e` and Wrangler's telemetry off; it needs no Cloudflare account and stops the server when the run ends. It is not part of `npm test`.

[`apps/web/e2e/screens.ts`](apps/web/e2e/screens.ts) is the screen inventory: each screen's id, path and states (for example `loading` and `error`, produced by answering an API path in the test). **A pull request that adds or changes a screen adds its entry and its loading, empty and error states there.** For every entry, state, language (`en`, `ar`, chosen through the browser language) and project, `screens.spec.ts` checks `lang` and `dir`, runs axe with the WCAG 2.2 A and AA tags (`wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`, `wcag22aa`) and saves a full-page screenshot. `pseudo-locale.spec.ts` repeats each entry with every English text lengthened by 40%, accented and bracketed (`[Šîĝñ îñ ~~~]`), and fails on text that is clipped or spills out of its box, or that is not from the translations. `harness.spec.ts` proves the scan still fails on a planted contrast fault and an unlabelled control, and that clipped text is detected.

Output goes to `apps/web/e2e/output/` (ignored by git): the HTML report in `report/`, traces of failures in `test-results/` and screenshots in `screenshots/`, named `<screen>--<state>--<language>--<engine>-<width>.png`. The pipeline uploads that folder as the `e2e-<commit>` artefact.

## API

```sh
cp apps/api/.dev.vars.example apps/api/.dev.vars
# Put a generated value in BETTER_AUTH_SECRET in .dev.vars (the Worker refuses an empty one):
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
npx --workspace @masareef/api wrangler d1 migrations apply masareef-local --local   # create the tables
npm run dev --workspace @masareef/api
```

This runs the Worker locally with a local D1 database and needs no Cloudflare account. Try `http://localhost:8787/api/v1/health/ready`. Code goes `routes/` to `services/` to `repositories/`; anything specific to Cloudflare stays in `src/platform.ts`. After a schema change, `npm run db:generate --workspace @masareef/api` writes the migration to `apps/api/migrations`; the integration tests apply the migration files to their database before each test file (`src/test-support/setup.ts`), so the tests always run on the schema the migrations build.

Required configuration (the Worker refuses every request, and logs the names only, when one is missing or malformed): `RELEASE`; `BETTER_AUTH_SECRET`, at least 32 characters, generated, never a placeholder, a Worker secret when deployed; `BETTER_AUTH_URL`, the site's own origin (`https://...`, or `http://localhost:<port>` locally) with no path. `GOOGLE_CLIENT_ID` is optional. Email (T-024) is optional too: with `RESEND_API_KEY` (a Worker secret, `re_...`) and `EMAIL_FROM` (a plain address on the domain verified with Resend) emails go through Resend's HTTPS API with a 3-second timeout; with neither, every send fails as `not_configured` and is logged; `EMAIL_CAPTURE=true` keeps emails in memory instead and is accepted only when `BETTER_AUTH_URL` is local or under `.test` (the tests and `.dev.vars.example` use it). See `apps/api/.dev.vars.example`.

Every route needs a session unless it is listed in `apps/api/src/public-routes.ts`. A new route therefore needs either a session or a deliberate entry in that list. The order of the security layers is explained in `apps/api/src/app.ts`.

Sessions (T-022, ADR 0005): Better Auth 1.7.29 in `apps/api/src/auth/auth.ts`, with its URLs under `/api/v1/auth`, the `user`, `account`, `session` and `verification` tables in `src/repositories/schema.ts`, and passwords stored as Argon2id (m=19456 KiB, t=2, p=1) by `src/auth/password.ts`. A request proves a session with the `__Secure-better-auth.session_token` cookie (web) or `Authorization: Bearer <token>` (Android), checked against the `session` row on every request (`src/session.ts`); a tampered, expired or deleted session gets `401`. Library endpoints are reachable only through our own routes, each added with its protections: sign-up, `POST /api/v1/auth/sign-up/email` (T-025, `src/routes/auth.ts`), which checks the password rules and the breached-password list before the library creates the account and sends the verification email; then verification and sign-in T-026, sign-out T-027, reset T-031, Google T-034, deletion T-039. Any other `/api/v1/auth/...` request gets `401` without a session and `404` with one. Sign-up has no rate limit until T-029.

Every route is registered with `createRouter().openapi(createRoute(...), handler)` from `apps/api/src/openapi.ts`, which validates its input (a failure is `400 validation_failed` with the field names) and puts it in the OpenAPI description. After changing a route, run `npm run openapi:generate` and commit `apps/api/openapi.json` and `packages/api-types/src/schema.ts`. A route added any other way, for example `app.get(...)`, fails the route inventory test and the generator, and the pipeline fails when either committed file is out of date.

`GET /api/v1/config` returns `{ googleClientId, termsVersion, privacyVersion, release }`. `googleClientId` comes from the optional variable `GOOGLE_CLIENT_ID` (see `.dev.vars.example`) and is `null` when it is not set; the policy versions come from `packages/core/src/policies/versions.ts` through `apps/api/src/policies.ts`. The API imports `@masareef/core` from its TypeScript sources: `customConditions` in `apps/api/tsconfig.json`, an alias in `apps/api/vitest.config.ts` and `alias` in `apps/api/wrangler.jsonc`, so no build of `packages/core` is needed first.

## Privacy policy and terms

`/privacy` and `/terms` are public pages in both languages (FR-039). Their text is in `packages/core/src/policies`, one module per document and language (`privacy.en.ts`, `privacy.ar.ts`, `terms.en.ts`, `terms.ar.ts`), as sections of paragraphs, lists, a contact block and a marked gap for the legal text; `sources.ts` names, for every section, the requirement, architecture section or ADR it comes from. Version 1 is a **draft** factual description written by the delivery team, shown under a "Draft for review" banner; it is not legal text (OQ-06), which replaces it in T-086.

`versions.ts` is the one place a document's version and effective date are set. Versions are whole numbers, raised by one for each published change; the pages show them, `GET /api/v1/config` serves them, and each language text carries the version it was written for. A language whose text is missing, empty or written for another version shows "not available in this language" in that language: a page never falls back to the other language. To publish a change: edit both language texts, raise `version` in `versions.ts` and in both texts, set the effective date, then run `npm run release:check-policies`.

The change notice on every screen compares the versions from `GET /config` with those last seen on the device (`masareef.policyVersions` in local storage) and links to each changed document until it is dismissed. A device that has seen nothing records the current versions and shows no notice. Who is shown the notice is decided in `apps/web/src/policies/audience.ts`: every visitor for now, signed-in users only once sign-in exists.

## Release checks

```sh
npm run release:check-policies
```

Fails, naming each problem, when either document lacks an English or an Arabic text (or it is empty, written for another version, or has Arabic-Indic digits), a version is not a whole number, an effective date is not a calendar date, `GET /api/v1/config` serves a different version from the documents, a document is still a draft, or the privacy contact address is still a placeholder (P-12). It is part of the release checklist, not the pull-request pipeline: until the legal text (T-086) and the contact address exist it fails, by design.

## Pipeline

[`.github/workflows/ci.yml`](.github/workflows/ci.yml) runs on every pull request and on `main`: install from the lockfile, lint, format check and the OpenAPI drift check, type check, unit tests with coverage, build, integration tests, end-to-end tests (Playwright and axe, report and screenshots uploaded), security (gitleaks, Semgrep, `npm audit`, osv-scanner), then upload of the build output named after the commit SHA. Any failing stage stops the run.

Dependency updates are raised by Renovate ([`renovate.json`](renovate.json)). A dependency deliberately held below its latest version needs a decision record in `docs/adr/` and an entry in `.software-house/deps-allow.json`.

## Contributing

One task per pull request, on a short-lived branch named `feat/T-000-short-name` or `fix/D-000-short-name`, with [Conventional Commits](https://www.conventionalcommits.org/). Never commit secrets, `.env` or `.dev.vars` files.

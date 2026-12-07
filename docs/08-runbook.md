# Runbook: Masareef

Operational procedures, added as the parts they describe are built. The complete runbook is plan task T-088.

## Authentication secret (`BETTER_AUTH_SECRET`)

- **What it does:** signs every session cookie and bearer token, and the email verification and reset links (T-026, T-031). It is a Cloudflare Worker secret in each environment, never in a file or in the repository (architecture, "Secrets").
- **Set it** (operator, once per environment):

  ```sh
  node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
  npx wrangler secret put BETTER_AUTH_SECRET   # with the deployed configuration of T-019 and the environment's Worker
  ```

  Paste the generated value when asked. Each environment gets its own value. The exact flags follow the deployed configuration in `infra/` (T-019).

- **Checked at every request:** the Worker refuses to serve (every request `500 internal`, log line `configuration_missing` naming `BETTER_AUTH_SECRET`, never its value) when it is missing, shorter than 32 characters, has fewer than 12 different characters, contains whitespace, or contains a placeholder word such as `replace`, `example` or `changeme`.
- **Rotate it** when it may have leaked: set a new value as above. Effect: every session in that environment becomes invalid at once (all users are signed out, on the web and on Android), and outstanding verification and reset links stop working. No data is lost. There is no gradual rotation in R1.
- **`BETTER_AUTH_URL`** is not a secret: it is the site's own origin (for example `https://staging.example.com`, no path, no trailing slash), set as a Worker variable. Verification and reset links are built from it, and it is the only origin trusted for cookie-carrying requests.

## Email sending (Resend, T-024)

- **Until P-06 is done** nothing is set: the Worker serves requests normally and every email send fails as `not_configured`, logged as `error_code: "email_not_configured"` with the request id (sign-up still succeeds; the user can ask to resend later). Never set `EMAIL_CAPTURE` in a deployed environment: it is refused unless the site is local or under `.test`, and every request would then answer `500 configuration_missing`.
- **Once P-06 is done** (Resend account with two-factor authentication, sending domain verified with its SPF, DKIM and DMARC records; those steps are P-06's own), per environment:
  1. In Resend, create an API key with "sending access" only, limited to the verified domain.
  2. `npx wrangler secret put RESEND_API_KEY` (with the deployed configuration of T-019 and the environment's Worker) and paste the key. It must start with `re_` and contain no spaces.
  3. Set the Worker variable `EMAIL_FROM` to a plain address on the verified domain, for example `no-reply@mail.<domain>` (no display name), in `infra/` for that environment, and deploy from the pipeline.
  4. Check: trigger one verification email in each language on staging (T-024's manual check) and look for `email_` log lines.
- **Setting only one of the two** is a configuration error: every request answers `500 internal` and the log line names the missing or malformed variable (`configuration_missing`), never its value.
- **Failures in the logs:** `email_timeout` (no answer within 3 seconds), `email_network_error`, `email_provider_error` with `provider_status` (Resend's HTTP status: `401`/`403` key or domain problem, `422` invalid request, `429` rate or daily quota, `5xx` Resend down). The address, the link and Resend's response body are never logged.
- **Rotate the key** when it may have leaked: create a new key in Resend, `wrangler secret put RESEND_API_KEY` with it, then delete the old key in Resend. No data is lost; emails sent between the two steps may fail and be logged.

## Breached-password check (Have I Been Pwned, T-025)

- **What it does:** at sign-up (and later password reset, T-031) the Worker sends the first 5 hex characters of the password's SHA-1 to `https://api.pwnedpasswords.com/range/<prefix>` with `Add-Padding: true`, and compares the rest of the hash locally. No account, key or configuration is needed; the API has no rate limit (haveibeenpwned.com/API/v3, read 2026-12-07).
- **When the service cannot answer within 3 seconds**, answers with an error status or cannot be reached, the check fails open (architecture D-07): the password is accepted if it meets the length rules and a log line is written with `level: "warn"` and the request id, with `error_code` `breach_check_timeout`, `breach_check_network_error` or `breach_check_provider_error` (with `provider_status`). The password, its hash, the prefix and the email are never logged.
- **What to do:** a few such lines need nothing. Many in a row mean Have I Been Pwned or the route to it is down, so breached passwords are being accepted for that time: check its status, and if the outage is long, tell the product owner (D-07 is their decision). Nothing needs restarting; the next sign-up tries again.

## Database migrations

Migrations are SQL files in `apps/api/migrations`, generated by `npm run db:generate --workspace @masareef/api` from `apps/api/src/repositories/schema.ts`. The first is `0000_auth_tables.sql` (T-022): the `user`, `account`, `session` and `verification` tables.

- Local: `npx --workspace @masareef/api wrangler d1 migrations apply masareef-local --local`.
- Staging and production: applied by the deploy pipeline before the new Worker version is promoted (T-019). A migration is never edited after it has been applied anywhere; a change is a new migration.

## Measuring password-hashing CPU time on staging (D-08, T-022)

The architecture accepts Argon2id in pure JavaScript only if one hash costs at most **1,000 ms of CPU** on Workers (risk D-08). This must be measured on staging; local numbers are indicative only.

**Why not a timer:** on Workers, `Date.now()` and `performance.now()` do not advance during CPU work, so the code cannot time itself. Use the CPU time the platform reports for each invocation (`cpuTime` in trace events, also shown in Workers Logs and in the dashboard's CPU time metric).

**No benchmark route is added to the product.** Use the real sign-in endpoint once it is deployed to staging (T-026), because each sign-in with the correct password runs exactly one Argon2id verification:

1. Prerequisites: staging exists (T-019); `POST /api/v1/auth/sign-in/email` is deployed (T-026); a verified test account on staging whose credentials are not used anywhere else.
2. In one terminal, stream the staging Worker's trace events (read-only):

   ```sh
   npx wrangler tail <staging-worker-name> --format json > tail.jsonl
   ```

3. In a second terminal, send 15 sign-ins with the correct password, one at a time (15 stays under the limit of 20 per IP per 15 minutes, T-029), and 15 `GET /api/v1/health/live` requests as the baseline.
4. Stop the tail. For each event, read `cpuTime` (milliseconds) and the request URL (`event.request.url`). Report the median, the 95th percentile and the maximum for sign-in and for the baseline. If `cpuTime` is missing from the JSON in the Wrangler version in use, read the same invocations' CPU time in the Cloudflare dashboard (Workers, the staging Worker, Observability, invocation logs).
5. Decision: sign-in CPU time minus baseline at or under 1,000 ms at the 95th percentile passes D-08. Over 1,000 ms: stop and raise it; the fallback (a statically imported WebAssembly Argon2id with the same parameters) needs a new ADR.

Local indicative figures (T-022, 2026-12-05, Intel Core i7-10510U, not a pass against the limit): Node 22.14.0, median 361 ms wall time and 391 ms CPU per hash; local workerd through `wrangler dev --local`, median 567 ms per hash request against a 17 ms no-op baseline.

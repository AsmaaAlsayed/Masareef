# Staging: set-up and deploy

What the operator does once, and what happens on every merge. Production is added by T-084.

| File               | What it is                                                                           |
| ------------------ | ------------------------------------------------------------------------------------ |
| `wrangler.jsonc`   | The deployed configuration. `wrangler-config.test.js` compares it with the local one |
| `bootstrap.sh`     | Creates the D1 database, the R2 buckets and the backup rule; run by hand, once       |
| `deploy-config.js` | Names every setting a deploy still lacks                                             |
| `deploy.sh`        | Applies migrations and deploys the stored build; run by the pipeline only            |
| `smoke.js`         | Smoke test of a running site; `smoke-local.js` runs it on the local build            |

## Set-up, in this order

Needed first: the Cloudflare account with Workers Paid (P-03) and the domain registered through it (P-02).

1. **Account id.** In the Cloudflare dashboard, search (Ctrl+K) for "Copy account ID" (32 characters). It is not a secret, but it is not kept in this public repository either.

2. **Bootstrap token.** Create a custom API token, limited to this one account, with an expiry of a day, and these permissions:
   - Account, D1: Edit
   - Account, Workers R2 Storage: Edit

3. **Create the resources.** In a clone of the branch that has this folder, in Bash (Git Bash on Windows):

   ```sh
   npm ci
   export CLOUDFLARE_ACCOUNT_ID=<account id>
   read -rs CLOUDFLARE_API_TOKEN && export CLOUDFLARE_API_TOKEN   # paste the token; it is not shown
   infra/bootstrap.sh staging
   unset CLOUDFLARE_API_TOKEN
   ```

   It creates `masareef-staging` (D1, jurisdiction `eu`), `masareef-downloads-staging` (R2), `masareef-backups-staging` (R2, jurisdiction `eu`) and the rule that deletes backups after 30 days, then prints the database id. Running it again creates only what is missing. Delete the token afterwards. If it asks for a check of the jurisdiction, open the database in the dashboard: it must say EU, and it cannot be changed later (ADR 0009).

4. **HTTPS settings.** Wrangler has no command for these. In the dashboard, open the domain, then SSL/TLS, Edge Certificates:
   - Always Use HTTPS: on
   - Minimum TLS Version: TLS 1.2

   They apply to every host name of the domain, production included. The smoke test checks the redirect; the automated check of the rest comes with T-020.

5. **DNS.** Create nothing for `staging`: the first deploy creates the record and the certificate. A deploy from the pipeline replaces an existing record of that name without asking.

6. **Deploy token.** Create a second custom API token, limited to this one account:
   - Account, Workers Scripts: Edit
   - Account, D1: Edit

   These are the only two kinds of address Wrangler 4.171.0 calls for this configuration. If the first deploy is refused at the custom domain with an authentication error, add Zone, Workers Routes: Edit, limited to this domain. The deploy needs no R2 permission; the tasks that upload backups and releases (T-076, T-065) decide what theirs need.

7. **GitHub environment.** In the repository settings, Environments, create `staging`:
   - Deployment branches and tags: selected branches, `main` only
   - Required reviewers: none
   - Environment secret `CLOUDFLARE_API_TOKEN`: the deploy token
   - Environment variable `CLOUDFLARE_ACCOUNT_ID`: the account id

   Put neither at repository level, where every workflow run could read them.

8. **Configuration.** In a pull request, replace the two placeholders in `infra/wrangler.jsonc`, each in one place: `REPLACE_WITH_DOMAIN` (giving `staging.<domain>`) and `REPLACE_WITH_D1_DATABASE_ID` (from step 3). Merging it starts the first deploy. For the first set-up, do this in the T-019 pull request itself, before it is merged, so that no run on `main` fails.

Until step 8 is merged, the `deploy-staging` job of every run on `main` fails at "Check the deployment settings" and lists what is missing. Nothing is sent to Cloudflare, and pull requests are not affected.

## What happens on a merge

The `pipeline` job runs every check and stores the build under the commit SHA. `deploy-staging` then downloads that build, applies pending migrations from `apps/api/migrations`, deploys, and runs the smoke test on `https://staging.<domain>`. The Worker and the web build go live together as one version; if a migration fails, nothing is deployed.

The smoke test tries again for up to 5 minutes, because a new version, and the first time a certificate, takes time to reach every location. If the first run fails only because the certificate is not ready, use "Re-run failed jobs": applied migrations are not repeated and the same build is deployed. If it fails for another reason, staging is running the new version: fix forward, or deploy the previous commit by re-running its `deploy-staging` job (the stored build is kept for 14 days). The one-step rollback is T-020.

## Smoke test by hand

```sh
npm run build && npm run smoke:local      # the local build; the redirect check is printed as skipped
node infra/smoke.js --url https://staging.<domain> --release <full commit SHA>
```

Both need Playwright's Chromium (`npx playwright install chromium`).

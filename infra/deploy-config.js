// Says whether infra/wrangler.jsonc is ready to deploy and where the site will be.
// Usage: CLOUDFLARE_ACCOUNT_ID=... node infra/deploy-config.js staging
// Prints the site's address, or names every value that is still missing and exits with 1. Only
// deploys run it: a placeholder does not fail a pull request.
import console from 'node:console';
import process from 'node:process';
import { URL, fileURLToPath } from 'node:url';
import { unstable_readConfig as readConfig } from 'wrangler';

const CONFIG = fileURLToPath(new URL('./wrangler.jsonc', import.meta.url));

const HOST_NAME = /^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.){2,}[a-z]{2,}$/;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const ACCOUNT_ID = /^[0-9a-f]{32}$/;

/** Throws when the configuration is invalid or does not declare the environment. */
export const readDeployConfig = (environment) =>
  readConfig({ config: CONFIG, env: environment }, { hideWarnings: true });

const hostName = (config) => config.routes?.find((route) => route.custom_domain)?.pattern;

export const siteUrl = (config) => `https://${hostName(config)}`;

/** Everything that stops a deploy, one sentence each. */
export function deployProblems(config, accountId) {
  const problems = [];

  const host = hostName(config);
  if (host?.includes('REPLACE_WITH_DOMAIN')) {
    problems.push('Replace REPLACE_WITH_DOMAIN in infra/wrangler.jsonc with the registered domain');
  } else if (!HOST_NAME.test(host ?? '')) {
    problems.push(`The custom domain in infra/wrangler.jsonc is not a host name: ${host}`);
  }

  const databaseId = config.d1_databases[0]?.database_id;
  if (databaseId?.includes('REPLACE_WITH_D1_DATABASE_ID')) {
    problems.push(
      'Replace REPLACE_WITH_D1_DATABASE_ID in infra/wrangler.jsonc with the id infra/bootstrap.sh prints',
    );
  } else if (!UUID.test(databaseId ?? '')) {
    problems.push(`The database id in infra/wrangler.jsonc is not a D1 database id: ${databaseId}`);
  }

  if (!ACCOUNT_ID.test(accountId ?? '')) {
    problems.push(
      'CLOUDFLARE_ACCOUNT_ID is not set to an account id (32 characters, 0-9 and a-f): add it as a variable of the GitHub environment',
    );
  }
  return problems;
}

function main() {
  const config = readDeployConfig(process.argv[2]);
  const problems = deployProblems(config, process.env.CLOUDFLARE_ACCOUNT_ID);
  if (problems.length > 0) {
    console.error('Not ready to deploy (see infra/README.md):');
    for (const problem of problems) console.error(`- ${problem}`);
    process.exit(1);
  }
  console.log(siteUrl(config));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();

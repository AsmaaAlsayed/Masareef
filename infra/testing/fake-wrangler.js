#!/usr/bin/env node
// Stands in for Wrangler in the shell script tests: no account, no network. It keeps the account's
// resources and every call in the JSON file named by FAKE_WRANGLER_STATE, and prints what
// Wrangler 4.171.0 prints for the few commands the scripts use. Anything else is an error.
import console from 'node:console';
import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import process from 'node:process';
import { parseArgs } from 'node:util';

const stateFile = process.env.FAKE_WRANGLER_STATE;
const state = JSON.parse(readFileSync(stateFile, 'utf8'));
const argv = process.argv.slice(2);

const fail = (message) => {
  console.error(`X [ERROR] ${message}`);
  save();
  process.exit(1);
};
const save = () => writeFileSync(stateFile, JSON.stringify(state, null, 2));
const labelled = (rows) =>
  console.log(
    rows
      .map((row) => {
        const width = Math.max(...Object.keys(row).map((label) => label.length)) + 3;
        return Object.entries(row)
          .map(([label, value]) => `${label}:`.padEnd(width) + value)
          .join('\n');
      })
      .join('\n\n'),
  );

const { values, positionals } = parseArgs({
  args: argv,
  allowPositionals: true,
  options: {
    binding: { type: 'string' },
    config: { type: 'string' },
    env: { type: 'string' },
    'expire-days': { type: 'string' },
    force: { type: 'boolean' },
    json: { type: 'boolean' },
    jurisdiction: { type: 'string' },
    message: { type: 'string' },
    'no-bundle': { type: 'boolean' },
    remote: { type: 'boolean' },
    tag: { type: 'string' },
    'update-config': { type: 'string' },
    var: { type: 'string', multiple: true },
  },
});

state.calls.push(argv);
const command = positionals.join(' ');
if (state.failOn && command.startsWith(state.failOn)) fail(`Authentication error [code: 10000]`);

const bucketsIn = (jurisdiction) =>
  state.buckets.filter((bucket) => bucket.jurisdiction === (jurisdiction ?? 'default'));
const bucketNamed = (name) =>
  bucketsIn(values.jurisdiction).find((bucket) => bucket.name === name) ??
  fail(`The specified bucket does not exist. [code: 10006]`);

if (command === 'd1 list' && values.json) {
  console.log(JSON.stringify(state.databases, null, 2));
} else if (command.startsWith('d1 create ')) {
  const name = positionals[2];
  if (state.databases.some((database) => database.name === name)) {
    fail(`A database with that name already exists [code: 7502]`);
  }
  state.databases.push({ uuid: randomUUID(), name, jurisdiction: values.jurisdiction ?? null });
  console.log(`Successfully created DB '${name}'`);
} else if (command === 'r2 bucket list') {
  console.log('Listing buckets...');
  labelled(
    bucketsIn(values.jurisdiction).map(({ name }) => ({
      name,
      creation_date: '2026-12-04T00:00:00.000Z',
    })),
  );
} else if (command.startsWith('r2 bucket create ')) {
  const name = positionals[3];
  if (bucketsIn(values.jurisdiction).some((bucket) => bucket.name === name)) {
    fail(`The bucket you tried to create already exists, and you own it. [code: 10004]`);
  }
  state.buckets.push({ name, jurisdiction: values.jurisdiction ?? 'default', rules: [] });
  console.log(`Created bucket '${name}' with default storage class of Standard.`);
} else if (command.startsWith('r2 bucket lifecycle list ')) {
  const bucket = bucketNamed(positionals[4]);
  console.log(`Listing lifecycle rules for bucket '${bucket.name}'...`);
  if (bucket.rules.length === 0) {
    console.log(`There are no lifecycle rules for bucket '${bucket.name}'.`);
  } else {
    labelled(
      bucket.rules.map((rule) => ({
        name: rule.name,
        enabled: 'Yes',
        prefix: rule.prefix ?? '(all prefixes)',
        action: `Expire objects after ${rule.days} days`,
      })),
    );
  }
} else if (command.startsWith('r2 bucket lifecycle add ')) {
  const [, , , , name, rule, prefix] = positionals;
  if (!prefix && !values.force) fail('Add cancelled.');
  bucketNamed(name).rules.push({ name: rule, prefix, days: Number(values['expire-days']) });
  console.log(`Added lifecycle rule '${rule}' to bucket '${name}'.`);
} else if (command.startsWith('d1 migrations apply ')) {
  console.log('No migrations to apply!');
} else if (positionals[0] === 'deploy') {
  console.log('Deployed');
} else {
  fail(`Unknown command: ${argv.join(' ')}`);
}
save();

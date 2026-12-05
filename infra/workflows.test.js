// The workflow rules that keep the deploy token away from pull requests in a public repository
// (architecture, "Secrets"; ADR 0012; threat T-22), and the order that makes a deploy safe. They
// read the files as text: no YAML parser is a dependency of this repository.
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { URL } from 'node:url';

const FOLDER = new URL('../.github/workflows/', import.meta.url);
const withoutComments = (text) => text.replace(/^ *#.*\n/gm, '');
const workflows = readdirSync(FOLDER).map((name) => ({
  name,
  text: withoutComments(readFileSync(new URL(name, FOLDER), 'utf8')),
}));

/** The text of each job, by its key. */
const jobsOf = (text) =>
  Object.fromEntries(
    text
      .slice(text.indexOf('\njobs:\n') + '\njobs:\n'.length)
      .split(/^(?= {2}[\w-]+:\n)/m)
      .map((job) => [/^ {2}([\w-]+):/.exec(job)?.[1], job]),
  );
const stepsOf = (job) => job.split(/^(?= {6}- )/m).slice(1);

describe.each(workflows)('$name', ({ text }) => {
  it('never runs a pull request with the rights of this repository', () => {
    expect(text).not.toContain('pull_request_target');
  });

  it('gives the workflow token read access to the code and nothing else', () => {
    expect(text.match(/permissions:/g)).toHaveLength(1);
    expect(text).toContain('\npermissions:\n  contents: read\n\n');
  });

  it('pins every action to a commit and names its version', () => {
    const uses = text.match(/uses: .*/g);
    uses.forEach((use) => expect(use).toMatch(/^uses: [\w./-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/));
  });

  it('reads secrets only in steps of a job that names an environment', () => {
    for (const job of Object.values(jobsOf(text))) {
      if (!/^ {4}environment:/m.test(job)) expect(job).not.toContain('secrets.');
    }
  });
});

describe('the staging deploy', () => {
  const { text } = workflows.find(({ name }) => name === 'ci.yml');
  const { pipeline, 'deploy-staging': deploy } = jobsOf(text);
  const steps = stepsOf(deploy);
  const step = (content) => steps.findIndex((text) => text.includes(content));

  it('runs for a push to main, after the whole pipeline passed, in the staging environment', () => {
    expect(deploy).toContain('    needs: pipeline\n');
    expect(deploy).toContain(
      "    if: github.event_name == 'push' && github.ref == 'refs/heads/main'\n",
    );
    expect(deploy).toMatch(/^ {4}environment:\n {6}name: staging\n/m);
  });

  it('is never cancelled half way, by another deploy or by a newer run', () => {
    expect(deploy).toMatch(/group: deploy-staging\n\s+cancel-in-progress: false\n/);
    expect(text).toContain("cancel-in-progress: ${{ github.event_name == 'pull_request' }}");
  });

  it('deploys the build that the pipeline stored, and builds nothing', () => {
    const stored = /uses: actions\/upload-artifact@[^\n]*\n\s+with:\n\s+name: (masareef-\S* ?.*)\n/;
    expect(stored.exec(pipeline)[1]).toContain('github.sha');
    expect(steps[step('actions/download-artifact@')]).toContain('name: masareef-${{ github.sha }}');
    expect(deploy).not.toContain('npm run');
  });

  it('checks the settings before it downloads, and tests the site after it deploys', () => {
    const order = [
      step('infra/deploy-config.js staging'),
      step('actions/download-artifact@'),
      step('infra/deploy.sh staging'),
      step('infra/smoke.js'),
    ];
    expect(order).not.toContain(-1);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(steps[step('infra/smoke.js')]).not.toContain('--skip-redirect');
  });

  it('gives the Cloudflare token to the deploy step only', () => {
    expect(text.match(/secrets\./g)).toHaveLength(1);
    expect(steps[step('infra/deploy.sh staging')]).toContain(
      'CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}',
    );
  });
});

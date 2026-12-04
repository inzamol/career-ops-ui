import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const PLUGIN_DIR = join(ROOT, 'plugins', 'contacts');
const CLI_PATH = join(PLUGIN_DIR, 'cli.mjs');

const engine = await import(pathToFileURL(join(ROOT, 'plugins', '_engine.mjs')).href);
const store = await import(pathToFileURL(join(PLUGIN_DIR, '_store.mjs')).href);
const { default: plugin } = await import(pathToFileURL(join(PLUGIN_DIR, 'index.mjs')).href);
const { auditPlugin } = await import(pathToFileURL(join(ROOT, 'plugin-audit.mjs')).href);

async function withTempRoot(fn) {
  const root = mkdtempSync(join(tmpdir(), 'co-plugin-contacts-'));
  mkdirSync(join(root, 'data'), { recursive: true });
  try {
    return await fn(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function runCli(args, root) {
  return spawnSync(process.execPath, [CLI_PATH, ...args], {
    cwd: ROOT,
    env: {
      ...process.env,
      CAREER_OPS_ROOT: root,
      CAREER_OPS_DATA_DIR: '',
    },
    encoding: 'utf8',
    timeout: 10_000,
  });
}

test('contacts manifest validates cleanly and audits with zero findings', () => {
  const manifest = JSON.parse(readFileSync(join(PLUGIN_DIR, 'manifest.json'), 'utf8'));
  const normalized = engine.validateManifest(manifest, PLUGIN_DIR, 'contacts');
  assert.equal(normalized.id, 'contacts');
  assert.deepEqual(normalized.hooks, ['ingest', 'export']);
  assert.equal(normalized.humanInTheLoop, true);
  assert.deepEqual(normalized.requiredEnv, []);

  const audit = auditPlugin(PLUGIN_DIR);
  assert.deepEqual(audit.findings, [], `expected clean plugin audit, got: ${JSON.stringify(audit.findings)}`);
  assert.deepEqual(audit.warnings, [], `expected zero audit warnings, got: ${JSON.stringify(audit.warnings)}`);
});

test('contacts smoke test passes', () => {
  const r = spawnSync(process.execPath, [join(PLUGIN_DIR, 'test', 'smoke.mjs')], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 10_000,
  });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /smoke ok/);
});

test('contacts store defaults omitted status to identified, validates statuses, and sanitizes TSV cells', async () => {
  await withTempRoot((root) => {
    const added = store.addContact(root, {
      name: 'Jane\tDoe',
      company: 'Acme\nCorp',
      role: 'Recruiter',
      notes: 'Met at\rconference',
    });
    assert.equal(added.status, 'identified');
    assert.equal(added.name, 'Jane Doe');
    assert.equal(added.company, 'Acme Corp');

    assert.throws(
      () => store.addContact(root, { name: 'Bad', company: 'Acme', status: 'pending' }),
      /Invalid status/,
    );

    const updated = store.updateContactStatus(root, added.id, 'referral');
    assert.equal(updated.status, 'referral');

    const contacts = store.readContacts(root);
    assert.equal(contacts.length, 1);
    assert.equal(contacts[0].status, 'referral');

    const draft = store.draftOutreach(contacts[0], 'Staff Engineer');
    assert.equal(draft.humanReviewRequired, true);
    assert.match(draft.draft, /Hi Jane,/);
    assert.match(draft.draft, /regarding the Staff Engineer role/);

    const removed = store.removeContact(root, added.id);
    assert.equal(removed.name, 'Jane Doe');
    assert.equal(store.readContacts(root).length, 0);
  });
});

test('contacts plugin ingest and export hooks match saved contacts with tracker rows', async () => {
  await withTempRoot(async (root) => {
    store.addContact(root, { name: 'Alex Lee', company: 'Stripe', role: 'EM', status: 'contacted' });
    writeFileSync(join(root, 'data', 'Connections.csv'), 'First Name,Last Name\nAlex,Lee\nPat,Kim\n', 'utf8');

    const logs = [];
    const ctx = { dataRoot: root, dryRun: true, log: (m) => logs.push(m) };

    const jobs = await plugin.ingest(ctx);
    assert.deepEqual(jobs, []);
    assert.match(logs[0], /1 saved contact\(s\).*2 LinkedIn Connections\.csv row\(s\)/);

    const exported = await plugin.export(
      {
        applications: [
          { num: '1', company: 'Stripe', role: 'Backend Engineer', status: 'Applied' },
          { num: '2', company: 'Other Co', role: 'Infra Engineer', status: 'Evaluated' },
        ],
      },
      ctx,
    );
    assert.equal(exported.pushed, 1);
    assert.equal(exported.matches[0].company, 'Stripe');
    assert.equal(exported.matches[0].contacts[0].name, 'Alex Lee');
  });
});

test('contacts CLI supports --help, add, list, status, draft, and remove without touching files on --help', async () => {
  await withTempRoot((root) => {
    const help = runCli(['--help'], root);
    assert.equal(help.status, 0);
    assert.match(help.stdout, /Usage: node plugins\/contacts\/cli\.mjs/);
    assert.equal(existsSync(join(root, 'data', 'contacts.tsv')), false);

    const addRes = runCli(['add', '--name', 'Samira Patel', '--company', 'Linear', '--role', 'Staff Eng', '--json'], root);
    assert.equal(addRes.status, 0, addRes.stderr);
    const added = JSON.parse(addRes.stdout);
    assert.equal(added.contact.id, 'c-1');
    assert.equal(added.contact.status, 'identified');

    const statusRes = runCli(['status', '--id', 'c-1', '--status', 'replied', '--json'], root);
    assert.equal(statusRes.status, 0, statusRes.stderr);
    assert.equal(JSON.parse(statusRes.stdout).contact.status, 'replied');

    const listRes = runCli(['list', '--company', 'Linear', '--json'], root);
    assert.equal(listRes.status, 0, listRes.stderr);
    assert.equal(JSON.parse(listRes.stdout).contacts.length, 1);

    const draftRes = runCli(['draft', '--id', 'c-1', '--role', 'Platform Lead', '--json'], root);
    assert.equal(draftRes.status, 0, draftRes.stderr);
    assert.match(JSON.parse(draftRes.stdout).draft, /Platform Lead/);

    const remRes = runCli(['remove', '--id', 'c-1', '--json'], root);
    assert.equal(remRes.status, 0, remRes.stderr);
    assert.equal(JSON.parse(remRes.stdout).removed.name, 'Samira Patel');
  });
});

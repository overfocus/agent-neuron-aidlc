// What the tests and the demo share: a git repository with Units published the
// way `aidlc unit publish` does it, and made-up reviewers. No AI-DLC, no model.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { engine, runLive } from '../lib/engine.mjs';
import { fetch, published } from '../network/claims.mjs';

const ID8 = '0a1b2c3d';
const RECORD = 'aidlc/spaces/default/intents/261223-shop';
const PASS = { approve: true, findings: [] };

/** `script`: what each of the three reviewers does, { approve, findings, ms?, sh? }. */
export function world(script = []) {
  const at = realpathSync(mkdtempSync(join(tmpdir(), 'aidlc-')));
  const repo = join(at, 'repo');
  mkdirSync(repo);
  const git = (...args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).trim();
  const write = (f, s) => {
    mkdirSync(dirname(join(repo, f)), { recursive: true });
    writeFileSync(join(repo, f), s);
  };
  const commit = (m) => {
    git('add', '-A');
    git('commit', '-q', '-m', m);
    return git('rev-parse', 'HEAD');
  };
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'Test');
  git('config', 'user.email', 'test@example.com');
  write('total.mjs', 'export const total = (items) => items.reduce((n, i) => n + i.price, 0);\n');
  write('check.mjs', "import { total } from './total.mjs';\nif (total([{ price: 2 }, { price: 3 }]) !== 5) throw new Error('total is wrong');\nconsole.log('ok');\n");
  write(`${RECORD}/inception/requirements.md`, '# Requirements\n\nA refund is never more than was paid.\n');
  const base = commit('the plan');

  const reviewers = join(at, 'reviewers.json');
  const fake = join(at, 'reviewer.mjs');
  writeFileSync(fake, `import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
const { ms = 0, sh, say, ...v } = JSON.parse(process.argv[3]);
const log = (what) => appendFileSync(${JSON.stringify(join(at, 'calls.jsonl'))}, JSON.stringify({ by: process.argv[2], what, pid: process.pid, cwd: process.cwd(), unattended: process.env.AIDLC_UNATTENDED, prompt }) + '\\n');
const prompt = readFileSync(0, 'utf8');
log('start');
if (sh) execSync(sh, { stdio: 'inherit' });
setTimeout(() => { log('end'); console.log(say ?? 'I read it.\\n' + JSON.stringify(v)); }, ms);
`);
  writeFileSync(reviewers, JSON.stringify(['ann', 'bob', 'cat'].map((by, i) => ({ by, kind: 'command', command: [process.execPath, fake, by, JSON.stringify(script[i] ?? PASS)], ...script[i]?.config }))));

  const claims = {};
  const w = {
    at, repo, git, write, base, commit,
    out: join(at, 'out'),
    env: { AIDLC_REVIEWERS: reviewers },
    calls: (what = 'start') => (existsSync(join(at, 'calls.jsonl')) ? readFileSync(join(at, 'calls.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((c) => c.what === what) : []),
    /** A commit on the claim branch, as AI-DLC makes them: the claim file, and the build as a second parent. */
    claim(unit, extra = {}, tree = 'main', parents = []) {
      const ref = `refs/heads/claim/${ID8}/${unit}`;
      const env = { ...process.env, GIT_INDEX_FILE: join(at, 'index') };
      const payload = { version: 1, status: 'claimed', owner: 'Refunds team', space: 'default', intent_uuid: `00000000-0000-7000-8000-00000a1b2c3d`, intent_id8: ID8, unit, generation: 1, nonce: 'n', base_oid: base, integration_ref: 'refs/heads/main', claim_ref: ref, predecessor_oid: claims[unit] ?? null, gate_rhythm: 'unit-end', ...extra };
      const blob = execFileSync('git', ['-C', repo, 'hash-object', '-w', '--stdin'], { input: `${JSON.stringify(payload, null, 2)}\n`, encoding: 'utf8' }).trim();
      execFileSync('git', ['-C', repo, 'read-tree', tree], { env });
      execFileSync('git', ['-C', repo, 'update-index', '--add', '--cacheinfo', `100644,${blob},${extra.place ?? '.aidlc-unit-claim.json'}`], { env });
      const made = execFileSync('git', ['-C', repo, 'write-tree'], { env, encoding: 'utf8' }).trim();
      const oid = git('commit-tree', made, ...[claims[unit] ?? base, ...parents].flatMap((p) => ['-p', p]), '-m', `aidlc unit claimed: ${unit}`);
      git('update-ref', ref, oid);
      return (claims[unit] = oid);
    },
    /** Builds a Unit on a branch of its own and publishes it. */
    publish(unit, files) {
      git('checkout', '-q', '-B', `build-${unit}`, 'main');
      write(`${RECORD}/construction/${unit}/code-generation/code-summary.md`, `# ${unit}\n`);
      for (const [f, s] of Object.entries(files)) write(f, s);
      const head = commit(`build ${unit}`);
      git('checkout', '-q', 'main');
      if (!claims[unit]) w.claim(unit);
      return w.claim(unit, { candidate_tree_oid: git('rev-parse', `${head}^{tree}`), candidate_head_oid: head }, head, [head]);
    },
    /** The network, up. `look()` hands it what is published now; reports gather in `reports`. */
    live(opts = {}) {
      const reports = [];
      const events = [];
      const l = runLive({ dir: join(at, `run-${Date.now()}`), env: w.env, onReport: (r) => reports.push(r), onEvent: (e) => events.push(e), ...opts });
      const unit = (u) => ({ ...u, work: join(w.out, 'work'), reports: join(w.out, 'reports') });
      return { ...l, reports, events, look: (check = 'node check.mjs') => {
        const cache = fetch(join(w.out, 'work'), repo);
        const all = published(cache);
        for (const u of all) l.inject({ ...unit(u), cache, ...(check && { check }) });
        return all;
      } };
    },
    /** The one report written. */
    reportFile: () => readdirSync(join(w.out, 'reports')).map((f) => join(w.out, 'reports', f))[0],
    /** What is published now, reviewed to the end: the reports. */
    async review(check) {
      const l = w.live();
      l.look(check);
      l.close();
      assert.equal(await l.done, 0);
      return l.reports;
    },
  };
  return w;
}

/**
 * A teammate on their own computer: a key of their own, the page the engine
 * serves for them, and the folder that both sides share. Ends with `end()`.
 */
export function teammate(at, by = 'dee') {
  const home = mkdtempSync(join(at, 'teammate-'));
  const asks = join(at, 'asks');
  mkdirSync(asks, { recursive: true });
  execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', '', '-f', join(home, 'key')]);
  const grants = join(at, 'grants.json');
  let page;
  const t = {
    asks, grants,
    flags: ['--grants', grants, '--asks', asks],
    /** Hands over the public half of the key: this side may now check it. */
    listed(more = {}) {
      writeFileSync(grants, JSON.stringify({ version: 0, people: [{ id: by, answers: ['teammate'], keys: [readFileSync(join(home, 'key.pub'), 'utf8').trim()], ...more }] }));
      return t;
    },
    async open() {
      const child = spawn(engine(), ['desk', '--asks', asks, '--as', by, '--key', join(home, 'key')], { stdio: ['ignore', 'pipe', 'pipe'] });
      process.once('exit', () => child.kill());
      let said = '';
      for (const s of [child.stdout, child.stderr]) s.on('data', (d) => (said += d));
      await until('the page', () => /desk: http\S+\n/.test(said));
      const url = new URL(/desk: (http\S+)/.exec(said)[1]);
      page = { child, url, headers: { 'x-desk-token': url.searchParams.get('token'), origin: url.origin } };
      return url;
    },
    items: async () => (await (await globalThis.fetch(`${page.url.origin}/state`, { headers: page.headers })).json()).items,
    /** The open question whose title matches, once it is there. */
    async question(like = /./) {
      for (const end = Date.now() + 15000; Date.now() < end; await sleep(50)) {
        const q = (await t.items()).find((i) => i.status === 'waiting' && like.test(i.title));
        if (q) return q;
      }
      return assert.fail(`no question like ${like}`);
    },
    /** `option`: one of the question's, or `no` for the page's No. */
    async answer(q, option, why) {
      const r = await globalThis.fetch(`${page.url.origin}/answer`, { method: 'POST', headers: page.headers, body: JSON.stringify({ item: q.id, ...(option === 'no' ? { kind: 'no' } : { kind: 'choose', option }), ...(why && { why }) }) });
      assert.equal(r.status, 200, await r.text());
    },
    end: () => page?.child.kill(),
  };
  return t;
}

export const REFUND = { 'refund.mjs': 'export const refund = (paid, asked) => Math.min(paid, asked);\n' };
export const until = async (what, ok) => {
  for (const end = Date.now() + 15000; Date.now() < end; await sleep(20)) if (ok()) return;
  assert.fail(`${what}: never`);
};
export const alive = (pid) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};

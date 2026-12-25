// From a published Unit to its report.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { check, NETWORK, ROOT } from '../lib/engine.mjs';
import { fetch, published } from '../network/claims.mjs';
import { REFUND, world } from './world.mjs';

const no = (...findings) => ({ approve: false, findings });

test('the network file passes the engine check', () => {
  const r = check(NETWORK);
  assert.ok(r.ok, r.out);
});

test('a published Unit is checked, reviewed three times and reported, and its repository is left as it was', async () => {
  const w = world([undefined, no('refund.mjs: a negative amount is not refused')]);
  const oid = w.publish('refunds', REFUND);
  const before = [w.git('for-each-ref'), w.git('status', '--porcelain'), w.git('worktree', 'list'), readdirSync(join(w.repo, '.git')).join()];
  const [r, ...more] = await w.review();
  assert.equal(more.length, 0);
  assert.deepEqual([r.unit, r.commit, r.advice, r.why], ['refunds', oid, 'merge', '2 of 3 reviewers would merge it']);
  const text = readFileSync(r.report, 'utf8');
  assert.match(text, new RegExp(oid));
  assert.match(text, /`node check\.mjs` passes/);
  assert.match(text, /a negative amount is not refused/);
  assert.match(text, /^# refunds: most would merge it; read the 1 finding first/);
  assert.match(text, /\/aidlc unit pin refunds/);
  assert.deepEqual([w.git('for-each-ref'), w.git('status', '--porcelain'), w.git('worktree', 'list'), readdirSync(join(w.repo, '.git')).join()], before);
});

test('a reviewer sees the change, the code and the documents, and is never taken for a person', async () => {
  const w = world([{ approve: true, findings: [], sh: 'grep -q "Math.min" change.diff && test -f code/total.mjs && ! grep -q aidlc-unit-claim change.diff' }]);
  w.publish('refunds', REFUND);
  const [r] = await w.review();
  assert.deepEqual(r.votes.find((v) => v.by === 'ann'), { by: 'ann', approve: true, findings: [] });
  const calls = w.calls();
  assert.equal(calls.length, 3);
  for (const c of calls) {
    assert.equal(c.unattended, '1');
    assert.match(c.prompt, /construction\/refunds\/code-generation\/code-summary\.md/);
    assert.match(c.prompt, /inception\/requirements\.md/);
  }
});

test('the review command: every published Unit, or any branch with --commit, and an error for a branch that is not there', async () => {
  const w = world();
  const run = promisify(execFile);
  const cli = (...args) => run(process.execPath, [join(ROOT, 'bin', 'review.mjs'), 'review', '--from', w.repo, '--check', 'node check.mjs', '--out', w.out, ...args], { env: { ...process.env, ...w.env } });
  assert.match((await cli()).stderr, /no Unit is published/);
  w.publish('refunds', REFUND);
  assert.match((await cli()).stdout, /refunds at \w+: merge \(3 of 3/);
  const { stdout } = await cli('--commit', 'build-refunds', '--base', 'main');
  assert.match(stdout, /build-refunds at \w+: merge/);
  const text = readFileSync(stdout.trim().split('\n').at(-1).trim(), 'utf8');
  assert.match(text, /^# build-refunds: all three would merge it, with no findings/);
  assert.doesNotMatch(text, /unit pin/);
  await assert.rejects(cli('--commit', 'nope'), (e) => e.code === 1 && /nope|rev-parse/.test(e.stderr));
});

test('one approval of three says look closer', async () => {
  const w = world([no('a'), no('b')]);
  w.publish('refunds', REFUND);
  const [r] = await w.review();
  assert.equal(r.advice, 'look closer');
});

test('a check that fails is the report: no reviewer is started', async () => {
  const w = world();
  w.publish('refunds', { 'total.mjs': 'export const total = () => 0;\n' });
  const [r] = await w.review();
  assert.equal(r.advice, 'look closer');
  assert.match(r.why, /its check fails \(exit 1\)/);
  assert.match(readFileSync(r.report, 'utf8'), /total is wrong/);
  assert.equal(w.calls().length, 0);
});

test('without a check the report and the reviewers are told so', async () => {
  const w = world();
  w.publish('refunds', REFUND);
  const [r] = await w.review(null);
  assert.match(readFileSync(r.report, 'utf8'), /none was given, so none was run/);
  assert.match(w.calls()[0].prompt, /No check was run/);
});

test('a reviewer that is not installed, fails or gives no verdict is a vote against, with the reason', async () => {
  const w = world([{ config: { kind: 'command', command: ['no-such-coder'] } }, { sh: 'echo broken >&2; exit 3' }, { say: 'looks fine to me' }]);
  w.publish('refunds', REFUND);
  const [r] = await w.review();
  assert.equal(r.advice, 'look closer');
  assert.deepEqual(r.votes.map((v) => v.approve), [false, false, false]);
  const text = readFileSync(r.report, 'utf8');
  assert.match(text, /no-such-coder is not installed/);
  assert.match(text, /exit 1/);
  assert.match(text, /no verdict in its answer/);
});

test('only a published Unit is seen: not one still being built, nor a released one; either place of the claim file is read', () => {
  const w = world();
  w.claim('invoices');
  w.publish('refunds', REFUND);
  w.publish('gone', REFUND);
  w.claim('gone', { status: 'released' });
  const seen = published(fetch(join(w.out, 'work'), w.repo));
  assert.deepEqual(seen.map((u) => u.unit), ['refunds']);
  const v = world();
  v.claim('reports', { candidate_tree_oid: 'x', place: 'aidlc/.aidlc-unit-claim.json' });
  assert.deepEqual(published(fetch(join(v.out, 'work'), v.repo)).map((u) => u.unit), ['reports']);
});

test('a Unit that changes nothing outside aidlc/ is reported, not reviewed', async () => {
  const w = world();
  w.publish('notes', {});
  const [r] = await w.review();
  assert.match(r.why, /changes no file outside aidlc/);
  assert.equal(w.calls().length, 0);
  assert.ok(existsSync(r.report));
});

test('a report with long findings arrives whole', async () => {
  // The engine's stream cuts a payload over 2000 characters to a preview.
  const long = Array.from({ length: 12 }, (_, i) => `refund.mjs:${i} ${'goes wrong when the amount is negative '.repeat(6)}`);
  const w = world([no(...long), no(...long), no(...long)]);
  w.publish('refunds', REFUND);
  const [r, ...more] = await w.review();
  assert.equal(more.length, 0);
  assert.equal(r.advice, 'look closer');
  assert.deepEqual(r.votes.map((v) => v.findings), [long, long, long]);
});

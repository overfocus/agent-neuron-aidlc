// A report that a teammate answers from another computer. The engine, git and the
// signatures are real; both sides are on this computer and share one folder.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { check, engine, ROOT, SIGNOFF } from '../lib/engine.mjs';
import { prove } from '../lib/signoff.mjs';
import { REFUND, teammate, until, world } from './world.mjs';

const FIX = { 'refund.mjs': 'export const refund = (paid, asked) => (asked > paid ? paid : asked);\n' };

function cli(w, cmd, flags) {
  const child = spawn(process.execPath, [join(ROOT, 'bin', 'review.mjs'), cmd, '--from', w.repo, '--check', 'node check.mjs', '--out', w.out, ...(cmd === 'watch' ? ['--every', '0.3'] : []), ...flags], { env: { ...process.env, ...w.env } });
  let out = '';
  for (const s of [child.stdout, child.stderr]) s.on('data', (d) => (out += d));
  const done = new Promise((r) => child.on('close', r));
  return { out: () => out, done, says: (re) => until(`${re} in:\n${out}`, () => re.test(out)), end: () => (child.kill('SIGINT'), done) };
}
const decision = (w) => {
  const f = existsSync(join(w.out, 'reports')) && readdirSync(join(w.out, 'reports')).find((n) => n.endsWith('.decision.md'));
  return f ? readFileSync(join(w.out, 'reports', f), 'utf8') : null;
};
const statuses = (t) => readdirSync(t.asks).filter((f) => f.endsWith('.status.json')).map((f) => JSON.parse(readFileSync(join(t.asks, f), 'utf8')).status);

test('the sign-off network passes the engine check', () => {
  const r = check(SIGNOFF);
  assert.ok(r.ok, r.out);
});

test('a teammate is asked with all the report says, and their signed answer is kept beside it with its proof', async (ctx) => {
  const w = world([undefined, { approve: false, findings: ['refund.mjs: a negative amount is not refused'] }]);
  const t = teammate(w.at).listed();
  ctx.after(t.end);
  const oid = w.publish('refunds', REFUND);
  const before = [w.git('for-each-ref'), w.git('status', '--porcelain')];
  const run = cli(w, 'review', t.flags);
  await t.open();
  const q = await t.question(/^Merge refunds at/);
  const signed = JSON.parse(q.signing).input;
  assert.equal(signed.commit, oid);
  const notes = signed.notes.join('\n');
  for (const s of [oid, 'Refunds team', '2 of 3 reviewers would merge it', '`node check.mjs` passes', 'bob would not merge it: refund.mjs: a negative amount is not refused', 'It merges nothing']) assert.ok(notes.includes(s), s);
  await t.answer(q, 'wait', 'refuse a negative amount first');
  assert.equal(await run.done, 0, run.out());
  assert.match(run.out(), /refunds at \w+: dee would not merge it yet/);
  const text = decision(w);
  assert.match(text, /^# refunds: dee would not merge it yet\n\n> refuse a negative amount first/);
  assert.ok(text.includes(oid));
  // The command it gives works, where it says.
  const [, folder, command] = /in `([^`]+)`: `neuron-engine ([^`]+)`/.exec(text);
  const said = JSON.parse(execFileSync(engine(), command.split(' '), { cwd: join(w.out, 'reports', folder), encoding: 'utf8' }));
  assert.deepEqual([said.by, said.reply], ['dee', 'wait']);
  assert.deepEqual([w.git('for-each-ref'), w.git('status', '--porcelain')], before);
  // Proof is claimed only for the files the engine took, not for what the folder holds later.
  const [, , file, answer] = command.split(' ');
  const claim = { asks: t.asks, proof: join(w.at, 'proof'), grants: t.grants, file, answer, d: { by: 'dee', kind: 'choose', text: 'wait', ask: said.ask } };
  assert.equal(prove(claim), true);
  assert.equal(prove({ ...claim, d: { ...claim.d, text: 'merge' } }), false);
  assert.equal(prove({ ...claim, d: { ...claim.d, ask: 'sha256:other' } }), false);
  writeFileSync(join(t.asks, answer), readFileSync(join(t.asks, answer), 'utf8').replace('wait', 'merge'));
  assert.equal(prove(claim), false);
  rmSync(join(t.asks, answer));
  assert.equal(prove(claim), false);
});

test('an answer with a key that is not listed is refused, and the question stays open', async (ctx) => {
  const w = world();
  const [real, other] = [teammate(w.at), teammate(w.at)];
  real.listed();
  ctx.after(() => (real.end(), other.end()));
  w.publish('refunds', REFUND);
  const run = cli(w, 'review', real.flags);
  await other.open();
  await other.answer(await other.question(), 'merge');
  await run.says(/an answer was refused/);
  assert.equal(decision(w), null);
  await real.open();
  await real.answer(await real.question(), 'no');
  assert.equal(await run.done, 0, run.out());
  assert.match(decision(w), /dee would not merge it\n[^]*signed with a key listed for dee/);
});

test('a newer publish takes the question about the older commit down, before its own reviews are done', async (ctx) => {
  const w = world([{ approve: true, findings: [], sh: 'if grep -q "asked > paid" change.diff; then sleep 3; fi' }]);
  const t = teammate(w.at).listed();
  const first = w.publish('refunds', REFUND);
  const run = cli(w, 'watch', t.flags);
  ctx.after(() => (t.end(), run.end()));
  await t.open();
  const old = await t.question(new RegExp(first.slice(0, 12)));
  const second = w.publish('refunds', FIX);
  await until('the old one is closed', () => statuses(t).includes('withdrawn'));
  assert.equal(readdirSync(t.asks).filter((f) => f.endsWith('.ask.json')).length, 1);
  const q = await t.question(new RegExp(second.slice(0, 12)));
  assert.notEqual(q.id, old.id);
  assert.equal(decision(w), null);
  await t.answer(q, 'merge');
  await run.says(/dee would merge it/);
  assert.ok(decision(w).includes(second));
});

test('a released claim takes its question down', async (ctx) => {
  const w = world();
  const t = teammate(w.at).listed();
  w.publish('refunds', REFUND);
  const run = cli(w, 'watch', t.flags);
  ctx.after(() => (t.end(), run.end()));
  await t.open();
  await t.question();
  w.claim('refunds', { status: 'released' });
  await until('it is closed', () => statuses(t).includes('withdrawn'));
  assert.equal(decision(w), null);
});

test('an answer that comes while watch is stopped is taken when it starts again, and no review is paid for twice', async (ctx) => {
  const w = world();
  const t = teammate(w.at).listed();
  ctx.after(t.end);
  w.publish('refunds', REFUND);
  const a = cli(w, 'watch', t.flags);
  await t.open();
  const q = await t.question();
  assert.equal(await a.end(), 0, a.out());
  await t.answer(q, 'merge', 'read it on the train');
  const b = cli(w, 'watch', t.flags);
  await b.says(/dee would merge it/);
  await b.end();
  assert.match(decision(w), /read it on the train/);
  assert.equal(w.calls().length, 3);
  // Decided: a third start asks nothing.
  const c = cli(w, 'watch', t.flags);
  await c.says(/watching/);
  w.publish('invoices', { 'invoice.mjs': 'export const n = 1;\n' });
  await t.question(/invoices/);
  await c.end();
  assert.equal(readdirSync(t.asks).filter((f) => f.endsWith('.ask.json')).length, 2);
});

test('a set-up that could not take a signed answer is refused before a review is paid for', async () => {
  const w = world();
  const t = teammate(w.at).listed();
  w.publish('refunds', REFUND);
  const half = cli(w, 'review', ['--asks', t.asks]);
  assert.equal(await half.done, 2);
  assert.match(half.out(), /go together/);
  t.listed({ keys: undefined });
  const keyless = cli(w, 'review', t.flags);
  assert.equal(await keyless.done, 2);
  assert.match(keyless.out(), /list no key/);
  assert.equal(w.calls().length, 0, keyless.out());
});

test('review stopped while it waits leaves no engine behind', async (ctx) => {
  const w = world();
  const t = teammate(w.at).listed();
  ctx.after(t.end);
  w.publish('refunds', REFUND);
  const run = cli(w, 'review', t.flags);
  await run.says(/a teammate is asked/);
  assert.equal(await run.end(), 130);
  assert.doesNotMatch(execFileSync('ps', ['-Ao', 'args'], { encoding: 'utf8' }), new RegExp(`run .*signoff.*${t.asks}`));
});

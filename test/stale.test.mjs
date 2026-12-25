// Work on a commit nobody waits for is stopped.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ROOT } from '../lib/engine.mjs';
import { alive, REFUND, until, world } from './world.mjs';

const slow = { approve: true, findings: [], ms: 60_000 };

test('a newer publish stops the reviews of the older commit, and only the newer one is reported', async () => {
  // Slow only while refund.mjs is the first version.
  const w = world([0, 1, 2].map(() => ({ approve: true, findings: [], sh: 'grep -q "Math.min" change.diff && sleep 60; true' })));
  const first = w.publish('refunds', REFUND);
  const l = w.live();
  l.look();
  await until('three reviews', () => w.calls().length === 3);
  const old = w.calls().map((c) => c.pid);
  const second = w.publish('refunds', { 'refund.mjs': 'export const refund = (paid, asked) => (asked > paid ? paid : asked);\n' });
  assert.notEqual(first, second);
  l.look();
  l.close();
  assert.equal(await l.done, 0);
  assert.deepEqual(l.reports.map((r) => r.commit), [second]);
  assert.deepEqual(old.map(alive), [false, false, false]);
});

test('a released claim stops its reviews and is not reported', async () => {
  const w = world([slow, slow, slow]);
  w.publish('refunds', REFUND);
  const l = w.live();
  const [u] = l.look();
  await until('three reviews', () => w.calls().length === 3);
  l.inject({ id: u.id, withdrawn: true });
  l.close();
  assert.equal(await l.done, 0);
  assert.deepEqual(l.reports, []);
  assert.deepEqual(w.calls().map((c) => alive(c.pid)), [false, false, false]);
});

test('watch finds a publish, reports it once, and leaves nothing running when it is stopped', async () => {
  const w = world();
  const start = () => {
    const child = spawn(process.execPath, [join(ROOT, 'bin', 'review.mjs'), 'watch', '--from', w.repo, '--check', 'node check.mjs', '--every', '0.3', '--out', w.out], { env: { ...process.env, ...w.env } });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    return { child, out: () => out, end: () => new Promise((done) => child.on('exit', done).kill('SIGINT')) };
  };
  const a = start();
  await until('watching', () => /watching/.test(a.out()));
  w.publish('refunds', REFUND);
  await until('a report', () => /refunds at \w+: merge/.test(a.out()));
  assert.equal(await a.end(), 0);
  // Started again, it knows what it has reported.
  const b = start();
  await until('watching', () => /watching/.test(b.out()));
  w.publish('invoices', { 'invoice.mjs': 'export const n = 1;\n' });
  await until('the other report', () => /invoices at \w+: merge/.test(b.out()));
  assert.doesNotMatch(b.out(), /refunds/);
  await b.end();
  assert.equal(w.calls().length, 6);
  assert.equal(readdirSync(join(w.out, 'reports')).length, 2);
});

test('stopped halfway, it leaves no reviewer running, nor what a reviewer started', async () => {
  const w = world([0, 1, 2].map((i) => ({ approve: true, findings: [], sh: `echo $$ > ../../../child-${i}; sleep 60; true` })));
  w.publish('refunds', REFUND);
  const l = w.live();
  l.look();
  const started = () => readdirSync(w.at).filter((f) => f.startsWith('child-')).map((f) => Number(readFileSync(join(w.at, f), 'utf8')));
  await until('three reviews', () => w.calls().length === 3 && started().filter(Boolean).length === 3);
  const pids = [...w.calls().map((c) => c.pid), ...started()];
  assert.equal(pids.filter(alive).length, 6);
  l.stop(); // the engine kills every stage at once: none of them can clean up
  await l.done;
  await until('all six gone', () => !pids.some(alive));
});

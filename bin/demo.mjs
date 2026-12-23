#!/usr/bin/env node
// npm run demo
//     a published Unit, reviewed, and published again while the reviews run. Free:
//     the engine and git are real, the Unit is made the way `aidlc unit publish`
//     makes one, and the three reviewers are made up.
import { readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { until, world } from '../test/world.mjs';

const buggy = 'grep -q "return asked" change.diff';
const w = world([
  { approve: true, findings: [], ms: 1500, sh: `if ${buggy}; then sleep 30; fi` },
  { approve: false, findings: ['refund.mjs: a negative amount is not refused, so asking for -5 charges the customer'], ms: 900, sh: `if ${buggy}; then sleep 30; fi` },
  { approve: true, findings: [], ms: 1200, sh: `if ${buggy}; then sleep 30; fi` },
]);
const t0 = Date.now();
const say = (s) => console.log(`${((Date.now() - t0) / 1000).toFixed(1).padStart(5)}s  ${s}`);
const l = w.live({
  onEvent(e) {
    const p = e.payload?.data ?? {};
    if (e.type === 'drop') say(`${(e.neuron ?? e.to ?? '').padEnd(10)} stopped: a newer commit replaced its work`);
    if (e.type !== 'answer') return;
    const what = p.vote && e.from.startsWith('review-') ? `${p.vote.by}: ${p.vote.approve ? 'would merge it' : p.vote.findings.join('; ')}` : e.from === 'check' ? `${p.check} passes` : e.from === 'check-out' ? `${p.changed.join(', ')} at ${p.commit.slice(0, 7)}` : '';
    say(`${e.from.padEnd(10)} ${what}`);
  },
});
say('the refunds team publishes');
w.publish('refunds', { 'refund.mjs': 'export function refund(paid, asked) {\n  return asked;\n}\n' });
l.look();
await until('three reviews', () => w.calls().length === 3);
await sleep(600);
say('the refunds team publishes again: a refund is now never more than was paid');
w.publish('refunds', { 'refund.mjs': 'export function refund(paid, asked) {\n  return Math.min(paid, asked);\n}\n' });
l.look();
l.close();
const code = await l.done;
const file = w.reportFile();
console.log(`\n${file ? readFileSync(file, 'utf8') : 'no report'}\nthe repository: ${w.repo}\nthe report:     ${file}`);
process.exit(code ?? 1);

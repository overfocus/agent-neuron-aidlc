#!/usr/bin/env node
// npm run demo:signoff             open the address it prints and answer
// npm run demo:signoff -- --auto   answers by itself
//     a finished Unit whose report a teammate answers with a key of their own.
//     Free: the engine, git and the signature are real, the reviewers made up.
//     Both sides are on this computer and share one folder.
import { spawn } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from '../lib/engine.mjs';
import { REFUND, teammate, world } from '../test/world.mjs';

const w = world([undefined, { approve: false, findings: ['refund.mjs: a negative amount is not refused, so asking for -5 charges the customer'] }]);
const dee = teammate(w.at).listed();
w.publish('refunds', REFUND);
const run = spawn(process.execPath, [join(ROOT, 'bin', 'review.mjs'), 'review', '--from', w.repo, '--check', 'node check.mjs', '--out', w.out, ...dee.flags], { stdio: 'inherit', env: { ...process.env, ...w.env } });
const done = new Promise((r) => run.on('close', r));
process.on('SIGINT', () => {}); // the run gets it too, and ends
const url = await dee.open();
if (process.argv.includes('--auto')) await dee.answer(await dee.question(), 'wait', 'refuse a negative amount first');
else console.log(`\nYou are the teammate. Open this and answer:  ${url}\n`);
const code = await done;
dee.end();
const reports = join(w.out, 'reports');
const decision = readdirSync(reports).find((f) => f.endsWith('.decision.md'));
console.log(`\n${decision ? readFileSync(join(reports, decision), 'utf8') : 'no answer'}`);
process.exit(code ?? 1);

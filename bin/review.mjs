#!/usr/bin/env node
// npm run review -- --from <repo> --check "npm test" [--unit payments]
//     one report for each Unit published now (or the one named), then ends.
// npm run review -- --from <repo> --check "npm test" --commit <branch> --base main
//     the same for any branch or commit: a Unit that merges by pull request.
// npm run watch -- --from <repo> --check "npm test" [--every 30]
//     stays up and looks every 30 s. A newer publish replaces a review under way.
// ... --grants people.json --asks <folder>
//     asks a teammate about each report too, through files in a folder that both
//     computers can reach. Their signed answer is written beside the report.
// npm run pin
//     writes the engine's commit to ENGINE
//
// <repo> is a path or a git address. It is only ever fetched from.
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { pin, ROOT, runLive, warnOnMismatch } from '../lib/engine.mjs';
import { signoff } from '../lib/signoff.mjs';
import { commitOf, fetch, published } from '../network/claims.mjs';

const [cmd, ...rest] = process.argv.slice(2);
const flags = {};
const die = (why) => {
  console.error(why);
  process.exit(2);
};
const KNOWN = ['from', 'check', 'unit', 'commit', 'base', 'every', 'out', 'grants', 'asks'];
for (let i = 0; i < rest.length; i += 2) {
  const k = rest[i].replace(/^--/, '');
  if (!rest[i].startsWith('--') || !KNOWN.includes(k) || rest[i + 1] === undefined) die(`what is ${rest[i]}? The flags are ${KNOWN.map((f) => `--${f} <value>`).join(' ')}`);
  flags[k] = rest[i + 1];
}

if (cmd === 'pin') {
  console.error(`ENGINE = ${pin()}`);
  process.exit(0);
}
if (!['review', 'watch'].includes(cmd) || !flags.from) die('usage: npm run review|watch -- --from <repo> [--check "npm test"]');
const from = existsSync(flags.from) ? resolve(flags.from) : flags.from;
const out = resolve(flags.out ?? ROOT);
const work = join(out, 'work');
const reports = join(out, 'reports');
const every = Number(flags.every ?? 30);
if (!(every > 0)) die('--every is a number of seconds');
if (!flags.check) console.error('no --check given: the reviewers will be told that nothing was run');
if (!flags.grants !== !flags.asks) die('--grants and --asks go together: who may answer, and the folder the questions go in');
warnOnMismatch();

const dir = join(out, 'runs', new Date().toISOString().replace(/[:.]/g, '-'));
const open = new Map(); // id -> the commit handed over
let decisions = 0;
let questions = 0;
let sign;
try {
  sign = flags.asks && signoff({
    dir: `${dir}-signoff`,
    out,
    grants: flags.grants,
    asks: flags.asks,
    lasting: cmd === 'watch',
    onDecision(d) {
      decisions += 1;
      console.log(`${d.unit} at ${d.commit.slice(0, 12)}: ${d.by} ${d.says}\n  ${d.file}`);
    },
  });
} catch (e) {
  die(e.message);
}

const live = runLive({
  dir,
  onLog: (l) => console.error(l),
  onReport(r) {
    console.log(`${r.unit} at ${r.commit.slice(0, 12)}: ${r.advice} (${r.why})\n  ${r.report}`);
    // A report can still come out for a commit that was replaced a moment ago.
    if (!sign || open.get(r.id) !== r.commit) return;
    questions += 1;
    sign.ask(r);
  },
  onEvent: (e) => e.type === 'error' && console.error(`${e.from ?? e.neuron}: ${e.message ?? e.code}`),
});
const hand = (cache, u) => {
  if (open.has(u.id)) sign?.withdraw(u.id);
  open.set(u.id, u.commit);
  console.error(`${u.unit} at ${u.commit.slice(0, 12)}: under review`);
  live.inject({ ...u, cache, work, reports, ...(flags.check && { check: flags.check }) });
};
const nameOf = (u) => `${u.id.replace(/[^a-zA-Z0-9-]+/g, '-')}-${u.commit.slice(0, 12)}`;
const reported = (u) => existsSync(join(reports, `${nameOf(u)}.md`));

if (cmd === 'review') {
  const stop = () => {
    live.stop();
    sign?.stop();
    process.exitCode = 130;
  };
  process.on('SIGINT', stop).on('SIGTERM', stop);
  try {
    const cache = fetch(work, from);
    const units = flags.commit ? [commitOf(cache, flags.unit ?? flags.commit, flags.commit, flags.base ?? 'main')] : published(cache).filter((u) => !flags.unit || u.unit === flags.unit);
    if (!units.length) console.error(flags.unit ? `${flags.unit} is not published` : 'no Unit is published');
    for (const u of units) hand(cache, u);
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  }
  live.close();
  const code = await live.done;
  process.exitCode ||= code ?? 1;
  if (sign) {
    sign.close(); // it ends when the questions are answered, or their day is over
    process.exitCode ||= (await sign.done) ?? 1;
    if (decisions < questions) process.exitCode ||= 1;
  }
} else {
  let up = true;
  const end = () => {
    up = false;
    live.stop();
    sign?.stop();
  };
  process.on('SIGINT', end).on('SIGTERM', end);
  Promise.race([live.done, ...(sign ? [sign.done] : [])]).then(async () => {
    const code = up ? 1 : 0;
    end();
    await Promise.all([live.done, sign?.done]);
    process.exit(code);
  });
  console.error(`watching ${from} every ${every} s`);
  while (up) {
    try {
      const cache = fetch(work, from);
      const now = published(cache);
      for (const u of now) {
        if (open.get(u.id) === u.commit) continue;
        if (!reported(u)) {
          hand(cache, u);
          continue;
        }
        // Reported before this process: its question may still be open.
        if (open.has(u.id)) sign?.withdraw(u.id);
        open.set(u.id, u.commit);
        if (sign && !sign.again(nameOf(u))) console.error(`${u.unit}: its report was made without a question; "review --unit ${u.unit}" reviews it again and asks`);
      }
      for (const id of [...open.keys()]) {
        if (now.some((u) => u.id === id)) continue;
        open.delete(id);
        live.inject({ id, withdrawn: true });
        sign?.withdraw(id);
      }
    } catch (e) {
      console.error(e.message); // the remote may be back at the next look
    }
    await sleep(every * 1000);
  }
}

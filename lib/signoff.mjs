// A teammate's signed answer to a report, from another computer (agent-neuron
// decision 0040). The questions and answers are files in a folder that both
// sides can reach; the engine checks every answer before it takes one.
//
// The folder is shared and not trusted. What was decided is what our own engine
// says it took; the files copied from the folder are checked again first.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { engine, runLive, SIGNOFF } from './engine.mjs';

export const nameOf = (r) => basename(r.report, '.md');
export const titleOf = (r) => `Merge ${r.unit} at ${r.commit.slice(0, 12)}?`;
// The page always has a No beside the two choices. An answer signed by hand can be neither.
const says = (d) => (d.kind === 'no' ? 'would not merge it' : ({ merge: 'would merge it', wait: 'would not merge it yet' }[d.option] ?? 'answered without choosing'));

/** Copies the signed files out of the shared folder, and says whether they are still what the engine took. */
export function prove({ asks, proof, grants, file, answer, d }) {
  mkdirSync(proof, { recursive: true });
  try {
    for (const f of [file, answer, `${answer}.sig`]) copyFileSync(join(asks, f), join(proof, f));
    copyFileSync(grants, join(proof, 'grants.json'));
    const ask = `sha256:${createHash('sha256').update(readFileSync(join(proof, file))).digest('hex')}`;
    const v = spawnSync(engine(), ['approval', 'verify', join(proof, file), join(proof, answer), '--grants', grants], { encoding: 'utf8' });
    const said = v.status === 0 ? JSON.parse(v.stdout) : {};
    return ask === d.ask && said.by === d.by && said.kind === d.kind && (said.reply ?? '') === (d.text ?? '');
  } catch {
    return false; // the folder no longer has them
  }
}

/**
 * The sign-off network, up: { ask, withdraw, again, close, stop, done }. Throws when it cannot take a signed answer.
 * With `lasting`, a question outlives this process: started again, it is the
 * same question, and an answer that came meanwhile is taken.
 */
export function signoff({ dir, out, grants, asks, lasting, say = console.error, onDecision = () => {} }) {
  const kept = join(out, 'signoff');
  mkdirSync(kept, { recursive: true });
  [grants, asks] = [resolve(grants), resolve(asks)];
  const asked = new Map(); // a question's title -> its report
  const items = new Map(); // the engine's name for a question -> { r, file }
  const saved = (name) => join(kept, `${name}.json`);
  const decided = (name) => join(out, 'reports', `${name}.decision.md`);

  const on = {
    'desk: ': () => {}, // this side's page, which cannot answer
    'desk person: ': () => {},
    'desk item: ': (d) => items.set(d.item, { r: asked.get(d.title) }),
    'desk ask: ': (d) => {
      items.get(d.item).file = d.file;
      say(`${items.get(d.item).r.unit}: a teammate is asked, until ${d.expires}`);
    },
    'desk refused: ': (d) => say(`an answer was refused: ${d.why}`),
    'desk answer: ': (d) => {
      const { r, file } = items.get(d.item);
      onDecision(record(r, d, file));
    },
  };

  /** Writes the decision beside the report, with the signed files that prove it. */
  function record(r, d, file) {
    const name = nameOf(r);
    const proof = join(out, 'reports', `${name}.signed`);
    const answer = file.replace(/\.ask\.json$/, `.${d.by}.answer.json`);
    const holds = prove({ asks, proof, grants, file, answer, d });
    const lines = [
      `# ${r.unit}: ${d.by} ${says(d)}`,
      '',
      ...(d.why ? [`> ${d.why.replace(/\s+/g, ' ')}`, ''] : []),
      `- **Commit:** \`${r.commit}\``,
      `- **Report:** [${name}.md](${name}.md)`,
      holds
        ? `- **Proof:** signed with a key listed for ${d.by}. To check it, in \`${name}.signed\`: \`neuron-engine approval verify ${file} ${answer} --grants grants.json\``
        : '- **Proof:** none kept. The signature held when the answer was taken, but the files in the shared folder have changed or gone since.',
      '',
      `This is advice. Nothing was approved, merged or recorded in AI-DLC: its question is still yours to answer, and only about the commit above.`,
      '',
    ];
    writeFileSync(decided(name), lines.join('\n'));
    return { ...r, by: d.by, says: says(d), file: decided(name), holds };
  }

  const args = ['--grants', grants, '--asks', asks, ...(lasting ? ['--run-file', join(kept, 'watch.run')] : [])];
  // With nothing to ask it ends at once, and says first what is wrong with the
  // people, their keys or the folder: before any review is paid for.
  const dry = spawnSync(engine(), ['run', SIGNOFF, '--inputs', '-', '--stream', '/dev/null', ...args], { input: '', encoding: 'utf8' });
  if (dry.status !== 0) throw new Error(dry.stderr.trim());

  const net = runLive({
    dir,
    network: SIGNOFF,
    source: 'report',
    args,
    onLog(line) {
      const k = Object.keys(on).find((p) => line.startsWith(p));
      if (!k) say(line);
      else on[k](line.slice(k.length).startsWith('{') ? JSON.parse(line.slice(k.length)) : null);
    },
    onEvent(e) {
      if (e.type === 'error') say(e.neuron === 'teammate' || e.from === 'teammate' ? 'nobody answered in time' : `${e.from ?? e.neuron}: ${e.message ?? e.code}`);
    },
  });
  const ask = (r) => {
    asked.set(titleOf(r), r);
    net.inject(r);
  };
  return {
    ...net,
    ask(r) {
      writeFileSync(saved(nameOf(r)), JSON.stringify(r));
      ask(r);
    },
    /** Takes down the open question about a Unit, if there is one. */
    withdraw: (id) => net.inject({ id, withdrawn: true }),
    /** After a restart: asks what was asked and not answered. False when it was never asked. */
    again(name) {
      if (existsSync(decided(name))) return true;
      if (!existsSync(saved(name))) return false;
      ask(JSON.parse(readFileSync(saved(name), 'utf8')));
      return true;
    },
  };
}

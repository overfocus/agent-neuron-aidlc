// The one way this repo calls the agent-neuron engine. It holds no engine:
// the binary is NEURON_ENGINE, or `neuron-engine` on PATH (`cargo install
// --path rust-engine --locked` in agent-neuron), or the release build in a
// sibling ../agent-neuron checkout. ENGINE names the agent-neuron commit this
// repo was last proven against; a different engine is a warning, not a refusal.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, join, resolve } from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const NETWORK = join(ROOT, 'network', 'review.network.json');
export const SIGNOFF = join(ROOT, 'network', 'signoff.network.json');
const PIN = join(ROOT, 'ENGINE');

export function findEngine() {
  if (process.env.NEURON_ENGINE) return process.env.NEURON_ENGINE;
  for (const dir of (process.env.PATH || '').split(delimiter)) {
    if (dir && existsSync(join(dir, 'neuron-engine'))) return join(dir, 'neuron-engine');
  }
  return resolve(ROOT, '../agent-neuron/rust-engine/target/release/neuron-engine');
}

export function engine() {
  const bin = findEngine();
  if (!existsSync(bin)) {
    throw new Error(`No engine at ${bin}. Install it from agent-neuron (cargo install --path rust-engine --locked) or set NEURON_ENGINE.`);
  }
  return bin;
}

/** The commit `neuron-engine --version` names, or null. */
export function engineCommit() {
  const out = spawnSync(engine(), ['--version'], { encoding: 'utf8' });
  const words = out.status === 0 ? out.stdout.trim().split(' ') : [];
  return words.length === 3 && words[0] === 'neuron-engine' ? words[2] : null;
}

export function pinned() {
  if (!existsSync(PIN)) return null;
  return readFileSync(PIN, 'utf8').split('\n').find((l) => l.trim() && !l.startsWith('#'))?.trim() ?? null;
}

export function pin() {
  const have = engineCommit();
  if (!have || have.endsWith('-dirty')) throw new Error(`not pinning: the engine reports ${have ?? 'no version'}`);
  writeFileSync(PIN, `# The agent-neuron commit this repo was last proven against (npm run pin writes it).\n${have}\n`);
  return have;
}

export function warnOnMismatch(say = console.error) {
  const want = pinned();
  const have = engineCommit();
  if (want && have && have !== want) say(`warning: engine is ${have.slice(0, 7)}, ENGINE wants ${want.slice(0, 7)} (npm run check, then npm run pin)`);
}

/** The engine's check of a file: { ok, out }. */
export function check(file) {
  const r = spawnSync(engine(), ['check', file], { encoding: 'utf8' });
  return { ok: r.status === 0, out: `${r.stdout}${r.stderr}`.trim() };
}

/**
 * A network, up and waiting (`run --inputs -`): { inject, close, stop, done }.
 * `inject(unit)` hands it a Unit; the same `id` again replaces the one before.
 * `close()` says no more will come: the run ends when what is open is done.
 * Each report goes to `onReport`, each event to `onEvent`. `env` is added to the engine's.
 * The review network, unless `network`, its `source` and more `args` say otherwise.
 */
export function runLive({ dir, network = NETWORK, source = 'unit', args = [], env = {}, onReport = () => {}, onEvent = () => {}, onLog = () => {} }) {
  mkdirSync(dir, { recursive: true });
  const stream = join(dir, 'stream.jsonl');
  const child = spawn(engine(), ['run', network, '--inputs', '-', '--stream', stream, ...args], {
    cwd: dirname(network),
    stdio: ['pipe', 'pipe', 'pipe'],
    // AGENT_NEURON marks every stage's process, for hooks that refuse a push from one.
    env: { ...process.env, AGENT_NEURON: '1', ...env },
  });
  readline.createInterface({ input: child.stderr }).on('line', onLog);
  child.stdout.resume();
  child.stdin.on('error', () => {}); // it ended first: `done` says so
  // Read from the stream, not from stdout: it also says what failed.
  let read = 0;
  const poll = () => {
    if (!existsSync(stream)) return;
    const lines = readFileSync(stream, 'utf8').split('\n').slice(0, -1);
    for (const line of lines.slice(read)) {
      const e = JSON.parse(line);
      onEvent(e);
      if (e.type === 'answer' && e.from === 'report' && !e.payload.data.withdrawn) onReport(JSON.parse(readFileSync(e.payload.data.full, 'utf8')));
    }
    read = lines.length;
  };
  const timer = setInterval(poll, 50);
  return {
    child,
    inject: (unit) => child.stdin.write(`${JSON.stringify({ source, payload: unit, replaces: unit.id })}\n`),
    close: () => child.stdin.end(),
    stop: () => child.kill('SIGTERM'),
    done: new Promise((done) =>
      child.on('close', (code) => {
        clearInterval(timer);
        poll();
        done(code);
      }),
    ),
  };
}

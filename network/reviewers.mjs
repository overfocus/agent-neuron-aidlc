// One review by one coder: { approve, findings, costUsd? }. Each kind is a
// command that reads the prompt on stdin and a way to find the verdict in what
// it wrote.
//
// A reviewer may read the commit and nothing else. claude is held to that by its
// flags, codex by its sandbox. opencode is only asked, by its plan agent.
// AIDLC_UNATTENDED=1 is set for all of them: AI-DLC takes a prompt for a person's
// word unless told otherwise, and a reviewer is never a person.
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { exec } from './exec.mjs';

const REVIEW_MS = 25 * 60_000;
const VERDICT = {
  type: 'object',
  properties: { approve: { type: 'boolean' }, findings: { type: 'array', items: { type: 'string' } } },
  required: ['approve', 'findings'],
  additionalProperties: false,
};
const READ = ['Read', 'Grep', 'Glob'];
const model = (r) => (r.model ? ['--model', r.model] : []);

const KINDS = {
  claude: (r) => ({
    // --restricted: no shell, no project settings, so none of AI-DLC's hooks run in a review.
    command: ['claude', '-p', '--restricted', '--strict-mcp-config', '--no-session-persistence', '--output-format', 'json', '--json-schema', JSON.stringify(VERDICT),
      '--permission-mode', 'dontAsk', ...model(r), ...(r.effort ? ['--effort', r.effort] : []), '--max-budget-usd', String(r.maxUsd ?? 3), '--tools', ...READ, '--allowedTools', ...READ],
    read(out) {
      const j = JSON.parse(out);
      if (j.is_error || !j.structured_output) throw new Error(`claude: ${j.subtype ?? 'no answer'}`);
      return { ...j.structured_output, costUsd: j.total_cost_usd ?? 0 };
    },
  }),
  codex(r) {
    const dir = mkdtempSync(join(tmpdir(), 'review-'));
    writeFileSync(join(dir, 'schema.json'), JSON.stringify(VERDICT));
    return {
      command: ['codex', 'exec', '--sandbox', 'read-only', '--skip-git-repo-check', '--ephemeral', ...model(r), '--output-schema', join(dir, 'schema.json'), '--output-last-message', join(dir, 'last.json'), '-'],
      read: () => JSON.parse(readFileSync(join(dir, 'last.json'), 'utf8')),
    };
  },
  opencode: (r) => ({ command: ['opencode', 'run', '--agent', 'plan', ...model(r)], read: lastVerdict }),
  /** Any program: it reads the prompt on stdin and writes the verdict as JSON last. */
  command: (r) => ({ command: r.command, read: lastVerdict }),
};

/** The last JSON object with a verdict in a text that may have more in it. */
function lastVerdict(text) {
  for (let at = text.lastIndexOf('{'); at >= 0; at = at ? text.lastIndexOf('{', at - 1) : -1) {
    for (let end = text.lastIndexOf('}'); end > at; end = text.lastIndexOf('}', end - 1)) {
      try {
        const j = JSON.parse(text.slice(at, end + 1));
        if (typeof j.approve === 'boolean') return j;
      } catch {
        // not from here to there
      }
    }
  }
  throw new Error('no verdict in its answer');
}

export const reviewers = () => {
  const all = JSON.parse(readFileSync(process.env.AIDLC_REVIEWERS || new URL('./reviewers.json', import.meta.url), 'utf8'));
  // The network counts to three (review's `count`, tally's `threshold`).
  if (all.length !== 3) throw new Error(`three reviewers are needed, ${all.length} are listed`);
  return all;
};

/** Always a vote: a review that did not finish does not approve, and says why. */
export async function review(r, prompt, { cwd, signal }) {
  try {
    if (!KINDS[r.kind]) throw new Error(`no reviewer kind ${r.kind}`);
    const { command, read } = KINDS[r.kind](r);
    const ran = await exec(command, { cwd, input: prompt, ms: REVIEW_MS, signal, env: { ...process.env, AIDLC_UNATTENDED: '1' } });
    if (!ran.ok) throw new Error(`${ran.why}${ran.err ? `: ${ran.err.trim().slice(-300)}` : ''}`);
    const v = read(ran.out);
    if (typeof v.approve !== 'boolean' || !Array.isArray(v.findings)) throw new Error('its answer is not a verdict');
    return { by: r.by, approve: v.approve, findings: v.findings.map(String), ...(v.costUsd !== undefined && { costUsd: v.costUsd }) };
  } catch (e) {
    return { by: r.by, approve: false, findings: [], failed: e.message };
  }
}

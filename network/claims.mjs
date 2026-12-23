// All this repo knows about AI-DLC, read from its source at the commit in AIDLC.
//
// In the claim flow a team's Unit is a branch, claim/<id8>/<unit>. Every commit
// on it holds a claim file; `aidlc unit publish` adds one whose claim file names
// a candidate tree, and `aidlc unit pin` records that commit. So a published Unit
// can be read with git alone, and its branch tip is the commit pin will name.
//
// The repository is only ever fetched from, into a bare copy of our own. Nothing
// is written to it, no `aidlc` command is run, and no AI-DLC record is made.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const CLAIM_FILES = ['aidlc/.aidlc-unit-claim.json', '.aidlc-unit-claim.json'];

function git(cwd, args, env) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 1 << 28, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', ...env } });
  if (r.status !== 0) throw new Error(`git ${args[0]}: ${(r.stderr || r.error?.message || '').trim()}`);
  return r.stdout;
}
const has = (cache, rev) => spawnSync('git', ['cat-file', '-e', rev], { cwd: cache, stdio: 'ignore' }).status === 0;
const list = (s) => s.split('\0').filter(Boolean);

/** Our copy of `from` (a path or a git address), brought up to date. */
export function fetch(work, from) {
  const cache = join(work, `${createHash('sha256').update(from).digest('hex').slice(0, 12)}.git`);
  if (!existsSync(cache)) {
    mkdirSync(work, { recursive: true });
    git(work, ['init', '-q', '--bare', cache]);
  }
  git(cache, ['fetch', '-q', '--prune', '--no-tags', from, '+refs/heads/*:refs/heads/*']);
  return cache;
}

/** The claim file of a commit, or null. */
function claimAt(cache, oid) {
  for (const f of CLAIM_FILES) {
    if (!has(cache, `${oid}:${f}`)) continue;
    try {
      return JSON.parse(git(cache, ['cat-file', 'blob', `${oid}:${f}`]));
    } catch {
      return null;
    }
  }
  return null;
}

/** Every Unit published for merging now. A claim still being built, or released, is not here. */
export function published(cache) {
  const refs = git(cache, ['for-each-ref', '--format=%(objectname) %(refname)', 'refs/heads/claim/']).split('\n').filter(Boolean);
  return refs.flatMap((line) => {
    const [commit, ref] = line.split(' ');
    const c = claimAt(cache, commit);
    if (c?.status !== 'claimed' || !c.candidate_tree_oid) return [];
    return [{ id: ref.slice('refs/heads/'.length), unit: c.unit, commit, base: c.base_oid, owner: c.owner, generation: c.generation, claim: true }];
  });
}

/** Any other commit, for a Unit built the other way: on a branch of its own, merged by pull request. */
export function commitOf(cache, unit, commit, base) {
  const oid = (rev) => git(cache, ['rev-parse', '--verify', `${rev}^{commit}`]).trim();
  const tip = oid(commit);
  return { id: `commit/${unit}`, unit, commit: tip, base: git(cache, ['merge-base', oid(base), tip]).trim() };
}

/** A commit's files in `dir`, without a repository around them. */
export function files(cache, commit, dir) {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const env = { GIT_INDEX_FILE: `${dir}.index` };
  git(cache, ['read-tree', commit], env);
  git(cache, ['--work-tree', dir, 'checkout-index', '-a', '-q', `--prefix=${dir}/`], env);
  rmSync(`${dir}.index`, { force: true });
}

/** What the Unit changed outside AI-DLC's own folder, written to `file`: the paths. */
export function change(cache, base, commit, file) {
  const what = [base, commit, '--', '.', ':(exclude,top)aidlc', ':(exclude,top).aidlc-unit-claim.json'];
  writeFileSync(file, git(cache, ['diff', '--no-color', '--no-ext-diff', ...what]));
  return list(git(cache, ['diff', '--name-only', '--no-renames', '-z', ...what]));
}

/** The Unit's documents, and the requirements above them, as paths in the commit. */
export function documents(cache, commit, unit) {
  return list(git(cache, ['ls-tree', '-r', '--name-only', '-z', commit, '--', 'aidlc/spaces']))
    .filter((f) => f.endsWith('.md') && (f.includes(`/construction/${unit}/`) || /\/(requirements|unit-of-work)\.md$/.test(f)));
}

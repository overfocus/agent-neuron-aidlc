// How each coder is called: made-up `claude`, `codex` and `opencode` on the PATH.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { review, reviewers } from '../network/reviewers.mjs';

const dir = mkdtempSync(join(tmpdir(), 'coders-'));
const put = (name, body) => writeFileSync(join(dir, name), `#!/bin/sh\nprintf '%s\\n' "$@" > '${dir}/${name}.args'\ncat > '${dir}/${name}.in'\nenv > '${dir}/${name}.env'\n${body}\n`, { mode: 0o755 });
process.env.PATH = `${dir}${delimiter}${process.env.PATH}`;
const args = (name) => readFileSync(join(dir, `${name}.args`), 'utf8').split('\n');
const by = (name) => reviewers().find((r) => r.by === name);
const run = (name) => review(by(name), 'the prompt', { cwd: dir });

test('claude reads and nothing more, without the project settings', async () => {
  put('claude', `echo '{"type":"result","is_error":false,"total_cost_usd":0.4,"structured_output":{"approve":true,"findings":["x"]}}'`);
  assert.deepEqual(await run('claude'), { by: 'claude', approve: true, findings: ['x'], costUsd: 0.4 });
  const a = args('claude');
  assert.ok(a.includes('--restricted'));
  assert.deepEqual(a.slice(a.indexOf('--allowedTools') + 1).filter(Boolean), ['Read', 'Grep', 'Glob']);
  assert.equal(readFileSync(join(dir, 'claude.in'), 'utf8'), 'the prompt');
  assert.match(readFileSync(join(dir, 'claude.env'), 'utf8'), /^AIDLC_UNATTENDED=1$/m);
});

test('codex runs in its read-only sandbox and its verdict is its last message', async () => {
  put('codex', `while [ "$1" != --output-last-message ]; do shift; done; echo '{"approve":false,"findings":["y"]}' > "$2"`);
  assert.deepEqual(await run('codex'), { by: 'codex', approve: false, findings: ['y'] });
  const a = args('codex');
  assert.equal(a[a.indexOf('--sandbox') + 1], 'read-only');
});

test('opencode is given its plan agent and its verdict is found in its prose', async () => {
  put('opencode', `echo 'I looked {closely}. {"approve":true,"findings":["a {b} c"]} Done.'`);
  assert.deepEqual(await run('opencode'), { by: 'opencode', approve: true, findings: ['a {b} c'] });
  assert.ok(args('opencode').includes('plan'));
});

test('a claude that ends in an error is no approval', async () => {
  put('claude', `echo '{"type":"result","is_error":true,"subtype":"error_max_budget_usd"}'`);
  assert.deepEqual(await run('claude'), { by: 'claude', approve: false, findings: [], failed: 'claude: error_max_budget_usd' });
});

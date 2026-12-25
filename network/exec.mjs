// Runs one command to its end: { ok, code, out, err, why }. It is stopped, with
// everything it started, when `signal` aborts or after `ms`, and also when this
// process is killed.
import { spawn } from 'node:child_process';

const STOP_MS = 1500;

/**
 * Ends the group `pid` when this process dies in any way. A stopped engine kills
 * its stages at once (SIGKILL), so a stage cannot do it itself: the guard sees its
 * input end. Returns what sends the guard home.
 */
function guard(pid) {
  const g = spawn('sh', ['-c', 'read _; kill -KILL "-$0"', String(pid)], { stdio: ['pipe', 'ignore', 'ignore'], detached: true });
  g.on('error', () => {});
  g.stdin.on('error', () => {});
  return () => g.kill('SIGKILL');
}

export function exec([bin, ...args], { cwd, input = '', env = process.env, ms, signal }) {
  return new Promise((done) => {
    // Its own group, so a stop reaches what the command started too.
    const child = spawn(bin, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], detached: true });
    const dismiss = child.pid ? guard(child.pid) : () => {};
    let out = '';
    let err = '';
    let stopped = '';
    let kill;
    const group = (sig) => {
      try {
        process.kill(-child.pid, sig);
      } catch {
        // gone already
      }
    };
    const stop = (why) => {
      stopped ||= why;
      group('SIGTERM');
      kill ??= setTimeout(() => group('SIGKILL'), STOP_MS);
    };
    const onAbort = () => stop('stopped');
    const timer = setTimeout(() => stop(`still running after ${ms / 1000} s`), ms);
    const gone = () => group('SIGKILL');
    process.once('exit', gone);
    signal?.addEventListener('abort', onAbort, { once: true });
    if (signal?.aborted) onAbort();
    const over = (r) => {
      clearTimeout(timer);
      clearTimeout(kill);
      dismiss();
      process.off('exit', gone);
      signal?.removeEventListener('abort', onAbort);
      done(r);
    };
    child.stdout.setEncoding('utf8').on('data', (d) => (out += d));
    child.stderr.setEncoding('utf8').on('data', (d) => (err += d));
    child.stdin.on('error', () => {}); // it may not read its input
    child.stdin.end(input);
    child.on('error', (e) => over({ ok: false, out, err, why: e.code === 'ENOENT' ? `${bin} is not installed` : e.message }));
    child.on('exit', () => stopped && group('SIGKILL'));
    child.on('close', (code, sig) => {
      const why = stopped || (code === 0 ? '' : `exit ${code ?? sig}`);
      over({ ok: !why, code, out, err, why });
    });
  });
}

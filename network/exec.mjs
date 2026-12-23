// Runs one command to its end: { ok, code, out, err, why }. It is stopped, with
// everything it started, when `signal` aborts or after `ms`.
import { spawn } from 'node:child_process';

const STOP_MS = 1500;

export function exec([bin, ...args], { cwd, input = '', env = process.env, ms, signal }) {
  return new Promise((done) => {
    // Its own group, so a stop reaches what the command started too.
    const child = spawn(bin, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], detached: true });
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

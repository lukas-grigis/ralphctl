import { crossPlatformSpawn } from '@src/integration/io/cross-platform-spawn.ts';
import { killWithEscalation } from '@src/integration/io/kill-with-escalation.ts';
import { onChildDone } from '@src/integration/io/child-exit.ts';

/**
 * Result of running an external command. `ok` is true iff the process spawned and exited 0.
 * `code` is the numeric exit code when the process ran (even non-zero); `null` means the
 * binary couldn't be spawned at all (ENOENT) — callers that already used
 * `commandExists` won't see that — or was killed by the timeout (`timedOut`).
 */
export interface RunCommandResult {
  readonly ok: boolean;
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly timedOut?: boolean;
}

/**
 * One-shot command runner used by sanity probes (doctor) — captures stdout/stderr and exit
 * code without surfacing process-spawn errors as exceptions. No cwd knob and only an env
 * overlay; probes only ever ask "did `gh auth status` exit clean?".
 *
 * Spawns through {@link crossPlatformSpawn} rather than `execFile` so Windows `.cmd` shims
 * resolve — `gh` / `codex` are installed as `gh.cmd` / `codex.cmd` by npm/winget, which a bare
 * `execFile` cannot launch. A wall-clock timeout (5s unless the caller sets `timeoutMs`) kills a
 * wedged child and resolves with `ok: false`.
 */
export type RunCommand = (name: string, args: readonly string[], opts?: RunCommandOptions) => Promise<RunCommandResult>;

export interface RunCommandOptions {
  /** Merged over the inherited environment (e.g. `LC_ALL=C` to pin a tool's output format). */
  readonly env?: Readonly<Record<string, string>>;
  /** Overrides the probe-sized default for commands that do real work. */
  readonly timeoutMs?: number;
}

const PROBE_TIMEOUT_MS = 5000;

export const runCommand: RunCommand = (name, args, opts = {}) =>
  new Promise((resolve) => {
    let child;
    try {
      child = crossPlatformSpawn(name, args, {
        stdio: ['ignore', 'pipe', 'pipe'],
        ...(opts.env !== undefined ? { env: { ...process.env, ...opts.env } } : {}),
      });
    } catch {
      // Synchronous spawn failure (e.g. invalid command shape) — treat as missing binary.
      resolve({ ok: false, code: null, stdout: '', stderr: '' });
      return;
    }

    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let settled = false;

    const settle = (result: RunCommandResult): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };

    const timer = setTimeout(() => {
      // SIGTERM → grace → SIGKILL: a wedged probe that ignores SIGTERM is still reaped rather
      // than left running after we settle. Resolution is not delayed.
      killWithEscalation(child);
      settle({
        ok: false,
        code: null,
        stdout: Buffer.concat(stdoutChunks).toString('utf8'),
        stderr: Buffer.concat(stderrChunks).toString('utf8'),
        timedOut: true,
      });
    }, opts.timeoutMs ?? PROBE_TIMEOUT_MS);

    child.stdout?.on('data', (c: Buffer) => stdoutChunks.push(c));
    child.stderr?.on('data', (c: Buffer) => stderrChunks.push(c));

    // ENOENT / EINVAL etc. — the binary couldn't be spawned at all.
    child.on('error', () => settle({ ok: false, code: null, stdout: '', stderr: '' }));

    // A probe that exited is done; a process it left holding the pipes must not turn it into a timeout.
    child.once('exit', () => {
      clearTimeout(timer);
    });
    onChildDone(child, (code) => {
      settle({
        ok: code === 0,
        code,
        stdout: Buffer.concat(stdoutChunks).toString('utf8'),
        stderr: Buffer.concat(stderrChunks).toString('utf8'),
      });
    });
  });

# Plan 047: Always restart the media worker after publishing essays

> **Executor instructions.** Read this plan before editing. Run each check in order. An expected regression failure is a checkpoint, not a passing final gate. Stop on unexpected results as specified below. You may fix a lint, format or type error in code this plan adds without asking. Update only your row in `plans/README.md` unless the dispatcher owns the index.
>
> **Drift check.** Run `git diff --stat 1aeaac7a..HEAD -- scripts/essay-audio/episodes.ts scripts/essay-audio/README.md` and `git status --short` first. Compare changed files with the excerpts by symbol. Allow planned prerequisite moves and unrelated ledger updates, not conflicting behavior or someone else's local edits.

## Status

- **Priority**: P2
- **Effort**: S
- **Risk**: MED
- **Depends on**: none
- **Category**: bug
- **Planned at**: commit `1aeaac7a`, 2026-12-25
- **Initial status**: TODO. The index tracks execution.

## Why this matters

Publishing essays stops the production media worker over SSH and starts it again at the end. Pressing Ctrl+C, closing the terminal or a failed SSH call skips the restart. The worker then stays off without any message, and every later narration, render and episode waits in the queue. Running `publish` again often does not help: it finds nothing to publish, or a busy queue, and returns.

## Current state

`scripts/essay-audio/episodes.ts:685-694`

```ts
  try {
    execFileSync(
      "ssh",
      [MEDIA_HOST, `sudo -n docker stop --time 30 ${MEDIA_CONTAINER}`],
      { stdio: "pipe" },
    );
    stopped = true;
    if (await busy())
      throw new Error("queue changed while stopping the worker");
    // An interrupted run leaves at most one essay with a queued job (each
```

`scripts/essay-audio/episodes.ts:740-751`

```ts
  } finally {
    if (stopped) {
      execFileSync(
        "ssh",
        [MEDIA_HOST, `sudo -n docker start ${MEDIA_CONTAINER}`],
        {
          stdio: "pipe",
        },
      );
      console.log("production media worker restarted");
    }
  }
```

Node does not run `finally` when a signal ends the process. If the `docker start` call fails, its error also hides the real one.

There is a second trap. When the SSH client dies during `docker stop`, the host finishes the stop anyway. A `docker start` sent in that time finds a running container, does nothing and reports success, and then the container stops. `docker restart` waits for the stop first, and a lost connection does not cancel it. Checked on Docker 29.

And a third one. Closing a terminal sends SIGHUP twice: the shell sends the first, and the kernel sends the second when the shell exits. The second one ends a script whose handler was registered with `process.once` or is already removed, and it ends the SSH client that is just starting the worker.

## Commands you will need

Run from the repository root on Node 26. For a newly created worktree, run `python3 ~/.agents/skills/coordinating-parallel-lanes/scripts/setup-worktree.py --run "$PWD"` first; if that script is not on your machine, run `vp install`. The root install prepares the independent web, agent and media packages. Stop on install failure. Use `vite-plus/test` for tests and the existing double-quoted TypeScript style. Mock network calls. Never print credentials.

| Purpose | Command | Expected result |
|---|---|---|
| Focused tests | `APP_ENV=test vp test scripts/essay-audio` | All named suites pass after the fix |
| Typecheck | `vp run typecheck:scripts` | Exit 0 |
| Format and lint | `vp run format:check && vp run lint:check` | Exit 0 |
| Full local gate | `APP_ENV=test vp run verify` | Exit 0. `scripts/frequency-semantic-capture.test.ts` has a 5-second process limit and can fail on a busy machine: if only it fails, run it alone and report both results |
| Staged size and whitespace | `node scripts/check-file-tokens.mjs && git diff --cached --check` | Exit 0 on the staged candidate |

## Scope

Only modify the files below and your status row in `plans/README.md`. All other files are out of scope. Keep new files under 20,000 bytes. A file listed in `scripts/file-token-baseline.json` may not grow past its recorded size. Never raise or bypass the baseline.

- `scripts/essay-audio/mediaWorker.ts`: create.
- `scripts/essay-audio/mediaWorker.test.ts`: create.
- `scripts/essay-audio/episodes.ts` (baselined at 38,834 bytes; the change makes it smaller).
- `scripts/essay-audio/README.md`: recovery text.

### Out of scope and constraints

Do not change the queue checks, the order of publication, the job recovery, the voices or the character cap. Do not run `publish`, `ssh` or `docker`. Do not start the worker automatically on a machine that did not stop it.

## Git workflow

Use the assigned implementation branch or `advisor/047-restart-media-worker`. Keep one logical change with its tests. If asked to commit, use a subject such as `fix(essay-audio): always restart the media worker after publishing`. Keep hooks enabled. Do not push, open a PR or deploy unless explicitly asked.

## Steps

### 1. Add the tests and the helper

`scripts/essay-audio/mediaWorker.test.ts` (new file)

```ts
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { createMediaWorker } from "./mediaWorker";

let root: string;
let marker: string;
let commands: string[];
let handlers: number[];

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "media-worker-"));
  marker = join(root, "out", "stopped");
  commands = [];
  handlers = [];
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(async () => {
  vi.restoreAllMocks();
  process.exitCode = undefined;
  await rm(root, { recursive: true, force: true });
});

const worker = (fails: (command: string) => boolean = () => false) =>
  createMediaWorker({
    host: "media-host",
    container: "worker",
    marker,
    exec: (command, args) => {
      expect([command, args[0]]).toEqual(["ssh", "media-host"]);
      commands.push(args[1]!);
      handlers.push(process.listenerCount("SIGHUP"));
      // A process killed during the call leaves this for the next run.
      expect(existsSync(marker)).toBe(true);
      if (fails(args[1]!)) throw new Error("ssh failed");
    },
  });

const STOP = "sudo -n docker stop --time 30 worker";
const START = "sudo -n docker start worker";
const RESTART = "sudo -n docker restart --time 30 worker";

test("the worker is stopped only while the work runs", async () => {
  await worker().whileStopped(async () => {
    expect(commands).toEqual([STOP]);
    expect(existsSync(marker)).toBe(true);
  });
  expect(commands).toEqual([STOP, START]);
  expect(existsSync(marker)).toBe(false);
  // Without a handler, a signal during either command would end the script.
  expect(handlers).toEqual([1, 1]);
});

test("failed work still starts the worker and keeps its error", async () => {
  await expect(
    worker().whileStopped(async () => {
      throw new Error("publication failed");
    }),
  ).rejects.toThrow("publication failed");
  expect(commands).toEqual([STOP, START]);
});

test("a stop that was cut off is waited for before the start", async () => {
  const work = vi.fn(async () => {});
  await expect(
    worker((command) => command === STOP).whileStopped(work),
  ).rejects.toThrow("ssh failed");
  expect(work).not.toHaveBeenCalled();
  expect(commands).toEqual([STOP, RESTART]);
  expect(existsSync(marker)).toBe(false);
});

test("only the run that sent the stop may restart a running worker", async () => {
  const offline = worker(() => true);
  await expect(offline.whileStopped(async () => {})).rejects.toThrow(
    "ssh failed",
  );
  offline.restore();
  worker().restore();
  expect(commands).toEqual([STOP, RESTART, RESTART, START]);
});

test.each([
  ["SIGINT", 130],
  ["SIGTERM", 143],
  ["SIGHUP", 129],
] as const)("%s starts the worker before the exit", async (signal, code) => {
  const exit = vi.spyOn(process, "exit").mockImplementation(() => {
    expect(commands).toEqual([STOP, START]);
    return undefined as never;
  });
  await worker().whileStopped(async () => {
    process.emit(signal, signal);
  });
  expect(exit).toHaveBeenCalledExactlyOnceWith(code);
  expect(commands).toEqual([STOP, START]);
  expect(process.listenerCount(signal)).toBe(0);
});

test("a start that a second SIGHUP cut off is sent again", async () => {
  vi.spyOn(process, "exit").mockImplementation(() => undefined as never);
  const closing = worker(
    (command) => command === START && commands.length === 2,
  );
  await closing.whileStopped(async () => {
    process.emit("SIGHUP", "SIGHUP");
    expect(commands).toEqual([STOP, START, START]);
    expect(existsSync(marker)).toBe(false);
  });
  expect(handlers).toEqual([1, 1, 1]);
});

test("a signal does not hide that the start failed", async () => {
  const exit = vi
    .spyOn(process, "exit")
    .mockImplementation(() => undefined as never);
  await worker((command) => command === START).whileStopped(async () => {
    process.emit("SIGINT", "SIGINT");
  });
  expect(exit).toHaveBeenCalledExactlyOnceWith(1);
  expect(existsSync(marker)).toBe(true);
});

test("a worker left stopped is started by the next run, once", async () => {
  await worker((command) => command === START).whileStopped(async () => {});
  expect(process.exitCode).toBe(1);
  expect(console.error).toHaveBeenCalledWith(
    expect.stringContaining("may be stopped: ssh failed. Run publish again"),
  );
  expect(existsSync(marker)).toBe(true);
  commands = [];
  worker().restore();
  worker().restore();
  expect(commands).toEqual([START]);
});
```

`scripts/essay-audio/mediaWorker.ts` (new file)

```ts
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { redactError } from "../../convex/shared/redactError";

type Exec = (command: string, args: string[]) => unknown;

/** Exit codes for Ctrl+C, a termination request and a closed terminal. */
const SIGNALS = { SIGINT: 130, SIGTERM: 143, SIGHUP: 129 } as const;

/**
 * Stops the production media worker for one publication and starts it again.
 * The marker file outlives a killed process, so a later run can see that the
 * worker was left stopped.
 */
export function createMediaWorker(options: {
  host: string;
  container: string;
  marker: string;
  exec?: Exec;
}) {
  const { host, container, marker } = options;
  const exec =
    options.exec ??
    ((command, args) => execFileSync(command, args, { stdio: "pipe" }));
  const docker = (command: string) =>
    exec("ssh", [host, `sudo -n docker ${command} ${container}`]);
  let stopping = false;

  /** Starts the worker if a run on this machine stopped it. Never throws. */
  function restore(): void {
    if (!existsSync(marker)) return;
    try {
      // The host finishes a stop whose SSH client died, and until then a start
      // does nothing. A restart waits for that stop first.
      docker(stopping ? "restart --time 30" : "start");
      rmSync(marker);
      console.log("production media worker restarted");
    } catch (error) {
      process.exitCode = 1;
      console.error(
        `The production media worker may be stopped: ${redactError(error)}. Run publish again, or start it by hand (see README).`,
      );
    }
  }

  async function whileStopped(work: () => Promise<void>): Promise<void> {
    const interrupted = (signal: NodeJS.Signals) => {
      restore();
      // A closed terminal sends SIGHUP twice. The second one can end the SSH
      // client of the first try.
      restore();
      process.exit(
        existsSync(marker) ? 1 : SIGNALS[signal as keyof typeof SIGNALS],
      );
    };
    mkdirSync(dirname(marker), { recursive: true });
    writeFileSync(marker, `${new Date().toISOString()}\n`);
    console.log(
      "stopping the production media worker; if this run is killed, run publish again to start it",
    );
    for (const signal of Object.keys(SIGNALS)) process.on(signal, interrupted);
    try {
      stopping = true;
      docker("stop --time 30");
      stopping = false;
      await work();
    } finally {
      // The handlers stay until the worker is back: without them the second
      // SIGHUP would end this script first.
      restore();
      for (const signal of Object.keys(SIGNALS))
        process.off(signal, interrupted);
    }
  }

  return { restore, whileStopped };
}
```

**Verify.** `APP_ENV=test vp test scripts/essay-audio/mediaWorker.test.ts`. Ten tests pass. No SSH call is made, because the tests inject `exec`.

`stopping` stays in memory on purpose. Only the run that sent the stop may restart a running worker. A later run finds the marker and uses `docker start`, which does nothing to a worker that is busy with a job.

### 2. Use it in `publish`

`scripts/essay-audio/episodes.ts`

```diff
@@ line 13 @@
 import type { Id } from "../../convex/_generated/dataModel";
 import { redactError } from "../../convex/shared/redactError";
-import { execFileSync } from "node:child_process";
 import { createHash } from "node:crypto";
 import {
@@ line 55 @@
 import { wordErrorRate } from "./wer";
 import { assertNewSources, reservedSources } from "./history";
+import { createMediaWorker } from "./mediaWorker";
 import {
   type EssayOverride,
@@ line 597 @@
 }

+const worker = createMediaWorker({
+  host: MEDIA_HOST,
+  container: MEDIA_CONTAINER,
+  marker: join(OUT, "media-worker-stopped"),
+});
+
 async function publish(batch: string): Promise<void> {
   const manifest = await readManifest(batch);
@@ line 608 @@
   }
   const published = await publishedSources(client);
-  const pending = [];
+  const pending: ManifestEntry[] = [];
   for (const entry of manifest.entries) {
     if (published.has(entry.source)) {
@@ line 682 @@
     }),
   );
-  let stopped = false;
-  try {
-    execFileSync(
-      "ssh",
-      [MEDIA_HOST, `sudo -n docker stop --time 30 ${MEDIA_CONTAINER}`],
-      { stdio: "pipe" },
-    );
-    stopped = true;
+  await worker.whileStopped(async () => {
     if (await busy())
       throw new Error("queue changed while stopping the worker");
@@ line 738 @@
         `Publication finished with failed essays: ${failed.join(", ")}`,
       );
-  } finally {
-    if (stopped) {
-      execFileSync(
-        "ssh",
-        [MEDIA_HOST, `sudo -n docker start ${MEDIA_CONTAINER}`],
-        {
-          stdio: "pipe",
-        },
-      );
-      console.log("production media worker restarted");
-    }
-  }
+  });
 }

@@ line 1090 @@
     });
   } else if (command === "publish") {
-    await publish(batch);
+    try {
+      await publish(batch);
+    } finally {
+      // Whatever ended this run, an earlier one may have been killed before it
+      // started the worker again. Not sooner: a running worker would claim the
+      // queued job that publish resumes.
+      worker.restore();
+    }
   } else {
     throw new Error(`unknown command ${command}`);
```

The body of the old `try` block becomes the callback, without other changes. `worker.restore()` does nothing when no marker exists. If a restart fails, it is tried once more here, and the message appears twice.

**Verify.** `APP_ENV=test vp test scripts/essay-audio` passes. `rg -n 'docker (stop|start)' scripts/essay-audio/episodes.ts` finds nothing.

### 3. Document recovery

Add to the `publish` bullet of `scripts/essay-audio/README.md`:

- The script starts the worker again after an error, Ctrl+C, a termination signal or a closed terminal.
- If the machine loses power, the connection stays down, or the run is killed before the worker is back, `out/essay-audio/media-worker-stopped` remains. The worker may then be stopped. The next `publish` from the same checkout starts it.
- To start it by hand, run `docker start` for the media container on the media host, then delete that file.
- Run one `publish` at a time. After Ctrl+C while the worker is being stopped, wait a minute before the next one: the host may still be stopping and starting it.

## Test plan

The tests cover a normal run, failed work, a stop that was cut off, each of the three signals during the work, a second SIGHUP that cuts off the start, a signal whose start fails, and a start that fails and is repaired by the next run. They check the exact commands in order, and that a handler is registered during each command. Eighteen single changes to the helper each made a test fail. The notice before the stop, the "restarted" message, the default `exec` and the call in `episodes.ts` have no test.

The real process was also run through `vpx tsx`, with a local script in place of `ssh` and `docker`:

| Interruption | During the work | During the stop |
|---|---|---|
| A real terminal that closes: bash, zsh, and bash with a slow exit | 26 of 26 running again | 18 of 18 running again |
| SIGINT, SIGTERM or SIGHUP to the process group | 9 of 9 | 9 of 9 |

A single signal to the group does not show the SIGHUP fault, only a closing terminal does. After SIGINT or SIGTERM during the stop, `tsx` kills the script before it can delete the marker, so the marker remains although the worker is back.

## Done criteria

- [ ] The worker is started again after success, an error, a stop that was cut off, a closed terminal, and SIGINT, SIGTERM or SIGHUP during the work.
- [ ] A failed restart prints how to recover, sets exit code 1, also after a signal, and does not hide the first error.
- [ ] A later `publish` starts a worker that an earlier one left stopped, however that run ends: nothing pending, a busy queue, a changed house voice or a missing render.
- [ ] Rerun all focused suites after the fix. They pass, and the typecheck, format, lint and `APP_ENV=test vp run verify` commands exit 0. Record actual counts and failures.
- [ ] `git status --short` shows no unrelated edits. Check the staged candidate with `node scripts/check-file-tokens.mjs` and `git diff --cached --check` before any commit. Both exit 0.
- [ ] Update the 047 status row in `plans/README.md` unless the dispatcher maintains it. Mark a blocker with its reason. Complete the required frozen-candidate `codex-first` review (the maintainer's review skill, in `~/.agents/skills/codex-first`) unless it is assigned to the dispatcher. If the skill is not on your machine, report the review as pending. Do not mark work done with an unavailable, stale or incomplete review or a P0/P1 blocker.

## STOP conditions

Stop for conflicting drift, an unmet dependency, an out-of-scope change or a check that fails again after one reasonable correction. Report the command and the failure. No real provider calls, secret retrieval, production writes or Convex CLI `run`, `dev`, `codegen` or `deploy` commands belong in this plan.

Stop if `publish` is now started by something other than a person at a terminal.

## Maintenance notes

The first real `publish` after this change should be watched to its end. The helper assumes one publisher at a time, as the script already did.

These rare cases can still leave the worker stopped. They are accepted: the marker remains, so the next `publish` starts it.

- The terminal closes in the moment in which the last `docker start` is still connecting, and its shell exits slowly.
- Someone sends SIGINT or SIGTERM to the `tsx` parent only, during the stop. Ctrl+C reaches the whole group and is covered.
- Ctrl+C arrives while the script is busy for more than about 60 ms, for example while it hashes a very large file. `tsx` then kills it.
- The network disappears without closing the connection. `ssh` has no keepalive here, so the script waits, as it did before.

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

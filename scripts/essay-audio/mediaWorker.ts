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

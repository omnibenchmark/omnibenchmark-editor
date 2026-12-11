/** Find the `ob` executable and run it. Nothing here knows about the editor. */

import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { Finding, Kind, parseReport } from "./findings";
import { PlanSymbols, parseSymbols } from "./symbols";

/** The first release with `ob validate plan --format json`. */
export const MINIMUM_VERSION = "0.8.1";

/** How long an `ob` may run, in milliseconds, before it is stopped. */
const PROBE_TIMEOUT = 20_000;
const RUN_TIMEOUT = 60_000;

export interface Ob {
  path: string;
  version: string;
  /** `ob validate plan --format json` is there. */
  json: boolean;
  /** `ob schema` is there. */
  schema: boolean;
  /** `ob describe plan --symbols` is there. */
  symbols: boolean;
  /** `ob validate module --format json --stdin-filename` is there. */
  module: boolean;
  /** `ob schema --module` is there. */
  moduleSchema: boolean;
}

export interface RunResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

function isExecutable(file: string): boolean {
  try {
    fs.accessSync(file, fs.constants.X_OK);
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

/**
 * The places an `ob` may be: the setting alone if it is set, else every
 * folder of `PATH`, in its order. The extension does not look into
 * environments on its own: which `ob` runs is what the user configured.
 */
export function candidates(
  configured: string,
  envPath: string = process.env.PATH ?? "",
): string[] {
  if (configured.trim() !== "") {
    return [configured.trim()];
  }
  return envPath
    .split(path.delimiter)
    .filter((dir) => dir !== "")
    .map((dir) => path.join(dir, "ob"));
}

/** The first candidate that is an executable file. */
export function findOb(configured: string, envPath?: string): string | undefined {
  return candidates(configured, envPath).find(isExecutable);
}

/**
 * Run `ob` with `args`, giving it `stdin` if any.
 *
 * `ob` runs in a process group of its own, and the whole group is stopped
 * on a timeout or an abort: `ob` may be a script that starts the real one,
 * and stopping the script alone would leave that running.
 */
export function run(
  obPath: string,
  args: string[],
  options: {
    stdin?: string;
    cwd?: string;
    signal?: AbortSignal;
    timeout?: number;
  } = {},
): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const timeout = options.timeout ?? RUN_TIMEOUT;
    if (options.signal?.aborted) {
      reject(new Error("aborted"));
      return;
    }
    const child = spawn(obPath, args, {
      cwd: options.cwd,
      detached: true,
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const stop = () => {
      try {
        if (child.pid !== undefined) {
          process.kill(-child.pid, "SIGTERM");
        }
      } catch {
        // The group is gone already.
      }
    };
    const settle = (end: () => void) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", onAbort);
      end();
    };
    // Not on `close`, which waits for every process that holds the output.
    const timer = setTimeout(() => {
      stop();
      settle(() =>
        reject(new Error(`ob ${args[0]} ran longer than ${timeout / 1000} s`)),
      );
    }, timeout);
    const onAbort = () => {
      stop();
      settle(() => reject(new Error("aborted")));
    };
    options.signal?.addEventListener("abort", onAbort);
    child.stdout.setEncoding("utf8").on("data", (chunk) => (stdout += chunk));
    child.stderr.setEncoding("utf8").on("data", (chunk) => (stderr += chunk));
    child.on("error", (error) => settle(() => reject(error)));
    child.on("close", (code, signal) =>
      settle(() =>
        code === null
          ? reject(new Error(`ob ${args[0]} was killed (${signal ?? "no exit code"})`))
          : resolve({ code, stdout, stderr }),
      ),
    );
    // ob may exit before it reads all of stdin.
    child.stdin.on("error", () => undefined);
    child.stdin.end(options.stdin ?? "");
  });
}

/** What the `ob` at `obPath` is and can do. */
export async function probe(obPath: string): Promise<Ob> {
  const [version, validate, schema, describe, module] = await Promise.all([
    run(obPath, ["--version"], { timeout: PROBE_TIMEOUT }),
    run(obPath, ["validate", "plan", "--help"], { timeout: PROBE_TIMEOUT }),
    run(obPath, ["schema", "--help"], { timeout: PROBE_TIMEOUT }),
    run(obPath, ["describe", "plan", "--help"], { timeout: PROBE_TIMEOUT }),
    run(obPath, ["validate", "module", "--help"], { timeout: PROBE_TIMEOUT }),
  ]);
  if (version.code !== 0) {
    throw new Error(version.stderr.trim() || `${obPath} --version failed`);
  }
  const found = /version\s+(\S+)/.exec(version.stdout);
  return {
    path: obPath,
    version: found ? found[1] : version.stdout.trim(),
    json: validate.code === 0 && validate.stdout.includes("--stdin-filename"),
    schema: schema.code === 0,
    symbols: describe.code === 0 && describe.stdout.includes("--symbols"),
    module: module.code === 0 && module.stdout.includes("--stdin-filename"),
    moduleSchema: schema.code === 0 && schema.stdout.includes("--module"),
  };
}

/**
 * The findings of `ob` for `text`, checked as if saved at `file`: relative
 * files resolve against its folder, and `file` need not exist. `kind` says
 * what the text is: a plan, or the `omnibenchmark.yaml` of a module, whose
 * scripts `ob` then looks for beside `file`.
 */
export async function validate(
  obPath: string,
  text: string,
  file: string,
  signal?: AbortSignal,
  kind: Kind = "plan",
): Promise<Finding[]> {
  const args = ["validate", kind, "--format", "json", "--stdin-filename", file];
  // ob resolves relative files against `file` itself. The folder is only
  // where it runs, and a folder that is gone would fail the start of ob.
  const folder = path.dirname(file);
  const result = await run(obPath, args, {
    stdin: text,
    cwd: fs.existsSync(folder) ? folder : undefined,
    signal,
  });
  // 0: no error. 1: errors, which the output lists. Else: ob itself failed.
  if (result.code !== 0 && result.code !== 1) {
    throw new Error(result.stderr.trim() || `ob exited with ${result.code}`);
  }
  return parseReport(result.stdout);
}

/**
 * The JSON schema of the plan, or of a module's `omnibenchmark.yaml`, as the
 * `ob` at `obPath` reads them.
 */
export async function schema(obPath: string, kind: Kind = "plan"): Promise<string> {
  const args = kind === "module" ? ["schema", "--module"] : ["schema"];
  const result = await run(obPath, args, { timeout: PROBE_TIMEOUT });
  if (result.code !== 0) {
    throw new Error(result.stderr.trim() || `ob schema exited with ${result.code}`);
  }
  JSON.parse(result.stdout);
  return result.stdout;
}

/** `ob` ran and could not read the plan: it is not YAML just now. */
export class NotReadable extends Error {}

/**
 * The ids that `text` declares and names, read as if saved at `file`. `ob`
 * lists them for a plan that does not validate, but not for one that is not
 * YAML: then this throws `NotReadable`.
 */
export async function symbols(
  obPath: string,
  text: string,
  file: string,
  signal?: AbortSignal,
): Promise<PlanSymbols> {
  const args = ["describe", "plan", "--symbols", "--json", "--stdin-filename", file];
  const folder = path.dirname(file);
  const result = await run(obPath, args, {
    stdin: text,
    cwd: fs.existsSync(folder) ? folder : undefined,
    signal,
  });
  const message = result.stderr.trim() || `ob exited with ${result.code}`;
  if (result.code === 1) {
    throw new NotReadable(message);
  }
  if (result.code !== 0) {
    throw new Error(message);
  }
  return parseSymbols(result.stdout);
}

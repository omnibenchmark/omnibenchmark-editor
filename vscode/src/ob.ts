/** Find the `ob` executable and run it. Nothing here knows about the editor. */

import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { Finding, parseReport } from "./findings";

/** The first release with `ob validate plan --format json`. */
export const MINIMUM_VERSION = "0.8.1";

export interface Ob {
  path: string;
  version: string;
  /** `ob validate plan --format json` is there. */
  json: boolean;
  /** `ob schema` is there. */
  schema: boolean;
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
 * The places an `ob` may be, best first: the setting, then the environments
 * of each workspace folder, then `PATH`.
 */
export function candidates(
  configured: string,
  folders: string[],
  envPath: string = process.env.PATH ?? "",
): string[] {
  if (configured.trim() !== "") {
    return [configured.trim()];
  }
  const found: string[] = [];
  for (const folder of folders) {
    const envs = path.join(folder, ".pixi", "envs");
    let names: string[] = [];
    try {
      names = fs.readdirSync(envs).sort();
    } catch {
      // No pixi environments in this folder.
    }
    // `default` is the environment `pixi run` uses.
    names.sort((a, b) => Number(b === "default") - Number(a === "default"));
    for (const name of names) {
      found.push(path.join(envs, name, "bin", "ob"));
    }
    found.push(path.join(folder, ".venv", "bin", "ob"));
  }
  for (const dir of envPath.split(path.delimiter)) {
    if (dir !== "") {
      found.push(path.join(dir, "ob"));
    }
  }
  return found;
}

/** The first candidate that is an executable file. */
export function findOb(
  configured: string,
  folders: string[],
  envPath?: string,
): string | undefined {
  return candidates(configured, folders, envPath).find(isExecutable);
}

/** Run `ob` with `args`, giving it `stdin` if any. */
export function run(
  obPath: string,
  args: string[],
  options: { stdin?: string; cwd?: string; signal?: AbortSignal } = {},
): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(obPath, args, {
      cwd: options.cwd,
      signal: options.signal,
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk) => (stdout += chunk));
    child.stderr.setEncoding("utf8").on("data", (chunk) => (stderr += chunk));
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, stdout, stderr }));
    // ob may exit before it reads all of stdin.
    child.stdin.on("error", () => undefined);
    child.stdin.end(options.stdin ?? "");
  });
}

/** What the `ob` at `obPath` is and can do. */
export async function probe(obPath: string): Promise<Ob> {
  const [version, validate, schema] = await Promise.all([
    run(obPath, ["--version"]),
    run(obPath, ["validate", "plan", "--help"]),
    run(obPath, ["schema", "--help"]),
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
  };
}

/**
 * The findings of `ob` for `text`, checked as if saved at `file`: relative
 * files resolve against its folder, and `file` need not exist.
 */
export async function validate(
  obPath: string,
  text: string,
  file: string,
  signal?: AbortSignal,
): Promise<Finding[]> {
  const args = ["validate", "plan", "--format", "json", "--stdin-filename", file];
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

/** The JSON schema of the plan, as the `ob` at `obPath` reads plans. */
export async function schema(obPath: string): Promise<string> {
  const result = await run(obPath, ["schema"]);
  if (result.code !== 0) {
    throw new Error(result.stderr.trim() || `ob schema exited with ${result.code}`);
  }
  JSON.parse(result.stdout);
  return result.stdout;
}

/** Start VS Code with the extension and run `suite.ts` inside it. */

import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import {
  downloadAndUnzipVSCode,
  resolveCliArgsFromVSCodeExecutablePath,
  runTests,
} from "@vscode/test-electron";

import { findOb } from "../../src/ob";

// A plan with three things for ob to find. 😀 is one column for ob and two
// for the editor: line 12 has it before `hots`.
const PLAN = [
  "id: t",
  "version: 1.0",
  "benchmarker: me",
  "api_version: 0.8.0",
  "software_backend: host",
  "software_environments:",
  "  host: {description: h}",
  "stages:",
  "  - id: data",
  "    inptus: [x]",
  "    modules:",
  '      - {id: d, name: "😀", software_environment: hots, repository: {url: https://example.org/r, commit: abc}}',
  "    outputs:",
  '      - {id: counts, path: "{module.id}.json"}',
  "",
].join("\n");

// A plan whose ids name each other. Line 11 has 😀 before `host`.
const IDS = [
  "id: t",
  'version: "1.0"',
  "benchmarker: me",
  "api_version: 0.8.0",
  "software_backend: host",
  "software_environments:",
  "  host: {description: the host}",
  "stages:",
  "  - id: data",
  "    modules:",
  '      - {id: d, name: "😀", software_environment: host, repository: {url: https://example.org/r, commit: abc}}',
  "    outputs:",
  '      - {id: counts, path: "{module.id}.json"}',
  "  - id: methods",
  "    inputs: [counts]",
  "    modules:",
  "      - {id: m, repository: {url: https://example.org/m, commit: abc}}",
  "    outputs:",
  "      - {id: result, path: result.json}",
  "",
].join("\n");

// out/test/integration -> the extension's folder
const root = path.resolve(__dirname, "..", "..", "..");

/**
 * The tests run a real `ob`: the one `OB` names, else the one on `PATH`.
 * It needs `ob schema`.
 */
function realOb(): string {
  const found = findOb(process.env.OB ?? "");
  if (found === undefined) {
    throw new Error(
      "The tests need ob: put it on PATH, or set OB to its path. " +
        (process.env.OB ? `OB=${process.env.OB} is not an executable.` : ""),
    );
  }
  return found;
}

/** A workspace with the plans and modules of the tests, and these settings. */
function workspace(settings: Record<string, unknown> = {}): string {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "ob-vscode-"));
  fs.mkdirSync(path.join(folder, ".vscode"));
  fs.writeFileSync(
    path.join(folder, ".vscode", "settings.json"),
    JSON.stringify({ "omnibenchmark.obPath": realOb(), ...settings }),
  );
  fs.writeFileSync(path.join(folder, "benchmark.yaml"), PLAN);
  fs.writeFileSync(path.join(folder, "found-by-content.yaml"), PLAN);
  fs.writeFileSync(path.join(folder, "ids.yaml"), IDS);
  fs.writeFileSync(path.join(folder, "other.yaml"), "a: 1\n");
  // Two modules: one names a script it does not have, one misspells its key.
  for (const [name, config] of [
    ["module", "entrypoints:\n  default: run.py\n  pca: gone.py\n"],
    ["typo", "entrypoint:\n  default: run.py\n"],
  ]) {
    fs.mkdirSync(path.join(folder, name));
    fs.writeFileSync(path.join(folder, name, "run.py"), "");
    fs.writeFileSync(path.join(folder, name, "omnibenchmark.yaml"), config);
  }
  // Named like the configuration of a module: a plan, and one to check as one.
  for (const [name, text] of [
    ["plan-by-content", PLAN],
    ["plan-on-request", "entrypoints:\n  default: gone.py\n"],
  ]) {
    fs.mkdirSync(path.join(folder, name));
    fs.writeFileSync(path.join(folder, name, "omnibenchmark.yaml"), text);
  }
  return folder;
}

/**
 * A short folder for the data of the editor. It opens a socket there, and on
 * macOS the path of a socket may have 103 characters at most: the default
 * folder, inside the checkout, is too deep on a CI runner.
 */
function userData(): string {
  const base = process.platform === "win32" ? os.tmpdir() : "/tmp";
  return `--user-data-dir=${fs.mkdtempSync(path.join(base, "ob-vsc-"))}`;
}

async function main(): Promise<void> {
  const vscodeExecutablePath = await downloadAndUnzipVSCode();
  const common = {
    vscodeExecutablePath,
    extensionDevelopmentPath: root,
    extensionTestsPath: path.join(__dirname, "suite.js"),
  };

  // The extension depends on the YAML extension: without it, it does not
  // start. Installing it needs the network.
  const [cli, ...args] = resolveCliArgsFromVSCodeExecutablePath(vscodeExecutablePath);
  const installed = spawnSync(
    cli,
    [...args, "--install-extension", "redhat.vscode-yaml", "--force"],
    { stdio: "inherit" },
  );
  if (installed.status !== 0) {
    throw new Error("could not install redhat.vscode-yaml");
  }

  // The schema of ob off: every finding of ob shows.
  await runTests({
    ...common,
    launchArgs: [
      workspace({ "omnibenchmark.schema.enable": false }),
      userData(),
      "--disable-workspace-trust",
    ],
  });

  // The schema of ob on: the YAML extension takes it.
  await runTests({
    ...common,
    extensionTestsEnv: { OB_TEST_WITH_YAML: "1" },
    launchArgs: [workspace(), userData(), "--disable-workspace-trust"],
  });
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

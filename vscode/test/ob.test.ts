import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";

import * as ob from "../src/ob";
import { Lines } from "../src/positions";

function tmp(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "ob-test-"));
}

function executable(file: string, content = "#!/bin/sh\n"): string {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content, { mode: 0o755 });
  return file;
}

test("the setting wins over PATH", () => {
  const onPath = tmp();
  executable(path.join(onPath, "ob"));
  assert.deepEqual(ob.candidates(" /opt/ob ", onPath), ["/opt/ob"]);
  assert.equal(ob.findOb("/nowhere/ob", onPath), undefined);
});

test("without the setting, ob is the first one on PATH", () => {
  const empty = tmp();
  const first = tmp();
  const second = tmp();
  const found = executable(path.join(first, "ob"));
  executable(path.join(second, "ob"));
  const envPath = [empty, "", first, second].join(path.delimiter);
  assert.equal(ob.findOb("", envPath), found);
  assert.equal(ob.findOb("", empty), undefined);
  assert.equal(ob.findOb("", ""), undefined);
});

test("an environment of the workspace is not searched", () => {
  const folder = tmp();
  executable(path.join(folder, ".venv", "bin", "ob"));
  executable(path.join(folder, ".pixi", "envs", "default", "bin", "ob"));
  const before = process.cwd();
  process.chdir(folder);
  try {
    assert.equal(ob.findOb("", tmp()), undefined);
  } finally {
    process.chdir(before);
  }
});

test("a file that cannot be run, or a folder, is not ob", () => {
  const asFolder = tmp();
  fs.mkdirSync(path.join(asFolder, "ob"));
  const notExecutable = tmp();
  fs.writeFileSync(path.join(notExecutable, "ob"), "", { mode: 0o644 });
  const envPath = [asFolder, notExecutable].join(path.delimiter);
  assert.equal(ob.findOb("", envPath), undefined);
});

test("probe reads the version and what ob can do", async () => {
  const old = executable(
    path.join(tmp(), "ob"),
    '#!/bin/sh\ncase "$1" in\n' +
      '  --version) echo "OmniBenchmark CLI, version 0.7.0";;\n' +
      '  validate) echo "Usage: ob validate plan [OPTIONS] BENCHMARK";;\n' +
      "  *) echo \"Error: No such command '$1'.\" >&2; exit 2;;\nesac\n",
  );
  assert.deepEqual(await ob.probe(old), {
    path: old,
    version: "0.7.0",
    json: false,
    schema: false,
    symbols: false,
    module: false,
    moduleSchema: false,
  });
  const broken = executable(path.join(tmp(), "ob"), "#!/bin/sh\necho no >&2; exit 3\n");
  await assert.rejects(ob.probe(broken), /no/);
});

test("validate fails when ob does, and passes its message on", async () => {
  const failing = executable(
    path.join(tmp(), "ob"),
    "#!/bin/sh\necho 'Error: No such option: --format' >&2; exit 2\n",
  );
  await assert.rejects(
    ob.validate(failing, "id: t\n", "/p/plan.yaml"),
    /No such option/,
  );
});

// The rest runs a real `ob` with `ob schema`: the one `OB` names, else the
// one on `PATH`.
const real = ob.findOb(process.env.OB ?? "");

test("there is an ob to test with", () => {
  assert.ok(real, "put ob on PATH, or set OB to its path");
});

test("a real ob: findings land on the text they are about", async () => {
  const tool = await ob.probe(real!);
  assert.ok(tool.json, "ob validate plan --format json");
  const text = [
    "id: t",
    'version: "1.0"',
    "benchmarker: me  # 😀",
    "api_version: 0.8.0",
    "software_backend: host",
    "software_environments:",
    "  host: {description: h}",
    "stages:",
    "  - id: data",
    "    inptus: [x]",
    "    modules:",
    "      - id: d",
    '        name: "😀"',
    "        software_environment: hots",
    "        repository: {url: https://example.org/r, commit: abc}",
    "    outputs:",
    '      - {id: counts, path: "{module.id}.json"}',
    "",
  ].join("\n");
  const file = path.join(tmp(), "plan.yaml");
  const findings = await ob.validate(tool.path, text, file);
  const lines = new Lines(text);
  const at = (code: string) => {
    const finding = findings.find((found) => found.code === code);
    if (finding === undefined) {
      throw new Error(`no ${code} finding`);
    }
    assert.equal(finding.file, file);
    const fix = lines.offsets(finding.fix!.range);
    return [text.slice(fix.start, fix.end), finding.fix!.text];
  };
  assert.deepEqual(at("unknown-key"), ["inptus", "inputs"]);
  assert.deepEqual(at("unknown-environment"), ["hots", "host"]);
});

test("a real ob: a plan that is not YAML has a finding, not a failure", async () => {
  const findings = await ob.validate(real!, "id: [\n", path.join(tmp(), "plan.yaml"));
  assert.equal(findings[0].code, "yaml-syntax");
  assert.equal(findings[0].range!.end_line, null);
});

test("a real ob: the schema is JSON", async () => {
  const tool = await ob.probe(real!);
  assert.ok(tool.schema, "ob schema");
  const document = JSON.parse(await ob.schema(tool.path));
  assert.equal(document.title, "OmniBenchmark plan");
});

test("a real ob: a module's omnibenchmark.yaml is checked beside its scripts", async (t) => {
  const tool = await ob.probe(real!);
  if (!tool.module || !tool.moduleSchema) {
    t.skip("this ob has no 'ob validate module --stdin-filename'");
    return;
  }
  const folder = tmp();
  fs.writeFileSync(path.join(folder, "run.py"), "");
  const file = path.join(folder, "omnibenchmark.yaml");
  const check = (text: string) =>
    ob.validate(tool.path, text, file, undefined, "module");

  assert.deepEqual(await check("entrypoints:\n  default: run.py\n"), []);

  // The buffer alone: nothing about the citation or license of the folder.
  const [missing] = await check("entrypoints:\n  default: gone.py\n");
  assert.equal(missing.code, "missing-file");
  assert.equal(missing.file, file);
  assert.equal(missing.range!.line, 2);

  const text = "entrypoint:\n  default: run.py\n";
  const [typo] = await check(text);
  assert.equal(typo.severity, "error");
  const fix = new Lines(text).offsets(typo.fix!.range);
  assert.deepEqual(
    [text.slice(fix.start, fix.end), typo.fix!.text],
    ["entrypoint", "entrypoints"],
  );

  const document = JSON.parse(await ob.schema(tool.path, "module"));
  assert.equal(document.title, "OmniBenchmark module");
  assert.deepEqual(document.required, ["entrypoints"]);
});

test("an ob that hangs is stopped, also behind a script that starts it", async () => {
  // The script does not `exec`: the sleep is a process of its own.
  const wrapper = executable(
    path.join(tmp(), "ob"),
    "#!/bin/sh\nsleep 30\necho done\n",
  );
  const started = Date.now();
  await assert.rejects(
    ob.run(wrapper, ["schema"], { timeout: 300 }),
    /ran longer than 0.3 s/,
  );
  assert.ok(Date.now() - started < 5000, "the run ended with the timeout");

  const abort = new AbortController();
  const running = ob.run(wrapper, ["schema"], { signal: abort.signal });
  setTimeout(() => abort.abort(), 100);
  await assert.rejects(running, /aborted/);
  assert.ok(Date.now() - started < 10000, "the run ended with the abort");
});

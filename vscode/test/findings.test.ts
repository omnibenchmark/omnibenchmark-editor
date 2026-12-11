import assert from "node:assert/strict";
import { test } from "node:test";

import {
  Finding,
  isModuleConfig,
  looksLikePlan,
  looksLikeSomethingElse,
  SCHEMA_DUPLICATES,
  parseReport,
  withDistinctFixes,
} from "../src/findings";

function finding(overrides: Partial<Finding> = {}): Finding {
  return {
    severity: "error",
    code: "unknown-key",
    message: "Unknown key 'inptus'",
    path: "stages[0].inptus",
    file: "/p/plan.yaml",
    range: { line: 3, column: 5, end_line: 3, end_column: 16 },
    suggestion: "inputs",
    fix: { range: { line: 3, column: 5, end_line: 3, end_column: 11 }, text: "inputs" },
    ...overrides,
  };
}

test("reads the diagnostics of a report", () => {
  const report = JSON.stringify({ version: 1, diagnostics: [finding()] });
  assert.deepEqual(parseReport(report), [finding()]);
  assert.deepEqual(parseReport('{"version": 1, "diagnostics": []}'), []);
});

test("refuses what is not a report it knows", () => {
  assert.throws(() => parseReport("Usage: ob validate plan"), /did not print JSON/);
  assert.throws(() => parseReport("[]"), /version undefined/);
  assert.throws(() => parseReport('{"version": 2, "diagnostics": []}'), /version 2/);
  assert.throws(() => parseReport('{"version": 1}'), /no list/);
});

test("the same fix twice is kept once", () => {
  const other = finding({
    fix: { range: { line: 9, column: 5, end_line: 9, end_column: 11 }, text: "inputs" },
  });
  const kept = withDistinctFixes([
    finding(),
    finding({ path: "stages[1].inptus" }),
    finding({ fix: null }),
    other,
  ]);
  assert.deepEqual(kept, [finding(), other]);
});

test("a file with top-level keys and none of a plan's is something else", () => {
  const workflow = "name: Benchmark\non:\n  push:\njobs:\n  run:\n    steps: []\n";
  assert.ok(looksLikeSomethingElse(workflow));
  assert.ok(looksLikeSomethingElse("results:\r\n  - stages: 3\r\n"));
  assert.ok(looksLikeSomethingElse('"runs": 3\n'));
  // A plan that is being started is not.
  assert.ok(!looksLikeSomethingElse(""));
  assert.ok(!looksLikeSomethingElse("# my benchmark\n\n"));
  assert.ok(!looksLikeSomethingElse("id: t\n"));
  assert.ok(!looksLikeSomethingElse("name: x\nstages:\n  - id: a\n"));
  assert.ok(!looksLikeSomethingElse("'stages' : []\n"));
  // Not keys: a list, an indented key, a URL.
  assert.ok(!looksLikeSomethingElse("- a: 1\n  b: 2\n"));
  assert.ok(!looksLikeSomethingElse("see http://example.org\n"));
});

test("what only ob can know is not left to the schema", () => {
  // ob reads YAML 1.1, the YAML extension 1.2: these differ between them.
  assert.ok(!SCHEMA_DUPLICATES.has("yaml-syntax"));
  assert.ok(!SCHEMA_DUPLICATES.has("invalid-type"));
  assert.ok(SCHEMA_DUPLICATES.has("unknown-key"));
});

test("a plan has stages and a software backend at the top level", () => {
  assert.ok(looksLikePlan("id: t\nsoftware_backend: host\nstages:\n  - id: a\n"));
  assert.ok(looksLikePlan("stages : []\r\nsoftware_backend\t: conda\r\n"));
  assert.ok(!looksLikePlan("stages:\n  - id: a\n"));
  assert.ok(!looksLikePlan("pipeline:\n  stages: []\n  software_backend: host\n"));
  assert.ok(!looksLikePlan(""));
});

test("a module's configuration goes by its name", () => {
  assert.ok(isModuleConfig("/repo/module/omnibenchmark.yaml"));
  assert.ok(isModuleConfig("omnibenchmark.yaml"));
  assert.ok(!isModuleConfig("/repo/omnibenchmark.yml"));
  assert.ok(!isModuleConfig("/repo/my-omnibenchmark.yaml"));
  assert.ok(!isModuleConfig("/repo/omnibenchmark.yaml/benchmark.yaml"));
});

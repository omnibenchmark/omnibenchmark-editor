import assert from "node:assert/strict";
import * as path from "node:path";
import { test } from "node:test";

import * as ob from "../src/ob";
import { Lines } from "../src/positions";
import { expectedAt, parseSymbols, wordAt } from "../src/symbols";

/** The kind expected at the `|` in `marked`. */
function expected(marked: string): string | undefined {
  const offset = marked.indexOf("|");
  assert.notEqual(offset, -1, "the text marks no cursor");
  return expectedAt(marked.slice(0, offset) + marked.slice(offset + 1), offset);
}

test("a value names the kind its key asks for", () => {
  assert.equal(expected("  - id: m\n    software_environment: |"), "environment");
  assert.equal(expected("  - id: m\n    software_environment: ho|st\n"), "environment");
  assert.equal(expected("validators: {env: |}"), "environment");
  assert.equal(expected("validators:\n  env: |"), "environment");
  assert.equal(expected("stages:\n  - id: s\n    over: |"), "capture");
  assert.equal(expected("    gather: {from: [a], group_by: |}"), "stage");
  assert.equal(expected("    gather:\n      group_by: |"), "stage");
});

test("the items of a list name it too, in flow and in block style", () => {
  assert.equal(expected("    inputs: [|"), "output");
  assert.equal(expected("    inputs: [counts, |"), "output");
  assert.equal(expected("    inputs: [counts, me|ta]"), "output");
  assert.equal(expected("    inputs: [counts, {entries: [|"), "output");
  assert.equal(expected("    inputs:\n      - |"), "output");
  assert.equal(expected("    inputs:\n    - counts\n    - |"), "output");
  assert.equal(expected("    inputs:\n      - entries:\n          - |"), "output");
  assert.equal(expected("    gather: {from: [|"), "output");
  assert.equal(expected("    gather:\n      from:\n        - |"), "output");
  assert.equal(expected("      - {id: m, exclude: [|"), "module");
  assert.equal(expected("      - id: m\n        exclude:\n          - |"), "module");
});

test("under requires and the provides of a module, a key is a label", () => {
  assert.equal(expected("    modules:\n      - {id: m, requires: {|"), "label");
  assert.equal(
    expected("    modules:\n      - {id: m, requires: {kind: a, |"),
    "label",
  );
  assert.equal(expected("    modules:\n      - {id: m, requires: {kind: |"), undefined);
  assert.equal(
    expected("    modules:\n      - id: m\n        requires:\n          |"),
    "label",
  );
  assert.equal(
    expected("    modules:\n      - id: m\n        provides:\n          ki|"),
    "label",
  );
  // A stage lists the labels it provides: those are new names.
  assert.equal(expected("  - id: s\n    provides: [|"), undefined);
});

test("elsewhere no id is expected", () => {
  assert.equal(expected("id: |"), undefined);
  assert.equal(expected("stages:\n  - id: |"), undefined);
  assert.equal(expected("    outputs:\n      - {id: |"), undefined);
  assert.equal(expected("    inputs: [counts] # and |"), undefined);
  assert.equal(expected("# inputs: |"), undefined);
  assert.equal(expected("    from: |"), undefined);
  assert.equal(expected("    env: |"), undefined);
  assert.equal(
    expected("      - id: m\n        parameters:\n          - over: |"),
    undefined,
  );
  assert.equal(expected("      - {id: m, parameters: [{exclude: |"), undefined);
  // The next key, not an item of the list above.
  assert.equal(expected("    inputs:\n      - counts\n    |"), undefined);
});

test("the word at an offset is the id around it", () => {
  const text = "inputs: [r-env, data.counts]";
  const at = (offset: number) => {
    const { start, end } = wordAt(text, offset);
    return text.slice(start, end);
  };
  assert.equal(at(11), "r-env");
  assert.equal(at(9), "r-env");
  assert.equal(at(14), "r-env");
  assert.equal(at(20), "data.counts");
  assert.equal(at(8), "");
});

test("what ob prints must be the version this reads", () => {
  assert.throws(() => parseSymbols("nope"), /JSON/);
  assert.throws(() => parseSymbols('{"version": 1}'), /lists/);
  assert.throws(
    () => parseSymbols('{"version": 2, "symbols": [], "references": []}'),
    /version 2/,
  );
  assert.deepEqual(parseSymbols('{"version": 1, "symbols": [], "references": []}'), {
    symbols: [],
    references: [],
  });
});

const PLAN = `id: t
software_environments:
  "r-env": {description: "\u{1F600} R"}
stages:
  - id: data
    modules:
      - id: d
        software_environment: r-env
    outputs:
      - {id: counts, path: counts.json}
  - id: methods
    inputs: [counts, nope]
`;

test("ob lists the ids of a plan and where they are", async (t) => {
  const obPath = ob.findOb(process.env.OB ?? "");
  assert.ok(obPath, "no ob: set OB or put one on PATH");
  if (!(await ob.probe(obPath)).symbols) {
    t.skip("this ob has no 'describe plan --symbols'");
    return;
  }
  const file = path.join(__dirname, "not-saved.yaml");
  const { symbols, references } = await ob.symbols(obPath, PLAN, file);
  const lines = new Lines(PLAN);
  const textOf = (entry: (typeof references)[number]) => {
    const { start, end } = lines.offsets(entry.range);
    return PLAN.slice(start, end);
  };
  for (const entry of [...symbols, ...references]) {
    assert.equal(textOf(entry), entry.id);
  }
  assert.deepEqual(
    symbols.map((s) => `${s.kind} ${s.id} ${s.container ?? "-"}`),
    [
      "environment r-env -",
      "stage data -",
      "module d data",
      "output counts data",
      "stage methods -",
    ],
  );
  assert.equal(symbols[0].detail, "\u{1F600} R");
  assert.deepEqual(
    references.map((r) => `${r.kind} ${r.id}`),
    ["environment r-env", "output counts", "output nope"],
  );
  // A plan that is not YAML has no list.
  await assert.rejects(ob.symbols(obPath, "stages: [", file), /Failed to read/);
});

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

/** A plan up to the fields of its first module, then `rest`. */
const inModule = (rest: string) =>
  `stages:\n  - id: s\n    modules:\n      - id: m\n${rest}`;
/** A plan up to the fields of its first stage, then `rest`. */
const inStage = (rest: string) => `stages:\n  - id: s\n${rest}`;

test("a value names the kind its key asks for", () => {
  assert.equal(expected(inModule("        software_environment: |")), "environment");
  assert.equal(
    expected(inModule("        software_environment: ho|st\n")),
    "environment",
  );
  assert.equal(expected("validators: {env: |}"), "environment");
  assert.equal(expected('validators: {env: "ho|'), "environment");
  assert.equal(expected("validators:\n  env: |"), "environment");
  assert.equal(expected(inStage("    over: |")), "capture");
  assert.equal(expected(inStage("    gather: {from: [a], group_by: |}")), "stage");
  assert.equal(expected(inStage("    gather:\n      group_by: |")), "stage");
  assert.equal(
    expected(inStage("    gather:\n      - from: [a]\n        group_by: |")),
    "stage",
  );
});

test("the items of a list name it too, in flow and in block style", () => {
  assert.equal(expected(inStage("    inputs: [|")), "output");
  assert.equal(expected(inStage("    inputs: [counts, |")), "output");
  assert.equal(expected(inStage("    inputs: [counts, me|ta]")), "output");
  assert.equal(expected(inStage('    inputs: ["a]", |')), "output");
  assert.equal(expected(inStage("    inputs: [counts, {entries: [|")), "output");
  assert.equal(expected(inStage("    inputs: [{entries: [a]}, |")), "output");
  assert.equal(expected(inStage("    inputs:\n      - |")), "output");
  assert.equal(expected(inStage("    inputs:\n    - counts\n    - |")), "output");
  assert.equal(
    expected(inStage("    inputs:\n      - entries:\n          - |")),
    "output",
  );
  assert.equal(expected(inStage("    gather: {from: [|")), "output");
  assert.equal(expected(inStage("    gather: [{from: [|")), "output");
  assert.equal(expected(inStage("    gather:\n      from:\n        - |")), "output");
  assert.equal(expected(inModule("        exclude:\n          - |")), "module");
  assert.equal(
    expected(inStage("    modules:\n      - {id: m, exclude: [|")),
    "module",
  );
  assert.equal(expected("metric_collectors:\n  - id: c\n    inputs: [|"), "output");
});

test("a collection inside another is read by its own key", () => {
  assert.equal(
    expected(inStage("    modules: [{id: m, software_environment: |")),
    "environment",
  );
  assert.equal(expected(inStage("    modules: [{id: m, exclude: [|")), "module");
  assert.equal(expected(inStage("    modules: [{id: m, requires: {|")), "label");
  assert.equal(expected("stages: [{id: s, inputs: [|"), "output");
  assert.equal(expected("stages: [{id: s, over: |"), "capture");
  assert.equal(expected(inStage("    inputs: [{x: [|")), undefined);
  assert.equal(expected(inStage("    inputs: [{foo: |")), undefined);
  assert.equal(expected(inStage("    inputs: [a, foo: |")), undefined);
  // A flow collection that runs over lines.
  assert.equal(expected(inStage("    inputs: [\n      a, |")), "output");
  assert.equal(expected(inStage("    inputs: [a,\n       b|")), "output");
  assert.equal(expected(inStage("    inputs: &i [|")), "output");
  assert.equal(expected(inStage('    "inputs": [|')), "output");
  assert.equal(
    expected(
      inStage(
        "    modules:\n      - {id: m,\n         parameters: {a: 1,\n         over: |",
      ),
    ),
    undefined,
  );
});

test("under requires and the provides of a module, a key is a label", () => {
  assert.equal(
    expected(inStage("    modules:\n      - {id: m, requires: {|")),
    "label",
  );
  assert.equal(
    expected(inStage("    modules:\n      - {id: m, requires: {kind: a, |")),
    "label",
  );
  assert.equal(
    expected(inStage("    modules:\n      - {id: m, requires: {kind: |")),
    undefined,
  );
  assert.equal(expected(inModule("        requires:\n          |")), "label");
  assert.equal(expected(inModule("        provides:\n          ki|")), "label");
  assert.equal(
    expected(inModule("        requires:\n          k: v\n        |")),
    undefined,
  );
  // A stage lists the labels it provides: those are new names.
  assert.equal(expected(inStage("    provides: [|")), undefined);
});

test("elsewhere no id is expected", () => {
  assert.equal(expected("id: |"), undefined);
  assert.equal(expected("stages:\n  - id: |"), undefined);
  assert.equal(expected(inStage("    outputs:\n      - {id: |")), undefined);
  assert.equal(expected(inStage("    inputs: [counts] # and |")), undefined);
  assert.equal(expected(inStage("    # inputs: |")), undefined);
  // The next key, not an item of the list above; an item needs its dash.
  assert.equal(expected(inStage("    inputs:\n      - counts\n    |")), undefined);
  assert.equal(expected(inStage("    inputs:\n      |")), undefined);
  assert.equal(expected(inStage("    inputs:\n      - counts\n      |")), undefined);
  // A value that is finished.
  assert.equal(expected(inModule("        software_environment: host |")), undefined);
  assert.equal(expected(inStage("    over: a b|")), undefined);
  assert.equal(expected(inStage("    inputs: [a] |")), undefined);
  assert.equal(expected('validators: {env: "host" |'), undefined);
});

test("a key counts only where the plan has it", () => {
  assert.equal(expected("    from: |"), undefined);
  assert.equal(expected("    env: |"), undefined);
  assert.equal(expected("over: |"), undefined);
  assert.equal(expected("software_environments:\n  over:\n    |"), undefined);
  assert.equal(expected("software_environments:\n  requires:\n    |"), undefined);
  assert.equal(
    expected(inStage("    outputs:\n      - {id: o, path: p, over: |")),
    undefined,
  );
  assert.equal(
    expected(inModule("        parameters:\n          - over: |")),
    undefined,
  );
  assert.equal(expected(inModule("        parameters: [{exclude: [|")), undefined);
  assert.equal(
    expected(inModule("        repository: {software_environment: |")),
    undefined,
  );
});

test("what is quoted, commented or in a block scalar is not read as the plan", () => {
  assert.equal(
    expected(inStage('    modules:\n      - {id: m, name: "a, exclude: [|')),
    undefined,
  );
  assert.equal(
    expected(inModule('        description: "see, software_environment: |"')),
    undefined,
  );
  assert.equal(expected(inStage("    description: 'x, over: |'")), undefined);
  assert.equal(
    expected(
      inStage('    modules:\n      - {id: m, name: "a #1", software_environment: |'),
    ),
    "environment",
  );
  assert.equal(expected(inStage("    description: >\n      the inputs: |")), undefined);
  assert.equal(
    expected(inStage("    description: >-\n      it's [so\n    over: |")),
    "capture",
  );
  assert.equal(expected(inStage("    name: it's\n    over: |")), "capture");
  assert.equal(expected(inStage("    name: a[1\n    over: |")), "capture");
});

test("what is left open above ends where the plan goes on", () => {
  const at = (marked: string) => {
    const offset = marked.indexOf("¦");
    return expectedAt(marked.replace("¦", ""), offset);
  };
  // A blank line in a block scalar, also right after its header.
  const scalar = (rest: string) =>
    `id: b\ndescription: |\n\n  First paragraph.\n\n  Second.\n${inStage(rest)}`;
  assert.equal(at(scalar("    inputs: [¦")), "output");
  assert.equal(at(scalar("    inputs: [¦").replace(/\n/g, "\r\n")), "output");
  assert.equal(at("id: b\ndescription: >\n\n  Fi¦rst.\n"), undefined);
  // A block scalar of an item ends at the next key of that item.
  assert.equal(
    at("stages:\n  - description: |\n      x\n    id: s\n    inputs: [¦"),
    "output",
  );
  assert.equal(
    at(
      inStage(
        "    modules:\n      - description: >\n          x\n        software_environment: ¦",
      ),
    ),
    "environment",
  );
  // A bracket that is not closed yet.
  assert.equal(at(inStage("    inputs: [a, b\n    over: ¦")), "capture");
  assert.equal(
    at(
      inStage(
        "    inputs: [a\n    modules:\n      - id: m\n        software_environment: ¦",
      ),
    ),
    "environment",
  );
  assert.equal(
    at(
      `software_environments:\n  py: {conda: a\n${inModule("        software_environment: ¦")}`,
    ),
    "environment",
  );
  assert.equal(at(inStage("    inputs: [a\n  - id: t\n    inputs: [¦")), "output");
  assert.equal(at(`a: [\n---\n${inStage("    over: ¦")}`), "capture");
  assert.equal(at(inStage("    name: [draft\n    over: ¦")), "capture");
  assert.equal(at(inStage("    path: {dataset/x.txt\n    over: ¦")), "capture");
  // A quote that is not closed yet.
  assert.equal(at(inStage('    name: "abc\n    inputs: [¦')), "output");
  assert.equal(at(inStage("    name: 'abc\n  - id: t\n    inputs: [¦")), "output");
  // One that is closed, on a later line, still is one scalar.
  assert.equal(at(inStage('    name: "abc\n      over: ¦"\n')), undefined);
  // After an anchor or a tag, and under a key in quotes.
  assert.equal(at(inStage("    over: &a ¦")), "capture");
  assert.equal(at(inStage("    over: !!str ¦")), "capture");
  assert.equal(at(inStage("    inputs:\n      - &a ¦")), "output");
  assert.equal(
    at(
      'stages:\n  - id: s\n    "modules":\n      - id: m\n        software_environment: ¦',
    ),
    "environment",
  );
  // The start of a line is that line, not the end of the one above.
  assert.equal(at(inStage("    inputs:\n¦")), undefined);
});

test("lines may end in CRLF or CR", () => {
  const crlf = (text: string) => text.replace(/\n/g, "\r\n");
  assert.equal(
    expected(crlf(inModule("        software_environment: |\n"))),
    "environment",
  );
  assert.equal(
    expected(crlf(inModule("        software_environment: host\n        |\n"))),
    undefined,
  );
  assert.equal(
    expected(crlf(inStage("    inputs:\n      - counts\n    |\n"))),
    undefined,
  );
  assert.equal(expected(crlf(inStage("    inputs:\n      - |\n"))), "output");
  assert.equal(
    expected(crlf(inModule("        requires:\n          k: v\n        |\n"))),
    undefined,
  );
  assert.equal(
    expected(inStage("    inputs:\n      - |").replace(/\n/g, "\r")),
    "output",
  );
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

test("the word around an offset may have any letter that ob takes in an id", () => {
  const text = 'env: données\ninputs: [😀out, "zähler"]\nrequires: {größe: s}\n';
  const at = (inside: string, by: number) => {
    const { start, end } = wordAt(text, text.indexOf(inside) + by);
    return text.slice(start, end);
  };
  // Before, in and after the letter that is not ASCII.
  assert.equal(at("données", 0), "données");
  assert.equal(at("données", 4), "données");
  assert.equal(at("données", 5), "données");
  assert.equal(at("données", 7), "données");
  assert.equal(at("😀out", 4), "😀out");
  assert.equal(at("zähler", 2), "zähler");
  assert.equal(at("größe", 5), "größe");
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
  await assert.rejects(
    ob.symbols(obPath, "stages: [", file),
    (error) => error instanceof ob.NotReadable && /Failed to read/.test(error.message),
  );
});

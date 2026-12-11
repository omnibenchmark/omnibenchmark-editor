/** Runs inside VS Code: the extension with a real `ob`. */

import assert from "node:assert/strict";
import * as path from "node:path";

import * as vscode from "vscode";

import * as ob from "../../src/ob";

function file(name: string): vscode.Uri {
  return vscode.Uri.file(
    path.join(vscode.workspace.workspaceFolders![0].uri.fsPath, name),
  );
}

function ours(uri: vscode.Uri): vscode.Diagnostic[] {
  return vscode.languages.getDiagnostics(uri).filter((d) => d.source === "ob");
}

async function until<T>(
  what: string,
  read: () => T | undefined | Promise<T | undefined>,
): Promise<T> {
  for (let tries = 0; tries < 100; tries++) {
    const value = await read();
    if (value !== undefined) {
      return value;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`timed out waiting for ${what}`);
}

async function open(name: string): Promise<vscode.TextDocument> {
  const document = await vscode.workspace.openTextDocument(file(name));
  await vscode.window.showTextDocument(document);
  return document;
}

async function diagnosticsOf(document: vscode.TextDocument) {
  return until(`diagnostics of ${document.fileName}`, () => {
    const found = ours(document.uri);
    return found.length > 0 ? found : undefined;
  });
}

const ALL = ["deprecated", "unknown-environment", "unknown-key"];

function codes(found: vscode.Diagnostic[]): string[] {
  return found.map((d) => String(d.code)).sort();
}

/** The name `omnibenchmark.yaml` does not keep a plan from being one. */
async function checksAPlanNamedLikeTheConfigurationOfAModule(): Promise<void> {
  const plan = await open(path.join("plan-by-content", "omnibenchmark.yaml"));
  assert.deepEqual(codes(await diagnosticsOf(plan)), ALL);

  const asked = await open(path.join("plan-on-request", "omnibenchmark.yaml"));
  await vscode.commands.executeCommand("omnibenchmark.validate");
  const found = await until("the findings of a plan", () => {
    const diagnostics = ours(asked.uri);
    return diagnostics.some((d) => d.code === "missing-field")
      ? diagnostics
      : undefined;
  });
  // As a module it has one finding, the script that is not there.
  assert.ok(!codes(found).includes("missing-file"), codes(found).join());
}

async function showsFindingsWhereTheyAre(): Promise<void> {
  const document = await open("benchmark.yaml");
  const found = await diagnosticsOf(document);
  const text = (code: string) => {
    const diagnostic = found.find((d) => d.code === code);
    assert.ok(diagnostic, `${code} in ${codes(found)}`);
    return document.getText(diagnostic.range);
  };
  // Without the YAML extension there is no schema, so every finding shows.
  assert.deepEqual(codes(found), ALL);
  // After the emoji: ob counts it as one column, the editor as two.
  assert.equal(text("unknown-environment"), "hots");
  assert.equal(text("unknown-key"), "inptus: [x]");
  assert.equal(text("deprecated"), "version: 1.0");
  const deprecated = found.find((d) => d.code === "deprecated")!;
  assert.equal(deprecated.severity, vscode.DiagnosticSeverity.Warning);
  assert.deepEqual(deprecated.tags, [vscode.DiagnosticTag.Deprecated]);
}

async function offersTheFixOfOb(): Promise<void> {
  const document = await open("benchmark.yaml");
  const found = await diagnosticsOf(document);
  const key = found.find((d) => d.code === "unknown-key")!;
  const actions = await vscode.commands.executeCommand<vscode.CodeAction[]>(
    "vscode.executeCodeActionProvider",
    document.uri,
    key.range,
    vscode.CodeActionKind.QuickFix.value,
  );
  const fix = actions.find((action) => action.title === "Change to 'inputs'");
  assert.ok(fix?.edit, `fix in ${actions.map((action) => action.title)}`);
  assert.ok(await vscode.workspace.applyEdit(fix.edit));
  // The key alone is replaced: its value stays.
  assert.equal(document.lineAt(9).text, "    inputs: [x]");
  await vscode.commands.executeCommand("workbench.action.files.revert");
}

async function findsPlansByContentAndLeavesOtherYamlAlone(): Promise<void> {
  const plan = await open("found-by-content.yaml");
  assert.deepEqual(codes(await diagnosticsOf(plan)), ALL);
  const other = await open("other.yaml");
  await new Promise((resolve) => setTimeout(resolve, 1500));
  assert.deepEqual(ours(other.uri), []);
}

async function checksAnyFileOnRequest(): Promise<void> {
  const other = await open("other.yaml");
  await vscode.commands.executeCommand("omnibenchmark.validate");
  // `a: 1` is no plan, and ob says what it lacks.
  assert.ok(codes(await diagnosticsOf(other)).includes("missing-field"));
}

async function hidesTheCodesOfTheSetting(): Promise<void> {
  const document = await open("benchmark.yaml");
  await diagnosticsOf(document);
  const config = vscode.workspace.getConfiguration("omnibenchmark");
  await config.update("validate.ignore", ["deprecated", "unknown-key"]);
  await until("the ignored codes to go", () =>
    ours(document.uri).length === 1 ? true : undefined,
  );
  assert.equal(ours(document.uri)[0].code, "unknown-environment");
  await config.update("validate.ignore", undefined);
}

async function saysWhenObIsNotThere(): Promise<void> {
  const document = await open("benchmark.yaml");
  await diagnosticsOf(document);
  const config = vscode.workspace.getConfiguration("omnibenchmark");
  const before = config.get<string>("obPath");
  await config.update("obPath", "/nowhere/ob");
  await vscode.commands.executeCommand("omnibenchmark.reload");
  // No ob: what the one before found is not shown as if it still held.
  assert.deepEqual(ours(document.uri), []);
  await vscode.commands.executeCommand("omnibenchmark.validate");
  assert.deepEqual(ours(document.uri), []);
  await config.update("obPath", before);
  await vscode.commands.executeCommand("omnibenchmark.reload");
  assert.deepEqual(codes(await diagnosticsOf(document)), ALL);
}

/** Whether the ob of the workspace lists the ids of a plan. */
/** Whether the `ob` in use checks a module's `omnibenchmark.yaml`. */
async function checksModules(): Promise<boolean> {
  const obPath = vscode.workspace
    .getConfiguration("omnibenchmark")
    .get<string>("obPath");
  const tool = await ob.probe(obPath!);
  return tool.module && tool.moduleSchema;
}

async function checksTheConfigurationOfAModule(): Promise<void> {
  const document = await open(path.join("module", "omnibenchmark.yaml"));
  const found = await diagnosticsOf(document);
  // The file alone: nothing about the citation or license of its folder.
  assert.deepEqual(codes(found), ["missing-file"]);
  assert.equal(document.getText(found[0].range), "gone.py");
  assert.equal(found[0].severity, vscode.DiagnosticSeverity.Error);

  // Without the YAML extension, ob's finding for the misspelled key shows.
  const typo = await open(path.join("typo", "omnibenchmark.yaml"));
  const [key] = await diagnosticsOf(typo);
  assert.equal(key.code, "missing-field");
  const actions = await vscode.commands.executeCommand<vscode.CodeAction[]>(
    "vscode.executeCodeActionProvider",
    typo.uri,
    key.range,
    vscode.CodeActionKind.QuickFix.value,
  );
  const fix = actions.find((action) => action.title === "Change to 'entrypoints'");
  assert.ok(fix?.edit, `fix in ${actions.map((action) => action.title)}`);
  assert.ok(await vscode.workspace.applyEdit(fix.edit));
  assert.equal(typo.lineAt(0).text, "entrypoints:");
  await until("no finding once the key is right", () =>
    ours(typo.uri).length === 0 ? true : undefined,
  );
  await vscode.commands.executeCommand("workbench.action.files.revert");
}

async function givesAModuleItsOwnSchema(): Promise<void> {
  const typo = await open(path.join("typo", "omnibenchmark.yaml"));
  // Only the schema of a module asks for `entrypoints`; a plan's would ask
  // for `id`, `stages` and more.
  const found = await until("a diagnostic of the module's schema", () => {
    const diagnostics = vscode.languages
      .getDiagnostics(typo.uri)
      .filter((d) => d.source !== "ob");
    return diagnostics.length > 0 ? diagnostics : undefined;
  });
  assert.equal(found.length, 1, found.map((d) => d.message).join("; "));
  assert.match(found[0].message, /entrypoints/);
  // The missing key is the schema's to report, but only ob knows the fix.
  await vscode.commands.executeCommand("omnibenchmark.reload");
  await until("ob's finding to leave it to the schema", () =>
    ours(typo.uri).length === 0 ? true : undefined,
  );
  const actions = await until("the fix of ob", async () => {
    const offered = await vscode.commands.executeCommand<vscode.CodeAction[]>(
      "vscode.executeCodeActionProvider",
      typo.uri,
      new vscode.Range(0, 2, 0, 2),
      vscode.CodeActionKind.QuickFix.value,
    );
    return offered.some((action) => action.title === "Change to 'entrypoints'")
      ? offered
      : undefined;
  });
  assert.ok(actions.length > 0);
}

async function listsIds(): Promise<boolean> {
  const obPath = vscode.workspace
    .getConfiguration("omnibenchmark")
    .get<string>("obPath");
  return (await ob.probe(obPath!)).symbols;
}

/** The position of the last `word` on `line`, a character into it. */
function inside(
  document: vscode.TextDocument,
  line: number,
  word: string,
): vscode.Position {
  const column = document.lineAt(line).text.lastIndexOf(word);
  assert.notEqual(column, -1, `${word} on line ${line + 1}`);
  return new vscode.Position(line, column + 1);
}

function places(document: vscode.TextDocument, found: vscode.Location[]): string[] {
  return found
    .map((l) => `${l.range.start.line + 1}: ${document.getText(l.range)}`)
    .sort();
}

async function goesToWhereAnIdIsDeclared(): Promise<void> {
  const document = await open("ids.yaml");
  const definition = (line: number, word: string) =>
    vscode.commands.executeCommand<vscode.Location[]>(
      "vscode.executeDefinitionProvider",
      document.uri,
      inside(document, line, word),
    );
  assert.deepEqual(places(document, await definition(14, "counts")), ["13: counts"]);
  // After the emoji: ob counts it as one column, the editor as two.
  assert.deepEqual(places(document, await definition(10, "host")), ["7: host"]);
  // A key of the plan is no id, nor is a word that only reads like one.
  assert.deepEqual(await definition(14, "inputs"), []);
  assert.deepEqual(await definition(4, "host"), []);
}

async function saysWhatAnIdIsAndWhereItIsNamed(): Promise<void> {
  const document = await open("ids.yaml");
  const hovers = await vscode.commands.executeCommand<vscode.Hover[]>(
    "vscode.executeHoverProvider",
    document.uri,
    inside(document, 10, "host"),
  );
  const text = hovers
    .flatMap((hover) => hover.contents)
    .map((content) => (typeof content === "string" ? content : content.value))
    .join("\n");
  assert.match(text, /\*\*environment\*\* `host`, line 7/);
  assert.match(text, /the(&nbsp;| )host/);
  const references = await vscode.commands.executeCommand<vscode.Location[]>(
    "vscode.executeReferenceProvider",
    document.uri,
    inside(document, 12, "counts"),
  );
  assert.ok(
    places(document, references).includes("15: counts"),
    `the input in ${places(document, references)}`,
  );
}

async function completesIdsWhileThePlanIsNotYaml(): Promise<void> {
  const document = await open("ids.yaml");
  // The list of the text as it is, before the line is broken.
  await vscode.commands.executeCommand(
    "vscode.executeDefinitionProvider",
    document.uri,
    inside(document, 14, "counts"),
  );
  const line = document.lineAt(14);
  const edit = new vscode.WorkspaceEdit();
  edit.replace(document.uri, line.range, "    inputs: [");
  assert.ok(await vscode.workspace.applyEdit(edit));
  const completion = await vscode.commands.executeCommand<vscode.CompletionList>(
    "vscode.executeCompletionItemProvider",
    document.uri,
    document.lineAt(14).range.end,
  );
  const outputs = completion.items
    .filter((item) => item.detail?.startsWith("output of stage"))
    .sort((a, b) => a.sortText!.localeCompare(b.sortText!))
    .map((item) => `${String(item.label)}: ${item.detail}`);
  // What is declared above the cursor comes first.
  assert.deepEqual(outputs, [
    "counts: output of stage data",
    "result: output of stage methods",
  ]);
  // Where an environment goes, no output is offered.
  const elsewhere = await vscode.commands.executeCommand<vscode.CompletionList>(
    "vscode.executeCompletionItemProvider",
    document.uri,
    inside(document, 10, "host"),
  );
  const offered = elsewhere.items.filter((item) => item.detail !== undefined);
  assert.deepEqual(
    offered.filter((item) => item.detail === "environment").map((item) => item.label),
    ["host"],
  );
  assert.deepEqual(
    offered.filter((item) => item.detail?.startsWith("output")),
    [],
  );
  await vscode.commands.executeCommand("workbench.action.files.revert");
}

async function completesAnIdThatWasJustDeclared(): Promise<void> {
  const document = await open("ids.yaml");
  const edit = new vscode.WorkspaceEdit();
  edit.insert(
    document.uri,
    new vscode.Position(13, 0),
    "      - {id: fresh, path: f.json}\n",
  );
  edit.replace(document.uri, document.lineAt(14).range, "    inputs: [counts, ]");
  assert.ok(await vscode.workspace.applyEdit(edit));
  const cursor = new vscode.Position(15, "    inputs: [counts, ".length);
  // No request primes the list: the change alone makes the extension ask ob.
  const labels = await until("the new output among the completions", async () => {
    const completion = await vscode.commands.executeCommand<vscode.CompletionList>(
      "vscode.executeCompletionItemProvider",
      document.uri,
      cursor,
    );
    const outputs = completion.items
      .filter((item) => item.detail?.startsWith("output of stage"))
      .map((item) => String(item.label));
    return outputs.includes("fresh") ? outputs : undefined;
  });
  assert.deepEqual(labels.sort(), ["counts", "fresh", "result"]);
  await vscode.commands.executeCommand("workbench.action.files.revert");
}

/** Line 10 of the plan, where the unknown key `inptus` is. */
const KEY_LINE = 9;

/** What the YAML extension reports there: it has it from the schema of ob. */
function ofTheSchema(uri: vscode.Uri): vscode.Diagnostic[] {
  return vscode.languages
    .getDiagnostics(uri)
    .filter((d) => d.source !== "ob" && d.range.start.line === KEY_LINE);
}

async function givesTheSchemaOfObToTheYamlExtension(): Promise<void> {
  const document = await open("benchmark.yaml");
  // Only the schema of a plan knows that `inptus` is no key of a stage.
  const found = await until("a diagnostic of the schema", () => {
    const diagnostics = ofTheSchema(document.uri);
    return diagnostics.length > 0 ? diagnostics : undefined;
  });
  assert.match(found[0].message, /inptus/);
  // No schema for a file that is not a plan.
  const other = await open("other.yaml");
  await new Promise((resolve) => setTimeout(resolve, 2000));
  assert.deepEqual(vscode.languages.getDiagnostics(other.uri), []);
}

async function leavesToTheSchemaWhatItReportsAndKeepsTheFix(): Promise<void> {
  const document = await open("benchmark.yaml");
  // The check that ran before the schema was there may still be shown.
  await vscode.commands.executeCommand("omnibenchmark.validate");
  const found = await until("ob's diagnostics without the schema's", () => {
    const diagnostics = ours(document.uri);
    return diagnostics.length === 2 ? diagnostics : undefined;
  });
  assert.deepEqual(codes(found), ["deprecated", "unknown-environment"]);
  // The unknown key is the schema's to report, but only ob knows the fix.
  const actions = await vscode.commands.executeCommand<vscode.CodeAction[]>(
    "vscode.executeCodeActionProvider",
    document.uri,
    new vscode.Range(KEY_LINE, 5, KEY_LINE, 5),
    vscode.CodeActionKind.QuickFix.value,
  );
  assert.ok(
    actions.some((action) => action.title === "Change to 'inputs'"),
    `fix in ${actions.map((action) => action.title)}`,
  );
}

export async function run(): Promise<void> {
  const tests = process.env.OB_TEST_WITH_YAML
    ? [
        givesTheSchemaOfObToTheYamlExtension,
        leavesToTheSchemaWhatItReportsAndKeepsTheFix,
      ]
    : [
        showsFindingsWhereTheyAre,
        offersTheFixOfOb,
        findsPlansByContentAndLeavesOtherYamlAlone,
        checksAnyFileOnRequest,
        checksAPlanNamedLikeTheConfigurationOfAModule,
        hidesTheCodesOfTheSetting,
        saysWhenObIsNotThere,
      ];
  for (const test of tests) {
    await test();
    console.log(`ok - ${test.name}`);
  }
  // An ob before `validate module --stdin-filename` leaves the file alone.
  const modules = await checksModules();
  const ofModules = process.env.OB_TEST_WITH_YAML
    ? [givesAModuleItsOwnSchema]
    : [checksTheConfigurationOfAModule];
  for (const test of ofModules) {
    if (modules) {
      await test();
    }
    console.log(`${modules ? "ok" : "skipped"} - ${test.name}`);
  }
  if (process.env.OB_TEST_WITH_YAML) {
    return;
  }
  const ids = [
    goesToWhereAnIdIsDeclared,
    saysWhatAnIdIsAndWhereItIsNamed,
    completesIdsWhileThePlanIsNotYaml,
    completesAnIdThatWasJustDeclared,
  ];
  // An ob before `describe plan --symbols` has no ids to give.
  const lists = await listsIds();
  for (const test of ids) {
    if (lists) {
      await test();
    }
    console.log(`${lists ? "ok" : "skipped"} - ${test.name}`);
  }
}

/** Runs inside VS Code: the extension against a stand-in for `ob`. */

import assert from "node:assert/strict";
import * as path from "node:path";

import * as vscode from "vscode";

function file(name: string): vscode.Uri {
  return vscode.Uri.file(
    path.join(vscode.workspace.workspaceFolders![0].uri.fsPath, name),
  );
}

function ours(uri: vscode.Uri): vscode.Diagnostic[] {
  return vscode.languages.getDiagnostics(uri).filter((d) => d.source === "ob");
}

async function until<T>(what: string, read: () => T | undefined): Promise<T> {
  for (let tries = 0; tries < 100; tries++) {
    const value = read();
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

async function showsFindingsWhereTheyAre(): Promise<void> {
  const document = await open("benchmark.yaml");
  const found = await diagnosticsOf(document);
  const text = (code: string) => {
    const diagnostic = found.find((d) => d.code === code);
    assert.ok(diagnostic, `${code} in ${found.map((d) => d.code)}`);
    return document.getText(diagnostic.range);
  };
  // Without the YAML extension there is no schema, so every finding shows.
  assert.equal(found.length, 3);
  // After the emoji: ob counts it as one column, the editor as two.
  assert.equal(text("unknown-environment"), "hots");
  assert.equal(text("unknown-key"), "inptus: [x]");
  // No end: to the end of the line.
  assert.equal(text("deprecated"), "1.0");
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
  assert.equal(document.lineAt(4).text, "  - inputs: [x]");
  await vscode.commands.executeCommand("workbench.action.files.revert");
}

async function findsPlansByContentAndLeavesOtherYamlAlone(): Promise<void> {
  const plan = await open("found-by-content.yaml");
  assert.equal((await diagnosticsOf(plan)).length, 3);
  const other = await open("other.yaml");
  await new Promise((resolve) => setTimeout(resolve, 1500));
  assert.deepEqual(ours(other.uri), []);
}

async function checksAnyFileOnRequest(): Promise<void> {
  const other = await open("other.yaml");
  await vscode.commands.executeCommand("omnibenchmark.validate");
  assert.equal((await diagnosticsOf(other)).length, 3);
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
  // No ob: nothing new is reported, and the editor keeps working.
  await vscode.commands.executeCommand("omnibenchmark.validate");
  await config.update("obPath", before);
  await vscode.commands.executeCommand("omnibenchmark.reload");
  assert.equal((await diagnosticsOf(document)).length, 3);
}

/** The diagnostics of the YAML extension, which come from the schema of ob. */
function ofTheSchema(uri: vscode.Uri): vscode.Diagnostic[] {
  return vscode.languages
    .getDiagnostics(uri)
    .filter((d) => d.source !== "ob" && d.range.start.line === 0);
}

async function givesTheSchemaOfObToTheYamlExtension(): Promise<void> {
  const document = await open("benchmark.yaml");
  // The stand-in schema wants `id` to be an integer: only it says so.
  const found = await until("a diagnostic of the schema", () => {
    const diagnostics = ofTheSchema(document.uri);
    return diagnostics.length > 0 ? diagnostics : undefined;
  });
  assert.equal(document.getText(found[0].range), "t");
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
  assert.deepEqual(found.map((d) => d.code).sort(), [
    "deprecated",
    "unknown-environment",
  ]);
  // The unknown key is the schema's to report, but only ob knows the fix.
  const actions = await vscode.commands.executeCommand<vscode.CodeAction[]>(
    "vscode.executeCodeActionProvider",
    document.uri,
    new vscode.Range(4, 5, 4, 5),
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
        hidesTheCodesOfTheSetting,
        saysWhenObIsNotThere,
      ];
  for (const test of tests) {
    await test();
    console.log(`ok - ${test.name}`);
  }
}

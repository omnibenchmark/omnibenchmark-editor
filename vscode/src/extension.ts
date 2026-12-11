/**
 * Check OmniBenchmark plans in the editor, and the `omnibenchmark.yaml` of a
 * module.
 *
 * The extension checks nothing itself. It runs the user's `ob` on the text of
 * the plan and shows what `ob validate plan` reports, with its fixes, it
 * hands the output of `ob schema` to the YAML extension, and it completes and
 * follows the ids that `ob describe plan --symbols` lists. For a module's
 * `omnibenchmark.yaml` it does the same with `ob validate module` and
 * `ob schema --module`.
 */

import * as vscode from "vscode";

import {
  Finding,
  Kind,
  SCHEMA_DUPLICATES,
  isModuleConfig,
  looksLikeSomethingElse,
  looksLikePlan,
  withDistinctFixes,
} from "./findings";
import { PlanIds } from "./ids";
import * as ob from "./ob";
import { Lines } from "./positions";
import { PlanSchema } from "./schema";

const SOURCE = "ob";
/** How long to wait after a change before checking the plan. */
const DEBOUNCE_MS = 300;
/** The key under which a failed check is told once. */
const CHECK_FAILED = "check";

interface Fix {
  range: vscode.Range;
  text: string;
  /** The diagnostic the fix resolves, if the editor shows it. */
  diagnostic?: vscode.Diagnostic;
}

interface Pending {
  timer?: NodeJS.Timeout;
  abort?: AbortController;
}

let log: vscode.LogOutputChannel;
let diagnostics: vscode.DiagnosticCollection;
let status: vscode.LanguageStatusItem;
let schema: PlanSchema;
let ids: PlanIds;
/** The `ob` in use, or undefined if none was found. */
let tool: ob.Ob | undefined;
/** Files the user asked to check, whatever their name and content. */
const forced = new Set<string>();
const fixes = new Map<string, Fix[]>();
const pending = new Map<string, Pending>();
/** Problems with `ob` already shown, so each is shown once. */
const told = new Set<string>();
/** The search for `ob`: it starts with the first plan, not with the editor. */
let loading: Promise<void> | undefined;
/** How many searches for `ob` have started: the last one counts. */
let searches = 0;
/** What `ob schema` printed for each kind of file, if the `ob` in use has it. */
const schemaTexts: { [kind in Kind]?: string } = {};
/** Whether `schemaTexts` is all that the `ob` in use has. */
let schemaLoaded = false;

/** `ob validate plan` takes a plan by a name that ends so. */
const PLAN_NAME = /\.ya?ml$/i;
/** A plan that names its schema itself: the YAML extension uses that one. */
const OWN_SCHEMA =
  /^(#\s*yaml-language-server\s*:.*\$schema\s*[=:]|#\s*\$schema\s*:|["']?\$schema["']?\s*:)/m;

/** What went wrong, for the log and for a message. */
function reason(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function settings(scope?: vscode.Uri): vscode.WorkspaceConfiguration {
  return vscode.workspace.getConfiguration("omnibenchmark", scope);
}

/**
 * What `ob` checks `document` as: a plan, the configuration of a module, or
 * nothing. A module's configuration goes by its name, `omnibenchmark.yaml`,
 * unless the user asked to check that file as a plan, or it reads like one.
 * With `modules.enable` off, the name means nothing.
 */
function kindOf(document: vscode.TextDocument): Kind | undefined {
  if (
    document.languageId !== "yaml" ||
    document.uri.scheme !== "file" ||
    !PLAN_NAME.test(document.uri.fsPath)
  ) {
    return undefined;
  }
  if (forced.has(document.uri.toString())) {
    return "plan";
  }
  const config = settings(document.uri);
  const text = document.getText();
  const byContent =
    config.get<boolean>("plans.detectByContent", true) && looksLikePlan(text);
  // A plan may have that name too: its content says so, as no module's does.
  if (
    isModuleConfig(document.uri.fsPath) &&
    config.get<boolean>("modules.enable", true) &&
    !byContent
  ) {
    return "module";
  }
  const patterns = config.get<string[]>("plans.include", []);
  if (patterns.some((pattern) => vscode.languages.match({ pattern }, document))) {
    // The name says plan, unless the content says something else.
    return looksLikeSomethingElse(text) ? undefined : "plan";
  }
  return byContent ? "plan" : undefined;
}

function isPlan(document: vscode.TextDocument): boolean {
  return kindOf(document) === "plan";
}

/** What the file at `resource` is: the YAML extension asks. */
function kindOfUri(resource: string): Kind | undefined {
  const document = vscode.workspace.textDocuments.find(
    (open) => open.uri.toString() === resource,
  );
  return document === undefined ? undefined : kindOf(document);
}

function tellOnce(key: string, message: string, ...actions: string[]): void {
  log.warn(message);
  if (told.has(key)) {
    return;
  }
  told.add(key);
  void vscode.window.showWarningMessage(message, ...actions).then((action) => {
    if (action === "Open Settings") {
      void vscode.commands.executeCommand(
        "workbench.action.openSettings",
        "omnibenchmark.obPath",
      );
    } else if (action === "Show Log") {
      log.show();
    }
  });
}

/** Find `ob`, see what it can do and load its schema. */
async function loadOb(): Promise<void> {
  // A search that starts later takes over: this one then changes nothing.
  const mine = ++searches;
  tool = undefined;
  ids.clear();
  delete schemaTexts.plan;
  delete schemaTexts.module;
  schemaLoaded = false;
  // What an ob that is gone or replaced once found is not shown any longer.
  diagnostics.clear();
  fixes.clear();
  const configured = settings().get<string>("obPath", "");
  const obPath = ob.findOb(configured);
  if (obPath === undefined) {
    status.text = "ob: not found";
    status.severity = vscode.LanguageStatusSeverity.Warning;
    status.detail = configured ? `none at ${configured}` : "none on PATH";
    schema.changed(false);
    tellOnce(
      "not-found",
      configured
        ? `OmniBenchmark: no ob at '${configured}' (omnibenchmark.obPath).`
        : "OmniBenchmark: ob was not found on PATH. Start the editor from a " +
            "shell that has it, or set omnibenchmark.obPath.",
      "Open Settings",
    );
    return;
  }
  status.busy = true;
  status.text = "ob";
  status.detail = `asking ${obPath}`;
  let found: ob.Ob;
  try {
    found = await ob.probe(obPath);
  } catch (error) {
    if (mine !== searches) {
      return;
    }
    status.busy = false;
    status.text = "ob: failed";
    status.detail = obPath;
    status.severity = vscode.LanguageStatusSeverity.Error;
    schema.changed(false);
    tellOnce(
      "probe",
      `OmniBenchmark: ${obPath} does not run: ${reason(error)}`,
      "Show Log",
    );
    return;
  }
  if (mine !== searches) {
    return;
  }
  tool = found;
  log.info(`Using ob ${tool.version} at ${tool.path}`);
  status.busy = false;
  status.text = `ob ${tool.version}`;
  status.detail = tool.path;
  status.severity = tool.json
    ? vscode.LanguageStatusSeverity.Information
    : vscode.LanguageStatusSeverity.Warning;
  if (!tool.json) {
    tellOnce(
      `old:${tool.path}`,
      `OmniBenchmark: ob ${tool.version} at ${tool.path} cannot report ` +
        `diagnostics as JSON. Upgrade to omnibenchmark ${ob.MINIMUM_VERSION} ` +
        "or later.",
    );
  }
  if (!tool.module) {
    log.info(
      `ob ${tool.version} has no 'ob validate module --stdin-filename': a ` +
        "module's omnibenchmark.yaml is not checked.",
    );
  }
  if (!tool.symbols) {
    log.info(
      `ob ${tool.version} has no 'ob describe plan --symbols': no completion ` +
        "of ids, no go to definition.",
    );
  }
  await loadSchema(mine);
}

/** Whether plans get the schema of `ob`: the setting, and the YAML extension. */
function schemaWanted(): boolean {
  return settings().get<boolean>("schema.enable", true) && PlanSchema.available;
}

/** Ask the `ob` in use for its schemas, for the search `mine`. */
async function loadSchema(mine: number): Promise<void> {
  delete schemaTexts.plan;
  delete schemaTexts.module;
  schemaLoaded = false;
  if (tool === undefined || !schemaWanted()) {
    schema.changed(false);
    return;
  }
  if (!tool.schema) {
    log.info(`ob ${tool.version} has no 'ob schema': no completion or hover.`);
    schema.changed(false);
    return;
  }
  const found = tool;
  const kinds: Kind[] = found.moduleSchema ? ["plan", "module"] : ["plan"];
  const texts = await Promise.all(
    kinds.map(async (kind) => {
      try {
        return await ob.schema(found.path, kind);
      } catch (error) {
        log.error(`ob schema failed for the ${kind}: ${reason(error)}`);
        return undefined;
      }
    }),
  );
  if (mine !== searches) {
    return;
  }
  kinds.forEach((kind, index) => {
    schemaTexts[kind] = texts[index];
  });
  schemaLoaded = true;
  const any = texts.some((text) => text !== undefined);
  schema.changed(any);
  if (any) {
    const taken = await schema.register();
    log.info(
      taken
        ? "The YAML extension has the schema of ob."
        : "The YAML extension did not take the schema.",
    );
  }
}

function severity(finding: Finding): vscode.DiagnosticSeverity {
  return finding.severity === "error"
    ? vscode.DiagnosticSeverity.Error
    : vscode.DiagnosticSeverity.Warning;
}

/** Find `ob` if no search for it has started yet. */
function ready(): Promise<void> {
  return (loading ??= loadOb());
}

/** Look for `ob` again. `again` also tells again what was told before. */
function reload(again = true): Promise<void> {
  if (again) {
    told.clear();
  }
  loading = loadOb();
  return loading;
}

/**
 * Whether the YAML extension checks `document` against the schema of `ob`:
 * not if the plan names another schema, nor if its validation is off.
 */
function schemaChecks(document: vscode.TextDocument, kind: Kind): boolean {
  return (
    schema.active &&
    schemaTexts[kind] !== undefined &&
    vscode.workspace.getConfiguration("yaml", document).get("validate", true) &&
    !OWN_SCHEMA.test(document.getText())
  );
}

/** Show `findings` on `document`, checked as a `kind`, and keep their fixes. */
function show(document: vscode.TextDocument, findings: Finding[], kind: Kind): void {
  const lines = new Lines(document.getText());
  const range = (obRange: Finding["range"]): vscode.Range => {
    const { start, end } = lines.offsets(obRange);
    return new vscode.Range(document.positionAt(start), document.positionAt(end));
  };
  const ignored = new Set(settings(document.uri).get<string[]>("validate.ignore", []));
  const shown = new Map<Finding, vscode.Diagnostic>();
  const kept = findings.filter((finding) => !ignored.has(finding.code));
  const bySchema = schemaChecks(document, kind);

  for (const finding of kept) {
    // The schema reports these too. Their fixes stay, below.
    if (bySchema && SCHEMA_DUPLICATES.has(finding.code)) {
      continue;
    }
    const elsewhere = finding.file !== null && finding.file !== document.uri.fsPath;
    const diagnostic = new vscode.Diagnostic(
      elsewhere ? new vscode.Range(0, 0, 0, 0) : range(finding.range),
      elsewhere ? `${finding.file}: ${finding.message}` : finding.message,
      severity(finding),
    );
    diagnostic.source = SOURCE;
    diagnostic.code = finding.code;
    if (finding.code === "deprecated") {
      diagnostic.tags = [vscode.DiagnosticTag.Deprecated];
    }
    shown.set(finding, diagnostic);
  }

  diagnostics.set(document.uri, [...shown.values()]);
  fixes.set(
    document.uri.toString(),
    withDistinctFixes(kept)
      .filter(
        (finding) => finding.file === null || finding.file === document.uri.fsPath,
      )
      .map((finding) => ({
        range: range(finding.fix!.range),
        text: finding.fix!.text,
        diagnostic: shown.get(finding),
      })),
  );
}

/** Stop checking `uri` and take away what its checks showed. */
function stop(uri: vscode.Uri): void {
  const key = uri.toString();
  const waiting = pending.get(key);
  if (waiting?.timer) {
    clearTimeout(waiting.timer);
  }
  waiting?.abort?.abort();
  pending.delete(key);
  fixes.delete(key);
  diagnostics.delete(uri);
}

/** Forget `uri`: it is closed, or no plan any longer. */
function clear(uri: vscode.Uri): void {
  stop(uri);
  ids.clear(uri);
}

/** Check `document` now, dropping a check of it that is still running. */
async function check(document: vscode.TextDocument): Promise<void> {
  await ready();
  // Closed, or nothing ob checks any longer, while ob was looked for.
  const kind = document.isClosed ? undefined : kindOf(document);
  if (kind === undefined) {
    return;
  }
  const key = document.uri.toString();
  if (tool === undefined || !(kind === "module" ? tool.module : tool.json)) {
    diagnostics.delete(document.uri);
    fixes.delete(key);
    return;
  }
  const waiting = pending.get(key) ?? {};
  pending.set(key, waiting);
  waiting.abort?.abort();
  const abort = new AbortController();
  waiting.abort = abort;
  const version = document.version;
  try {
    const findings = await ob.validate(
      tool.path,
      document.getText(),
      document.uri.fsPath,
      abort.signal,
      kind,
    );
    if (abort.signal.aborted) {
      return;
    }
    told.delete(CHECK_FAILED);
    if (document.version === version) {
      show(document, findings, kind);
    } else if (when(document) !== "onType") {
      // The text changed while ob ran, and no check of the new text follows:
      // what is shown is of a text that is gone.
      diagnostics.delete(document.uri);
      fixes.delete(key);
    }
  } catch (error) {
    if (abort.signal.aborted) {
      return;
    }
    // Findings of an earlier text would look like the result of this check.
    diagnostics.delete(document.uri);
    fixes.delete(key);
    // Once, until a check works again: the text of the failure may differ
    // from one check to the next.
    tellOnce(
      CHECK_FAILED,
      `OmniBenchmark: ob validate ${kind} failed for ${document.uri.fsPath}: ` +
        reason(error),
      "Show Log",
    );
  }
}

function schedule(document: vscode.TextDocument, delay: number): void {
  const key = document.uri.toString();
  const waiting = pending.get(key) ?? {};
  pending.set(key, waiting);
  if (waiting.timer) {
    clearTimeout(waiting.timer);
  }
  waiting.timer = setTimeout(() => void check(document), delay);
}

function when(document: vscode.TextDocument): string {
  return settings(document.uri).get<string>("validate.run", "onType");
}

function checkAllOpen(): void {
  for (const document of vscode.workspace.textDocuments) {
    if (kindOf(document) === undefined) {
      clear(document.uri);
      continue;
    }
    // Also with the checks off: the schema and the ids come from ob too.
    void ready();
    void ids.refresh(document);
    if (when(document) !== "off") {
      schedule(document, 0);
    } else {
      stop(document.uri);
    }
  }
}

const quickFixes: vscode.CodeActionProvider = {
  provideCodeActions(document, range) {
    const actions: vscode.CodeAction[] = [];
    for (const fix of fixes.get(document.uri.toString()) ?? []) {
      if (fix.range.intersection(range) === undefined) {
        continue;
      }
      const action = new vscode.CodeAction(
        fix.text === "" ? "Remove" : `Change to '${fix.text}'`,
        vscode.CodeActionKind.QuickFix,
      );
      action.edit = new vscode.WorkspaceEdit();
      action.edit.replace(document.uri, fix.range, fix.text);
      action.isPreferred = true;
      if (fix.diagnostic) {
        action.diagnostics = [fix.diagnostic];
      }
      actions.push(action);
    }
    return actions;
  },
};

export function activate(context: vscode.ExtensionContext): void {
  log = vscode.window.createOutputChannel("OmniBenchmark", { log: true });
  diagnostics = vscode.languages.createDiagnosticCollection("omnibenchmark");
  status = vscode.languages.createLanguageStatusItem("omnibenchmark.ob", {
    language: "yaml",
  });
  status.name = "OmniBenchmark";
  status.command = { command: "omnibenchmark.showLog", title: "Show Log" };
  schema = new PlanSchema(
    (resource) => {
      const kind = schemaWanted() ? kindOfUri(resource) : undefined;
      // An ob without the schema of that kind: the file keeps the schema it
      // has elsewhere. While ob is being asked, the answer is still to come.
      return kind !== undefined && schemaLoaded && schemaTexts[kind] === undefined
        ? undefined
        : kind;
    },
    async (kind) => {
      await ready();
      return schemaTexts[kind];
    },
  );
  if (schemaWanted()) {
    void schema.register();
  }
  ids = new PlanIds(
    async () => {
      await ready();
      return tool;
    },
    isPlan,
    log,
  );
  const plans: vscode.DocumentSelector = { language: "yaml", scheme: "file" };

  context.subscriptions.push(
    log,
    diagnostics,
    status,
    vscode.languages.registerCodeActionsProvider(plans, quickFixes, {
      providedCodeActionKinds: [vscode.CodeActionKind.QuickFix],
    }),
    vscode.languages.registerCompletionItemProvider(plans, ids, " ", "[", ","),
    vscode.languages.registerDefinitionProvider(plans, ids),
    vscode.languages.registerHoverProvider(plans, ids),
    vscode.languages.registerReferenceProvider(plans, ids),
    vscode.workspace.onDidOpenTextDocument((document) => {
      if (kindOf(document) === undefined) {
        return;
      }
      void ready();
      void ids.refresh(document);
      if (when(document) !== "off") {
        schedule(document, 0);
      }
    }),
    vscode.workspace.onDidChangeTextDocument(({ document, contentChanges }) => {
      if (contentChanges.length === 0) {
        return;
      }
      // A fix is for the text ob read, not for the text after this change.
      fixes.delete(document.uri.toString());
      if (kindOf(document) === undefined) {
        clear(document.uri);
        return;
      }
      ids.changed(document);
      if (when(document) === "onType") {
        schedule(document, DEBOUNCE_MS);
      }
    }),
    vscode.workspace.onDidSaveTextDocument((document) => {
      if (kindOf(document) !== undefined && when(document) !== "off") {
        schedule(document, 0);
      }
    }),
    vscode.workspace.onDidCloseTextDocument((document) => {
      forced.delete(document.uri.toString());
      clear(document.uri);
    }),
    vscode.workspace.onDidChangeConfiguration(async (event) => {
      if (!event.affectsConfiguration("omnibenchmark")) {
        return;
      }
      if (loading !== undefined) {
        if (event.affectsConfiguration("omnibenchmark.obPath")) {
          // Not told again: the setting may change with every key typed.
          await reload(false);
        } else if (event.affectsConfiguration("omnibenchmark.schema")) {
          await loadSchema(searches);
        }
      }
      checkAllOpen();
    }),
    vscode.commands.registerCommand("omnibenchmark.validate", async () => {
      const document = vscode.window.activeTextEditor?.document;
      if (document === undefined) {
        return;
      }
      if (document.uri.scheme !== "file" || !PLAN_NAME.test(document.uri.fsPath)) {
        void vscode.window.showWarningMessage(
          "OmniBenchmark: ob checks a plan in a file named .yaml or .yml. " +
            "Save this one under such a name first.",
        );
        return;
      }
      if (document.languageId !== "yaml") {
        void vscode.window.showWarningMessage(
          "OmniBenchmark: set the language of this file to YAML to check it as a plan.",
        );
        return;
      }
      const was = kindOf(document);
      forced.add(document.uri.toString());
      if (was === "module") {
        // What it had as a module is not for a plan.
        stop(document.uri);
      }
      // A search that found no ob may find one now.
      const before = loading;
      await ready();
      if (tool === undefined && before !== undefined && before === loading) {
        await reload();
      }
      await check(document);
    }),
    vscode.commands.registerCommand("omnibenchmark.reload", async () => {
      await reload();
      checkAllOpen();
    }),
    vscode.commands.registerCommand("omnibenchmark.showLog", () => log.show()),
  );

  status.text = "ob";
  status.detail = "looked for when a plan or an omnibenchmark.yaml is opened";
  // Any YAML file starts the extension: only a plan, or the configuration of
  // a module, makes it look for ob.
  checkAllOpen();
}

export function deactivate(): void {
  for (const waiting of pending.values()) {
    if (waiting.timer) {
      clearTimeout(waiting.timer);
    }
    waiting.abort?.abort();
  }
  pending.clear();
  ids.clear();
  loading = undefined;
}

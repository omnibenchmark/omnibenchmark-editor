/**
 * The ids of a plan in the editor: complete them, go to where one is
 * declared, show what it is, find where it is named.
 *
 * `ob describe plan --symbols` says which ids a plan has and where. It reads
 * only YAML, so while a line is half typed the last list it gave is used: its
 * ids are still good for completion, and its places are used only where the
 * text there still is the id.
 */

import * as vscode from "vscode";

import * as ob from "./ob";
import { Lines } from "./positions";
import {
  Kind,
  PlanSymbol,
  PlanSymbols,
  Reference,
  expectedAt,
  wordAt,
} from "./symbols";

/** What `ob` listed for one version of a document. */
interface Listed {
  version: number;
  lines: Lines;
  ids: PlanSymbols;
}

interface Running {
  version: number;
  abort: AbortController;
  done: Promise<void>;
}

const ICONS: Record<Kind, vscode.CompletionItemKind> = {
  environment: vscode.CompletionItemKind.Module,
  stage: vscode.CompletionItemKind.Class,
  module: vscode.CompletionItemKind.Function,
  output: vscode.CompletionItemKind.File,
  label: vscode.CompletionItemKind.EnumMember,
  capture: vscode.CompletionItemKind.Variable,
};

/** How long after a change the ids are asked for again. */
const DEBOUNCE_MS = 300;
/** How long completion waits for the ids of the text as it is now. */
const COMPLETION_WAIT_MS = 300;

export class PlanIds
  implements
    vscode.CompletionItemProvider,
    vscode.DefinitionProvider,
    vscode.HoverProvider,
    vscode.ReferenceProvider
{
  private readonly listed = new Map<string, Listed>();
  private readonly running = new Map<string, Running>();
  /** The version of a document that `ob` could not read. */
  private readonly unreadable = new Map<string, number>();
  private readonly timers = new Map<string, NodeJS.Timeout>();

  constructor(
    /** The `ob` in use, once it is found. */
    private readonly tool: () => Promise<ob.Ob | undefined>,
    private readonly isPlan: (document: vscode.TextDocument) => boolean,
    private readonly log: vscode.LogOutputChannel,
  ) {}

  /** Forget `uri`, or every document. */
  clear(uri?: vscode.Uri): void {
    const keys = uri
      ? [uri.toString()]
      : [
          ...this.running.keys(),
          ...this.listed.keys(),
          ...this.timers.keys(),
          ...this.unreadable.keys(),
        ];
    for (const key of keys) {
      clearTimeout(this.timers.get(key));
      this.timers.delete(key);
      this.running.get(key)?.abort.abort();
      this.running.delete(key);
      this.listed.delete(key);
      this.unreadable.delete(key);
    }
  }

  /** `document` changed: ask for its ids once the typing pauses. */
  changed(document: vscode.TextDocument): void {
    const key = document.uri.toString();
    clearTimeout(this.timers.get(key));
    this.timers.set(
      key,
      setTimeout(() => {
        this.timers.delete(key);
        void this.refresh(document);
      }, DEBOUNCE_MS),
    );
  }

  /** Ask `ob` for the ids of `document` as it is now. */
  async refresh(document: vscode.TextDocument): Promise<void> {
    if (!this.isPlan(document)) {
      return;
    }
    const tool = await this.tool();
    if (tool === undefined || !tool.symbols || document.isClosed) {
      return;
    }
    const key = document.uri.toString();
    const version = document.version;
    if (
      this.listed.get(key)?.version === version ||
      this.unreadable.get(key) === version
    ) {
      return;
    }
    const current = this.running.get(key);
    if (current?.version === version) {
      return current.done;
    }
    current?.abort.abort();
    const abort = new AbortController();
    const text = document.getText();
    const done = ob
      .symbols(tool.path, text, document.uri.fsPath, abort.signal)
      .then((ids) => {
        if (!abort.signal.aborted) {
          this.listed.set(key, { version, lines: new Lines(text), ids });
        }
      })
      .catch((error: unknown) => {
        if (abort.signal.aborted) {
          return;
        }
        const message = error instanceof Error ? error.message : String(error);
        if (error instanceof ob.NotReadable) {
          // Not YAML just now: the last list stays, and ob is not asked
          // again for this text.
          this.unreadable.set(key, version);
          this.log.debug(`ob describe plan --symbols: ${message}`);
        } else {
          // ob itself failed: it may work the next time.
          this.log.warn(`ob describe plan --symbols failed: ${message}`);
        }
      })
      .finally(() => {
        if (this.running.get(key)?.abort === abort) {
          this.running.delete(key);
        }
      });
    this.running.set(key, { version, abort, done });
    return done;
  }

  /** The list for `document`: of its text now if `ob` can read that. */
  private async current(document: vscode.TextDocument): Promise<Listed | undefined> {
    await this.refresh(document);
    return this.listed.get(document.uri.toString());
  }

  /** Where `entry` is in `document`, if its id still stands there. */
  private range(
    document: vscode.TextDocument,
    listed: Listed,
    entry: Reference,
  ): vscode.Range | undefined {
    const { start, end } = listed.lines.offsets(entry.range);
    const range = new vscode.Range(
      document.positionAt(start),
      document.positionAt(end),
    );
    return document.getText(range) === entry.id ? range : undefined;
  }

  /** The id at `position`, with its kind. */
  private at(
    document: vscode.TextDocument,
    position: vscode.Position,
    listed: Listed,
  ): { kind: Kind; id: string; range: vscode.Range } | undefined {
    for (const entry of [...listed.ids.symbols, ...listed.ids.references]) {
      const range = this.range(document, listed, entry);
      if (range?.contains(position)) {
        return { kind: entry.kind, id: entry.id, range };
      }
    }
    // The list is of this text: what ob did not list is no id.
    if (listed.version === document.version) {
      return undefined;
    }
    // An older list: the word counts where the plan expects an id, and only
    // there. The same word in a description is prose.
    const text = document.getText();
    const offset = document.offsetAt(position);
    const word = wordAt(text, offset);
    const id = text.slice(word.start, word.end);
    const kind = id === "" ? undefined : expectedAt(text, word.start);
    if (kind === undefined || this.declarations(listed, kind, id).length === 0) {
      return undefined;
    }
    const range = new vscode.Range(
      document.positionAt(word.start),
      document.positionAt(word.end),
    );
    return { kind, id, range };
  }

  private declarations(listed: Listed, kind: Kind, id: string): PlanSymbol[] {
    return listed.ids.symbols.filter((s) => s.kind === kind && s.id === id);
  }

  async provideCompletionItems(
    document: vscode.TextDocument,
    position: vscode.Position,
    token: vscode.CancellationToken,
  ): Promise<vscode.CompletionItem[] | undefined> {
    if (!this.isPlan(document)) {
      return undefined;
    }
    const text = document.getText();
    const offset = document.offsetAt(position);
    const kind = expectedAt(text, offset);
    if (kind === undefined) {
      return undefined;
    }
    const key = document.uri.toString();
    if (this.listed.has(key)) {
      // Each change makes the extension ask ob, after a pause. If ob is
      // running, its answer may come soon enough; if not, the last list has
      // to do: a line being typed is seldom YAML. No ob is started here, or
      // one would start with every key.
      const running = this.running.get(key)?.done;
      if (running !== undefined) {
        let timer: NodeJS.Timeout | undefined;
        await Promise.race([
          running,
          new Promise((resolve) => (timer = setTimeout(resolve, COMPLETION_WAIT_MS))),
        ]);
        clearTimeout(timer);
      }
    } else {
      await this.refresh(document);
    }
    if (token.isCancellationRequested) {
      return undefined;
    }
    const listed = this.listed.get(key);
    if (listed === undefined) {
      return undefined;
    }
    const word = wordAt(text, offset);
    const replace = new vscode.Range(
      document.positionAt(word.start),
      document.positionAt(word.end),
    );
    const items = new Map<string, vscode.CompletionItem>();
    for (const symbol of listed.ids.symbols) {
      if (symbol.kind !== kind || items.has(symbol.id)) {
        continue;
      }
      // The id under the cursor is the one being written, not a choice.
      if (this.range(document, listed, symbol)?.contains(position)) {
        continue;
      }
      const item = new vscode.CompletionItem(symbol.id, ICONS[kind]);
      item.range = replace;
      // A label is a key: its value follows.
      // Not inside quotes, where it would land in the key, and not where
      // the colon is there already.
      const quoted = /["']/.test(text[word.start - 1] ?? "");
      const colon = /^[ \t]*:/.test(text.slice(word.end));
      if (kind === "label" && !quoted && !colon) {
        item.insertText = `${symbol.id}: `;
      }
      item.detail = symbol.container ? `${kind} of stage ${symbol.container}` : kind;
      if (symbol.detail) {
        item.documentation = symbol.detail;
      }
      // An input comes from a stage above: list what is declared above first.
      const above = symbol.range.line <= position.line + 1;
      item.sortText = `${above ? "0" : "1"}${String(items.size).padStart(5, "0")}`;
      items.set(symbol.id, item);
    }
    return [...items.values()];
  }

  async provideDefinition(
    document: vscode.TextDocument,
    position: vscode.Position,
  ): Promise<vscode.Location[] | undefined> {
    const listed = await this.current(document);
    const found = listed && this.at(document, position, listed);
    if (!listed || !found) {
      return undefined;
    }
    return this.declarations(listed, found.kind, found.id)
      .map((symbol) => this.range(document, listed, symbol))
      .filter((range) => range !== undefined)
      .map((range) => new vscode.Location(document.uri, range));
  }

  async provideHover(
    document: vscode.TextDocument,
    position: vscode.Position,
  ): Promise<vscode.Hover | undefined> {
    const listed = await this.current(document);
    const found = listed && this.at(document, position, listed);
    if (!listed || !found) {
      return undefined;
    }
    const declared = this.declarations(listed, found.kind, found.id);
    if (declared.length === 0) {
      return undefined;
    }
    const text = new vscode.MarkdownString();
    for (const symbol of declared) {
      const where = symbol.container ? ` of stage \`${symbol.container}\`` : "";
      text.appendMarkdown(`**${symbol.kind}** \`${symbol.id}\`${where}`);
      const line = this.range(document, listed, symbol)?.start.line;
      if (line !== undefined) {
        text.appendMarkdown(`, line ${line + 1}`);
      }
      text.appendMarkdown("\n\n");
      if (symbol.detail) {
        text.appendText(symbol.detail);
        text.appendMarkdown("\n\n");
      }
    }
    return new vscode.Hover(text, found.range);
  }

  async provideReferences(
    document: vscode.TextDocument,
    position: vscode.Position,
    context: vscode.ReferenceContext,
  ): Promise<vscode.Location[] | undefined> {
    const listed = await this.current(document);
    const found = listed && this.at(document, position, listed);
    if (!listed || !found) {
      return undefined;
    }
    const same = (entry: Reference) =>
      entry.kind === found.kind && entry.id === found.id;
    const entries: Reference[] = [
      ...(context.includeDeclaration ? listed.ids.symbols.filter(same) : []),
      ...listed.ids.references.filter(same),
    ];
    return entries
      .map((entry) => this.range(document, listed, entry))
      .filter((range) => range !== undefined)
      .map((range) => new vscode.Location(document.uri, range));
  }
}

/**
 * The ids of a plan: what `ob describe plan --symbols --json` reports, and
 * which kind of id the plan expects at a place in its text.
 *
 * `ob` knows the ids, but it cannot read a plan that is not valid YAML, and a
 * plan rarely is while one types. So where the cursor is, and what goes
 * there, is worked out here from the text alone: by indentation and by the
 * keys before the cursor. That is reading, not checking: nothing here says
 * whether a plan is right.
 */

import { ObRange } from "./positions";

/** The kinds of id that `ob` lists. */
export type Kind = "environment" | "stage" | "module" | "output" | "label" | "capture";

/** A place where the plan names an id. */
export interface Reference {
  kind: Kind;
  id: string;
  path: string;
  range: ObRange;
}

/** A place where the plan declares an id. */
export interface PlanSymbol extends Reference {
  /** The stage of a module, output, label or capture. */
  container: string | null;
  /** A line that says what it is: a description, a path, a URL. */
  detail: string | null;
}

export interface PlanSymbols {
  symbols: PlanSymbol[];
  references: Reference[];
}

/** The version of the JSON this extension reads. */
export const SYMBOLS_VERSION = 1;

/** What `ob describe plan --symbols --json` printed. */
export function parseSymbols(stdout: string): PlanSymbols {
  let report: unknown;
  try {
    report = JSON.parse(stdout);
  } catch {
    throw new Error("ob did not print JSON");
  }
  if (typeof report !== "object" || report === null) {
    throw new Error("ob did not print a JSON object");
  }
  const { version, symbols, references } = report as Record<string, unknown>;
  if (version !== SYMBOLS_VERSION) {
    throw new Error(
      `ob printed version ${String(version)} of its symbols; ` +
        `this extension reads version ${SYMBOLS_VERSION}`,
    );
  }
  if (!Array.isArray(symbols) || !Array.isArray(references)) {
    throw new Error("ob printed no lists of symbols and references");
  }
  return { symbols: symbols as PlanSymbol[], references: references as Reference[] };
}

const KEY = "[A-Za-z_][\\w-]*";
/** The characters of an id, also of the older ones with `-` and `.`. */
const ID_CHARACTER = /[\w.-]/;

/** The id, or the part of one, around `offset`. */
export function wordAt(text: string, offset: number): { start: number; end: number } {
  let start = offset;
  while (start > 0 && ID_CHARACTER.test(text[start - 1])) {
    start--;
  }
  let end = offset;
  while (end < text.length && ID_CHARACTER.test(text[end])) {
    end++;
  }
  return { start, end };
}

/**
 * The keys that the line at `lineStart` is nested in, the nearest first, by
 * the indentation of the lines above it.
 */
function blockAncestors(text: string, lineStart: number, line: string): string[] {
  const indentOf = (s: string) => s.length - s.trimStart().length;
  const keys: string[] = [];
  let threshold = indentOf(line);
  // A list may sit at the indentation of its key: `inputs:\n- a`.
  let orEqual = line.trimStart().startsWith("-");
  const above = text.slice(0, lineStart).split(/\r\n|\r|\n/);
  // The last piece is the line itself, still empty.
  above.pop();
  for (let i = above.length - 1; i >= 0 && (threshold > 0 || orEqual); i--) {
    const candidate = above[i];
    const content = candidate.trimStart();
    if (content === "" || content.startsWith("#")) {
      continue;
    }
    const indent = indentOf(candidate);
    const item = content.startsWith("-");
    const closer = indent < threshold || (orEqual && !item && indent === threshold);
    if (!closer) {
      continue;
    }
    // In `- key: value` the key is as deep as what follows the dash.
    const afterDashes = content.replace(/^(-\s+)+/, "");
    const keyIndent = candidate.length - afterDashes.length;
    const key = new RegExp(`^(${KEY})\\s*:`).exec(afterDashes);
    if (key && (keyIndent < threshold || (!item && indent === threshold))) {
      keys.push(key[1]);
    }
    threshold = indent;
    orEqual = item;
  }
  return keys;
}

/** The kind that the value of `key` names, inside `ancestors`. */
function kindOfValue(key: string, ancestors: string[]): Kind | undefined {
  const parent = ancestors[0];
  switch (key) {
    case "inputs":
      return parent === "stages" || parent === "metric_collectors"
        ? "output"
        : undefined;
    case "entries":
      return parent === "inputs" ? "output" : undefined;
    case "from":
      return parent === "gather" ? "output" : undefined;
    case "group_by":
      return parent === "gather" ? "stage" : undefined;
    case "software_environment":
      return parent === "modules" || parent === "metric_collectors"
        ? "environment"
        : undefined;
    case "env":
      return parent === "validators" && ancestors.length === 1
        ? "environment"
        : undefined;
    case "exclude":
      return parent === "modules" ? "module" : undefined;
    case "over":
      return parent === "stages" ? "capture" : undefined;
    default:
      return undefined;
  }
}

/** The kind that a key of the mapping under `key` names. */
function kindOfKey(key: string | undefined, ancestors: string[]): Kind | undefined {
  // A stage lists the labels it provides; a module maps them to values.
  return (key === "requires" || key === "provides") && ancestors[0] === "modules"
    ? "label"
    : undefined;
}

/** A `[` or `{` that is still open, or the line itself for `open: ""`. */
interface Frame {
  open: "[" | "{" | "";
  /** The key whose value the collection is. */
  opener?: string;
  /** The key of the entry being written, once its `:` is there. */
  key?: string;
  /** What is written of the key, or of the value after it. */
  token: string;
  /** The value is complete: a quoted scalar or a collection that is closed. */
  done: boolean;
}

/** Where the cursor is, as far as the text before it tells. */
interface Place {
  /** The open collections, the line first and the innermost last. */
  stack: Frame[];
  /** The start of the line where the outermost of them opens. */
  lineStart: number;
  /** The line is an item of a block list: `- ...`. */
  dash: boolean;
  /** In a comment or in a block scalar: no place for an id. */
  prose: boolean;
}

const isBreak = (ch: string | undefined) => ch === "\n" || ch === "\r";
const isSpace = (ch: string | undefined) => ch === " " || ch === "\t";

/**
 * Read `text` up to `offset`: which collections are open there, skipping
 * what is quoted, commented or in a block scalar. Not a YAML parser: it
 * reads text that is not YAML yet, and only as far as this needs.
 */
function placeAt(text: string, offset: number): Place {
  let stack: Frame[] = [{ open: "", token: "", done: false }];
  let lineStart = 0;
  let dash = false;
  let quote: string | undefined;
  let comment = false;
  /** The indentation of the key of a block scalar, while inside one. */
  let scalar: number | undefined;
  let inScalar = false;
  let indent = 0;

  for (let i = 0; i < offset; i++) {
    const ch = text[i];
    if (i === 0 || (isBreak(text[i - 1]) && !(text[i - 1] === "\r" && ch === "\n"))) {
      // A new line.
      let end = i;
      while (end < text.length && !isBreak(text[end])) {
        end++;
      }
      const line = text.slice(i, end);
      const lineIndent = line.length - line.trimStart().length;
      comment = false;
      inScalar = false;
      if (scalar !== undefined) {
        if (line.trim() === "" || lineIndent > scalar) {
          inScalar = true;
          i = Math.min(end, offset) - 1;
          continue;
        }
        scalar = undefined;
      }
      if (stack.length === 1 && quote === undefined) {
        stack = [{ open: "", token: "", done: false }];
        lineStart = i;
        dash = false;
        indent = lineIndent;
      }
    }
    const frame = stack[stack.length - 1];
    if (comment) {
      continue;
    }
    if (quote !== undefined) {
      if (quote === '"' && ch === "\\") {
        frame.token += text[i + 1] ?? "";
        i++;
      } else if (ch === quote && quote === "'" && text[i + 1] === "'") {
        frame.token += "'";
        i++;
      } else if (ch === quote) {
        quote = undefined;
        frame.done = true;
      } else {
        frame.token += ch;
      }
      continue;
    }
    const empty = frame.token.trim() === "";
    const next = text[i + 1];
    if (isBreak(ch)) {
      if (stack.length === 1 && /^[|>][+-]?\d*$/.test(frame.token.trim())) {
        scalar = indent;
      }
      frame.token += " ";
    } else if (
      ch === "#" &&
      (i === 0 || isSpace(text[i - 1]) || isBreak(text[i - 1]))
    ) {
      comment = true;
    } else if (
      ch === "-" &&
      stack.length === 1 &&
      empty &&
      frame.key === undefined &&
      (next === undefined || isSpace(next) || isBreak(next))
    ) {
      dash = true;
    } else if ((ch === '"' || ch === "'") && empty) {
      quote = ch;
      frame.token = "";
    } else if (
      (ch === "[" || ch === "{") &&
      (empty || /^[&!]\S*$/.test(frame.token.trim()))
    ) {
      stack.push({ open: ch, opener: frame.key, token: "", done: false });
    } else if ((ch === "]" || ch === "}") && stack.length > 1) {
      stack.pop();
      stack[stack.length - 1].done = true;
    } else if (ch === "," && stack.length > 1) {
      frame.key = undefined;
      frame.token = "";
      frame.done = false;
    } else if (
      ch === ":" &&
      (next === undefined ||
        isSpace(next) ||
        isBreak(next) ||
        (stack.length > 1 && (frame.done || ",[]{}".includes(next))))
    ) {
      frame.key = frame.token.trim();
      frame.token = "";
      frame.done = false;
    } else {
      frame.token += ch;
    }
  }
  return { stack, lineStart, dash, prose: comment || inScalar };
}

/**
 * The kind of id the plan expects at `offset`, or undefined if none: after
 * `inputs:` an output, after `software_environment:` an environment.
 */
export function expectedAt(text: string, offset: number): Kind | undefined {
  const { stack, lineStart, dash, prose } = placeAt(text, offset);
  if (prose) {
    return undefined;
  }
  const frame = stack[stack.length - 1];
  // A value that is complete, or one with a space in it, is no id to finish.
  if (frame.done || /\s/.test(frame.token.trimStart())) {
    return undefined;
  }
  let lineEnd = lineStart;
  while (lineEnd < text.length && !isBreak(text[lineEnd])) {
    lineEnd++;
  }
  const line = text.slice(lineStart, Math.max(lineEnd, lineStart));
  // The keys around the cursor, the nearest first: of the collections open
  // on the line, then of the lines above it.
  const ancestors = [
    ...stack
      .slice(1)
      .reverse()
      .map((open) => open.opener)
      .filter((key) => key !== undefined),
    ...blockAncestors(text, lineStart, line),
  ];
  // The free keys of a parameter are not the keys of the plan.
  if (ancestors.includes("parameters")) {
    return undefined;
  }
  if (frame.open === "[") {
    // An item of the list, unless it is a `key: value` of its own.
    return frame.key === undefined && frame.opener !== undefined
      ? kindOfValue(frame.opener, ancestors.slice(1))
      : undefined;
  }
  if (frame.open === "{") {
    const outside = frame.opener === undefined ? ancestors : ancestors.slice(1);
    return frame.key !== undefined
      ? kindOfValue(frame.key, ancestors)
      : kindOfKey(frame.opener, outside);
  }
  if (frame.key !== undefined) {
    return kindOfValue(frame.key, ancestors);
  }
  // A line of its own under a key: an item of its list after a dash, else a
  // key of its mapping.
  const [parent, ...rest] = ancestors;
  if (parent === undefined) {
    return undefined;
  }
  return dash ? kindOfValue(parent, rest) : kindOfKey(parent, rest);
}

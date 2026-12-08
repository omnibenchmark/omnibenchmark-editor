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

/** The keys in `prefix` that open a `{` or `[` still open at its end. */
function openFlowKeys(prefix: string): string[] {
  const keys: string[] = [];
  const opener = new RegExp(`(${KEY})\\s*:\\s*[\\[{]`, "g");
  for (const match of prefix.matchAll(opener)) {
    let depth = 0;
    for (const ch of prefix.slice(match.index + match[0].length - 1)) {
      if (ch === "{" || ch === "[") {
        depth++;
      } else if (ch === "}" || ch === "]") {
        depth--;
      }
      if (depth === 0) {
        break;
      }
    }
    if (depth > 0) {
      keys.push(match[1]);
    }
  }
  return keys;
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
  const above = text.slice(0, Math.max(lineStart - 1, 0)).split(/\r\n|\r|\n/);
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
  switch (key) {
    case "inputs":
      return "output";
    case "entries":
      return ancestors.includes("inputs") ? "output" : undefined;
    case "from":
      return ancestors.includes("gather") ? "output" : undefined;
    case "group_by":
      return ancestors.includes("gather") ? "stage" : undefined;
    case "software_environment":
      return "environment";
    case "env":
      return ancestors[0] === "validators" ? "environment" : undefined;
    case "exclude":
      return "module";
    case "over":
      return "capture";
    default:
      return undefined;
  }
}

/** The kind that a key of the mapping under `key` names. */
function kindOfKey(key: string, ancestors: string[]): Kind | undefined {
  // A stage lists the labels it provides; a module maps them to values.
  if (key === "requires" || (key === "provides" && ancestors.includes("modules"))) {
    return "label";
  }
  return undefined;
}

/**
 * The kind of id the plan expects at `offset`, or undefined if none: after
 * `inputs:` an output, after `software_environment:` an environment.
 */
export function expectedAt(text: string, offset: number): Kind | undefined {
  const lineStart = text.lastIndexOf("\n", offset - 1) + 1;
  let lineEnd = text.indexOf("\n", offset);
  lineEnd = lineEnd === -1 ? text.length : lineEnd;
  const line = text.slice(lineStart, lineEnd);
  const prefix = text.slice(lineStart, offset);
  if (/(^|\s)#/.test(prefix)) {
    return undefined;
  }
  const flow = openFlowKeys(prefix);
  const ancestors = [...flow.reverse(), ...blockAncestors(text, lineStart, line)];
  // The free keys of a parameter are not the keys of the plan.
  if (ancestors.includes("parameters")) {
    return undefined;
  }

  // `key: value`, the cursor in the value, also inside a flow list.
  const value = new RegExp(`(${KEY})\\s*:\\s*(\\[[^\\]]*|[^,{}\\[\\]]*)$`).exec(prefix);
  if (value) {
    const key = value[1];
    const within = ancestors[0] === key ? ancestors.slice(1) : ancestors;
    return kindOfValue(key, within);
  }
  // `key: {a: 1, |`: the cursor where a key of the flow mapping goes.
  const flowKey = new RegExp(`(${KEY})\\s*:\\s*\\{([^{}]*)$`).exec(prefix);
  if (flowKey) {
    const typed = flowKey[2].slice(flowKey[2].lastIndexOf(",") + 1);
    return typed.includes(":") ? undefined : kindOfKey(flowKey[1], ancestors.slice(1));
  }
  // A line of its own under a key: an item of its list, or a key of its mapping.
  const content = prefix.trimStart();
  if (content.includes(":") || ancestors.length === 0) {
    return undefined;
  }
  const [parent, ...rest] = ancestors;
  return content.startsWith("-") || content === ""
    ? (kindOfValue(parent, rest) ??
        (content === "" ? kindOfKey(parent, rest) : undefined))
    : kindOfKey(parent, rest);
}

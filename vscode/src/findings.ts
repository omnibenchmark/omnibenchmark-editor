/**
 * What `ob validate plan --format json` reports, and `ob validate module`
 * in the same form.
 */

import { ObRange } from "./positions";

export interface ObFix {
  range: ObRange;
  text: string;
}

export interface Finding {
  severity: string;
  code: string;
  message: string;
  path: string | null;
  file: string | null;
  range: ObRange | null;
  suggestion: string | null;
  fix: ObFix | null;
}

/** The version of the JSON this extension reads. */
export const REPORT_VERSION = 1;

/**
 * What the JSON schema of the plan reports too. With the schema in use, the
 * editor shows the schema's finding and not ob's: it is there at once, and
 * in every editor.
 */
export const SCHEMA_DUPLICATES: ReadonlySet<string> = new Set([
  "yaml-syntax",
  "missing-field",
  "unknown-key",
  "invalid-type",
]);

/** The findings in the output of `ob validate plan --format json`. */
export function parseReport(stdout: string): Finding[] {
  let report: unknown;
  try {
    report = JSON.parse(stdout);
  } catch {
    throw new Error("ob did not print JSON");
  }
  if (typeof report !== "object" || report === null) {
    throw new Error("ob did not print a JSON object");
  }
  const { version, diagnostics } = report as Record<string, unknown>;
  if (version !== REPORT_VERSION) {
    throw new Error(
      `ob printed version ${String(version)} of its JSON output; ` +
        `this extension reads version ${REPORT_VERSION}`,
    );
  }
  if (!Array.isArray(diagnostics)) {
    throw new Error("ob printed no list of diagnostics");
  }
  return diagnostics as Finding[];
}

function sameRange(a: ObRange, b: ObRange): boolean {
  return (
    a.line === b.line &&
    a.column === b.column &&
    a.end_line === b.end_line &&
    a.end_column === b.end_column
  );
}

/**
 * The findings that have a fix, one for each distinct fix. A mistake inside
 * an anchored block that the plan uses twice is two findings with the same
 * fix, which must be applied once.
 */
export function withDistinctFixes(findings: Finding[]): Finding[] {
  const kept: Finding[] = [];
  for (const finding of findings) {
    const fix = finding.fix;
    if (fix === null) {
      continue;
    }
    const seen = kept.some(
      (other) => other.fix!.text === fix.text && sameRange(other.fix!.range, fix.range),
    );
    if (!seen) {
      kept.push(finding);
    }
  }
  return kept;
}

/** What `ob` checks: a benchmark plan, or the `omnibenchmark.yaml` of a module. */
export type Kind = "plan" | "module";

/** The name of the file in which a module names its entrypoints. */
export const MODULE_CONFIG = "omnibenchmark.yaml";

/** Whether `file` is the configuration of a module: it goes by its name. */
export function isModuleConfig(file: string): boolean {
  return file.split(/[\\/]/).pop() === MODULE_CONFIG;
}

/** Whether the text has the top-level keys that every plan has. */
export function looksLikePlan(text: string): boolean {
  return /^stages[ \t]*:/m.test(text) && /^software_backend[ \t]*:/m.test(text);
}

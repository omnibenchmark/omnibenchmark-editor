/**
 * Where `ob` says a finding is, as offsets into the text the editor holds.
 *
 * `ob` counts lines as YAML does and columns in characters (code points),
 * both from 1. An editor counts lines by `\n`, `\r\n` and `\r` only, and
 * columns in UTF-16 units. An offset into the text avoids both differences:
 * the editor turns it into a position itself.
 */

/** A range as `ob validate plan --format json` writes it. */
export interface ObRange {
  line: number;
  column: number;
  end_line: number | null;
  end_column: number | null;
}

/** Offsets into the text, in UTF-16 units; `end` is exclusive. */
export interface OffsetRange {
  start: number;
  end: number;
}

/** Besides `\n` and `\r`, YAML ends a line at NEL, LS and PS. */
const BREAKS = "\n\u0085  ";

/** The text, with the offset where each YAML line starts. */
export class Lines {
  readonly starts: number[] = [0];

  constructor(readonly text: string) {
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (ch === "\r") {
        if (text[i + 1] === "\n") {
          i++;
        }
        this.starts.push(i + 1);
      } else if (BREAKS.includes(ch)) {
        this.starts.push(i + 1);
      }
    }
  }

  /** The index of the line `ob` calls `line`, kept inside the text. */
  private index(line: number): number {
    return Math.min(Math.max(line - 1, 0), this.starts.length - 1);
  }

  /** The offset of the line break that ends `line`, or of the end of the text. */
  endOf(line: number): number {
    const index = this.index(line);
    if (index === this.starts.length - 1) {
      return this.text.length;
    }
    const next = this.starts[index + 1];
    const crlf = this.text[next - 1] === "\n" && this.text[next - 2] === "\r";
    return next - (crlf ? 2 : 1);
  }

  /** The offset of `column` in `line`. A column past the line is its end. */
  offsetAt(line: number, column: number): number {
    if (line > this.starts.length) {
      return this.text.length;
    }
    const end = this.endOf(line);
    let offset = this.starts[this.index(line)];
    for (let left = column - 1; left > 0 && offset < end; left--) {
      // A character outside the BMP is one column for ob and two units here.
      offset += this.text.codePointAt(offset)! > 0xffff ? 2 : 1;
    }
    return Math.min(offset, end);
  }

  /**
   * The offsets of `range`. A range without an end, as a syntax error has,
   * runs to the end of its line; one without an end column, as a block
   * scalar has, to the end of its last line.
   */
  offsets(range: ObRange | null): OffsetRange {
    if (range === null) {
      return { start: 0, end: this.endOf(1) };
    }
    const start = this.offsetAt(range.line, range.column);
    let end: number;
    if (range.end_line === null) {
      end = this.endOf(range.line);
    } else if (range.end_column === null) {
      end = this.endOf(range.end_line);
    } else {
      end = this.offsetAt(range.end_line, range.end_column);
    }
    return { start, end: Math.max(start, end) };
  }
}

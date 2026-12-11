import assert from "node:assert/strict";
import { test } from "node:test";

import { Lines } from "../src/positions";

/** The text that `range` covers. */
function cut(
  text: string,
  line: number,
  column: number,
  end_line: number | null,
  end_column: number | null,
): string {
  const { start, end } = new Lines(text).offsets({
    line,
    column,
    end_line,
    end_column,
  });
  return text.slice(start, end);
}

test("a range in plain text", () => {
  const text = "id: t\nstages:\n  - inptus: [x]\n";
  assert.equal(cut(text, 3, 5, 3, 11), "inptus");
});

test("columns count characters, not UTF-16 units", () => {
  // The emoji is one column for ob and two units in the editor.
  const text = "name: 😀 env: hots\n";
  assert.equal(cut(text, 1, 14, 1, 18), "hots");
  const bmp = "name: é env: hots\n";
  assert.equal(cut(bmp, 1, 14, 1, 18), "hots");
});

test("YAML also ends a line at NEL, LS and PS", () => {
  for (const br of ["\u0085", " ", " "]) {
    const text = `a: "x${br}y"\nenv: hots\n`;
    // For ob the break inside the string starts line 2, so `env` is line 3.
    assert.equal(cut(text, 3, 6, 3, 10), "hots", JSON.stringify(br));
  }
});

test("CRLF and a lone CR are one line break each", () => {
  assert.equal(cut("a: 1\r\nenv: hots\r\n", 2, 6, 2, 10), "hots");
  assert.equal(cut("a: 1\renv: hots\r", 2, 6, 2, 10), "hots");
});

test("a range without an end runs to the end of its line", () => {
  assert.equal(cut("a: 1\nb: [\nc: 2\n", 2, 4, null, null), "[");
  assert.equal(cut("a: 1\r\nb: [\r\nc: 2", 2, 1, null, null), "b: [");
  assert.equal(cut("a: 1\nb: [", 2, 1, null, null), "b: [");
});

test("a range without an end column runs to the end of its last line", () => {
  const text = "a: |\n  one\n  two\nb: 2\n";
  assert.equal(cut(text, 1, 4, 3, null), "|\n  one\n  two");
});

test("a position outside the text stays inside it", () => {
  const text = "a: 1\n";
  const lines = new Lines(text);
  // A syntax error at the end of the stream is on the line after the last.
  assert.deepEqual(
    lines.offsets({ line: 2, column: 1, end_line: null, end_column: null }),
    {
      start: 5,
      end: 5,
    },
  );
  assert.deepEqual(lines.offsets({ line: 9, column: 9, end_line: 9, end_column: 12 }), {
    start: 5,
    end: 5,
  });
  assert.deepEqual(
    lines.offsets({ line: 1, column: 99, end_line: 1, end_column: 120 }),
    {
      start: 4,
      end: 4,
    },
  );
  assert.deepEqual(lines.offsets(null), { start: 0, end: 4 });
  assert.deepEqual(new Lines("").offsets(null), { start: 0, end: 0 });
});

test("an end before the start gives an empty range", () => {
  const { start, end } = new Lines("abcdef\n").offsets({
    line: 1,
    column: 4,
    end_line: 1,
    end_column: 2,
  });
  assert.equal(start, 3);
  assert.equal(end, 3);
});

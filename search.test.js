import test from "node:test";
import assert from "node:assert/strict";

import { findTextRanges } from "./search.js";

test("finds a single match", () => {
  assert.deepEqual(findTextRanges("hello world", "world"), [{ start: 6, end: 11 }]);
});

test("matches case-insensitively", () => {
  assert.deepEqual(findTextRanges("Foo foo FOO", "foo"), [
    { start: 0, end: 3 },
    { start: 4, end: 7 },
    { start: 8, end: 11 },
  ]);
});

test("finds non-overlapping matches", () => {
  assert.deepEqual(findTextRanges("aaaa", "aa"), [
    { start: 0, end: 2 },
    { start: 2, end: 4 },
  ]);
});

test("treats regex characters literally", () => {
  assert.deepEqual(findTextRanges("a?b", "?"), [{ start: 1, end: 2 }]);
  assert.deepEqual(findTextRanges("a.b.c", "."), [
    { start: 1, end: 2 },
    { start: 3, end: 4 },
  ]);
});

test("returns nothing for an empty query", () => {
  assert.deepEqual(findTextRanges("some text", ""), []);
});

test("returns nothing when there is no match", () => {
  assert.deepEqual(findTextRanges("some text", "zzz"), []);
});

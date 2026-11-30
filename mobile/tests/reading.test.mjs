import assert from "node:assert/strict";
import test from "node:test";
import { parseReading } from "../src/reading.ts";

test("accepts integer meter digits, including leading zeroes and the database limit", () => {
  assert.equal(parseReading(" 00042 "), 42);
  assert.equal(parseReading("0"), 0);
  assert.equal(parseReading("4294967295"), 4294967295);
});

test("does not reinterpret decimals, separators, signs or out-of-range meter readings", () => {
  for (const input of ["", "12.3", "12,3", "1 000", "+12", "-1", "1e3", "4294967296"]) {
    assert.equal(parseReading(input), null, input);
  }
});

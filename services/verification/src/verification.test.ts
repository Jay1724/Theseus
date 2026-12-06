import { describe, expect, it } from "vitest";
import { parseTap, testCoverage } from "./index";

describe("TAP parsing", () => {
  it("reads ok / not ok and ignores skips", () => {
    const r = parseTap(
      "TAP version 13\nok 1 - a\nnot ok 2 - b\nok 3 - c # SKIP later\n  ok 1 - nested\n",
    );
    expect(r).toEqual([
      { name: "a", ok: true },
      { name: "b", ok: false },
      { name: "nested", ok: true },
    ]);
  });
});

describe("test coverage", () => {
  it("follows requires transitively", () => {
    const files = new Map([
      ["test/a.test.js", "require('../src/a')"],
      ["src/a.js", "require('./b')"],
      ["src/b.js", ""],
      ["src/c.js", ""],
    ]);
    expect(testCoverage(files, ["src/b.js", "src/c.js"])).toEqual([
      { test: "test/a.test.js", covers: ["src/b.js"] },
    ]);
  });
});

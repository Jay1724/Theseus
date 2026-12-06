import { describe, expect, it } from "vitest";
import {
  analyseSnapshot,
  createSnapshot,
  MemoryBlobStore,
  normaliseEntryPath,
  UnsafeArchiveError,
} from "./index";

describe("archive paths", () => {
  it("rejects traversal and absolute paths", () => {
    expect(() => normaliseEntryPath("../x.js")).toThrow(UnsafeArchiveError);
    expect(() => normaliseEntryPath("/etc/passwd")).toThrow(UnsafeArchiveError);
    expect(() => normaliseEntryPath("C:\\win\\x")).toThrow(UnsafeArchiveError);
    expect(normaliseEntryPath("./a/./b.js")).toBe("a/b.js");
  });
});

describe("snapshots", () => {
  it("are content addressed", async () => {
    const store = new MemoryBlobStore();
    const a = await createSnapshot(new Map([["a.js", Buffer.from("1")]]), [], store);
    const b = await createSnapshot(new Map([["a.js", Buffer.from("1")]]), [], store);
    const c = await createSnapshot(new Map([["a.js", Buffer.from("2")]]), [], store);
    expect(a.snapshotId).toBe(b.snapshotId);
    expect(a.snapshotId).not.toBe(c.snapshotId);
  });
});

describe("analysis", () => {
  it("marks unparsed languages honestly and records unresolved imports", () => {
    const r = analyseSnapshot(
      "s",
      new Map([
        ["app/main.js", "const x = require('./missing');\nconst y = require('./util');\n"],
        ["app/util.js", "module.exports = 1;"],
        ["ios/A.swift", "import UIKit"],
      ]),
    );
    expect(r.coverage.find((c) => c.path === "ios/A.swift")?.status).toBe("detected_not_parsed");
    const rel = r.ir
      .find((m) => m.path === "app/main.js")!
      .relations.filter((x) => x.kind === "IMPORTS");
    expect(rel.map((x) => x.status).sort()).toEqual(["OBSERVED", "UNRESOLVED"]);
  });
});

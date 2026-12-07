import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import yazl from "yazl";

/** Zips a fixture directory in memory (used by tests and `npm run fixture:zip`). */
export function zipDir(root: string, prefix = "sample-bank"): Promise<Buffer> {
  const zip = new yazl.ZipFile();
  const walk = (d: string) => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) walk(p);
      else zip.addBuffer(readFileSync(p), `${prefix}/${relative(root, p)}`);
    }
  };
  walk(root);
  zip.end();
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    zip.outputStream.on("data", (c: Buffer) => chunks.push(c));
    zip.outputStream.on("end", () => resolve(Buffer.concat(chunks)));
    zip.outputStream.on("error", reject);
  });
}

export const SAMPLE_BANK = join(dirname(fileURLToPath(import.meta.url)), "sample-bank", "repo");

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const here = dirname(fileURLToPath(import.meta.url));
  writeFileSync(join(here, "sample-bank.zip"), await zipDir(SAMPLE_BANK));
  writeFileSync(join(here, "sample-bank-with-history.zip"), await zipWithHistory());
  console.info(`Wrote ${join(here, "sample-bank.zip")} and sample-bank-with-history.zip`);
}

/** A zip whose second entry is named safe/../../evil.js (yazl refuses to write it, so patch the bytes). */
export async function traversalZip(): Promise<Buffer> {
  const zip = new yazl.ZipFile();
  zip.addBuffer(Buffer.from("console.log(1)"), "ok.js");
  zip.addBuffer(Buffer.from("pwned"), "safe/aa/aa/evil.js");
  zip.end();
  const chunks: Buffer[] = [];
  await new Promise((r) => {
    zip.outputStream.on("data", (c: Buffer) => chunks.push(c));
    zip.outputStream.on("end", r);
  });
  const buf = Buffer.concat(chunks);
  const from = Buffer.from("safe/aa/aa/");
  const to = Buffer.from("safe/../../");
  let i = buf.indexOf(from);
  while (i > -1) {
    to.copy(buf, i);
    i = buf.indexOf(from, i + 1);
  }
  return buf;
}

/**
 * The sample bank with a fictional Git history: seven commits over two years by
 * three invented engineers, ending in exactly the fixture's current files.
 * Built with the git CLI into a temp folder, then zipped with its .git folder.
 */
export async function zipWithHistory(): Promise<Buffer> {
  const { execFileSync } = await import("node:child_process");
  const { cpSync, mkdtempSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const dir = mkdtempSync(join(tmpdir(), "theseus-fixture-"));
  try {
    cpSync(SAMPLE_BANK, dir, { recursive: true });
    const finalInterest = readFileSync(join(dir, "src/server/interest.js"), "utf8");
    const stash = mkdtempSync(join(tmpdir(), "theseus-stash-"));
    const git = (args: string[], env: Record<string, string> = {}) =>
      execFileSync(
        "git",
        ["-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false", ...args],
        {
          cwd: dir,
          env: {
            PATH: process.env.PATH ?? "/usr/bin:/bin",
            HOME: dir,
            GIT_CONFIG_NOSYSTEM: "1",
            ...env,
          },
          stdio: "pipe",
        },
      );
    const later = [
      "src/server/limits.js",
      "ios",
      "android",
      "core-banking",
      "core-banking-dotnet",
      "reporting",
    ];
    for (const p of later) {
      cpSync(join(dir, p), join(stash, p), { recursive: true });
      rmSync(join(dir, p), { recursive: true });
    }
    writeFileSync(
      join(dir, "src/server/interest.js"),
      finalInterest.replace(/balance > PREMIUM_THRESHOLD/g, "balance >= PREMIUM_THRESHOLD"),
    );
    git(["init", "-q", "-b", "main"]);
    const commit = (paths: string[], message: string, author: string, date: string) => {
      for (const p of paths) cpSync(join(stash, p), join(dir, p), { recursive: true });
      git(["add", "-A"]);
      const [name, email] = author.split("|") as [string, string];
      git(["commit", "-q", "-m", message], {
        GIT_AUTHOR_NAME: name,
        GIT_AUTHOR_EMAIL: email,
        GIT_COMMITTER_NAME: name,
        GIT_COMMITTER_EMAIL: email,
        GIT_AUTHOR_DATE: date,
        GIT_COMMITTER_DATE: date,
      });
    };
    const L = "Lindiwe Ndlovu|lindiwe@example.test";
    const P = "Pieter van Wyk|pieter@example.test";
    const A = "Ayesha Patel|ayesha@example.test";
    commit([], "Import legacy web and server code", L, "2025-03-04T09:12:00+02:00");
    commit(
      ["src/server/limits.js"],
      "Add daily transaction limits per tier",
      P,
      "2025-06-11T14:30:00+02:00",
    );
    commit(
      ["ios/LegacyAccounts", "ios/Podfile"],
      "Legacy iOS accounts screen and service",
      A,
      "2025-09-02T10:05:00+02:00",
    );
    commit(["android"], "Android transactions list and repository", L, "2025-11-20T16:45:00+02:00");
    commit(
      ["core-banking", "core-banking-dotnet", "reporting"],
      "Core banking statements (Java, .NET) and daily reporting",
      P,
      "2026-02-14T11:20:00+02:00",
    );
    commit(
      ["ios/NewAccounts"],
      "New SwiftUI accounts screen beside the legacy one",
      A,
      "2026-08-03T08:40:00+02:00",
    );
    writeFileSync(join(dir, "src/server/interest.js"), finalInterest);
    commit([], "Fix premium threshold: strictly above R100 000", L, "2026-11-28T15:10:00+02:00");
    rmSync(stash, { recursive: true, force: true });

    const zip = new yazl.ZipFile();
    const walk = (d: string) => {
      for (const n of readdirSync(d)) {
        const p = join(d, n);
        if (statSync(p).isDirectory()) walk(p);
        else zip.addBuffer(readFileSync(p), `sample-bank/${relative(dir, p)}`);
      }
    };
    walk(dir);
    zip.end();
    return await new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      zip.outputStream.on("data", (c: Buffer) => chunks.push(c));
      zip.outputStream.on("end", () => resolve(Buffer.concat(chunks)));
      zip.outputStream.on("error", reject);
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

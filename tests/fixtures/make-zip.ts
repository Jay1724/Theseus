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
  const out = join(dirname(fileURLToPath(import.meta.url)), "sample-bank.zip");
  writeFileSync(out, await zipDir(SAMPLE_BANK));
  console.info(`Wrote ${out}`);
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

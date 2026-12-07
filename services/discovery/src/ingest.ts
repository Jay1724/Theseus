import yauzl from "yauzl";
import type { Entry, ZipFile } from "yauzl";

/**
 * Safe ZIP ingestion (ADR 0007). Uploads are untrusted: reject traversal,
 * absolute paths, symlinks, zip bombs and oversize archives before writing
 * anything anywhere.
 */
export interface IngestLimits {
  maxFiles: number;
  maxFileBytes: number;
  maxTotalBytes: number;
  maxCompressionRatio: number;
}

export const DEFAULT_LIMITS: IngestLimits = {
  maxFiles: 20_000,
  maxFileBytes: 5 * 1024 * 1024,
  maxTotalBytes: 200 * 1024 * 1024,
  maxCompressionRatio: 200,
};

export class UnsafeArchiveError extends Error {}

/** Directories that are generated, vendored or tooling state, not source to modernise. */
const EXCLUDED_DIRS = [
  "node_modules",
  ".git",
  ".svn",
  "dist",
  "build",
  "out",
  "target",
  "bin",
  "obj",
  "Pods",
  "DerivedData",
  "vendor",
  ".gradle",
  ".idea",
  "coverage",
  "__pycache__",
  ".venv",
];

export interface IngestResult {
  files: Map<string, Buffer>;
  excluded: { path: string; reason: string }[];
  /** The repository's top-level .git folder, paths relative to it. Kept out of the snapshot. */
  git?: Map<string, Buffer>;
}

export function normaliseEntryPath(name: string): string {
  const p = name.replace(/\\/g, "/");
  if (p.startsWith("/") || /^[A-Za-z]:/.test(p))
    throw new UnsafeArchiveError(`Absolute path in archive: ${name}`);
  const parts = p.split("/").filter((s) => s !== "" && s !== ".");
  if (parts.some((s) => s === ".."))
    throw new UnsafeArchiveError(`Path traversal in archive: ${name}`);
  return parts.join("/");
}

function isBinary(buf: Buffer): boolean {
  const n = Math.min(buf.length, 8000);
  for (let i = 0; i < n; i++) if (buf[i] === 0) return true;
  return false;
}

function stripCommonRoot(files: Map<string, Buffer>): Map<string, Buffer> {
  const paths = [...files.keys()];
  if (paths.length === 0) return files;
  const first = paths[0]!.split("/")[0]!;
  if (!paths.every((p) => p.includes("/") && p.split("/")[0] === first)) return files;
  const out = new Map<string, Buffer>();
  for (const [p, b] of files) out.set(p.slice(first.length + 1), b);
  return out;
}

export async function ingestZip(
  zip: Buffer,
  limits: IngestLimits = DEFAULT_LIMITS,
): Promise<IngestResult> {
  const zf: ZipFile = await new Promise((resolve, reject) =>
    yauzl.fromBuffer(
      zip,
      { lazyEntries: true, validateEntrySizes: true, strictFileNames: false },
      (err, z) =>
        err || !z
          ? reject(
              new UnsafeArchiveError(
                `Not a readable ZIP archive: ${err?.message ?? "unknown error"}`,
              ),
            )
          : resolve(z),
    ),
  );
  const files = new Map<string, Buffer>();
  const gitRaw = new Map<string, Buffer>();
  const excluded: IngestResult["excluded"] = [];
  let total = 0;
  let count = 0;

  const readEntry = (entry: Entry): Promise<Buffer> =>
    new Promise((resolve, reject) => {
      zf.openReadStream(entry, (err, stream) => {
        if (err || !stream) return reject(err ?? new Error("Unreadable entry"));
        const chunks: Buffer[] = [];
        let size = 0;
        stream.on("data", (c: Buffer) => {
          size += c.length;
          if (size > limits.maxFileBytes) {
            stream.destroy(new UnsafeArchiveError(`File exceeds size limit: ${entry.fileName}`));
            return;
          }
          chunks.push(c);
        });
        stream.on("error", reject);
        stream.on("end", () => resolve(Buffer.concat(chunks)));
      });
    });

  try {
    await new Promise<void>((resolve, reject) => {
      zf.on("error", reject);
      zf.on("end", () => resolve());
      zf.on("entry", (entry: Entry) => {
        (async () => {
          const isDir = entry.fileName.endsWith("/");
          const path = normaliseEntryPath(entry.fileName);
          // Unix mode lives in the high 16 bits of externalFileAttributes.
          const mode = (entry.externalFileAttributes >>> 16) & 0o170000;
          if (mode === 0o120000)
            throw new UnsafeArchiveError(`Symlink in archive: ${entry.fileName}`);
          if (isDir || path === "") return;
          if (++count > limits.maxFiles) throw new UnsafeArchiveError("Too many files in archive");
          if (entry.uncompressedSize > limits.maxFileBytes) {
            excluded.push({ path, reason: "larger than file size limit" });
            return;
          }
          if (
            entry.compressedSize > 0 &&
            entry.uncompressedSize / entry.compressedSize > limits.maxCompressionRatio
          ) {
            throw new UnsafeArchiveError(`Suspicious compression ratio: ${entry.fileName}`);
          }
          const segs = path.split("/");
          const gitAt = segs.indexOf(".git");
          if (gitAt === 0 || gitAt === 1) {
            // History is read from the object store; hooks are never kept, let alone run.
            if (segs[gitAt + 1] === "hooks") return;
            total += entry.uncompressedSize;
            if (total > limits.maxTotalBytes)
              throw new UnsafeArchiveError("Archive exceeds total size limit");
            gitRaw.set(path, await readEntry(entry));
            return;
          }
          const dir = segs.find((seg) => EXCLUDED_DIRS.includes(seg));
          if (dir) {
            excluded.push({ path, reason: `excluded directory ${dir}/` });
            return;
          }
          total += entry.uncompressedSize;
          if (total > limits.maxTotalBytes)
            throw new UnsafeArchiveError("Archive exceeds total size limit");
          const buf = await readEntry(entry);
          if (isBinary(buf)) {
            excluded.push({ path, reason: "binary file" });
            return;
          }
          files.set(path, buf);
        })().then(() => zf.readEntry(), reject);
      });
      zf.readEntry();
    });
  } catch (e) {
    // yauzl's own validation (bad names, corrupt headers) is also an unsafe archive.
    if (e instanceof UnsafeArchiveError) throw e;
    throw new UnsafeArchiveError(`Archive rejected: ${e instanceof Error ? e.message : String(e)}`);
  } finally {
    zf.close();
  }
  const stripped = stripCommonRoot(files);
  const first = files.keys().next().value as string | undefined;
  const root = first && !stripped.has(first) ? first.split("/")[0] + "/" : "";
  let git: Map<string, Buffer> | undefined;
  for (const [p, b] of gitRaw) {
    const rel = p.startsWith(`${root}.git/`) ? p.slice(root.length + 5) : undefined;
    if (rel) (git ??= new Map()).set(rel, b);
  }
  return { files: stripped, excluded, git };
}

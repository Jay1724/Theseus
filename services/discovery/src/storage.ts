import { mkdir, readFile, writeFile, access } from "node:fs/promises";
import { join } from "node:path";
import { canonicalJson, sha256 } from "@theseus/domain";
import type { SnapshotManifest } from "@theseus/domain";

/** Content-addressed blob store (ADR 0003). S3-compatible store implements the same interface. */
export interface BlobStore {
  put(data: Buffer | string): Promise<string>;
  get(hash: string): Promise<Buffer>;
}

export class FileBlobStore implements BlobStore {
  constructor(private readonly root: string) {}

  private pathFor(hash: string): string {
    if (!/^[a-f0-9]{64}$/.test(hash)) throw new Error("Invalid blob hash");
    return join(this.root, hash.slice(0, 2), hash);
  }

  async put(data: Buffer | string): Promise<string> {
    const buf = typeof data === "string" ? Buffer.from(data) : data;
    const hash = sha256(buf);
    const p = this.pathFor(hash);
    try {
      await access(p);
    } catch {
      await mkdir(join(this.root, hash.slice(0, 2)), { recursive: true });
      // Write-once: content address guarantees identical bytes.
      await writeFile(p, buf, { flag: "wx" }).catch((e: NodeJS.ErrnoException) => {
        if (e.code !== "EEXIST") throw e;
      });
    }
    return hash;
  }

  async get(hash: string): Promise<Buffer> {
    const buf = await readFile(this.pathFor(hash));
    if (sha256(buf) !== hash) throw new Error(`Blob integrity check failed: ${hash}`);
    return buf;
  }
}

export class MemoryBlobStore implements BlobStore {
  private readonly map = new Map<string, Buffer>();
  async put(data: Buffer | string): Promise<string> {
    const buf = typeof data === "string" ? Buffer.from(data) : data;
    const hash = sha256(buf);
    this.map.set(hash, buf);
    return hash;
  }
  async get(hash: string): Promise<Buffer> {
    const b = this.map.get(hash);
    if (!b) throw new Error(`Missing blob ${hash}`);
    return b;
  }
}

/** Stores every file and returns an immutable manifest whose hash is the snapshot id. */
export async function createSnapshot(
  files: Map<string, Buffer>,
  excluded: SnapshotManifest["excluded"],
  store: BlobStore,
): Promise<{ snapshotId: string; manifest: SnapshotManifest; manifestHash: string }> {
  const entries = [];
  for (const path of [...files.keys()].sort()) {
    const buf = files.get(path)!;
    entries.push({ path, sha256: await store.put(buf), size: buf.length });
  }
  const manifest: SnapshotManifest = {
    files: entries,
    excluded: [...excluded].sort((a, b) => a.path.localeCompare(b.path)),
  };
  const canonical = canonicalJson(manifest);
  const manifestHash = await store.put(canonical);
  return { snapshotId: `snap_${manifestHash.slice(0, 24)}`, manifest, manifestHash };
}

export async function loadSnapshotFiles(
  manifest: SnapshotManifest,
  store: BlobStore,
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const f of manifest.files) out.set(f.path, (await store.get(f.sha256)).toString("utf8"));
  return out;
}

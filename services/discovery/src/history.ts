import fs from "node:fs";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import git from "isomorphic-git";

/**
 * Git history from an uploaded repository's .git folder. Read with
 * isomorphic-git, a pure JavaScript implementation: no git binary, no hooks,
 * no repository config is ever executed. Only commits, authors, dates,
 * messages and changed paths are kept; author email addresses are dropped.
 */
export interface CommitFile {
  path: string;
  change: "added" | "modified" | "deleted";
}

export interface Commit {
  sha: string;
  parents: string[];
  author: string;
  authoredAt: string;
  message: string;
  files: CommitFile[];
  filesTruncated: boolean;
}

export interface History {
  head?: string;
  branch?: string;
  commits: Commit[];
  truncated: boolean;
}

export interface HistoryLimits {
  maxCommits: number;
  maxFilesPerCommit: number;
}

const DEFAULTS: HistoryLimits = { maxCommits: 1000, maxFilesPerCommit: 500 };

async function changedFiles(
  dir: string,
  oid: string,
  parent: string | undefined,
  cap: number,
): Promise<{ files: CommitFile[]; truncated: boolean }> {
  const files: CommitFile[] = [];
  let truncated = false;
  const trees = parent
    ? [git.TREE({ ref: parent }), git.TREE({ ref: oid })]
    : [git.TREE({ ref: oid })];
  await git.walk({
    fs,
    dir,
    trees,
    map: async (filepath, entries) => {
      if (filepath === ".") return true;
      if (files.length >= cap) {
        truncated = true;
        return null;
      }
      const [a, b] = parent ? entries : [null, entries[0]];
      const [ta, tb] = await Promise.all([a?.type(), b?.type()]);
      const [oa, ob] = await Promise.all([a?.oid(), b?.oid()]);
      if (ta === "tree" || tb === "tree") {
        // Identical subtrees hold no changes: do not descend.
        if (ta === "tree" && tb === "tree" && oa === ob) return null;
        return true;
      }
      if (ta === "commit" || tb === "commit") return null; // submodule pointers
      if (!a && b) files.push({ path: filepath, change: "added" });
      else if (a && !b) files.push({ path: filepath, change: "deleted" });
      else if (oa !== ob) files.push({ path: filepath, change: "modified" });
      return true;
    },
  });
  return { files, truncated };
}

export async function readGitHistory(
  gitFiles: Map<string, Buffer>,
  limits: Partial<HistoryLimits> = {},
): Promise<History> {
  const lim = { ...DEFAULTS, ...limits };
  const root = await mkdtemp(join(tmpdir(), "theseus-git-"));
  try {
    for (const [p, buf] of gitFiles) {
      const full = join(root, ".git", p);
      if (!full.startsWith(join(root, ".git") + "/")) throw new Error(`Refusing git path ${p}`);
      await mkdir(dirname(full), { recursive: true });
      await writeFile(full, buf);
    }
    let branch: string | undefined;
    try {
      branch = (await git.currentBranch({ fs, dir: root, fullname: false })) ?? undefined;
    } catch {
      branch = undefined;
    }
    const log = await git.log({ fs, dir: root, depth: lim.maxCommits + 1 });
    const truncated = log.length > lim.maxCommits;
    const commits: Commit[] = [];
    for (const entry of log.slice(0, lim.maxCommits)) {
      const c = entry.commit;
      const { files, truncated: ft } = await changedFiles(
        root,
        entry.oid,
        c.parent[0],
        lim.maxFilesPerCommit,
      );
      commits.push({
        sha: entry.oid,
        parents: c.parent,
        author: c.author.name,
        authoredAt: new Date(c.author.timestamp * 1000).toISOString(),
        message: c.message.trim().slice(0, 2000),
        files,
        filesTruncated: ft,
      });
    }
    return { head: log[0]?.oid, branch, commits, truncated };
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

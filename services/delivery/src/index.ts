import { execFile } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { structuredPatch } from "diff";

const run = promisify(execFile);

export interface DeliveryChange {
  path: string;
  newPath: string;
  before: string;
  after: string;
}

/** A git-style patch (with renames) that `git apply` accepts. */
export function buildPatch(changes: DeliveryChange[]): string {
  let out = "";
  for (const c of [...changes].sort((a, b) => a.path.localeCompare(b.path))) {
    const p = structuredPatch(`a/${c.path}`, `b/${c.newPath}`, c.before, c.after, "", "", {
      context: 3,
    });
    out += `diff --git a/${c.path} b/${c.newPath}\n`;
    if (c.path !== c.newPath) out += `rename from ${c.path}\nrename to ${c.newPath}\n`;
    if (!p.hunks.length) continue;
    out += `--- a/${c.path}\n+++ b/${c.newPath}\n`;
    for (const h of p.hunks) {
      out += `@@ -${h.oldStart},${h.oldLines} +${h.newStart},${h.newLines} @@\n`;
      out += h.lines.join("\n") + "\n";
    }
  }
  return out;
}

export interface GitDeliveryResult {
  branch: string;
  commit: string;
  bundle: Buffer;
}

/**
 * Local Git provider adapter: rebuilds the snapshot as a repository, commits the
 * approved change on a branch, and returns a git bundle the team can fetch from.
 * Hosted providers (GitHub, GitLab, Azure DevOps) implement the same contract
 * and open a pull request instead; they never push to a protected branch.
 */
export async function deliverAsGitBundle(opts: {
  snapshot: Map<string, string>;
  patch: string;
  branch: string;
  message: string;
  trailers: Record<string, string>;
}): Promise<GitDeliveryResult> {
  const dir = await mkdtemp(join(tmpdir(), "theseus-deliver-"));
  const git = (...args: string[]) =>
    run(
      "git",
      [
        "-c",
        "core.hooksPath=/dev/null",
        "-c",
        "user.name=Theseus",
        "-c",
        "user.email=theseus@localhost",
        "-c",
        "commit.gpgsign=false",
        ...args,
      ],
      {
        cwd: dir,
        env: { PATH: process.env.PATH ?? "/usr/bin:/bin", GIT_CONFIG_NOSYSTEM: "1", HOME: dir },
        maxBuffer: 50 * 1024 * 1024,
      },
    );
  try {
    await git("init", "-q", "-b", "main");
    for (const [p, content] of opts.snapshot) {
      const full = join(dir, p);
      if (!full.startsWith(dir + "/")) throw new Error(`Refusing path ${p}`);
      await mkdir(dirname(full), { recursive: true });
      await writeFile(full, content);
    }
    await git("add", "-A");
    await git("commit", "-q", "-m", "Source snapshot (baseline)");
    await git("checkout", "-q", "-b", opts.branch);
    await writeFile(join(dir, ".theseus.patch"), opts.patch);
    await git("apply", "--index", ".theseus.patch");
    await rm(join(dir, ".theseus.patch"));
    const trailers = Object.entries(opts.trailers)
      .map(([k, v]) => `${k}: ${v}`)
      .join("\n");
    await git("commit", "-q", "-m", `${opts.message}\n\n${trailers}`);
    const { stdout } = await git("rev-parse", "HEAD");
    await git("bundle", "create", "-q", "theseus.bundle", "main", opts.branch);
    return {
      branch: opts.branch,
      commit: stdout.trim(),
      bundle: await readFile(join(dir, "theseus.bundle")),
    };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

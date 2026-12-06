import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";

/** Isolated execution (ADR 0007). Everything that runs repository-derived code goes through a Runner. */
export interface RunSpec {
  /** Arguments after `node`. Paths under `cwd` must be relative. */
  nodeArgs: string[];
  cwd: string;
  timeoutMs: number;
  executesRepoCode: boolean;
}

export interface RunResult {
  code: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  durationMs: number;
}

export interface Runner {
  id: string;
  isolated: boolean;
  /** Absolute path to tsc.js and the @types root, as seen from inside the runner. */
  toolchain: { tsc: string; typeRoots: string };
  run(spec: RunSpec): Promise<RunResult>;
}

const require_ = createRequire(import.meta.url);
const HOST_TSC = require_.resolve("typescript/lib/tsc.js");
const HOST_TYPE_ROOTS = join(dirname(require_.resolve("@types/node/package.json")), "..");
const MAX_OUTPUT = 1_000_000;

function collect(
  child: ReturnType<typeof spawn>,
  timeoutMs: number,
  onTimeout: () => void,
): Promise<RunResult> {
  const started = Date.now();
  let stdout = "";
  let stderr = "";
  let timedOut = false;
  child.stdout?.on("data", (d: Buffer) => {
    if (stdout.length < MAX_OUTPUT) stdout += d.toString();
  });
  child.stderr?.on("data", (d: Buffer) => {
    if (stderr.length < MAX_OUTPUT) stderr += d.toString();
  });
  const timer = setTimeout(() => {
    timedOut = true;
    onTimeout();
  }, timeoutMs);
  return new Promise((resolve) => {
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr, timedOut, durationMs: Date.now() - started });
    });
    child.on("error", (e) => {
      clearTimeout(timer);
      resolve({
        code: -1,
        stdout,
        stderr: stderr + String(e),
        timedOut,
        durationMs: Date.now() - started,
      });
    });
  });
}

/**
 * Development fallback. A child process with an empty environment, a fresh
 * temp directory, a timeout, an output cap and a heap cap. NOT isolation:
 * evidence records isolation "none".
 */
export class LocalProcessRunner implements Runner {
  readonly id = "local-process";
  readonly isolated = false;
  readonly toolchain = { tsc: HOST_TSC, typeRoots: HOST_TYPE_ROOTS };
  run(spec: RunSpec): Promise<RunResult> {
    const child = spawn(process.execPath, ["--max-old-space-size=512", ...spec.nodeArgs], {
      cwd: spec.cwd,
      env: { PATH: process.env.PATH ?? "/usr/bin:/bin" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    return collect(child, spec.timeoutMs, () => child.kill("SIGKILL"));
  }
}

/**
 * Disposable container per step: no network, read-only root, no capabilities,
 * non-root user, memory/CPU/PID limits. The toolchain is mounted read-only.
 */
export class DockerRunner implements Runner {
  readonly id = "docker";
  readonly isolated = true;
  readonly toolchain = { tsc: "/toolchain/typescript/lib/tsc.js", typeRoots: "/toolchain/types" };
  constructor(private readonly image = process.env.THESEUS_RUNNER_IMAGE ?? "node:22-alpine") {}
  run(spec: RunSpec): Promise<RunResult> {
    const name = `theseus-${crypto.randomUUID().slice(0, 12)}`;
    const tsRoot = join(dirname(HOST_TSC), "..");
    const args = [
      "run",
      "--rm",
      "--name",
      name,
      "--network",
      "none",
      "--read-only",
      "--cap-drop",
      "ALL",
      "--security-opt",
      "no-new-privileges",
      "--user",
      "1000:1000",
      "--memory",
      "512m",
      "--cpus",
      "1",
      "--pids-limit",
      "256",
      "--tmpfs",
      "/tmp:rw,size=64m",
      "-v",
      `${spec.cwd}:/work:rw`,
      "-v",
      `${tsRoot}:/toolchain/typescript:ro`,
      "-v",
      `${HOST_TYPE_ROOTS}:/toolchain/types:ro`,
      "-w",
      "/work",
      "-e",
      "HOME=/tmp",
      this.image,
      "node",
      "--max-old-space-size=512",
      ...spec.nodeArgs,
    ];
    const child = spawn("docker", args, {
      stdio: ["ignore", "pipe", "pipe"],
      env: { PATH: process.env.PATH ?? "" },
    });
    return collect(child, spec.timeoutMs, () => {
      spawn("docker", ["rm", "-f", name], { stdio: "ignore" });
      child.kill("SIGKILL");
    });
  }
}

export function runnerFromEnv(env: NodeJS.ProcessEnv = process.env): Runner {
  return env.THESEUS_RUNNER === "docker" ? new DockerRunner() : new LocalProcessRunner();
}

# ADR 0007: Isolated execution

Status: Accepted

## Decision

Verification (compiler, tests) runs through a `Runner` interface:

- **`DockerRunner`** (target): disposable container per step,
  `--network none --read-only --cap-drop ALL --security-opt no-new-privileges
  --user 1000:1000 --memory 512m --cpus 1 --pids-limit 256`, a tmpfs work dir,
  a hard timeout, and the container is removed afterwards. No credentials are
  mounted.
- **`LocalProcessRunner`** (development fallback): a child process in a fresh
  temp directory with an empty environment (only `PATH`), a timeout, an output
  cap and a memory cap. It is **not** isolation. Evidence records
  `isolation: "none"` and the UI shows it.

Rules:

- The type checker never executes repository code, so it may run under either
  runner.
- Tests do execute repository code. Under `LocalProcessRunner` they are
  `BLOCKED` unless the operator sets
  `THESEUS_ALLOW_UNISOLATED_EXECUTION=true` (intended for the bundled fixtures
  only). The flag is recorded in the evidence.
- Uploads are untrusted: ZIP entries with absolute paths, `..` segments,
  symlinks, or more than the configured file count, single-file size, total
  size or compression ratio are rejected before anything is written.
- The model never gets a shell. It returns structured suggestions; the pack
  applies them through the patch interface.

## Revisit when

Deploying: replace Docker with the platform's sandbox (gVisor, Firecracker or
Kubernetes jobs with a restricted PodSecurity profile and egress deny-all).

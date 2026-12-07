# ADR 0011: Architecture map and Git history

Status: Accepted

## Context

Teams need to know what is where across every platform (iOS, Android, web,
backend, APIs, data, infrastructure) and what changed when. Until now Theseus
parsed only JavaScript and TypeScript.

## Decision

**Parsing.** Tree-sitter adapters for Swift, Objective-C, Kotlin, Java, C# and
Python, using the prebuilt WebAssembly grammars in `tree-sitter-wasms` (no native
build). They record declarations and imports, and resolve imports to files by
JVM package and type, C# namespace, Python module path, Objective-C header name
and Swift module folder. A type used in one file and declared exactly once in
another is linked with the new status `NAME_MATCHED`, never `OBSERVED`.

**Components.** Files are placed in a platform lane by language, path and build
signals (an Android manifest or Gradle Android plugin), grouped into systems
(the top-level folder, or the package name for the root app), and into
components by folder or JVM package. Tests join the lane and system of what they
load. Contracts (OpenAPI), schemas (SQL tables) and delivery files (Dockerfile,
CI) are components in their own lanes.

**Edges.** Dependencies are aggregated from the code graph. Cross-platform links
are matched by name and marked as such: code that calls or serves an endpoint
declared in an OpenAPI contract, code that names a SQL table, and deployment
files that name a source path.

**History.** An uploaded ZIP may include the repository's `.git` folder. It is
kept out of the snapshot, stored as blobs, and read with `isomorphic-git`, a pure
JavaScript implementation: no git binary runs, no hooks are kept, and no
repository configuration is executed. Up to 1,000 commits and 500 changed files
per commit are read. Author names are kept; email addresses are dropped. Each
changed path is mapped to a component and a system of the snapshot, including
paths that no longer exist (best folder match).

**Storage.** `architectures` (one JSON document per snapshot), `git_histories`
and `git_commits` (migration 002).

## Consequences

- One upload answers "what is where" and "what changed when" together.
- Matching by name can be wrong; the UI draws those links dashed and says so.
- History is as complete as the uploaded `.git`: a shallow clone shows only its
  commits.

## Next

Connect a Git provider URL (read-only token) instead of uploading a ZIP; compare
the map between two snapshots; Tree-sitter for Go, Dart and PHP.

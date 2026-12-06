# ADR 0004: Parser and language adapter architecture

Status: Accepted

## Context

Detection breadth is deliberately wider than parsing and transformation breadth.
The spec names Tree-sitter for month 2.

## Decision

Three layers, each reporting honestly what it covered:

1. **Detection** (`services/discovery/src/detect.ts`): file extensions, manifest
   files (package.json, pom.xml, build.gradle, *.csproj, Podfile, *.xcodeproj,
   Dockerfile, CI YAML, OpenAPI documents) and dependency names. Covers every
   family in spec §18.3. Results carry `evidence` (which file and rule).
2. **Parsing** behind a `LanguageAdapter` interface:
   `{ id, languages, parse(file) → { symbols, relations, diagnostics } }`.
   The slice ships one adapter, `typescript-compiler`, which uses the official
   TypeScript compiler API for JavaScript and TypeScript. Every other detected
   language is recorded as `detected_not_parsed` in coverage. No regex
   "parsing" pretends to be analysis.
3. **Graph**: symbols and relations go into relational tables
   (`code_symbols`, `code_relations`) with provenance (ADR 0009).

## Next adapters

Tree-sitter (WASM build, no native compilation) for Java, Kotlin, Swift,
Objective-C, C# and Python, then compiler-grade adapters (javac/JDT,
Roslyn, SourceKit) where symbol resolution matters.

## Consequences

Coverage is a first-class output: the dashboard shows parsed vs detected-only
files, and analysis is never marked complete when a stage failed.

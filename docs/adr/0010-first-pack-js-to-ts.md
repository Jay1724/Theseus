# ADR 0010: First transformation pack, JavaScript to TypeScript

Status: Accepted

## Context

Spec §18.4 lists three MVP tracks. JS → TS is chosen first because:

- it is a real cross-language transformation (Mode B);
- the official compiler gives a deterministic, offline verification gate;
- the bank's web and Node estates contain it, and it underpins track 3
  (legacy web component → React + TypeScript).

## Decision

Pack `javascript-to-typescript@0.1.0`. Recipes, each deterministic and
individually reported:

| Recipe id                 | Change                                                                 | Safety condition (otherwise: manual-intervention item) |
| ------------------------- | ---------------------------------------------------------------------- | ------------------------------------------------------ |
| `rename-to-ts`            | `.js` → `.ts`                                                          | file parses without syntax errors                      |
| `cjs-require-to-import`   | top-level `const x = require('m')` → `import x = require('m')`          | top-level, simple identifier                           |
| `cjs-require-destructure` | `const {a, b} = require('m')` → `import m_1 = require('m'); const {a, b} = m_1;` | top-level, no default values                           |
| `cjs-export-assign`       | `module.exports = X` → `export = X`                                    | file has no other export forms                         |
| `cjs-named-exports`       | `exports.n = v` / `module.exports.n = v` → `export const n = v`        | top-level, assigned once, no `module.exports =`        |
| `var-to-const`            | `var x = v` → `const x = v`                                            | never reassigned, no use before declaration in scope, not in a nested block |
| `jsdoc-to-annotations`    | `@param {T}` / `@returns {T}` → TS annotations                         | JSDoc type parses as a TS type                         |
| `ai-parameter-types`      | model-suggested types for still-untyped parameters                     | provider configured, output passes schema + type parse; marked AI-inferred |

`import = require` and `export =` keep CommonJS semantics exactly
(`module: commonjs`), which is why they are preferred over ESM rewrites in v0.1.
A later recipe can move to ESM once the module graph shows it is safe.

Verification gates (all reported separately, spec §13):
syntax, type check against the standards profile, build (emit), baseline
tests on the original, the same tests on the emitted build, behavioural
comparison of per-test outcomes, secret scan of the output, policy checks.

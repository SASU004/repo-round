# Repo Round — Development Plan

Milestones are sequential. Do not start the next milestone without instruction.
Status: `complete` · `in progress` · `not started`.

## M0 — Documentation (complete)

- [x] `AGENTS.md` — agent rules, token efficiency, workflow.
- [x] `PRODUCT.md` — purpose, users, features, MVP scope, non-goals.
- [x] `ARCHITECTURE.md` — components, data flow, isolation, provider layer.
- [x] `DEVELOPMENT_PLAN.md` — milestones and status.
- [x] All four documents consistent.

**Testing:** docs reviewed for consistency with `PROJECT_CONTEXT.md`.

## M1 — CLI Foundation (complete)

- [x] TypeScript + Node.js project setup; `repo-round` binary.
- [x] `package.json`: name, version, build/test scripts, bin, entry point.
- [x] Source structure: `src/index.ts`, `src/cli/commands.ts`, `tests/`.
- [x] `--help`, `--version` and command registry.
- [x] `start`, `test`, `status`, `submit` placeholders.
- [x] TypeScript compilation and automated CLI tests.
- [x] CLI executable locally after `npm run build`.
- No assessment logic yet.

**Testing:** build passes; `--help`, `--version` and all four commands verified;
`npm test` passes 9/9.

## M2 — Repository Analysis (complete)

- [x] Repository root discovery (`.git`-aware) and `.gitignore`-aware scanning.
- [x] Python source-file and existing test-file discovery.
- [x] Ignore `.git`, caches, virtual environments, `node_modules` and generated directories.
- [x] Skip symlinks instead of following them.
- [x] AST-based analysis of functions, classes, methods, parameters, defaults, return annotations, docstrings, imports and line ranges.
- [x] Structured analysis report: file/class/function/method/import totals, test files, parsing errors and per-function metadata.
- [x] Graceful handling of syntax errors, invalid encodings and unreadable files.
- [x] Modular scanner and parser reusable by challenge generation.
- Deferred to challenge generation: test-framework detection and repository dependency setup.

**Testing:** fixture-based tests in `tests/analysis.test.ts`; analysis suite passes 20/20
(2 platform-specific tests skipped on Windows).

## M3 — Challenge Selection (complete)

- [x] Reuse repository analysis metadata to identify eligible functions and methods.
- [x] Extend AST analysis with decorators, async/stub status, complexity, statement count, dependencies and calls.
- [x] Modular, ordered filtering rules with explicit exclusion codes and reasons.
- [x] Transparent 100-point scoring with per-criterion rationale.
- [x] Deterministic ranking and configurable selection count.
- [x] Diversity cap per source file to avoid correlated selections.
- [x] Structured selection report with totals, rejection reasons, ranked and selected candidates.
- [x] Fixture tests for identification, filtering, scoring, ranking, configuration, dependencies, duplicates, reproducibility, empty repositories and source immutability.
- No incomplete code or tests are generated in this milestone.

**Testing:** `tests/selection.test.ts` plus the existing analysis/CLI suites; `npm test`
passes 31/33 (2 platform-specific tests skipped on Windows).

## M4 — Challenge Generation (not started)

- Confirm the repository's test framework and dependency setup for later test execution.
- Provider abstraction (Ollama + cloud adapters).
- Generate incomplete implementations while preserving signatures/imports.
- Generate assignment README.
- Write reference solutions to the reference store only.

**Testing:** stub-provider tests for target selection and stub generation; assert no
reference code appears in candidate files.

## M5 — Test Generation & Validation (not started)

- Discover/reuse existing tests; generate new tests.
- Run tests against reference implementations before accepting a challenge.
- Reject challenges whose tests fail on reference code or pass on incomplete code.

**Testing:** validation tests on fixtures; ensure tests fail on stubs and pass on reference.

## M6 — Workspace & Session (not started)

- Create isolated session directory and candidate copy; never modify source.
- Handle existing session directories safely.
- Persist `session.json` (start, deadline, state, challenges).
- Timer, `status`, remaining-time display.

**Testing:** source tree unchanged after `start`; deadline survives restart; no overwrite.

## M7 — Execution & Reporting (not started)

- `repo-round test` runs candidate tests with concise output.
- `repo-round submit` evaluates and writes a report to `results/`.
- Report includes per-challenge test outcomes, completion status, elapsed time.

**Testing:** end-to-end run on a sample Python repo: generate → solve → submit → report.

## M8 — Hardening (not started)

- Error handling: generation failure, expiry, closed terminal, partial sessions.
- Cross-platform checks (Windows/macOS/Linux).
- Documentation update and release prep; verify npm name availability.

**Testing:** failure-path tests; smoke test on each platform.

## Current Status

| Milestone | Status |
|-----------|--------|
| M0 Documentation | complete |
| M1 CLI Foundation | complete |
| M2 Repository Analysis | complete |
| M3 Challenge Selection | complete |
| M4 Challenge Generation | not started |
| M5 Test Generation & Validation | not started |
| M6 Workspace & Session | not started |
| M7 Execution & Reporting | not started |
| M8 Hardening | not started |

Update this table at the end of each milestone.

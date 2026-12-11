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

## M4 — Challenge Generation (complete)

- [x] Reuse Milestone 2 analysis and Milestone 3 selection without re-parsing in TypeScript.
- [x] Create a session directory outside the source repository and refuse overwrites.
- [x] Copy a safe candidate workspace using existing ignore, virtual-environment and symlink rules.
- [x] Exclude Git history, dependency directories, virtual environments and common secret files.
- [x] Preserve project structure and relevant configuration files.
- [x] Replace selected function and method bodies with `NotImplementedError` stubs via Python AST positions.
- [x] Preserve names, signatures, parameter/return annotations, decorators, docstrings, imports and unrelated code.
- [x] Support multiple selected functions per file and class methods at their original indentation.
- [x] Reject inline bodies, stale/unknown targets, nested targets, duplicate targets and unsafe transformations.
- [x] Validate transformed files with Python parsing plus signature, docstring and unrelated-function checks.
- [x] Preserve complete original files and exact challenge snippets under `private/reference-solutions/`.
- [x] Write a candidate-facing `assessment-manifest.json` without reference paths or implementations.
- [x] Publish atomically: stage the session first and rename only after validation.
- [x] Fixture tests for workspace contents, stubs, signatures, decorators, docstrings, class methods, shared files, unsafe targets, syntax, source immutability, references and existing suites.
- Deferred: provider abstraction and generated tests.

**Testing:** `tests/generation.test.ts` plus the existing analysis/selection/CLI suites;
`npm test` passes 40/42 (2 platform-specific tests skipped on Windows).

## M5 — Assignment Generation (complete)

- [x] Generate `README.md` inside the candidate workspace from deterministic repository metadata.
- [x] Build structured challenge descriptions from signatures, annotations, decorators and docstrings.
- [x] Preserve the original project README as `PROJECT_README.md` instead of destroying project documentation.
- [x] Explicitly report when available metadata is insufficient to establish behavioural requirements.
- [x] Discover existing tests and construct a test-file/test-function inventory.
- [x] Detect pytest, unittest and Django test signals from configuration, imports and declared dependencies.
- [x] Map existing tests to challenges by name and source references without claiming coverage.
- [x] Report declared project dependencies and candidate-facing test commands.
- [x] Add descriptions, assignment path, test inventory/framework and selection configuration to the manifest.
- [x] Prevent reference implementations, private paths and absolute machine paths from appearing in the README.
- [x] Fixture tests for README generation, docstrings/annotations, missing information, test discovery/mapping, framework detection, Markdown validity, source immutability and leakage.
- Deferred: LLM-generated assignment text.

**Testing:** `tests/assignment.test.ts` plus the existing analysis/selection/generation/CLI suites; `npm test` passes 46/48 (2 platform-specific tests skipped on Windows).

## M6 — Test Generation & Validation (complete)

- [x] Reuse existing test discovery and related-test mapping; report ambiguous/unrelated tests without moving or overwriting existing files.
- [x] Generate deterministic additional tests only from explicit doctest examples in selected docstrings.
- [x] Record normal, boundary, empty and exception examples when they are documented; report coverage gaps where generation is unsafe.
- [x] Keep candidate-visible generated tests, private generated copies and existing tests separate.
- [x] Validate generated tests in isolated temporary copies against reference and stub implementations, with configurable timeout.
- [x] Reject tests that fail against the reference, time out, or also pass against the incomplete stub; remove rejected files.
- [x] Require explicit opt-in before executing project code; never execute during static analysis or workspace generation.
- [x] Write structured test metadata, validation runs, coverage-gap/limitation report and private test manifest.
- [x] Add accepted generated tests, report location, validation outcome and limitations to the candidate-facing manifest.
- [x] Fixture tests for reuse/mapping, doctest generation, missing information, validation rejection, timeout, visibility separation, leakage and source immutability.
- Deferred: natural-language/LLM test inference beyond doctests, additional framework-specific runners and candidate test execution.

**Testing:** `tests/testprep.test.ts` plus the existing analysis/selection/assignment/generation/CLI suites; `npm test` passes 50/52 (2 platform-specific tests skipped on Windows).

## M7 — Workspace & Session (complete)

- [x] Integrate repository analysis, challenge selection, assessment generation, assignment generation and test preparation into `repo-round start`.
- [x] Start the timer only after all preparation succeeds; default duration 60 minutes with `--duration` configuration.
- [x] Persist assessment ID, lifecycle state, start time, deadline, duration, workspace paths and test context in `session.json`.
- [x] Calculate remaining time from the persisted deadline across process restarts; reconcile expiry automatically.
- [x] Support `preparing`, `running`, `submitted`, `expired` and `failed` lifecycle states.
- [x] Refuse duplicate starts and existing sessions without overwriting saved work.
- [x] Implement `status` with remaining time, challenge count, test availability and last-run information.
- [x] Implement `test` from the candidate workspace with configurable timeout, captured output, persisted results and original-repository refusal.
- [x] Implement `submit` with idempotent repeated submission and transparent late-submission recording for expired sessions.
- [x] Use atomic session writes and strict metadata validation with actionable recovery messages.
- [x] Add CLI help/options and preserve all existing CLI behavior.
- [x] Fixture tests for default/custom duration, timer accuracy, persistence, expiry, lifecycle transitions, duplicate starts, corrupted metadata, interrupted preparation, atomic updates, test isolation, submission and source immutability.
- Deferred at the time: final evaluation, performance report and result scoring (implemented in M8).

**Testing:** `tests/session.test.ts` plus the existing analysis/selection/assignment/generation/test-preparation/CLI suites; `npm test` passes 58/60 (2 platform-specific tests skipped on Windows).

## M8 — Execution & Reporting (complete)

- [x] Add a reusable evaluation engine (`src/evaluation/`) that reads the submitted session, candidate-facing manifest and prepared test metadata.
- [x] Run mapped existing project tests individually using the detected framework; record passes, failures, execution errors and timeouts.
- [x] Run private generated tests in an isolated temporary copy of the candidate workspace without exposing their contents.
- [x] Attribute applicable tests to challenges and determine `completed`, `partial`, `failed` or `no-tests` status.
- [x] Compute transparent equal-test-weighting statistics: totals, passed, failed, errors, timeouts, skipped, per-challenge success, overall success and challenge completion percentage.
- [x] Treat execution errors and timeouts as unsuccessful tests; return `null` percentages when no applicable tests exist.
- [x] Derive start, submission, configured duration, elapsed time and expiry from persisted M7 timestamps without altering the deadline.
- [x] Write deterministic machine-readable `results/report.json` and candidate-facing `results/report.md` atomically, without overwriting previous reports.
- [x] Keep reports free of reference implementations, private test contents, internal reference paths and environment secrets; redact absolute machine paths.
- [x] Integrate evaluation into `repo-round submit`, add `repo-round report`, and show report availability in `status`; preserve repeated/expired submission behavior.
- [x] Handle missing test reports, corrupted metadata, missing workspaces, missing candidate files, failed test execution, repeated submissions and no applicable tests.
- [x] Controlled-clock fixture tests for challenge evaluation, counts, percentages, zero tests, execution errors, timeouts, elapsed/expiry handling, report generation, leakage prevention, deterministic repeats, non-overwrite and CLI integration.
- Deferred: LLM-based or subjective code-quality scoring; weighted/scored rubrics.

**Testing:** `tests/evaluation.test.ts` plus the existing M1–M7 suites; `npm test` passes 70/72 (2 platform-specific tests skipped on Windows).

## M9 — Hardening (not started)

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
| M4 Challenge Generation | complete |
| M5 Assignment Generation | complete |
| M6 Test Generation & Validation | complete |
| M7 Workspace & Session | complete |
| M8 Execution & Reporting | complete |
| M9 Hardening | not started |

Update this table at the end of each milestone.

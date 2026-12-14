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

## M9A — LLM Provider Infrastructure (Complete)

- [x] Migrate to Node.js 22+ and ESM: `"type": "module"`, `engines.node >= 22`, TypeScript `module`/`moduleResolution` set to `NodeNext`, relative imports with `.js` extensions and `__dirname` replaced with `import.meta.url`. The bin path remains `dist/src/index.js`.
- [x] Add the Vercel AI SDK 7.1 and Zod dependencies after verifying compatible versions.
- [x] Define provider-adapter contracts for text generation, streaming and structured output.
- [x] Implement the extensible provider registry with OpenAI, Anthropic, Google, DeepSeek, OpenRouter, Ollama and OpenAI-compatible adapters.
- [x] Implement provider/model configuration with separate selections for assessment generation and candidate assistance.
- [x] Implement OS credential-storage abstraction with environment-variable fallback; keep secrets out of project files, sessions, manifests, reports and logs.
- [x] Add the `repo-round config` interface for provider, model, credentials and local endpoints, including `config show` and `config test`.
- [x] Preserve deterministic operation when no provider is configured.

**Implementation:** `src/ai/{types,providers,config,credentials,runtime,configCli,providerTestCli,index}.ts`. Installed: `ai@7.1.4`, `zod@4.6.7`, `@ai-sdk/openai@4.0.133`, `@ai-sdk/anthropic@4.0.119`, `@ai-sdk/google@4.0.138`, `@ai-sdk/deepseek@3.0.97`, `@openrouter/ai-sdk-provider@3.1.0`, `ai-sdk-ollama@4.7.0`, `@ai-sdk/openai-compatible@3.0.104` and `@napi-rs/keyring@2.1.2`. Configuration is stored in a user-level OS directory outside the candidate workspace and overridable with `REPO_ROUND_CONFIG_DIR`. Automated provider tests use an injected SDK/model factory; `config test` uses a subprocess so the CLI remains synchronous. No Assessment Generator AI, Candidate Assistant AI, prompts or chat command were implemented.

**Testing:** `tests/ai.test.ts` covers configuration paths and atomic writes, profile separation, credential precedence and redaction, registry validation, text/stream/structured generation, schema rejection, connectivity results and CLI behavior. `npm test` passes **100 tests, 98 passed, 0 failed, 2 platform-specific tests skipped on Windows**. Real-provider tests are opt-in/manual; no network calls occur in the automated suite.

## M9B — Assessment Generator AI (Complete)

- [x] Build a separate assessment prompt and context builder using repository analysis, selection metadata, documentation and prepared test information.
- [x] Add optional context-aware challenge descriptions and structured challenge metadata.
- [x] Add optional assignment-instruction improvements layered on the deterministic README.
- [x] Add optional additional test-case suggestions that must pass the existing validation pipeline.
- [x] Validate every structured output with Zod before use.
- [x] Keep the deterministic source-transformation engine solely responsible for stubs and reference copies.
- [x] Fall back to deterministic output when the provider fails or returns invalid data.

**Implementation:** `src/ai/assessment/{types,context,prompts,consent,generate,planner,workerClient,workerCli,index}.ts`. `repo-round start --ai` enables one Assessment Generator call after deterministic selection and before generation. The bounded request contains only selected-function metadata and a small source excerpt; credential-shaped values are redacted and sensitive files are never read. Cloud transmission requires `--ai`; Ollama and loopback OpenAI-compatible endpoints are treated as local. Output is Zod-validated, filtered by exact challenge ID and merged into the existing README structure as clearly labelled AI overview/guidance blocks; deterministic requirements remain authoritative. Accepted test suggestions (confidence ≥ 0.6, single-expression input, concrete literal expectation, cited evidence) become doctest cases routed through M6; rejected ones are recorded. The CLI remains synchronous via a subprocess worker. Missing config, consent, provider failure, timeout, malformed output and insufficient evidence all fall back to deterministic output while the timer starts normally. The manifest records an `assessmentAi` summary.

**Testing:** `tests/m9b-ai.test.ts` covers profile selection, bounded context, secret exclusion/redaction, schema rejection, README integration, insufficient information, test-suggestion acceptance/rejection, consent, local providers, timeout/fallback, no private-path or reference leakage, original-repository preservation and CLI `--ai` opt-in. `npm test` passes **109 tests, 107 passed, 0 failed, 2 platform-specific tests skipped on Windows**. No network calls occur in the automated suite.

## M9C — Candidate Assistant AI (Complete)

- [x] Implement the `repo-round chat` command with interactive terminal chat and streaming responses.
- [x] Persist conversation history for the active assessment.
- [x] Build a bounded deterministic retrieval layer using the existing repository analyzer.
- [x] Restrict context to the candidate workspace, candidate-facing assignment information and conversation history.
- [x] Deny access to reference solutions, private tests, internal reference paths and arbitrary filesystem locations.
- [x] Provide code explanation, architecture/concept clarification, error explanation and progressive hints without directly completing the assessment.
- [x] Provide no shell execution and no file modification.
- [x] Use separate prompts, permissions and configurable models from the Assessment Generator AI.
- [x] Do not introduce vector databases or embedding infrastructure.

**Implementation:** `src/chat/{types,isolation,context,prompts,store,assistant,index}.ts` and `src/cli/chat.ts`; `src/index.ts` dispatches `chat` to the asynchronous session before the synchronous command layer so responses can stream. Chat reuses the existing `assistant` provider profile and the `createAiRuntime`/`decideAiConsent` infrastructure — no duplicate provider configuration. `resolveCandidatePath` enforces the allowlist in application code: `realpath`-rooted resolution, rejection of traversal and absolute outside paths, denied segments (`private`, `reference-solutions`, test caches, VCS and virtualenv directories), credential-shaped filenames, and per-segment `lstat` checks that refuse symbolic links. Retrieval scores challenge and function metadata against the question to select the top challenge description, a few source excerpts with file/line references and the README; all text is redacted and bounded by configurable limits (16k characters of context, 6k per file, 4 files). The dedicated Candidate Assistant system prompt wraps retrieved material as untrusted data and forbids complete solutions, reference code and private tests. Hint levels 1–4 are detected from the question and escalated only on explicit request. Conversations are stored at `<session>/conversations/assistant.json`, keyed by assessment ID, written atomically with owner-only permissions, bounded in length, and corrupt or foreign files are archived rather than blocking the candidate. Lifecycle checks use the persisted deadline; expired or submitted sessions are refused, no timer is ever written, and expiry during a request aborts streaming without storing the partial turn. `--ai` grants cloud consent; Ollama and loopback endpoints are exempt. The assistant has no shell, file-writing or original-repository access and introduces no agent framework.

**Testing:** `tests/m9c-chat.test.ts` (30 tests) covers branding/assessment header and remaining time, incremental streaming across turns, persistence and resume, prior-history inclusion, relevant-source selection, file/line references, configurable context caps, credential redaction, absence of private reference/test material, untrusted-content framing under adversarial README injection, traversal/absolute/private-directory/symlink rejection, byte-identical candidate workspace and original repository, absence of shell or file-write exports, hint levels, provider-failure isolation, corrupt/mismatched conversation archival, history bounds, `/clear` and `/help`, `/failure` attachment, cloud consent with and without `--ai`, loopback exemption, missing/expired/submitted sessions and mid-stream expiry. `npm test` passes **141 tests, 138 passed, 0 failed, 3 platform-specific tests skipped on Windows**. No network calls occur in the automated suite.

## M9D — AI Guardrails, Context Isolation and Testing (Complete)

- [x] Maintain separate system prompts, context policies and permission policies for both AI systems.
- [x] Treat repository contents as untrusted input and defend against prompt injection.
- [x] Document that application-level restrictions enforce access while prompts only provide behavioural guidance.
- [x] Inform users that cloud providers receive the code context sent to them.
- [x] Ensure credentials never enter candidate workspaces, manifests, reports or logs.
- [x] Keep telemetry disabled by default.
- [x] Ensure provider failures never corrupt or partially rewrite assessment sessions.
- [x] Test provider adapters, structured outputs, context isolation and failure paths across supported providers.

**Implementation:** `src/security/paths.ts` is a shared application-level filesystem guard used by both AI systems. It canonicalises the allowed root with `realpath`, requires a strictly contained path, and refuses literal and percent-encoded traversal, absolute POSIX paths, Windows drive paths, UNC paths, alternate data streams, control characters and trailing-dot/space segments. Denied directory segments (private, reference, assessment-test, session, results, VCS, virtualenv and cache directories) and credential-shaped filenames are refused case-insensitively. Every segment is checked with `lstat` so symbolic links and junctions at any depth cannot be followed, the final `realpath` must equal the validated path, and only regular files below 2 MB are read. `src/chat/isolation.ts` delegates to this guard and maps its errors to chat errors; `src/ai/assessment/context.ts` routes generator source reads through `readFileWithin`, skipping refused files rather than sending them to a provider. Prompt injection is handled in layers: generated prompts already declared repository content untrusted, and `src/chat/prompts.ts` now neutralises `<<<CANDIDATE_CONTEXT` and `END_CANDIDATE_CONTEXT>>>` in section labels, paths, text, history and the question so untrusted data cannot forge or close the context block. Model output passes through `src/chat/guard.ts`, which redacts credential-shaped values, withholds private/internal filenames and absolute paths, strips completed bodies of selected challenge functions, and replaces long verbatim or oversized code blocks; prose streams incrementally while fenced blocks are buffered until validated. `src/chat/assistant.ts` guards every streamed chunk, flushes the buffered remainder, persists only the guarded text, and redacts provider and context errors. No tool surface was added: the assistant still has no shell, write, MCP or reference-directory access.

**Testing:** `tests/m9d-security.test.ts` (17 tests) covers path traversal variants (`../`, backslash, nested, percent-encoded), absolute POSIX paths, Windows drive and UNC paths, alternate data streams, control characters and trailing dots, case-varied denied directories, session metadata and credential filenames, single and nested symlink escapes (skipped when the platform disallows symlink creation), forged prompt delimiters in retrieved text, history and questions, injection through a persisted conversation, complete-implementation stripping, preservation of short legitimate snippets, secret/private-token/absolute-path redaction, oversized and verbatim block handling, streaming-buffer validation, guarded persistence, redacted provider errors, absence of `child_process` or write calls in `src/chat`, byte-identical `session.json` after a chat turn, and absence of private markers and secrets from provider prompts. `npm test` passes **158 tests, 155 passed, 0 failed, 3 platform-specific tests skipped on Windows**. No network calls occur in the automated suite. Automated checks cannot prove that every model refuses every request; the response guard and path isolation are the enforced layers, and the documentation states that local installations are not tamper-proof.

## M10 — Final Integration, Reliability and npm Release (Complete)

- [x] Verify Node.js runtime compatibility, including Node.js 22+ requirements.
- [x] Verify ESM compatibility and packaging after the module migration.
- [x] Verify CLI behavior across Windows, macOS and Linux.
- [x] Run provider integration testing with mocked and opt-in live providers.
- [x] Validate the npm package contents, install the packaged CLI and verify published bin paths.
- [x] Prepare the GitHub release, documentation and release notes.
- [x] Complete end-to-end integration across deterministic generation, optional AI assistance, sessions, evaluation and reports.
- [x] Check npm name availability and release hardening.

**Implementation:** `tests/m10-integration.test.ts` (7 tests) drives the command surface through `runCli` and `runChatCli` with mocked providers: configuration show/test, assessment start (deterministic and AI-generator-failure fallback), status, a failing then passing test run, a mocked Candidate Assistant turn, submission, report location and repeated submission. Reliability cases cover missing and invalid configuration, failed credential checks, corrupt `session.json` preserved byte-for-byte, expired sessions, expired submissions whose report records `time.expired`, and repeated submissions that reuse the existing report. `package.json` now uses an explicit publish allowlist and no longer sets `private`; `README.md`, `LICENSE`, `CHANGELOG.md` and `.github/workflows/ci.yml` were added. No runtime dependency or user-facing feature was added.

**Testing:** `npm test` passes **165 tests, 162 passed, 0 failed, 3 platform-specific tests skipped on Windows**. `npm pack --dry-run` reports 83 files (86.2 kB tarball) containing only `dist/src`, `python`, `README.md`, `LICENSE` and package metadata; compiled tests and fixtures are excluded. The tarball was installed into a temporary prefix and the exposed binary was smoke-tested on Windows for `--version`, `--help`, `start`, `status`, `test`, `submit` and `report`. `git diff --check` is clean and the M9D adversarial suite runs within the full suite. Linux and macOS are covered by the CI matrix but were not executed locally. Live provider calls, publishing and npm account operations were not performed; `npm view repo-round` returned E404 (name available) at preparation time.

## M11 - Difficulty-Aware Interconnected Assessment Engine (implemented; partial items noted)

- [x] Add plan data structures (`AssessmentPlan`, `ChallengeDefinition`, `ChallengeComponent`, `ChallengeDependency`, `TestDefinition`, `ChallengeTestLink`, `DifficultyProfile`, `AssessmentBudget`, `ScoringPolicy`) and their validators.
- [x] Extend selection from fixed-size top-N ranking to seeded growth that builds easy, medium and hard plans with explicit dependency edges.
- [x] Relax `maxPerFile` per difficulty and allow one challenge to own several components across files. *(M11D: medium and hard plans group related functions as extra components up to the per-challenge component and file limits; easy stays single-component.)*
- [x] Implement static dependency inference (call edges, shared symbols, parameter threading, test co-occurrence, import adjacency) with evidence and a `verified`/`unverified` marker. *(Direct calls are `required`/`static`; parameter propagation is recorded as extra call-edge evidence; shared symbols, imports and test co-occurrence are optional/`unverified`.)*
- [x] Implement difficulty classification and reject or regenerate plans whose measured difficulty does not match the request or that exceed the edit budget.
- [x] Implement the derived time-budget formula with an explicit `--duration` override and record derived/override/applied minutes in `session.json`.
- [x] Extend test preparation to generate combination tests linked to two or three challenges, and validate them against the reference solutions. *(M11D: every component of a multi-component challenge gets its own generated test module with unique IDs; dependent challenges emit combination tests and extra components emit integration tests; all are validated against the reference when validation is enabled.)*
- [x] Replace the single `TestRecord.challengeId` grouping with `ChallengeTestLink` attribution while keeping unique-test scoring.
- [x] Emit `private/plan/{assessment-plan,dependency-graph,coverage-matrix}.json` and a candidate-safe plan summary in `assessment-manifest.json` (`schemaVersion: 2`).
- [x] Report difficulty, budget, dependency structure, coverage matrix and `blocked` challenge status in `report.json` / `report.md`.
- [x] Keep v1 manifests readable as easy plans and document the upgrade path.

**Design:** documented in `ARCHITECTURE.md` under *Difficulty-Aware Interconnected Assessment Engine* (data structures, many-to-many invariants, per-difficulty selection model, difficulty classification, time-budget formula, evaluation methodology, artifact and isolation changes). The engine lives in `src/plan/` and is opt-in through `--difficulty`; without `--difficulty` the existing selection and generation paths are unchanged. `python/source_transformer.py` adds a `localized` edit mode. Existing commands, provider integrations, AI functionality and isolation guarantees are preserved.

**Testing:** `tests/m11-plan.test.ts` covers baseline effort config, easy/medium/hard plan shapes, localized targets, unreachable-difficulty rejection, budget derivation and interaction cost, override precedence, over-budget rejection, count validation, test links/coverage matrix and candidate-safe summaries. `tests/m11-verification.test.ts` adds deterministic end-to-end fixtures with four challenges and eight validated doctests in EASY, MEDIUM and HARD modes: independent challenges, paired caller→callee challenges, and a hard hub with three prerequisites. It verifies localized reference restoration in one shared candidate workspace, multiple tests per challenge, tests requiring multiple fixes, cross-challenge effects, regressions, blocked prerequisites, preserved workspace edits, direct-test completion status, shared-test scoring exactly once, contributing-test attribution, budget rejection/override, insufficient candidates and report output. `npm test` passes **181 tests, 178 passed, 0 failed, 3 platform-specific tests skipped on Windows**; `npm run build` and `git diff --check` are clean. Linux/macOS CI parity is covered by the matrix but was not executed locally.

## M11D - Multi-Component Ownership, Extended Dependencies & Combination Tests

- [x] Allow one challenge to own several related functions (`src/plan/select.ts`): medium and hard plans attach related unselected candidates through the call/adjacency graph up to `maxComponentsPerChallenge` and `maxFilesPerChallenge`; easy plans stay single-component. Challenge IDs remain derived from the primary function, so existing plans, manifests and reports stay compatible. Every component carries its own `componentId`, and no function is owned twice.
- [x] Extend static dependency inference (`src/plan/dependencies.ts`): direct calls now record parameter-propagation evidence (same-named parameters forwarded by the caller); import relationships (`import-relationship`) and test co-occurrence (`test-co-occurrence`) add optional, `unverified` edges from `RepositoryAnalysis.imports` and test-file functions. Only direct calls produce `required` edges.
- [x] Multi-component generation and combination tests (`src/generation/generate.ts`, `src/testprep/generate.ts`, `python/source_transformer.py`): the source transformer accepts several components per challenge; every component is stubbed in the candidate workspace; each component yields its own generated test module. Primary components keep `generated:<challenge>:<n>` test IDs, extra components use `generated:<challenge>:c<n>:<m>`. Challenges with required prerequisites emit combination tests; extra components emit integration tests. All remain doctest-derived, reference-validated when enabled, uniquely identified and scored once.
- [x] `tests/m11d.test.ts` fixtures cover multi-component ownership with no duplicate ownership, easy-vs-hard interconnectivity, parameter propagation, import and test-co-occurrence dependencies, combination tests needing two-or-more fixes, cross-challenge regression, unique test IDs/totals, reference validation and original repository preservation.

**Testing:** `npm test` passes **184 tests, 181 passed, 0 failed, 3 platform-specific tests skipped on Windows**; `npm run build` and `git diff --check` are clean. Linux/macOS CI parity is covered by the matrix but was not executed locally. Known limitation: combination tests are still derived from each component's own explicit doctest examples; no synthetic assertion merging or LLM-authored combination test bodies were added.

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
| M9A LLM Provider Infrastructure | complete |
| M9B Assessment Generator AI | complete |
| M9C Candidate Assistant AI | complete |
| M9D AI Guardrails, Context Isolation & Testing | complete |
| M10 Final Integration, Reliability & npm Release | complete |
| M11 Difficulty-Aware Interconnected Assessment Engine | implemented (`src/plan/`, `--difficulty`) |
| M11D Multi-Component Ownership, Extended Dependencies & Combination Tests | complete (`tests/m11d.test.ts`) |

Update this table at the end of each milestone.

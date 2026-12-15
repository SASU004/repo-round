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

## M11E - Multi-Session Management (backend complete; no TUI)

- [x] Session registry (`src/session/registry.ts`): `registry.json` with `activeSessionId` and ordered `{sessionId, createdAt}` entries, atomic writes, read-time validation and `corrupted-session` on malformed content. The registry root (`repo-round-sessions/`) is a sibling of the assessed repository, so the original repository is still never modified.
- [x] Named sessions through `repo-round start --session <id>`: identifiers are validated (`invalid-option`), reserved before generation (`session-exists` for duplicates or existing directories) and marked active after the session is published. Starting without `--session` keeps the original single-session behaviour and layout.
- [x] Independent per-session state, timer, progress and chat history: each session keeps its own `session.json`, candidate workspace, tests, reports and `conversations/assistant.json`. No cross-session reads or writes exist.
- [x] Lifecycle operations (`src/session/lifecycle.ts`): `pauseSession` freezes the timer into `pausedAt` + `pausedRemainingMs`, `resumeSession` restarts it from the frozen remainder (`deadline = now + remaining`), `completeSession` closes running, paused, submitted or expired sessions. Paused sessions never expire because reconciliation stays running-only. `SessionState` gained `paused` and `completed`; the new session fields are optional so existing `session.json` files still validate.
- [x] Resolution (`resolveSessionDirectory`): an enclosing directory containing `session.json` wins, then the registry's active session, then the legacy `repo-round-session` sibling. Wired into `status`, `test`, `submit`, `report`, evaluation and chat; `start` intentionally still uses `findSessionDirectory` so a new session can be created while another is active.
- [x] CLI surface: `repo-round sessions` lists sessions with state, challenge count, remaining time and the active marker; `sessions switch <id>`, `sessions pause [id]`, `sessions resume [id]` and `sessions complete [id]` act on the named or resolved session. Help text, command help and error titles were updated. No TUI components were added.

**Testing:** `tests/multi-session.test.ts` covers registry persistence across fresh reads, independent timers/progress for two sessions, switching the active session while an enclosing session directory still resolves to itself, lifecycle isolation (pausing one session leaves the other running, the frozen timer does not advance while paused, resuming restores exactly the frozen remainder, completing one session does not touch another, distinct chat conversation paths), error handling (duplicate identifier, unknown session, invalid identifier, invalid state transitions, repeated completion, corrupt registry), legacy single-session discovery and the CLI surface. `npm test` passes **192 tests, 189 passed, 0 failed, 3 platform-specific tests skipped on Windows**; `npm run build` and `git diff --check` are clean.

**Limitations:** session management has no TUI yet (CLI only); the registry is a single local file with no locking beyond atomic replacement, so concurrent `repo-round` processes are not coordinated; switching sessions does not move or copy any data, it only changes which session resolution selects; and there is no `sessions delete`/`rename`, so retiring a session means removing its directory manually.

## M12B - Terminal UI Foundation (implemented; no assessment screens)

Builds an interactive workspace on top of the M11E session registry without adding business
logic of its own: the shell renders persisted session state and performs the same activation as
`repo-round sessions switch`.

- [x] Persistent application shell (`src/tui/AppShell.tsx`): header, body and footer stay mounted while the sidebar, panel and status bar update in place.
- [x] Session sidebar (`src/tui/components/Sidebar.tsx`): every known session with its active marker and state, a cursor row, and windowing so long lists stay usable in a short terminal.
- [x] Main content panel (`src/tui/components/ContentPanel.tsx`): the selected session's persisted facts (state, remaining time, challenge count, created time, directory) plus the shortcut list, an empty state and a registry-error state. No challenge, test, report or chat screens.
- [x] Keyboard navigation and shortcuts (`src/tui/keymap.ts`): `Up`/`k`, `Down`/`j`, `Enter`, `Tab`, `r`, `?`, `Esc`, `q` and `Ctrl+C`, resolved by a pure keymap plus a pure navigation reducer so shortcuts are tested without a terminal.
- [x] Session selection and switching: the cursor only moves; `Enter` calls `activateSession` through `src/tui/controller.ts`, which is the only TUI module allowed to touch the registry. Moving the cursor never writes anything.
- [x] Status bar (`src/tui/components/StatusBar.tsx`): application state, session count, active session, focus, selected-but-not-active session and the last action message.
- [x] Terminal resizing (`src/tui/hooks/useTerminalSize.ts`, `src/tui/layout.ts`): subscribes to stdout `resize`, falls back to 80x24, clips every row, and shows a resize hint below 40x12.
- [x] Graceful exit: `q`/`Ctrl+C` unmount Ink, which restores the cursor and raw-mode state; the shell also catches rendering and controller failures instead of throwing.
- [x] CLI integration: `repo-round ui` is dispatched from `src/index.ts` before the synchronous command layer, registered in `COMMANDS`, and documented in `helpText`, command help and the README. Existing commands, parsing and errors are unchanged.

**Implementation:** Ink 8 with React 19 (`ink`, `react` as runtime dependencies; `@types/react` and `ink-testing-library` as dev dependencies) and `"jsx": "react-jsx"` in `tsconfig.json`. Layering keeps business logic out of components: `controller.ts` (registry access), `keymap.ts` (keys and navigation), `layout.ts` (truncation, sizing, windowing), `format.ts` (all display text), `run.ts` (TTY gate and Ink lifecycle). `src/tui/run.ts` refuses to start without a TTY so pipes and CI never hang, and `runCli(["ui"])` still returns a helpful message if the command layer is reached directly.

**Testing:** `tests/tui.test.tsx` (26 tests) covers key mapping and help dismissals, selection clamping and initial focus on the active session, layout budgets, list windowing and small-terminal detection, presentation rows with empty and broken states, controller loading/switching/unknown-session/corrupt-registry behaviour, live shell rendering with simulated keypresses (arrow keys, `Enter`, `Tab`, `?`, `Esc`, `r`, `q`, `Ctrl+C`) through `ink-testing-library`, and the non-TTY entry-point gate. `npm test` passes **219 tests, 216 passed, 0 failed, 3 platform-specific tests skipped on Windows**; `npm run build` and `git diff --check` are clean. Keyboard behaviour was verified through the Ink test harness, not a real terminal.

**Limitations:** the workspace only lists, inspects and activates sessions - create, pause, resume and complete stay on the command line; no assessment, test, report or chat screens exist yet; the TTY gate means headless CI cannot exercise the real terminal loop, so interaction is proven by simulated keypresses; resizing is verified by the size hook and layout maths rather than a live resize event; and adding Ink brings React and the `yoga-layout` WASM renderer in as runtime dependencies.

## M12C — Assessment Workspace in the Terminal UI (implemented)

- [x] Workspace projection (`src/tui/workspace.ts`): pure `buildWorkspace`/`challengeStatusFor`/`emptyWorkspace` mapping the persisted session, manifest and evaluation report into challenge rows with status, tests and instructions. A written report is authoritative (`completed`, `partial`, `failed`, `blocked`, `no-tests`); before evaluation, running or paused sessions show every challenge as in progress.
- [x] Assessment panel (`src/tui/components/WorkspacePanel.tsx`, `ChallengeList.tsx`, `DetailLines.tsx`): active session state, difficulty, live countdown, challenge progress, a navigable challenge list with status badges, the selected challenge's documented behaviour, requirements and related tests, plus the last test run and report summary. Replaces the old `ContentPanel`.
- [x] Controller actions (`src/tui/controller.ts`): `workspace()`, `runTests()`, `submit()` and `inspectStatus()` call the same services as `repo-round test`, `submit` and `status` (`loadSession`, `getSessionStatus`, `runSessionTests`, `readEvaluationReport`, `submitAndEvaluate`), returning refreshed snapshot + workspace instead of throwing.
- [x] Live timer: countdown derived per frame from the persisted deadline, re-rendered once a second only while running, frozen while paused, and one reload at zero so `loadSession` reconciles the session to `expired`.
- [x] Keys and confirmation (`src/tui/keymap.ts`, `src/tui/format.ts`): `Tab` focus, `Up`/`k` and `Down`/`j` for sessions or challenges depending on focus, `t` tests, `i` status, `s` then `y`/`n`/`Esc` submit confirmation, `r` reload, `?` help.
- [x] Actions paint a busy message then run on the next tick, replacing shell state without restarting; failures and a missing active session are reported in the status bar.
- [x] Help text and `repo-round ui` documentation updated in `src/tui/messages.ts`, README, ARCHITECTURE and this plan.

**Implementation:** components stay presentational; every session/report read and every assessment action lives in `controller.ts`. The workspace always describes the **active** session, so an action can never target a session that is only selected in the sidebar.

**Testing:** `tests/tui-workspace.test.tsx` covers status derivation from reports and session state, workspace building and empty states, timer text for running/expired/paused sessions, progress and report formatting, challenge navigation and clamping, submit-confirmation gating, controller workspace/action behaviour against seeded sessions, and `ink-testing-library` shell tests for challenge navigation, `t`/`i`, `s`+`n`/`y`, and deadline reconciliation. `tests/tui.test.tsx` was updated for the new panel, help text and controller interface. `npm test` passes **238 tests, 235 passed, 0 failed, 3 platform-specific tests skipped on Windows**; `npm run build` and `git diff --check` are clean.

**Limitations:** statuses are exact only after evaluation; the challenge list shows the manifest's recorded difficulty rather than a per-challenge recommendation; actions are synchronous and briefly block the render loop; creating, pausing and resuming sessions stays on the command line; the AI candidate assistant lives in its own panel (M12D).

## M12D — Candidate Assistant in the Terminal UI (implemented)

- [x] Chat panel (`src/tui/components/ChatPanel.tsx`, `src/tui/format.ts`): the Candidate Assistant fills the main column when open, with a provider/model header, message count, wrapped user and assistant turns, a notice/error line and the message input. User turns are labelled `you` in the accent colour, assistant turns `assistant`, so roles stay distinct without colour.
- [x] Reuse, not reimplementation (`src/tui/controller.ts`): `chat(consent?)`, `askChat(question)` and `clearChat()` call `openAssistant`/`askAssistant`/`clearConversation` from `src/chat/`. The controller caches one assistant per session directory and never writes conversation state itself; the CLI `repo-round chat` command is unchanged.
- [x] View and keys (`src/tui/keymap.ts`): `c` opens chat from the workspace; inside chat plain letters type into the draft, `Enter` sends, `Backspace` edits, `Up`/`Down` and `PgUp`/`PgDn` (or `Ctrl+U`/`Ctrl+D`) scroll, `Ctrl+L` clears, `Ctrl+A` grants cloud consent, `Esc` returns to the workspace and `Ctrl+C` still quits.
- [x] Streaming and errors (`src/tui/AppShell.tsx`, `src/tui/chat.ts`): the question appears immediately with a `thinking...` placeholder, chunks append as they arrive, and the persisted conversation replaces the optimistic turn on completion. Provider failures, missing or finished sessions, consent requirements and store errors appear as panel errors instead of throwing; a turn counter discards late events.
- [x] Session isolation: the controller returns only the active session's conversation, and `applyChatSnapshot` resets messages, draft, pending turn, error and scroll whenever the session id changes, so history cannot leak between assessments.
- [x] Scrolling and wrapping: `wrapText` in `src/tui/layout.ts` word-wraps messages (preserving explicit newlines and hard-splitting long tokens); `sliceChatLines`/`chatMaxScroll` in `src/tui/chat.ts` clamp the visible window, and the shell reuses `chatPanelLines` for the same clamp so keys and panel cannot disagree.
- [x] Help and documentation updated in `src/tui/messages.ts`, README, ARCHITECTURE and this plan.

**Implementation:** `src/tui/chat.ts` holds pure reducers (`emptyChatState`, `applyChatSnapshot`, `insertChatText`, `backspaceChatText`, `beginChatTurn`, `appendChatChunk`, `finishChatTurn`, `failChatTurn`, `scrollChat`, `chatMaxScroll`, `sliceChatLines`); `ChatPanel.tsx` stays presentational; all provider, store and consent handling stays in the reused `src/chat` services behind `controller.ts`.

**Testing:** `tests/tui-chat.test.tsx` (23 tests) covers draft editing and limits, control-character rejection, streaming and failure transitions, session-switch isolation, scroll clamping and wrapping, chat key routing and consent gating, controller chat/consent/inactive/missing/clear behaviour with an injected `openChat`, and `ink-testing-library` shell tests for opening and leaving the panel, sending a question with a streamed answer, provider failures, the consent hint and `Ctrl+L`. `tests/tui.test.tsx` and `tests/tui-workspace.test.tsx` were updated for the extended keymap context and controller interface. `npm test` passes **261 tests, 258 passed, 0 failed, 3 platform-specific tests skipped on Windows** at the end of M12D; the current full suite is recorded in M12E.

**Limitations:** chat needs a running session and a configured provider - the panel reports the problem but cannot run `repo-round ai config`; cloud consent must be granted with `Ctrl+A` (or by starting with consent), because the TUI cannot prompt mid-turn; scrolling is line-based without a scrollbar; the automated suite uses an injected assistant, so no live provider round-trip runs in CI, and the typed response quality still depends on the user's own model and credentials.

## M12E — Multi-Session Integration & Regression Pass (implemented)

A focused pass over the complete M12 TUI + session architecture, with the four genuine defects found during it fixed and covered by a new integration suite.

- [x] Deferred assessment actions are bound to the session that was active when they were scheduled (`src/tui/AppShell.tsx`): `startTask` captures `snapshot.activeSessionId` and, on the deferred tick, compares it with `controller.load().activeSessionId`. If the active session changed, the action is cancelled with a status-bar message instead of running against a different assessment. This closes the window where pressing `t`/`i`/`s` and switching sessions within ~20 ms could run the action on the wrong session.
- [x] Switching sessions invalidates in-flight chat (`src/tui/AppShell.tsx`): `activate-selection` now increments the turn counter, resets `chatInfo` and applies an empty snapshot with the new session id, so a reply still streaming for the previous assessment can never render in the new panel.
- [x] Late chat events are ignored once no turn is in flight (`src/tui/chat.ts`): `finishChatTurn` and `failChatTurn` return the state unchanged when `generating` is false, making the turn counter and the reducer agree. The chat panel error path uses a plain error update instead of `failChatTurn`, so an unavailable snapshot still reports its message.
- [x] `clearChat` only ever clears the active session (`src/tui/controller.ts`): it refreshes `chat()` first and returns that snapshot when the assistant is unavailable or no assistant is cached, so a cached assistant left over from a previous session cannot have its history deleted by mistake.

**Integration coverage:** `tests/tui-integration.test.tsx` (8 tests) drives the real registry, session store, manifest and conversation store through `createTuiController`, with an injected assistant that only supplies provider/profile/conversation fields:

1. Two sessions coexist; the most recently registered is active; activating each shows only its own challenges.
2. Switching back restores the correct challenges and remaining time (55 min vs 45 min from different start times/durations).
3. `inspectStatus` reports the active session's state and remaining time, and `runTests` on one session leaves the other's `session.json` byte-identical.
4. Chat history is per session; clearing one session's conversation leaves the other's messages and `assistant.json` intact.
5. Paused, expired and completed sessions report the assistant as unavailable (`chat-session-inactive`, with the reason), resume makes it available again, and a running session still works after visiting inactive ones.
6. A provider `ChatError` surfaces as `chat-provider-error` with empty messages, leaves `session.json` byte-identical and the workspace intact.
7. A turn begun in one session is dropped when the snapshot switches (`finishChatTurn`/`failChatTurn` return the same state), while the same turn still completes normally in its own session.
8. CLI `sessions`, `sessions switch` and `status` still work on the same repository after TUI activation, workspace and chat activity.

**Verification:** `npm run build` clean; `npm test` passes **269 tests, 266 passed, 0 failed, 3 platform-specific tests skipped on Windows** (the 3 skips are pre-existing Windows-only platform cases); `git diff --check` clean.

**Remaining limitations:** the integration suite injects the assistant, so no live provider round-trip runs in CI; the session-switch race is covered at the reducer and controller level rather than by a timed shell test; session creation, pause and resume still happen on the command line; scrolling stays line-based.

## M12F — Final Polish & Compatibility Pass (implemented)

A verification-led pass over the finished Ink TUI: the M12B–M12E behaviour was audited first and only demonstrated gaps were changed.

- [x] UX audit, no speculative redesign: resizing already reflows through `useTerminalSize` (`resize` listener on stdout, `FALLBACK` of 80x24, guarded against missing stream fields); below `40x12` the shell paints "Terminal too small" with "Resize to at least 40 columns by 12 rows, or press q to exit." instead of mangling the layout; the root box is pinned to the live `columns`x`rows`; the title, footer hint and every status-bar segment are truncated with `truncateText`, and chat bodies word-wrap with `wrapText`. Empty and confirmation states were already present: `EMPTY_CHAT_HINT` for a fresh conversation, the `N message(s)` counter, the `thinking...` placeholder while the first chunk is pending, the `Confirm submit (y/n)` status segment, and the "The active session changed, so that action was cancelled." notice. Timer visibility was already covered by the per-second countdown plus the one-shot expiry reload.
- [x] Graceful exit: `src/index.ts` only assigns `process.exitCode` and never calls `process.exit`; `AppShell.quit()` calls the optional `onExit` hook and then Ink's `exit()`; `run.ts` renders with `exitOnCtrlC: false` so `Ctrl+C` reaches the keymap, and `waitUntilExit()` resolves before the process ends. Exiting mid-generation abandons the stream without writing: conversations are persisted by `askAssistant` only on completion, so a quit cannot leave a half-written turn.
- [x] Verified non-interactive behaviour (Windows, Node 24): `repo-round --version` -> `0.1.0`, exit 0; `repo-round ui` without a TTY -> the non-interactive message, exit 1; `repo-round ui --help` -> usage, exit 0; `repo-round ui versions` (unknown option) -> error plus help, exit 1; `repo-round sessions` still runs normally, exit 0.
- [x] CI now covers both supported Node lines: `.github/workflows/ci.yml` matrix is `os: [ubuntu-latest, windows-latest, macos-latest]` x `node: [22, 24]` (previously Node 22 only), so Linux and macOS are exercised by CI on both releases.

**Verification:** the complete suite passes unchanged on both supported runtimes on Windows — Node **v24.13.0** and Node **v22.24.0** (`npx --yes node@22`), each reporting **269 tests, 266 passed, 0 failed, 3 platform-specific skips, 52 suites**. A source scan for APIs newer than Node 22 (`structuredClone`, `Array.fromAsync`, `Object/Map.groupBy`, `Promise.withResolvers`, `process.getBuiltinModule`, `import.meta.dirname`/`filename`, `toSorted`, `toReversed`, `findLast`, `isWellFormed`, `AbortSignal.any`, `using`, `Symbol.dispose`, bare `require(`) found no real usages — only prose in comments and messages. Runtime dependencies resolve cleanly to 12 direct packages (11 libraries plus `zod`); `npm pack --dry-run` reports **135.6 kB packed / 554.7 kB unpacked / 114 files** including `python/source_transformer.py`, and `dist/src/index.js` still starts with `#!/usr/bin/env node`.

**Limitations:** Linux and macOS are verified through the CI matrix rather than a local run, and this pass could not open a real TTY session, so interactive rendering, resize and live provider streaming remain verified by `ink-testing-library` and the injected assistant rather than by hand. The TUI still cannot create, pause or resume sessions, cannot run `repo-round ai config`, and requires `Ctrl+A` consent for cloud providers.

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
| M11E Multi-Session Management | backend complete, CLI only (`src/session/registry.ts`, `src/session/lifecycle.ts`, `tests/multi-session.test.ts`); no TUI |
| M12B Terminal UI Foundation | complete (`src/tui/`, `tests/tui.test.tsx`): persistent Ink shell, session sidebar, panel and status bar over the session registry |
| M12C Assessment Workspace | complete (`src/tui/workspace.ts`, `WorkspacePanel.tsx`, controller actions, `tests/tui-workspace.test.tsx`): challenge list and statuses, instructions, live countdown, test results and run/inspect/submit actions |
| M12D Candidate Assistant in the Terminal UI | complete (`src/tui/chat.ts`, `ChatPanel.tsx`, controller chat actions, `tests/tui-chat.test.tsx`): streaming chat panel, per-session history, consent gating and view switching over the existing assistant service |
| M12E Multi-Session Integration & Regression Pass | complete (`tests/tui-integration.test.tsx`): session-switch safety for deferred actions and in-flight chat, active-session-only clearing, and end-to-end isolation across registry, session store and conversation store |
| M12F Final Polish & Compatibility Pass | complete: no speculative redesign, verified on Node 22 and 24 with identical results, CI matrix extended to Node 22+24 across Windows/Linux/macOS, non-interactive exits and package contents checked |

Update this table at the end of each milestone.

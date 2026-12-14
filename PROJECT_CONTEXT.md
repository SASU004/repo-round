# Repo Round — Project Context & Handoff

> Use this document as the source of truth when starting a new ChatGPT/OpenCode conversation about Repo Round. It captures the product intent, decisions, proposed architecture, development workflow, constraints, and unresolved questions as of 10 December 2026.

## 1. Product identity

**Name:** Repo Round  
**CLI command:** `repo-round`  
**Proposed npm package:** `repo-round` (availability has not yet been checked)  
**Proposed GitHub repository:** `repo-round` (actual owner/account not yet chosen)  
**Category:** Local-first CLI tool for generating timed, AI-assisted code-comprehension/coding assessments from existing codebases.

Never call the product “Repo Run.” The correct name is **Repo Round**.

### One-line description

**Turn an existing codebase into a timed, AI-assisted coding assessment.**

### Product description

Repo Round is a local-first CLI tool that analyses an existing project, selects suitable pieces of code, creates an isolated assessment copy with selected implementations made incomplete, generates assignment instructions and prepares executable tests. The developer solves the resulting assessment in their preferred editor within a configurable time limit. The original project remains untouched.

### Product philosophy

Practise realistic code-comprehension/coding assessment rounds using real codebases instead of solving disconnected, predefined questions.

## 2. The intended product is — and is not

The core inspiration is an **AI-assisted code-comprehension/coding assessment round**, similar in broad format to the kind of repository-based assessment the user has seen associated with Amazon.

The candidate is given an existing codebase that has been transformed into an assessment. Some selected code implementations are incomplete or missing. The candidate receives task instructions/specifications and test cases, edits the code, and runs tests to check whether the implementation behaves correctly.

Repo Round is **not** intended to be:
- A generic AI code reviewer.
- A code-quality scoring tool.
- A debugging interview simulator.
- A chatbot that merely asks questions about a repository.
- A LeetCode-style bank of unrelated predefined problems.
- A VS Code extension as the primary product.
- A website or hosted SaaS platform for the initial MVP.

Do not drift back toward those interpretations. The main experience is a generated, incomplete, runnable project that the user must complete under timed assessment conditions.

### Role of AI

There are two separate AI-related concepts:

1. **Assessment generation:** Repo Round can optionally use an LLM to understand the source project, improve challenge descriptions, produce richer assignment instructions and suggest additional test candidates. The LLM layer is provider-agnostic (Vercel AI SDK behind an extensible registry), uses user-supplied credentials, and is optional: deterministic analysis, generation, test execution and scoring must keep working without it.
2. **Candidate assistance:** Repo Round plans a native, read-only **Candidate Assistant AI** through `repo-round chat`. It explains code/architecture/concepts/errors and offers progressive hints using only candidate-workspace and candidate-facing assignment context. It must never receive reference solutions or private tests, execute shell commands or modify files. Candidates may still use their own AI assistant in VS Code, Cursor, Windsurf, Vim or another editor; Repo Round remains editor-independent and does not control or inject prompts into those tools.

Do not make Repo Round depend on controlling or injecting prompts into Copilot. The CLI should be editor-independent.

## 3. Expected user experience

### Install

```bash
npm install -g repo-round
```

### Enter an existing supported project

```bash
cd my-python-project
```

### Generate and start an assessment

```bash
repo-round start
```

Repo Round should then:
1. Detect and inspect the current project.
2. Analyse its structure and identify suitable code to turn into challenges.
3. Generate an isolated assessment workspace.
4. Create incomplete versions of selected implementations.
5. Generate clear task instructions/README content.
6. Prepare executable tests and validate the assessment where possible.
7. Store assessment/session metadata.
8. Start the configured timer once the assessment is ready and clearly announce that the round has started.

The terminal should show an assessment-ready banner, duration, challenge count, test count, workspace path, remaining time, and the commands available to the candidate.

Example (illustrative, not a locked UI design):

```text
REPO ROUND — AI-ASSISTED CODING ASSESSMENT

Analysing repository ................. DONE
Selecting challenge targets .......... DONE
Generating assessment ............... DONE
Preparing test environment ........... DONE

ASSESSMENT READY
Duration:   60 minutes
Language:   Python
Challenges: 4
Workspace:  ./repo-round-session/candidate-workspace/

Your assessment starts NOW.
TIME REMAINING: 59:59

Open the candidate workspace in your preferred editor.

Commands:
  repo-round test
  repo-round status
  repo-round submit
```

### Candidate workspace example

The exact internal layout is not final, but the intended shape is:

```text
my-python-project/
├── src/
├── tests/
├── requirements.txt
└── repo-round-session/
    ├── README.md
    ├── candidate-workspace/
    │   ├── src/
    │   └── tests/
    ├── assessment.json
    └── results/
```

The candidate opens `candidate-workspace` in any editor and works there. The original project is not modified.

### Candidate commands

```bash
repo-round start     # Generate and start an assessment
repo-round test      # Run assessment tests against candidate code
repo-round status    # Show session state and remaining time
repo-round submit    # End/submit the assessment and generate a report
```

These are the proposed core commands. Exact CLI flags and command semantics can be refined during implementation. A separate `repo-round generate` command may be useful later, but the primary simple workflow is `repo-round start`.

### Timer behaviour

- Default duration discussed: 60 minutes; duration should ultimately be configurable.
- Timer should visibly count down in the terminal.
- The timer starts after generation/preparation succeeds and Repo Round announces that the assessment has begun.
- Store a start timestamp/deadline in session metadata so closing the terminal does not reset the timer. `repo-round status` should calculate remaining time from the saved deadline.
- No permanent background daemon is required just to preserve the deadline.
- For the local practice MVP, the timer is a convenience/discipline mechanism, not tamper-proof proctoring. A determined user can modify local files or system time.

## 4. Core MVP features

1. **CLI-first workflow:** Install once and start an assessment from a project directory.
2. **Repository analysis:** Inspect a supported Python repository, identify source files, functions/classes and relevant tests/dependencies.
3. **Challenge selection:** Find suitable pieces of code to turn into incomplete implementations.
4. **Incomplete implementation generation:** Create candidate-facing code with selected functions/implementations removed or replaced by TODOs/stubs while preserving the surrounding project as much as possible.
5. **Assignment generation:** Produce a README/specification that clearly explains required behaviour without giving away the implementation.
6. **Test preparation:** Reuse appropriate existing tests and/or generate additional tests. Tests should check the requested behaviour.
7. **Assessment validation:** Before presenting a generated challenge, run its tests against the original/reference implementation to verify that the assessment is not inherently broken.
8. **Isolated candidate workspace:** Work on a separate copy; never edit the source repository.
9. **Session management and timer:** Track start time, deadline, state and commands.
10. **Test execution:** Let candidates run tests from the CLI and see useful concise results.
11. **Submission and report:** Produce a report with test outcomes, completion status and relevant assessment results.

### Scope discipline

Start with Python repositories only. Do not attempt to support Python, C++, Java, JavaScript and every other language in the first version. Do not add a website, hosted backend, VS Code extension, dashboard, accounts, multiplayer, remote proctoring or elaborate multi-agent architecture to the MVP.

## 5. Challenge-generation principles

This is the hardest and most important part of the product.

Do **not** randomly delete arbitrary chunks of code. That can break unrelated modules and produce impossible assessments.

For the first version, prefer challenge targets that are:
- Self-contained functions or small, understandable units.
- Clear about inputs, outputs and expected behaviour.
- Covered by existing tests or suitable to test deterministically.
- Relatively isolated from complex side effects and external services.
- Replaceable without destroying the entire project structure.

The generator should understand enough surrounding code and dependencies to choose safe targets. A later milestone extends this to multi-file and interconnected challenges through the **Difficulty-Aware Interconnected Assessment Engine**, documented in `ARCHITECTURE.md`. In that model a challenge is a localized modification to a working application, one shared candidate workspace evolves across all challenges, and challenges, dependencies and tests are connected through explicit many-to-many relationships. It is design-only; no part of that engine is implemented yet.

The candidate-facing copy should retain relevant imports, signatures, interfaces and surrounding code. Only selected implementation bodies should become incomplete, unless the generated task explicitly requires broader changes.

### Difficulty levels (planned)

The planned engine assigns each generated assessment one difficulty band and derives the rest of the plan from it:

- **Easy** — predominantly independent changes. Each challenge is one localized edit with one or two direct tests, and no test needs more than one challenge.
- **Medium** — pairwise dependencies. Challenges are connected in pairs, and at least one test only passes when both challenges are fixed.
- **Hard** — multi-component dependencies. A challenge spans several connected parts of the application across at least two files, and some tests require two or three challenges to be fixed together.

Hard difficulty comes from reasoning and dependency structure, not from writing more code. Every challenge keeps a small edit budget, and a plan that would exceed the total changed-share cap is rejected and regenerated. The derived time budget uses the difficulty band, the number of localized edits, the dependency graph and the expected interaction complexity; `--duration` remains an explicit override. All of this is documented in `ARCHITECTURE.md` and implemented as M11 (`src/plan/` and `--difficulty`); some items remain partial as noted in `DEVELOPMENT_PLAN.md`.

### Tests and reference implementation

- Keep reference/original implementations separate from the candidate workspace.
- Never intentionally copy reference solutions into candidate-visible files.
- Validate generated tests against the original implementation before accepting a challenge.
- The tests should fail appropriately when the candidate implementation is absent/incomplete, then pass when the expected behaviour is implemented.
- Existing project tests may be reusable, but the tool must determine which tests are relevant to the selected challenge.
- Generated tests should be reviewed/validated; do not assume an LLM-generated test is correct merely because it runs.

**Local security limitation:** Since everything is on the user's machine, this is a practice tool, not a secure hiring/proctored assessment platform. A determined user can inspect local files, hidden tests or reference material if they can access them. Strong hidden-test secrecy would require a trusted remote evaluator, which is explicitly outside the initial local-first MVP.

## 6. Technical direction (proposed, not all choices final)

### Product implementation

- **Language/runtime:** TypeScript + Node.js.
- **Distribution:** npm package and global CLI command.
- **Initial assessed language:** Python.
- **Parsing:** Tree-sitter or a suitable Python AST/parser approach to identify functions/classes and relevant structure. Exact parser/library choice remains open.
- **Testing:** Pytest initially, or detect and use an existing project test framework where practical.
- **Session state:** JSON metadata initially.
- **Isolation:** Independent copy or Git worktree; choose the safest cross-platform implementation after a prototype.
- **AI framework (planned):** Vercel AI SDK 7.1 behind an extensible provider registry, with Zod for structured output validation. Verify the latest stable compatible versions before implementation.
- **Runtime (planned):** AI SDK 7.1 targets Node.js 22+ and ESM. The current TypeScript/Node project is CommonJS with `engines.node >= 20`; the runtime and module migration must be reviewed and completed before AI integration.
- **Credentials (planned):** OS credential-storage abstraction with environment-variable support. Secrets must never enter project files, candidate workspaces, manifests, sessions, reports or logs.

Repo Round's implementation language is distinct from the languages of repositories it can assess. Building the CLI in TypeScript does not prevent it from assessing Python projects.

### Proposed logical components

1. CLI command layer.
2. Repository detector/scanner.
3. Python source analyser/parser.
4. Challenge-target selector.
5. AI integration layer containing two separate systems: the Assessment Generator AI (assessment-generation context, prompts, structured outputs and permissions) and the Candidate Assistant AI (read-only candidate context and progressive hints via the planned `repo-round chat`).
6. Challenge/incomplete-code generator.
7. Assignment/instruction generator.
8. Test discovery/generation/validation engine.
9. Candidate workspace creator/isolation layer.
10. Session manager and timer.
11. Test runner/evaluator.
12. Report generator.

Keep CLI logic separate from assessment-generation logic so an editor extension could be added in the future without rewriting the core. However, do not build the extension now.

### LLM/provider strategy

Repo Round's AI integration is planned around **Vercel AI SDK 7.1** as the primary framework, behind an extensible provider registry. The architecture is provider-agnostic so users are not locked into one vendor and Vercel AI Gateway is not required. The latest stable compatible package versions must be verified before implementation. AI SDK 7.1 targets Node.js 22+ and ESM; the current CommonJS project needs a reviewed runtime/module migration before integration.

Two separate AI systems are planned, with separate prompts, context builders, responsibilities, permissions and configurable models:
- **Assessment Generator AI:** repository-context understanding, challenge description and structured metadata generation, assignment improvements, additional test-case suggestions and other assessment-quality improvements. It must not directly modify the original repository; the deterministic transformation engine creates stubs and reference copies. Structured outputs are Zod-validated, and suggested tests must pass the existing validation pipeline.
- **Candidate Assistant AI:** the planned `repo-round chat` command provides interactive terminal chat, streaming responses, persistent conversation history and context-aware explanations of code, architecture, concepts and errors. It gives progressive hints rather than complete solutions. Its context is limited to the candidate workspace, candidate-facing assignment information and conversation history; it has no reference-solution access, no private-test access, no arbitrary filesystem access, no shell execution and no file modification. Retrieval is bounded and deterministic and reuses the existing repository analyzer; no vector database or embedding infrastructure is planned for the MVP.

Planned provider registry:
- **Official adapters:** `@ai-sdk/openai`, `@ai-sdk/anthropic`, `@ai-sdk/google`, `@ai-sdk/deepseek`.
- **Community/adapters:** `@openrouter/ai-sdk-provider` (including free models where available), `ai-sdk-ollama` for local Ollama, and other compatible integrations.
- **Compatible/custom endpoints:** `@ai-sdk/openai-compatible` for LM Studio, self-hosted servers and custom OpenAI-compatible APIs, plus an extensible adapter interface for additional providers.

Users select providers and models and supply their own credentials or local endpoints, including separate models for assessment generation and candidate assistance. Local providers such as Ollama and LM Studio support the local-first/no-mandatory-paid-API goal. Cloud providers may charge the user directly and are subject to their own terms and model availability; users must be informed that cloud inference receives the code context sent to it. Free models are supported where offered, but permanent availability is not promised. A future `repo-round config` command will manage provider selection, model selection, API keys and local endpoints. Credentials use an OS credential-storage abstraction with environment-variable support and must never be written to project files, candidate workspaces, manifests, sessions, reports or logs. No telemetry is enabled by default.

Constraints:
- Existing deterministic analysis, generation, test execution and test-based scoring remain functional without any AI provider.
- All structured AI output must be schema-validated before use.
- LLM-generated tests must pass the existing validation pipeline.
- LLMs must never directly modify the original repository.
- Final scoring stays deterministic and test-based; no subjective code-quality judgment.
- Provider failures, timeouts or missing credentials must not corrupt sessions or prevent deterministic features.
- Application-level path and permission restrictions enforce candidate context isolation; system prompts provide behavioural guidance but cannot guarantee a model will never reveal a complete solution.
- Repository contents are treated as untrusted input.

**Important distinction:** The user's DeepSeek V4.1 Flash Free access inside OpenCode is for developing Repo Round. It does not automatically provide API access or free inference to people who install the published Repo Round CLI. Users need their own supported local model or provider credentials unless a separately supported free option exists.

Tests should run locally and should not need an LLM after assessment generation.

## 7. Distribution and publishing

Recommended approach: **GitHub for source/development + npm for CLI distribution.**

- GitHub repository: source code, documentation, issues, pull requests, releases and CI.
- npm: users install the TypeScript/Node.js CLI with `npm install -g repo-round`.
- PyPI is not required because Repo Round itself is planned as a Node/TypeScript tool. Pytest/Python are used to inspect/run the assessed Python project, not to distribute Repo Round.

Before publishing, verify that the npm package name `repo-round` is available and that the GitHub repository name is available. Neither name availability nor package ownership has been confirmed yet.

No website or hosted backend is needed for the initial version.

Potential later additions: GitHub Actions, tagged GitHub releases, cross-platform standalone binaries, and support for more assessment languages.

## 8. Original-project safety and workspace layout

Non-negotiable rule: **Never modify the original user repository.**

Create an independent candidate workspace. Keep any reference/original solutions outside candidate-accessible paths. Avoid modifying the user's Git state or overwriting pre-existing `repo-round-session` data. Define safe behaviour if a session directory already exists (for example, ask for a different path or create a uniquely named session rather than silently overwrite).

The precise internal directory layout and cleanup policy remain to be designed. The example layout above is conceptual.

## 9. Development using OpenCode

The user plans to build Repo Round with **OpenCode** as the coding agent and **DeepSeek V4.1 Flash Free** as the primary model available inside their OpenCode setup.

OpenCode should be used incrementally. Do not ask it to build the entire product in one enormous prompt.

### Estimated implementation effort (rough planning estimates)

These are estimates, not guarantees:
- First prototype: around 12–18 focused iterations.
- Functional CLI MVP: around 30–40 iterations.
- More reliable v1: around 45–60 iterations.

A previous estimate put the CLI-only MVP at roughly 36–50 iterations. Use about 40 focused iterations as a planning baseline, but judge progress by working milestones rather than a fixed iteration count. The former VS Code-extension estimate is obsolete because the extension is not part of the current plan.

### Suggested OpenCode workflow

For every task:
1. Inspect the existing implementation and relevant docs.
2. Identify only the relevant files.
3. Implement one focused milestone/task.
4. Run relevant tests/build checks.
5. Report changed files and concrete test results.
6. Do not begin the next milestone until instructed.
7. Commit working milestones to Git.

Use fresh OpenCode sessions at meaningful milestone boundaries when the old conversation has accumulated irrelevant context. Update the project plan before starting a new session so work can resume without re-explaining everything.

### Token-efficiency rules

- Avoid reading the entire repository unnecessarily.
- Never dump `node_modules`, virtual environments, lockfiles or generated build output unless a specific issue requires it.
- Use targeted searches and file ranges.
- Avoid rereading unchanged files.
- Keep terminal outputs concise; show relevant errors and test summaries.
- Make focused edits rather than rewriting whole files.
- Do not repeat completed architectural discussions.
- Keep project instructions concise; huge `AGENTS.md` files consume context on every task.
- Do not install many plugins/MCP servers without a concrete need.

## 10. OpenCode context-management setup

The user shared the Dynamic Context Pruning (DCP) plugin for OpenCode:

```bash
opencode plugin add @tarquinen/opencode-dcp@latest
```

Important setup details discussed:
- This is an OpenCode plugin installation, not a dependency of Repo Round.
- Run the command in a normal terminal; it does not need to be run inside the Repo Round project directory.
- It is intended to be available globally across OpenCode projects after installation/restart.
- DCP's `/dcp` command is an optional context/statistics panel, not a command that must be run after every conversation.
- `/dcp-compress` is a manual compression request; normal automatic behaviour is intended to run in the background according to the plugin's configuration.
- The user explicitly does **not** want to change OpenCode's default compaction settings now.
- DCP installation was discussed, but the user has not explicitly confirmed that installation succeeded. Confirm before assuming it is active.
- DCP's maintainers indicate that newer context-management work has moved toward Sleev. Sleev is a possible later experiment, not part of the current setup.
- Codebase-indexing tools, additional MCP servers and other context plugins are postponed. Do not add them without a demonstrated need.

Current intended lean setup:
- OpenCode.
- DeepSeek V4.1 Flash Free in OpenCode.
- DCP plugin if installation succeeds.
- Leave default OpenCode compaction settings unchanged.

## 11. Project documentation to create before application code

Before implementing application functionality, create these four files at the project root:

```text
repo-round/
├── AGENTS.md
├── PRODUCT.md
├── ARCHITECTURE.md
├── DEVELOPMENT_PLAN.md
└── ...application files later
```

Their jobs:

### `AGENTS.md`

Concise instructions for any coding agent working on the project. It should state:
- Product name is Repo Round, never Repo Run.
- Local-first, CLI-only MVP.
- Python assessment support initially.
- Never modify the original repository.
- Keep candidate code and reference implementations separate.
- Validate tests against reference/original behaviour.
- Avoid unnecessary dependencies, unrelated features and rewrites.
- Inspect only relevant files and keep outputs concise.
- Follow inspect → implement → test → report; do not advance milestones without instruction.

### `PRODUCT.md`

Product purpose, target users, the exact assessment experience, core features, non-goals and MVP boundaries. It must clearly distinguish this from a code reviewer, generic chatbot quiz or LeetCode clone.

### `ARCHITECTURE.md`

Proposed components, data flow, repository isolation, candidate/reference separation, provider abstraction, challenge generation, test validation, session/timer handling and report generation. Mark unresolved design choices as open rather than pretending they are settled.

### `DEVELOPMENT_PLAN.md`

Milestones, scoped tasks, acceptance criteria, test requirements and statuses (not started / in progress / complete). Update at the end of each milestone.

A prompt to give OpenCode for the first documentation-only iteration:

```text
Before implementing application code, create AGENTS.md, PRODUCT.md,
ARCHITECTURE.md and DEVELOPMENT_PLAN.md for Repo Round.
Use the product context supplied in this conversation. Keep all four
files concise and consistent. The product is a local-first CLI tool
that transforms existing Python repositories into timed,
AI-assisted code-comprehension/coding assessments with incomplete
implementations, assignment instructions and executable tests.
It is not a code reviewer, chatbot quiz or VS Code extension.
Never modify the user's original project; isolate candidate code and
reference solutions. Do not install dependencies or implement
application functionality yet. After creating the files, summarize
their contents and list any unresolved design decisions.
```

The project documentation (`AGENTS.md`, `PRODUCT.md`, `ARCHITECTURE.md`, `DEVELOPMENT_PLAN.md`) exists and is maintained in the repository. Milestones M1–M10 are implemented. Do not re-create or reset the documents.

## 12. Current status

### Decided
- Product name: Repo Round.
- CLI command: `repo-round`.
- Product is CLI-first and standalone; no VS Code extension for MVP.
- No website or hosted backend for MVP.
- TypeScript + Node.js for the product implementation.
- Python repositories supported first.
- Generate a separate incomplete assessment workspace from an existing project.
- Generate instructions and executable tests.
- Candidate works in any preferred editor.
- Timer starts after assessment generation is ready; deadline persists in session metadata.
- Original project must remain untouched.
- GitHub for development/source; npm for distribution; PyPI not needed for this implementation language.
- Development via OpenCode + DeepSeek V4.1 Flash Free.
- Keep OpenCode default compaction unchanged; DCP is the only context plugin currently being considered/installed.
- Milestones M1–M8 are implemented: repository analysis, challenge selection, incomplete-code generation, assignment generation, test preparation/validation, sessions/timer, test execution, deterministic evaluation and JSON/Markdown reports.
- AI integration is implemented with Vercel AI SDK 7.1, an extensible provider registry, Zod structured outputs, an OS credential abstraction, the Assessment Generator AI and the read-only Candidate Assistant AI (`repo-round chat`).
- M9D added shared filesystem guardrails, prompt-injection boundaries, response guardrails, conversation isolation and adversarial security tests.
- Final integration (M10) is implemented: Node.js/ESM compatibility, cross-platform CI verification, provider integration testing with mocked providers, npm package validation, release preparation and end-to-end hardening.
- The Difficulty-Aware Interconnected Assessment Engine is documented in `ARCHITECTURE.md` and implemented as M11: localized modifications instead of function re-implementation, one shared evolving candidate workspace, explicit challenge/dependency/test links, difficulty classification, a derived time budget with a `--duration` override, and unique-test scoring. It is opt-in through `--difficulty`; without it the earlier selection and generation paths are unchanged.

### Not yet done / not confirmed
- Live provider calls were not executed as part of the automated suite; Linux and macOS are covered by the CI configuration but were not run locally.
- The project is ESM with `engines.node >= 22`.
- AI provider adapters, credential storage, the provider registry, `repo-round config` and `repo-round chat` exist.
- No GitHub repository has been confirmed as created.
- No npm package has been published.
- The npm package name `repo-round` has not been checked for availability/reserved status.
- DCP installation success has not been confirmed.
- No final default LLM provider/model has been selected; the Vercel AI SDK/registry architecture is established.
- No final strategy for handling existing project dependencies/virtual environments has been chosen.
- Challenge selection uses deterministic heuristics implemented in M3; further tuning remains open.
- Scoring uses equal test weighting implemented in M8; subjective or weighted rubric scoring remains out of scope.
- M11 is implemented but not fully calibrated. Difficulty feature weights, band thresholds and time-budget coefficients are provisional and await calibration against real repositories; dependency inference for dynamic Python remains heuristic (call edges and shared symbols only); and combination tests are derived from dependency links rather than newly generated bodies.

## 13. Important open design questions for later

Resolve these as implementation reveals the need; do not block the initial docs-only step on them:
1. How to classify a Python repository and locate its real source root/test framework.
2. Whether to use Python's built-in AST, Tree-sitter, or both for source analysis.
3. How to create a clean independent copy or Git worktree safely across Windows/macOS/Linux.
4. How to handle dependencies: reuse the user's environment, create a candidate virtual environment, or provide a documented setup step.
5. How to choose challenge targets and determine challenge count/difficulty. **Answered by the documented design:** the Difficulty-Aware Interconnected Assessment Engine in `ARCHITECTURE.md` defines the selection model, difficulty classification and budget derivation, with empirical calibration still open.
6. When to reuse existing tests versus generate new ones, and how to validate generated tests robustly.
7. How to preserve project behaviour while stubbing selected functions.
8. How to configure Vercel AI SDK providers (official, OpenRouter, Ollama/local, OpenAI-compatible/custom), store credentials with the OS abstraction/environment fallback, and configure separate models for assessment generation and candidate assistance without making paid API access mandatory.
9. How the CLI behaves if generation fails, time expires, the user closes the terminal, or an old session directory exists.
10. What the initial report should contain and how much scoring is justified by available evidence.

## 14. Instructions for a new ChatGPT conversation

When this document is provided in a new chat, treat it as the authoritative project context. Do not ask the user to repeat decisions already recorded here.

The assistant should:
- Keep the product named Repo Round.
- Preserve the exact product intent: repository-derived, incomplete, timed coding/comprehension assessments with runnable tests.
- Avoid reverting to code review, debugging interviews, generic quizzes, VS Code extension development or a website.
- Be direct and concise, but explain technical decisions when needed.
- Help the user drive OpenCode one milestone/iteration at a time.
- Give copy-paste-ready OpenCode prompts only for the current milestone, not enormous all-at-once prompts.
- Prioritize safe isolation, reliable challenge generation and valid tests over UI polish or extra features.
- Distinguish confirmed decisions from proposals and unresolved questions.
- Never claim that the user's OpenCode free model quota is available to Repo Round's end users.

**Immediate next action:** Milestones M1–M10 are complete. Before the first public release, run the CI matrix and follow the release steps in `DEVELOPMENT_PLAN.md`. Do not implement LLM scoring or subjective code-quality evaluation.

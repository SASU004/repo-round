# Repo Round — Product

**One line:** Turn an existing codebase into a timed, AI-assisted coding assessment.

## Purpose

Repo Round lets developers practise realistic coding-assessment rounds using their
own codebases instead of disconnected, predefined problems. It analyses a project,
turns selected implementations into incomplete challenges, generates instructions
and executable tests, then runs the result as a timed assessment.

The original repository is never modified.

## Target Users

- Developers preparing for repository-based coding assessments.
- Developers who want to practise code comprehension on real projects.
- Maintainers or interviewers who want a local, lightweight practice tool.

Not a hiring platform. The local MVP is a practice tool, not tamper-proof proctoring.

## Core Features

1. **CLI-first workflow** — run `repo-round` inside an existing project.
2. **Repository analysis** — detect source files, functions/classes, tests and dependencies.
3. **Challenge selection and difficulty planning** — choose safe, mostly self-contained targets, then connect them into an easy, medium or hard assessment plan.
4. **Incomplete implementation generation** — remove/stub selected bodies while keeping signatures, imports and surrounding code, so each challenge is a small localized change inside one working application.
5. **Assignment generation** — README/spec describing required behaviour without revealing the solution.
6. **Test preparation** — reuse existing tests where suitable and/or generate new ones.
7. **Validation** — run generated tests against the reference implementation before presenting a challenge.
8. **Isolated workspace** — candidate works on a separate copy; the source repo is untouched.
9. **Session + timer** — persisted start time/deadline, remaining time, session state.
10. **Test execution** — candidates run tests from the CLI.
11. **Submission + report** — test outcomes, completion status, dependency-aware assessment results, unique-test scoring and the time budget actually granted.
12. **Assessment Generator AI (planned, optional)** — repo-context understanding, challenge
    descriptions, assignment improvements, structured metadata and additional test suggestions.
13. **Candidate Assistant AI (planned)** — a read-only terminal assistant for code explanation,
    architecture questions, errors and progressive hints during an active assessment.

## Commands (MVP)

```bash
repo-round start    # Analyse project, generate assessment, start timer
repo-round test     # Run assessment tests against candidate code
repo-round status   # Show session state and remaining time
repo-round submit   # End the round, evaluate and generate reports
repo-round report   # Show the final assessment report and its locations
repo-round config   # Planned: configure AI provider, model, credentials and endpoints
repo-round chat     # Planned: read-only candidate assistant during an active assessment
```

## Expected User Experience

1. `cd my-python-project`
2. `repo-round start`
3. Tool analyses the project, generates an isolated assessment and validates it.
4. Terminal announces the round has started and shows difficulty, duration, challenge
   count, workspace path and remaining time.
5. Candidate opens `candidate-workspace` in any editor and implements the missing code.
6. Candidate runs `repo-round test`, checks `repo-round status`, finishes with `repo-round submit`.
7. Optionally, the candidate uses the planned `repo-round chat` assistant for code explanation,
   concept clarification and progressive hints without receiving a finished solution.
8. Evaluation writes `results/report.json` and `results/report.md` with test results and completion status.
9. Candidate reviews the result with `repo-round report` and can open either report file directly.

The timer starts only after generation/validation succeeds; the deadline is stored in
session metadata so closing the terminal does not reset it.

AI assistance is optional, and Repo Round has two separate AI systems. The **Assessment
Generator AI** may enrich assessment generation; the **Candidate Assistant AI** supports the
candidate through the planned `repo-round chat` command. They use separate prompts, context
policies, responsibilities and permissions. Repo Round works with its deterministic analysis,
generation and test-based scoring alone; a configured provider can optionally improve
descriptions, instructions and test candidates.

## Initial MVP Scope

- TypeScript + Node.js CLI distributed via npm.
- Python repositories only.
- Pytest (or detected existing framework) for test execution.
- One local assessment at a time.
- Provider-agnostic AI integration with user-selected models and bring-your-own credentials;
  local inference must remain possible without a paid API.
- Planned AI framework work includes Node.js 22+ and ESM compatibility review; the current
  CommonJS CLI remains the implemented baseline until that migration is completed.

## Difficulty-Aware Interconnected Assessments

Repo Round has moved from "four independent stubbed functions" to one **Difficulty-Aware
Interconnected Assessment Engine**, implemented in `src/plan/` and enabled with
`repo-round start --difficulty <easy|medium|hard>`. Without `--difficulty` the earlier
deterministic selection and generation paths are unchanged, so existing assessments behave exactly
as before. Some calibration and generation items remain partial and are listed in
`DEVELOPMENT_PLAN.md`.

The product change is about *what a challenge is*:

- A challenge is a **localized modification to one working application**, not a re-implementation
  exercise. The candidate keeps a running project and changes a few small, targeted pieces of it.
- There is **one shared, continuously evolving candidate workspace**. Challenges are not separate
  mini-repositories, and later work builds on earlier work.
- Challenges, dependencies and tests are connected through **explicit many-to-many relationships**.
  One challenge can affect several tests, and one test can require several challenges.

### Difficulty levels

| Level | Shape of the assessment | Typical candidate experience |
| --- | --- | --- |
| **Easy** | Predominantly independent changes. Each challenge has one or two direct tests; no test needs more than one challenge. | Change one small function, run one test file, repeat. |
| **Medium** | Pairwise dependencies. Some challenges must be solved together or in order, and at least one test needs two challenges. | Finish a pair of related changes before their tests pass. |
| **Hard** | Multi-component dependencies. A challenge spans several connected parts of the application, and some tests only pass when two or three challenges are fixed. | Reason about the whole flow, then fix the chain. |

Hard difficulty is created by **reasoning and dependencies**, not by size. Every challenge keeps a
small edit budget: a bounded number of changed statements per component and a cap on the total
changed share of the repository. If a candidate would have to write a large amount of code, the
plan is rejected and regenerated instead of being presented as "hard".

### Budgets and scoring

- The time budget is **derived**, not typed in by the candidate: `repo-round start` computes it
  from the requested difficulty, the number of localized edits, the dependency graph and the
  expected interaction complexity (expected test runs, diagnosis cycles and assistant allowance).
  A manual `--duration` still works and becomes an explicit override.
- Scoring is based on **unique executable tests**. A test linked to three challenges is executed
  once and counted once. Per-challenge views are attribution, not additional points, so total
  success can never exceed 100% through shared tests.
- Reference solutions, private assessment tests and the dependency plan remain private to the
  session and are never exposed in the candidate workspace.

### Scope position

This section is the product contract for the redesign. The MVP still ships one local assessment at
a time with test-based scoring; difficulty changes how that assessment is planned, budgeted and
reported, not what counts as a pass. Weighted or subjective code-quality scoring remains out of
scope.

## AI Providers and Credentials

Repo Round is provider-agnostic and does not lock users into a single provider or ship hosted
inference. Two separate AI systems are planned:

- **Assessment Generator AI (planned):** helps understand repository context, describe
  challenges, improve assignment instructions, produce structured challenge metadata and
  suggest additional test cases. Its output is schema-validated, and suggested tests must pass
  the existing deterministic validation pipeline. The deterministic source-transformation
  engine, not the LLM, creates candidate stubs and reference copies.
- **Candidate Assistant AI (planned):** powers `repo-round chat` during an active assessment.
  It explains code, architecture, concepts and errors and offers progressive hints. It receives
  only candidate-workspace and candidate-facing assignment context, never reference solutions
  or private tests, and cannot execute shell commands or modify files.

Both systems have separate prompts, context builders, responsibilities, permissions and
configurable models.

- **Planned framework:** Vercel AI SDK 7.1, with package versions verified before
  implementation. AI SDK 7.1 targets Node.js 22+ and ESM; the current CommonJS project needs a
  reviewed runtime/module migration before integration. Vercel AI Gateway is not required.
- **Provider registry:** planned official adapters `@ai-sdk/openai`, `@ai-sdk/anthropic`,
  `@ai-sdk/google` and `@ai-sdk/deepseek`; `@openrouter/ai-sdk-provider` for OpenRouter;
  `ai-sdk-ollama` for local Ollama; and `@ai-sdk/openai-compatible` for LM Studio, self-hosted
  servers and compatible custom endpoints. Additional providers can be added through the
  registry. Models are configured rather than hardcoded.
- **Local or cloud:** local providers such as Ollama and LM Studio can run without a paid API.
  Cloud providers may charge the user directly under their own account and receive the code
  context sent to them; users must be informed before cloud inference.
- **Bring your own credentials:** users supply API keys or local endpoints, using an OS
  credential-storage abstraction with environment-variable support. Credentials must never be
  written to project files, candidate workspaces, manifests, sessions, reports or logs. Repo
  Round does not proxy inference, resell model access or provide shared credentials.
- **Structured output and validation:** Zod validates structured LLM output. LLM-suggested
  tests are untrusted candidates and must pass the existing validation pipeline.
- **Optional at runtime:** core analysis, challenge creation, test execution and test-based
  scoring remain deterministic and do not require an LLM. Provider failures must not corrupt
  sessions or prevent deterministic assessment generation.
- **Configurable:** the planned `repo-round config` command will manage provider selection,
  model selection, API keys, local endpoints and separate models for assessment generation and
  candidate assistance.
- **Privacy:** no telemetry is enabled by default.

Free models are supported where a provider offers them, but availability, limits and terms are
controlled by that provider and are not guaranteed by Repo Round.

## Non-Goals

- Generic AI code reviewer or code-quality scorer.
- Debugging-interview simulator or chatbot quiz.
- LeetCode-style bank of unrelated problems.
- VS Code extension, website, hosted SaaS, accounts, multiplayer.
- Remote proctoring or hidden-test secrecy guarantees.
- Multi-language support in the first version.

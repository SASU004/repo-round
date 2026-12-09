# Repo Round — Architecture

Proposed architecture. Decisions marked **Open** are not final.

## Overview

Repo Round is a TypeScript + Node.js CLI. It analyses a Python repository and produces
an isolated, incomplete assessment workspace plus tests and instructions. The original
repository is read-only input.

The CLI implementation language is independent of the assessed language.

## Components

1. **CLI command layer** — `start`, `test`, `status`, `submit`; argument parsing, output.
2. **Repository detector/scanner** — identifies a Python project, source root, test framework, dependencies.
3. **Python source analyser** — finds functions/classes and structure. Parser choice **Open** (Python AST via subprocess vs Tree-sitter).
4. **Challenge target selector** — ranks self-contained, testable units; chooses count/difficulty.
5. **LLM provider abstraction** — interchangeable providers behind one interface.
6. **Challenge generator** — produces incomplete implementations and assignment text.
7. **Test engine** — discovers/reuses tests, generates new ones, validates them.
8. **Workspace isolation layer** — creates the candidate copy and reference store.
9. **Session manager + timer** — persists metadata, computes remaining time.
10. **Evaluator** — runs tests against candidate code.
11. **Report generator** — writes results to `results/`.

CLI logic stays separate from generation logic so a future editor integration
could reuse the core. No extension is built in the MVP.

## Data Flow (`repo-round start`)

```text
source repo (read-only)
   → scan/detect
   → analyse source units
   → select challenge targets
   → LLM generates incomplete code + instructions + tests
   → write reference solutions to reference store
   → validate tests against reference implementations
   → create candidate workspace (incomplete code only)
   → write session metadata (start time, deadline, state)
   → start timer / announce ready
```

`test` runs tests against the candidate workspace. `status` reads session metadata.
`submit` runs evaluation and writes a report.

## Workspace Layout

```text
repo-round-session/
├── README.md              # candidate-facing assignment
├── assessment.json        # challenge + test metadata
├── candidate-workspace/   # copy with incomplete implementations
├── reference/             # original implementations (NOT candidate-visible)
└── results/               # test output and reports
```

- The session directory lives beside the source project, never inside it.
- If a session directory already exists, create a uniquely named session or ask — never silently overwrite.
- Reference implementations must never be copied into `candidate-workspace`.
- Git worktree vs plain copy is **Open**; choose the safest cross-platform option.

## Isolation Guarantees

- Source repository is only read.
- Candidate workspace and reference store are separate directories.
- Tests are validated against reference code before the round is presented.
- No remote service required; everything runs locally.

## LLM Provider Abstraction

Interface (conceptual):

```ts
interface LLMProvider {
  generate(prompt: string, options?: GenerateOptions): Promise<string>;
}
```

- Providers: Ollama (local) and cloud APIs with user-supplied credentials (e.g. DeepSeek).
- Provider selection and defaults are **Open**.
- No paid API is mandatory; local inference must remain possible.
- Tests and evaluation never require an LLM after generation.
- End users supply their own model/credentials; Repo Round does not ship inference.

## Session and Timer

- `session.json` stores session id, status, start time, deadline, challenge list, workspace path.
- Timer derives from the stored deadline, so terminal closure does not reset it.
- No background daemon required.
- Timer is a discipline aid, not tamper-proof proctoring.

## Evaluation and Reporting

- Run the assessment tests against candidate code and capture pass/fail per challenge.
- Report objective results: test outcomes, completion status, per-challenge summary, elapsed time.
- Subjective scoring is **Open**; prefer evidence-backed results over invented skill scores.

## Security Model

Local-first only. A determined user can inspect local files. Strong hidden-test secrecy
would require a remote evaluator, which is out of scope.

## Open Decisions

1. Python analysis: built-in AST vs Tree-sitter vs both.
2. Workspace isolation: plain copy vs Git worktree across Windows/macOS/Linux.
3. Dependency handling: reuse user environment vs create a candidate virtualenv.
4. Challenge target selection and difficulty/count rules.
5. Reuse existing tests vs generate new ones, and validation strictness.
6. Preserving behaviour while stubbing functions.
7. Default LLM provider and configuration UX.
8. Behaviour on generation failure, expiry, closed terminal, existing session.
9. Initial report contents and whether any scoring beyond objective results is justified.

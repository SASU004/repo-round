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
3. **Python source analyser** — scans files in TypeScript and parses them with Python's built-in `ast` module in a read-only subprocess. Target code is never imported or executed. Records functions, methods, parameters, docstrings, imports and per-function selection metadata (complexity, dependencies, calls, decorators, stub status).
4. **Challenge target selector** — modular identification, filtering, scoring and deterministic selection of self-contained, testable units; produces a reusable selection report.
5. **LLM provider abstraction** — interchangeable providers behind one interface.
6. **Challenge generator** — produces incomplete implementations and assignment text.
7. **Test engine** — discovers/reuses tests, generates new ones, validates them.
8. **Workspace isolation layer** — creates the candidate copy and reference store.
9. **Session manager + timer** — persists metadata, computes remaining time.
10. **Evaluator** — runs tests against candidate code.
11. **Report generator** — writes results to `results/`.

CLI logic stays separate from generation logic so a future editor integration
could reuse the core. No extension is built in the MVP.

## Challenge Selection

The selector is a library under `src/selection/`, independent of the CLI. It consumes a
`RepositoryAnalysis` and never reads or writes source files except for read-only test
evidence.

Pipeline (separate modules):

1. **Identification** (`identify.ts`) — builds one `Candidate` per analysed function or
   method, attaching its `FunctionInfo`, score, rationale, evidence and eligibility.
2. **Filtering** (`filter.ts`) — ordered rules; the first match supplies an exclusion code
   and human-readable reason. Rules are intentionally small and extensible.
3. **Scoring** (`scoring.ts`) — transparent 100-point score (see below).
4. **Selection** (`select.ts`) — deterministic ranking and diversity-aware selection.
5. **Report** — totals, rejection summaries, all candidates, ranked eligible candidates,
   final selection and a status message, reusable by challenge generation.

### Selection Metadata

The AST analyser supplies `decorators`, `isAsync`, `isStub`, `complexity` (approximate
cyclomatic complexity), `bodyStatementCount`, `dependencies` (external names referenced)
and `calls` (non-builtin calls). Dependency complexity is the number of distinct
dependencies plus distinct calls.

### Filtering Rules

| Code | Rejects |
|------|---------|
| `test-function` | functions defined in test files |
| `dunder-method` | `__init__`, `__str__` and other special methods |
| `module-entry-point` | `main` / `__main__` |
| `abstract-method` | `abstractmethod` and related decorators |
| `framework-managed` | route, fixture, command, task and lifecycle decorators |
| `initialization` | setup/teardown/configure/bootstrap/lifecycle names |
| `stub` | empty bodies, `pass`/`...`, `return None`, `NotImplementedError` |
| `too-small` | fewer than 2 executable statements |
| `too-large` | over 80 lines or complexity over 20 |
| `too-many-parameters` | more than 6 parameters excluding `self`/`cls` |
| `high-dependency` | more than 8 distinct dependencies and calls |

Thresholds are configurable through `SelectionConfig`; defaults are in `config.ts`.

### Scoring

Scores are 0–100. Each component contributes a rationale entry so decisions are auditable.

| Component | Max | Meaning |
|-----------|-----|---------|
| Complexity fit | 25 | 4–8 decision points ideal; very simple or very complex code scores lower |
| Contract clarity | 25 | return annotation, parameter annotations, docstring |
| Test evidence | 20 | strong/weak textual references in existing test files |
| Size fit | 15 | 5–30 line implementations ideal |
| Dependency simplicity | 15 | fewer external dependencies and calls score higher |

Test evidence is a heuristic based on references in `analysis.testFiles`, not measured
coverage.

### Selection

Eligible candidates are sorted by score descending, then complexity, file path, start line
and qualified name for reproducibility. Selection stops at `count` (default 4), skips
duplicate keys, and enforces `maxPerFile` (default 1) to avoid correlated challenges from
one module. Repositories with too few eligible candidates return fewer selections and an
explanatory message.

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

1. Workspace isolation: plain copy vs Git worktree across Windows/macOS/Linux.
2. Dependency handling: reuse user environment vs create a candidate virtualenv.
3. Challenge target selection and difficulty/count rules.
4. Reuse existing tests vs generate new ones, and validation strictness.
5. Preserving behaviour while stubbing functions.
6. Default LLM provider and configuration UX.
7. Behaviour on generation failure, expiry, closed terminal, existing session.
8. Initial report contents and whether any scoring beyond objective results is justified.

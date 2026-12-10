# Repo Round — Architecture

Proposed architecture. Decisions marked **Open** are not final.

## Overview

Repo Round is a TypeScript + Node.js CLI. It analyses a Python repository and produces
an isolated, incomplete assessment workspace plus metadata. Assignment instructions,
tests and timing are added by later milestones. The original repository is read-only
input.

The CLI implementation language is independent of the assessed language.

## Components

1. **CLI command layer** — `start`, `test`, `status`, `submit`; argument parsing, output.
2. **Repository detector/scanner** — identifies a Python project, source root, test framework, dependencies.
3. **Python source analyser** — scans files in TypeScript and parses them with Python's built-in `ast` module in a read-only subprocess. Target code is never imported or executed. Records functions, methods, parameters, docstrings, imports and per-function selection metadata (complexity, dependencies, calls, decorators, stub status).
4. **Challenge target selector** — modular identification, filtering, scoring and deterministic selection of self-contained, testable units; produces a reusable selection report.
5. **LLM provider abstraction** — interchangeable providers behind one interface.
6. **Challenge generator** — deterministically copies a safe candidate workspace, replaces selected bodies with stubs, preserves originals in a private reference store and writes the assessment manifest.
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

## Challenge Generation

The generator is a library under `src/generation/`, independent of the CLI. It consumes
the existing `RepositoryAnalysis` and `SelectionReport`; it does not re-analyse the
repository or reimplement Python parsing in TypeScript.

Pipeline:

1. **Selection validation** (`generate.ts`) — every selected candidate must belong to the
   analysis, be eligible, be outside test files and be unique.
2. **Workspace copy** (`workspace.ts`) — reuses `scanProjectFiles` for `.gitignore`,
   generated-directory, virtual-environment and symlink handling. All safe regular files
   are copied, including project configuration and `requirements.txt`; Git history,
   dependency directories and virtual environments are skipped. Common secret files
   (`.env`, credential files, private keys) are excluded, while `.env.example` is retained.
3. **Reference preservation** (`reference.ts`) — the untouched original source file is
   copied to `private/reference-solutions/files/`, an exact per-challenge implementation
   snippet is written to `private/reference-solutions/challenges/`, and a private mapping
   manifest records challenge ID, source file, qualified name and locations.
4. **Source transformation** (`python/source_transformer.py`, `pythonTransform.ts`) —
   Python's AST locates selected functions by qualified name and analysed line range. Only
   the body after any docstring is replaced with
   `raise NotImplementedError("Implement <qualified name>")`. Signatures, parameter
   annotations, return annotations, decorators, docstrings, imports and unrelated code are
   retained. The transformer rejects inline bodies, unknown or ambiguous targets,
   overlapping targets, stale locations and any change to unselected functions. The
   transformed file must parse and must retain the original signature and docstring.
5. **Assessment manifest** (`manifest.ts`) — candidate-facing metadata only: assessment
   ID, timestamp, repository summary and selected challenges with source/candidate
   locations, signatures and selection rationale. It contains no reference paths or code.
6. **Atomic publication** — the session is built in a sibling staging directory and
   renamed into place only after every file validates. Existing output directories are
   never overwritten; failures remove the staging directory.

Selected functions and methods can share a file. Transformations are applied from the
bottom of each file upwards, so earlier edits do not invalidate later source locations.
Nested targets are not produced by the analyser and are rejected rather than transformed.

## Data Flow (`repo-round start`)

```text
source repo (read-only)
   → scan/detect
   → analyse source units
   → select challenge targets
   → stage session directory beside the repository
   → copy safe project files to candidate-workspace
   → preserve original files and challenge snippets under private/
   → AST-replace selected bodies with NotImplementedError stubs
   → validate transformed Python, signatures, docstrings and unrelated code
   → write candidate-facing assessment-manifest.json
   → atomically publish the session directory
```

Assignment README generation, test validation and the session timer are added by later
milestones. `test` runs tests against the candidate workspace. `status` reads session
metadata. `submit` runs evaluation and writes a report.

## Workspace Layout

```text
repo-round-session/
├── assessment-manifest.json       # candidate-facing challenge metadata
├── candidate-workspace/           # safe copy with incomplete implementations
└── private/
    └── reference-solutions/       # never candidate-visible
        ├── manifest.json          # challenge → reference mapping
        ├── files/                 # complete original source files
        └── challenges/            # exact per-challenge implementation snippets
```

- The session directory lives beside the source project, never inside it.
- An existing session directory is refused, not silently overwritten.
- Reference implementations must never be copied into `candidate-workspace`.
- A plain safe copy is used; Git history is not copied and no worktree is created.
- Candidate-facing files expose stubs and metadata, not reference code.

## Isolation Guarantees

- Source repository is only read.
- Candidate workspace and reference store are separate directories.
- Reference files are copied from the untouched source, not from the candidate copy.
- Candidate-facing manifests contain no reference paths or implementations.
- Git history, virtual environments, dependency directories, symlinks and common secret
  files are excluded from the candidate workspace.
- Session publication is atomic; failed generation leaves no published session.
- Tests are validated against reference code before the round is presented (later milestone).
- No remote service required; everything runs locally.
- This is a local practice tool, not a tamper-proof assessment environment.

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

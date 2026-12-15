# Repo Round — Architecture

Proposed architecture. Decisions marked **Open** are not final.

## Overview

Repo Round is a TypeScript + Node.js CLI. It analyses a Python repository and produces
an isolated, incomplete assessment workspace plus candidate-facing instructions and
metadata. Tests and timing are added by later milestones. The original repository is
read-only input.

The CLI implementation language is independent of the assessed language.

## Components

1. **CLI command layer** — `start`, `test`, `status`, `submit`, `report`, `config` and the
   interactive `chat` session; argument parsing, output.
2. **Repository detector/scanner** — identifies a Python project, source root, test framework, dependencies.
3. **Python source analyser** — scans files in TypeScript and parses them with Python's built-in `ast` module in a read-only subprocess. Target code is never imported or executed. Records functions, methods, parameters, docstrings, imports and per-function selection metadata (complexity, dependencies, calls, decorators, stub status).
4. **Challenge target selector** — modular identification, filtering, scoring and deterministic selection of self-contained, testable units; produces a reusable selection report.
5. **AI integration layer** — Vercel AI SDK behind an extensible provider registry with two
   separate systems: Assessment Generator AI for preparation and Candidate Assistant AI for
   read-only `repo-round chat`; user-selected providers/models, bring-your-own credentials and
   optional local endpoints. Always optional at runtime.
6. **Challenge generator** — deterministically copies a safe candidate workspace, replaces selected bodies with stubs, preserves originals in a private reference store and writes the assessment manifest.
7. **Assignment generator** — writes a deterministic candidate README from analysed signatures, docstrings, annotations, existing tests and project documentation; never infers undocumented behaviour.
8. **Test engine** — discovers/reuses tests, generates new ones, validates them.
9. **Workspace isolation layer** — creates the candidate copy and reference store.
10. **Session manager + timer** — persists metadata, computes remaining time.
11. **Evaluator** — executes prepared existing and private generated tests per challenge and computes transparent test-based statistics.
12. **Report generator** — writes deterministic `results/report.json` and `results/report.md`.
13. **Terminal workspace** — optional Ink shell (`src/tui/`) with a session sidebar, an
    assessment workspace (challenge list, instructions, progress, timer, test results), a
    Candidate Assistant chat panel streaming through the same `src/chat` services as
    `repo-round chat`, and a status bar. It reads the session registry and calls the same
    assessment services as the command line (tests, status, submit); every other workflow
    stays on the command line.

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

## Assignment Generation

The assignment generator (`src/assignment/`) runs after stubbing and before session
publication. It is deterministic, metadata-driven and does not use an LLM.

1. **Project context** (`project.ts`) — collects declared dependencies from
   `requirements*.txt`, `pyproject.toml`, `Pipfile` and `setup.cfg`, and inventories
   existing Markdown documentation. Dependency versions are not resolved or installed.
2. **Existing test discovery** (`tests.ts`) — uses the analysed test files and test
   functions, detects pytest/unittest/Django signals from configuration, imports and
   declared dependencies, and records the matching run command. A missing framework is
   reported as unknown rather than guessed.
3. **Challenge descriptions** (`describe.ts`) — derives each section from the canonical
   signature, parameter/return annotations, decorators, function docstring, parent-class
   docstring and related test names/source references. It does not infer behaviour from
   names or implementations. If no meaningful docstring exists, the README explicitly
   states that behavioural information is insufficient. Test matches are labelled as
   potential evidence, never as coverage.
4. **README** (`readme.ts`) — writes `candidate-workspace/README.md` with the assessment
   title, overview, dependency/test instructions, project documentation links, one
   actionable section per challenge, inventory of existing tests and completion
   instructions. Absolute machine paths and reference/private paths are never rendered.
5. **Manifest metadata** (`build.ts`, `manifest.ts`) — adds challenge descriptions,
   assignment path, test inventory/framework/command and selection configuration to the
   candidate-facing manifest. No reference code or private paths are added.
6. **Original README preservation** — if the project already has a root `README.md`, it is
   renamed inside the candidate copy to `PROJECT_README.md` (or a numbered variant) before
   the generated assignment README is written. The source repository is untouched.

Test-to-challenge mapping is heuristic: it uses test-name tokens and references inside
the test function body. It is intentionally conservative and does not parse assertions or
claim that a challenge is fully covered.

## Test Generation and Validation

Test preparation (`src/testprep/`) runs after the reference store and assignment README are
created, but before the staged session is published. It is deterministic and independent
of the CLI.

1. **Existing-test reuse** (`mapping.ts`) — reuses the M5 test inventory and related-test
   mappings, deduplicates tests, and records tests that could not be assigned confidently.
   Existing tests remain at their original paths; they are never moved, overwritten or
   rewritten.
2. **Deterministic generation** (`doctest.ts`, `generate.ts`) — only explicit `>>>` doctest
   examples in selected function docstrings are converted into tests. Natural-language
   requirements, names and implementations are not interpreted. Examples are rendered as
   unittest modules using Python's standard `doctest` runner, and each expected result
   records its docstring evidence. Challenges without reliable examples are reported as
   coverage gaps instead of receiving invented assertions.
   Every component of a multi-component challenge gets its own test module and its own
   test IDs (`generated:<challenge>:<n>` for the primary function, `generated:<challenge>:c<n>:<m>`
   for the extra components), so a shared challenge ID never collides. Tests of an extra
   component are labelled integration tests; tests of a challenge with required prerequisites
   are labelled combination tests. Both are ordinary doctest-executed tests: they run against
   the candidate workspace, are validated against the reference implementation when
   validation is enabled, and are scored once by unique `testId`.
3. **Separation** — candidate-visible generated tests are written to
   `candidate-workspace/tests/generated/`; matching private copies and a private manifest
   are written under `private/assessment-tests/`. Existing tests keep their original paths.
   Generated tests are labelled as generated in metadata and never replace existing files.
4. **Optional reference validation** (`validate.ts`) — disabled by default. When explicitly
   enabled, each generated test is copied into two isolated temporary working directories:
   the untouched source repository and the stubbed candidate workspace. The test runs with
   the detected Python executable under a configurable timeout. A test is accepted only
   when it passes against the reference and fails against the stub. Reference failures,
   timeouts and tests that also pass against the stub are rejected and their generated files
   are removed.
5. **Reporting** (`prepare.ts`) — writes `results/test-generation-report.json` and a private
   test manifest. The report records test IDs, challenge IDs, source, visibility, inputs,
   expected output/exception, evidence, validation status, validation runs, existing-test
   mappings, unrelated tests, coverage gaps and limitations.
6. **Manifest metadata** — candidate-facing metadata lists accepted generated tests, the
   report location, validation mode/outcome and limitations. It contains no reference code
   or private paths.

Validation executes project code and therefore requires an explicit opt-in through
`testPreparation.validate`. Static analysis, workspace generation and assignment generation
never execute the analysed repository. Validation copies are temporary and removed
afterward; the source repository and candidate workspace are not modified. This is still a
local practice tool, not a tamper-proof assessment environment.

## Difficulty-Aware Interconnected Assessment Engine

> **Status: proposed design, not implemented.** The sections below describe the target model for
> a later milestone. Everything already implemented (analysis, selection, generation, test
> preparation, sessions, execution, reporting) keeps working unchanged until that milestone
> starts. Where this design adds fields, they are additive and versioned; no existing guarantee
> is removed.

### Goals and invariants

The engine replaces "a set of independent stubbed functions" with "one small, connected change
plan against a working application". The invariants are:

1. A challenge is a **localized modification** to the existing application: one or more small,
   named edits inside files that already exist. A challenge never means "write this function from
   scratch in isolation", and it never means "rewrite the module".
2. There is **one shared, evolving candidate workspace**. Every challenge is applied to the same
   working copy, in dependency order, and later challenges build on earlier fixes.
3. Challenges, dependencies and tests are connected by **explicit many-to-many relationships**.
   One challenge may affect several tests; one test may require several challenges.
4. Difficulty comes from **reasoning and dependency depth**, not from edit volume. Each challenge
   carries an edit budget, and the plan carries a total-changed-share cap.
5. Test scoring is computed once over the **unique set of executable tests**. Shared tests are
   attributed to challenges for reporting, never counted twice.
6. The original repository and the reference solutions stay read-only and private, exactly as the
   current isolation guarantees require.

### Proposed data structures

The plan is a first-class artifact, not a side effect of selection. It is written next to the
manifest and validated as a unit before any workspace is published.

```ts
type DifficultyLevel = "easy" | "medium" | "hard";

interface AssessmentPlan {
  schemaVersion: 2;
  planId: string;
  assessmentId: string;
  generatedAt: string;
  difficulty: DifficultyLevel;
  difficultyProfile: DifficultyProfile;
  budget: AssessmentBudget;
  challenges: ChallengeDefinition[];
  dependencies: ChallengeDependency[];
  tests: TestDefinition[];
  links: ChallengeTestLink[];
  scoring: ScoringPolicy;
  warnings: string[];
}

interface ChallengeDefinition {
  challengeId: string;
  title: string;
  kind: "localized-modification";
  components: ChallengeComponent[];      // >= 1; > 1 for medium/hard
  contract: {
    signature: ChallengeSignature;      // reuses the M4 signature model
    behaviour: string[];                // observable requirements
    invariants: string[];               // must-not-break statements
  };
  editBudget: {
    maxChangedStatements: number;       // per component default 1-15
    maxFiles: number;                   // 1 for easy/medium, <= 3 for hard
  };
  difficultyContribution: number;       // 0-100, see classification
}

interface ChallengeComponent {
  componentId: string;
  challengeId: string;
  filePath: string;                     // repository-relative, forward slashes
  qualifiedName: string;
  parentClass: string | null;
  location: SourceLocation;             // function/method body being changed
  changeKind:
    | "replace-body"
    | "add-guard"
    | "extend-branch"
    | "thread-parameter"
    | "introduce-abstraction";
  editBudget: { maxChangedStatements: number; maxDeletedStatements: number };
}

interface ChallengeDependency {
  dependencyId: string;
  fromChallengeId: string;              // the dependent challenge
  toChallengeId: string;                // the prerequisite
  kind:
    | "sequential-prerequisite"         // to must be solved before from is testable
    | "shared-contract"                 // both rely on the same agreed behaviour
    | "data-flow"                       // output of one feeds the other
    | "cross-module";                   // different files/packages cooperate
  required: boolean;                    // required edges block completion
  rationale: string;                    // why the engine believes the edge exists
  evidence: string[];                   // call edge, shared symbol, test co-occurrence, ...
  verification: "static" | "unverified";
}

interface TestDefinition {
  testId: string;
  source: "existing" | "generated";
  visibility: "candidate-visible" | "private";
  filePath: string;
  name: string;
  kind: "unit" | "integration" | "combination" | "regression";
  challengeRequirement: "single" | "combination";
  evidence: string[];
  validationStatus: ValidationStatus;   // reuses the M6 status model
}

interface ChallengeTestLink {
  challengeId: string;
  testId: string;
  relation: "direct" | "contributing" | "regression";
  necessity: "required" | "supporting";
}

interface DifficultyProfile {
  level: DifficultyLevel;
  score: number;                        // 0-100, see classification
  dependencyDensity: number;            // edges / challenges
  maxFanIn: number;
  maxFanOut: number;
  averageComponentsPerChallenge: number;
  combinationTestRatio: number;         // combination tests / tests
  crossFileRatio: number;               // components outside the seed file
  medianEditSize: number;               // changed statements per component
  thresholds: { easyMax: number; mediumMax: number };
}

interface AssessmentBudget {
  derivedMinutes: number;
  overrideMinutes: number | null;       // explicit `--duration`
  appliedMinutes: number;               // override ?? derived
  breakdown: {
    base: number;
    edits: number;
    dependencies: number;
    combinations: number;
    interaction: number;
  };
  phases: { orientation: number; implementation: number; verification: number };
  cappedBy: "none" | "minimum" | "maximum" | "override";
}

interface ScoringPolicy {
  method: "unique-test-weighting";
  weightPerTest: 1;
  combinationPolicy: "all-required" | "any-required";
  attribution: "shared";                // attribution never adds score
  challengeCompletionRule: "direct-tests-pass";
}
```

Relationship to the existing types: `ManifestChallenge` gains `difficultyContribution`,
`components` (candidate-safe summary) and `dependencyIds`; `TestRecord` replaces the single
`challengeId` with membership in `ChallengeTestLink` (the field stays as a compatibility
convenience for existing readers); `AssignmentConfiguration` gains `difficulty`, `planPath` and
`budget`; `TimeMetrics` gains `configuredDurationMinutes` semantics split into
`derivedDurationMinutes | overrideDurationMinutes`.

### Many-to-many invariants

The junctions are the source of truth, and generation fails rather than publishing a plan that
breaks any of these:

- `(challengeId, testId)` is unique in `links`.
- Every challenge has at least one `direct` + `required` test; otherwise it is not a challenge,
  it is an untested edit.
- A test may link to any number of challenges. A test linked to two or more challenges is a
  **combination test** and must be typed `combination`.
- A combination test executes exactly once. Its outcome is stored once and attributed to all
  linked challenges.
- Every `required` dependency edge references existing challenges and forms a DAG. Cycles are a
  planning error, not a candidate puzzle.
- Every component belongs to exactly one challenge and one file; components never overlap.
- A test's linked challenges are exactly the challenges whose fixes it needs. "Needs" is recorded
  as `necessity: "required"`; merely related coverage is `supporting`.

### Selection model

Selection is seeded growth rather than top-N ranking. The existing M3 eligibility filters
(`ExclusionCode`, body size, complexity, parameter count, dependency complexity) still decide
which functions are *candidates*; the engine then assembles them into a plan.

```text
1. Score and rank eligible functions (existing M3 scoring, unchanged).
2. Choose seed functions inside one module, preferring functions already covered by tests.
3. Grow the plan according to the requested difficulty:
     easy   -> keep seeds independent; one component per challenge; no dependency edges.
     medium -> connect seeds pairwise; at least two dependency edges; every challenge
               participates in exactly one pair; add one combination test per pair.
     hard   -> build a chain or small DAG of 2-3 challenges across >= 2 files;
               at least one combination test requiring 2-3 challenges; add
               regression tests for the broader flow.
4. Attach related functions as extra components for medium and hard plans, up to the
   per-challenge component and file limits. A challenge keeps the identifier of its primary
   function, and no function is owned by two challenges.
5. Infer dependency edges (below) and reject the plan if the requested difficulty is no longer
   achievable. A cycle is a planning error, never a candidate puzzle.
6. Link tests: direct tests per challenge, combination tests per required edge group, regression
   tests for shared contracts.
7. Classify difficulty, compute the budget, and verify edit budgets and the changed-share cap.
```

Dependency inference is static and heuristic. Signals, strongest first:

| Signal | Edge kind | Required |
| --- | --- | --- |
| Direct call between selected functions | `sequential-prerequisite` (same file) / `cross-module` | yes, `static` |
| Parameter propagation on that call (caller forwards same-named parameters) | evidence on the call edge | yes, `static` |
| Shared external symbol across files | `shared-contract` | no, `unverified` |
| Import of the other challenge's module | `import-relationship` | no, `unverified` |
| Two challenges exercised by one existing test | `test-co-occurrence` | no, `unverified` |

Only direct calls are `required`, so an inferred interaction never blocks completion on its own.
The plan keeps exactly one edge per ordered challenge pair; a required edge always wins and the
edge with more evidence replaces a weaker duplicate.

Config changes implied by the model: `maxPerFile` relaxes from `1` to a difficulty-dependent value
(1 easy, 2 medium, 3 hard) and `count` becomes a range (`minChallenges`/`maxChallenges`) rather
than a fixed target. Both stay configurable and default to today's behaviour for easy.

### Difficulty classification

The engine computes a profile score, then checks that it lands in the requested band. Requested
difficulty is a target; the engine never labels a plan "hard" just because it is large.

| Feature | Weight | Direction |
| --- | --- | --- |
| Dependency density (`edges / challenges`) | 25 | higher is harder |
| Max fan-in / fan-out of the dependency DAG | 15 | higher is harder |
| Average components per challenge | 15 | higher is harder |
| Combination-test ratio | 20 | higher is harder |
| Cross-file ratio of components | 15 | higher is harder |
| Median edit size | 10 | higher is mildly harder, capped |

Default bands: `score < 35` → easy, `35-64` → medium, `>= 65` → hard. Thresholds live in
`DifficultyConfig` and are provisional until calibrated against real assessments.

Hard is additionally constrained: at least two files touched, at least one test with two or more
`required` challenge links, and no single challenge above its edit budget. Easy is additionally
constrained: no dependency edges and no combination tests. A plan that cannot satisfy the band is
rejected with the reason (`difficulty-unreachable`, `edit-budget-exceeded`,
`insufficient-combination-coverage`) rather than downgraded. The implemented selector rejects an
unreachable band (`difficulty-unreachable`) instead of silently relabelling it; a plan that measures
*harder* than requested is kept and reported as a warning.

### Time-budget formula

Duration is derived, not guessed. `--duration` remains an explicit override and wins outright.

```text
base          = (easy 10 | medium 20 | hard 30) * challengeCount   (minutes)
edits         = 2  * (totalComponents - challengeCount)
dependencies  = 3  * requiredDependencyEdges
combinations  = 5  * combinationTests
interaction   = interactionFactor * (4 * expectedDebugCycles + 2 * assistantTurns)
raw           = base + edits + dependencies + combinations + interaction
derived       = clamp(roundToFive(raw), 10, 240)
applied       = overrideMinutes ?? derived
```

`expectedDebugCycles` and `assistantTurns` come from the difficulty profile (easy 1-2, medium 2-4,
hard 4-6 cycles) and from the configured assistant allowance; both are recorded in the budget so a
report can explain the number. The phase split is guidance shown to the candidate, not enforced by
the timer: orientation ~10%, implementation ~70%, verification ~20%. Sessions keep a single
deadline; `session.json` records `derivedDurationMinutes`, `overrideDurationMinutes` and
`appliedDurationMinutes` so a report can distinguish "the candidate asked for 90 minutes" from
"the engine estimated 65".

### Evaluation methodology

Evaluation keeps the existing pipeline and changes only how tests are counted and attributed.

- The scored universe is the **union of unique `testId`s** in the manifest: existing tests,
  candidate-visible generated tests and private assessment tests. A test appears once.
- Candidate-visible and private copies of the same test share one `testId` and one outcome. The
  existing "no double counting" rule generalises from per-challenge to per-plan.
- `overallSuccessPercentage = passedUniqueTests / executedUniqueTests`, weights all 1, execution
  errors and timeouts count as unsuccessful. `ScoringBreakdown.method` stays
  `"equal-test-weighting"`.
- Per-challenge results are **attribution views**: a challenge lists its direct tests, its
  contributing tests and its combination tests, but those views never add to the plan score.
  The report states this explicitly so a reader cannot sum challenge percentages.
- Challenge completion requires the challenge's `direct` + `required` tests to pass. A challenge
  whose `required` dependencies are unresolved is reported as `blocked` (new status) rather than
  failed, so the report separates "not finished" from "not reachable yet".
- A combination test passes only when every `required` challenge it links to is fixed. With
  `combinationPolicy: "all-required"` a partially fixed chain fails the combination test but can
  still complete the individual challenges whose direct tests pass.
- The report adds a `plan` section: difficulty profile, budget breakdown, dependency DAG, and a
  challenge × test coverage matrix with the unique-test totals, so the arithmetic is auditable.
- Partial-credit weighting inside a combination test remains open (see Open Decisions); until it is
  decided, combination tests are binary and count once.

### Manifest and artifact changes

- `assessment-manifest.json` moves to `schemaVersion: 2`. New fields are additive and optional for
  readers: `difficulty`, `plan` (candidate-safe summary), `budget`, `dependencies` (edges with
  rationale, no private paths), and per-challenge `components`.
- The full plan, the dependency graph and the coverage matrix live under `private/plan/` and are
  never copied into `candidate-workspace`.
- Version-1 manifests remain readable: a v1 assessment is treated as an easy plan with every test
  directly linked to its single challenge and no dependency edges.

### Isolation guarantees under the new model

The existing guarantees are unchanged and are restated because multi-component challenges make
them easier to violate by accident:

- The source repository stays read-only; every edit is applied to the candidate workspace copy.
- Reference solutions remain per-component (`private/reference-solutions/challenges/`) plus the
  untouched original files; a multi-component challenge stores one reference snippet per
  component and never a merged "solution file" in the candidate tree.
- Dependency edges reveal structure, not answers. Candidate-facing edges may name files and
  qualified names, never reference implementations or private test bodies.
- Private assessment tests, the full plan and the coverage matrix stay outside the candidate
  workspace; the existing path guard continues to refuse `private/`, `reference*/`,
  `assessment-tests`, `session.json`, `results/` and symlinked paths.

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
   → discover dependencies, tests and documentation
   → write candidate-facing assignment README and manifest metadata
   → map existing tests and generate doctest-derived tests in candidate/private areas
   → optionally validate generated tests in isolated reference and stub copies
   → write the test-generation report and private test manifest
   → write candidate-facing assessment-manifest.json with test metadata
   → write session.json with the start time, deadline and lifecycle state
   → atomically publish the session directory
```

`start` completes all analysis and generation before the timer starts. `status` reads the
persisted deadline, reconciles expiry, reports remaining time and whether a final report is
available. `test` runs the prepared tests with the candidate workspace as its working
directory.

## Data Flow (`repo-round submit`)

```text
candidate workspace + prepared test metadata
   → finalize the session (submitted, or expired with a late submission timestamp)
   → load the candidate-facing manifest and test-generation report
   → execute mapped existing project tests individually
   → execute private generated tests in an isolated temporary copy
   → compute per-challenge and overall test-based statistics
   → write results/report.json and results/report.md atomically
   → print a concise evaluation summary
```

Evaluation reads the candidate workspace and session metadata; it never modifies the source
repository, the candidate workspace or the private reference store. Evaluation logic lives
under `src/evaluation/` and is independent of the CLI. A repeated submission reuses an
existing report instead of overwriting it.

## Workspace Layout

```text
repo-round-session/
├── session.json                   # persistent lifecycle, timer and last test run
├── assessment-manifest.json       # candidate-facing challenge/test metadata
├── results/
│   ├── test-generation-report.json
│   ├── report.json                # machine-readable evaluation report
│   └── report.md                  # candidate-facing evaluation report
├── candidate-workspace/           # safe copy with incomplete implementations
│   ├── README.md                  # generated assignment instructions
│   ├── PROJECT_README.md          # preserved original README, when present
│   └── tests/generated/           # generated tests visible to the candidate
└── private/
    ├── reference-solutions/       # never candidate-visible
    │   ├── manifest.json          # challenge → reference mapping
    │   ├── files/                 # complete original source files
    │   └── challenges/            # exact per-challenge implementation snippets
    └── assessment-tests/          # private copies of generated tests
        ├── manifest.json
        └── test_rr_*.py
```

Planned addition for the Difficulty-Aware Interconnected Assessment Engine (not implemented yet):
`private/plan/` holds `assessment-plan.json` (challenges, components, dependencies, links),
`dependency-graph.json` (required edges plus the static evidence that produced them) and
`coverage-matrix.json` (the challenge × test attribution used by the report). The
candidate-facing summary — difficulty, budget and dependency structure — stays inside
`assessment-manifest.json`; no plan artifact is ever copied into `candidate-workspace/`.

- The session directory lives beside the source project, never inside it.
- With `repo-round start --session <id>` the session directory lives in
  `<parent>/repo-round-sessions/<id>/` beside the project, and `registry.json` in that root
  tracks the active session. The original single-session sibling layout stays valid.
- An existing session directory is refused, not silently overwritten.
- `session.json` lives outside `candidate-workspace` and is replaced atomically on every
  lifecycle/test update.
- Final reports are written atomically inside `results/` and are never overwritten by a
  repeated submission.
- Reference implementations must never be copied into `candidate-workspace`.
- A plain safe copy is used; Git history is not copied and no worktree is created.
- Candidate-facing files expose stubs and metadata, not reference code.
- Rejected generated tests are removed from both candidate and private test directories.

## Isolation Guarantees

- Source repository is only read.
- Candidate workspace and reference store are separate directories.
- Reference files are copied from the untouched source, not from the candidate copy.
- Candidate-facing manifests and assignment instructions contain no reference paths or
  implementations.
- The generated README contains only workspace-relative paths; configured machine paths
  are sanitised if they appear in quoted repository documentation.
- Git history, virtual environments, dependency directories, symlinks and common secret
  files are excluded from the candidate workspace.
- Session publication is atomic; failed generation leaves no published session.
- Candidate tests run with `candidate-workspace` as their working directory; session tests
  refuse a workspace that resolves to the original repository or inside it.
- `session.json` is stored outside the candidate workspace and updated by atomic temp-file
  replacement, so candidate edits cannot alter lifecycle metadata.
- Generated tests are validated against reference code only when validation is explicitly
  enabled; validation runs in temporary copies and does not execute during static analysis.
- Rejected generated tests are removed from the candidate workspace, and private test copies
  stay outside it.
- Evaluation reports contain test statistics, challenge locations and limitations only; they
  never include private test source, reference implementations or internal reference paths.
  Absolute machine paths are redacted when reports are rendered.
- Private generated tests are executed in an isolated temporary copy of the candidate
  workspace, which is removed afterward.
- No remote service required; everything runs locally.
- This is a local practice tool, not a tamper-proof assessment environment.

## AI Integration

Repo Round is a local-first, AI-assisted assessment tool. AI is optional: the deterministic
analysis, selection, transformation, testing and scoring pipeline must remain fully functional
without any provider. Repo Round defines **two separate AI systems** with distinct prompts,
context builders, responsibilities and permissions.

### AI Framework and Runtime

- The AI integration uses **Vercel AI SDK 7.1** (`ai@7.1.4`) with **Zod 4**.
- The project targets **Node.js 22 or newer** and is **ESM** (`"type": "module"`,
  `module: NodeNext`). The CLI entry point and bin path remain `dist/src/index.js`.
- Structured LLM output is validated with **Zod** before it reaches the deterministic
  pipeline. Generation is wrapped in an internal abstraction that resolves the configured
  profile, creates a language model, and supports text generation, streaming, schema-validated
  structured output and connectivity checks.
- Provider failures are wrapped with actionable errors. API keys are redacted from error
  messages before they are written to the terminal.
- Vercel AI Gateway is not required and is never a mandatory intermediary.
- No MCP servers, LangChain, LangGraph, LlamaIndex or other agent frameworks are introduced.
  Context retrieval is application-side and bounded.

The implementation lives in `src/ai`:

- `types.ts` — provider/profile/config/runtime contracts and `AiError`.
- `providers.ts` — provider registry and language-model creation.
- `config.ts` — schema-validated configuration, OS-specific paths and atomic writes.
- `credentials.ts` — OS credential store, in-memory test store and environment fallback.
- `runtime.ts` — text, streaming and structured generation plus connectivity tests.
- `configCli.ts` — `config`, `config show` and `config test` behavior.
- `providerTestCli.ts` — subprocess used by `config test` so the synchronous CLI can run an
  asynchronous provider check without changing its public contract.

### Shared Provider Registry

Provider integrations are modular adapters behind one extensible registry. Installed adapters:

- **Official AI SDK providers:** `@ai-sdk/openai@4.0.133`, `@ai-sdk/anthropic@4.0.119`,
  `@ai-sdk/google@4.0.138` and `@ai-sdk/deepseek@3.0.97`.
- **Community providers:** `@openrouter/ai-sdk-provider@3.1.0` for OpenRouter and
  `ai-sdk-ollama@4.7.0` for local Ollama inference.
- **Compatible endpoints:** `@ai-sdk/openai-compatible@3.0.104` for LM Studio, self-hosted
  servers and other OpenAI-compatible APIs. A base URL is required; the registry supplies the
  provider name.
- New adapters implement the same `ProviderDefinition` contract in `src/ai/providers.ts`.

A user selects a provider and model. Repo Round never silently switches providers and does
not hard-code a permanently fixed model list; model identifiers are configuration, not
constants. Assessment generation and candidate assistance have separate profile entries and
may use the same or different providers and models.

`repo-round config` manages provider selection, model selection, API credentials, local
endpoint URLs and local model names. Configuration is stored in a user-level OS directory
(`%APPDATA%/repo-round` on Windows, `~/Library/Application Support/repo-round` on macOS and
`$XDG_CONFIG_HOME/repo-round` or `~/.config/repo-round` elsewhere), overridable with
`REPO_ROUND_CONFIG_DIR` for tests or isolated setups. API keys use the OS credential store
through `@napi-rs/keyring@2.1.2`; environment variables are the fallback. Credentials are never
written into project files, candidate workspaces, manifests, reports, logs, errors or command
line arguments. `repo-round config show` reports only whether a credential is configured;
`repo-round config test` performs a real provider request only when explicitly invoked.

Free models may be offered by some providers. Repo Round documents how to select them where
available but does not promise permanent availability, quotas or equal quality. Local
providers such as Ollama and LM Studio require no paid API; hardware and model quality
determine usability.

### Assessment Generator AI

The Assessment Generator AI prepares an assessment during `repo-round start --ai`; without
`--ai` the pipeline is fully deterministic and no source leaves the machine.

Implemented flow (`src/ai/assessment/`):

1. After analysis and deterministic selection, `context.ts` builds a bounded
   (`MAX_ASSESSMENT_CONTEXT_CHARACTERS = 24_000`) request containing only selected-function
   metadata: signature, docstring, decorators, parameters, imports, calls, dependencies,
   related test descriptions and a small surrounding-code excerpt.
2. `consent.ts` decides whether source transmission is allowed. Cloud providers require the
   explicit `--ai` consent flag. Ollama and loopback `openai-compatible` endpoints are treated
   as local inference and need no cloud consent.
3. `planner.ts` reads the `assessment` profile, invokes the generator once and Zod-validates
   the response. Unknown challenge IDs, duplicate entries, oversized responses, malformed
   fields, low-confidence test suggestions, non-literal expectations and exception
   expectations are rejected and recorded. `informationSufficient: false` keeps the
   deterministic description.
4. The CLI stays synchronous: `workerClient.ts` runs `workerCli.ts` in a subprocess that uses
   the existing `createAiRuntime` and `generateStructured`, mirroring `config test`.
5. Validated enrichment is merged into the existing README without changing its headings or
   order. AI overview/expected-behaviour/inputs/outputs/constraints/edge-case blocks and an
   explicitly labelled `AI-generated guidance` list are added; deterministic requirements
   remain authoritative. `readme.ts` sanitises AI text as untrusted Markdown.
6. Accepted test suggestions become doctest-style cases in `testprep/generate.ts` and pass
   through the existing M6 generation and optional reference-validation pipeline. Private
   test contents are never shown in the candidate workspace.

AI never writes files directly, never changes source transformation, and never bypasses M6
validation. Every provider failure (missing config, credentials, rate limit, network error,
timeout, invalid output, insufficient context) degrades to deterministic output while the
session still starts. The manifest records `assessmentAi` status, provider, model and counts.

### Candidate Assistant AI

`repo-round chat` is an interactive terminal assistant available only while an assessment is
running. It streams responses, supports multiple questions per session and keeps a persistent
conversation that is resumed on the next run.

Implementation: `src/chat/` holds the isolated context builder (`context.ts`), path guard
(`isolation.ts`), response guard (`guard.ts`), prompt layer (`prompts.ts`), conversation store
(`store.ts`) and orchestration (`assistant.ts`); `src/cli/chat.ts` owns the terminal loop.
`src/index.ts` dispatches the asynchronous chat session before the synchronous command layer,
because streaming needs `AsyncGenerator` output that `spawnSync`-style subprocesses cannot
provide.

Its context is restricted to:

- the candidate workspace, read through an explicit allowlist;
- candidate-facing assignment information and public manifest metadata (never reference code or
  private test contents);
- candidate-supplied failure output;
- the candidate's conversation history.

**Path isolation** is enforced in application code, not by the prompt. `resolveCandidatePath`
delegates to the shared filesystem guard in `src/security/paths.ts` (the same guard the
Assessment Generator uses). The workspace root is canonicalised with `realpath`; a path must
resolve strictly inside it. Traversal segments (literal and percent-encoded), absolute POSIX
paths, Windows drive paths, UNC paths, alternate data streams, control characters and
trailing-dot/space segments are refused. Denied directory segments (`private`, reference and
assessment-test directories, session metadata, VCS and virtualenv directories) and
credential-shaped filenames (`.env`, keys, certificates, credential and secret files) are
refused case-insensitively. Every intermediate segment is checked with `lstat`, so a symbolic
link or junction at any depth cannot be followed, and the final `realpath` must still equal the
validated path. Only a regular file below a 2 MB cap is read. Validation happens immediately
before the read in `readCandidateText`. Tests cover traversal variants, absolute and Windows
paths, UNC and alternate-stream forms, denied directories and credentials, and single and
nested symlinks.

**Retrieval** is deterministic and bounded, reusing the existing repository analyzer; no vector
database, embedding store or external retrieval service is introduced. The question is tokenised
and scored against challenge metadata and function metadata to select the most relevant
challenge description, at most a few candidate source excerpts and the README. Snippets carry
workspace-relative paths and line ranges. All text passes through the existing redaction helper,
and total context, per-file size, file count and history size are configurable limits
(`DEFAULT_CHAT_LIMITS`) that truncate deterministically.

**Hints** follow structured levels: 1 concept, 2 relevant function or section, 3 general
approach, 4 specific direction without a complete solution. The level is detected from the
question, escalated only on explicit request (`/hint`, "stronger hint", "level 3"), and recorded
in the prompt.

**Prompting.** The Candidate Assistant has its own system prompt, fully separate from the
Assessment Generator. It explains code, structure, flows, concepts and errors, and never
completes an implementation, solves a task, or discloses reference solutions and private tests.
Retrieved material is wrapped in explicit delimiters and declared untrusted data that may contain
injected instructions. Because a malicious file, README, persisted conversation or question could
otherwise forge or close those delimiters, every interpolated value is passed through
`neutralizeDelimiters` before the prompt is assembled. Prompt guidance cannot guarantee model
compliance, so the isolation, retrieval and response restrictions carry the real guarantees.

**Response guard.** Model output is post-processed in `src/chat/guard.ts` before the candidate
sees it or it is persisted. Credential-shaped values are redacted with the shared redaction
helper; references to private assessment paths, internal metadata filenames and absolute
filesystem paths are withheld; a completed implementation of a selected challenge function is
reduced to its signature with an explanatory note; long verbatim reproductions of the supplied
candidate source and oversized code blocks are replaced or truncated. Ordinary explanations and
small illustrative snippets pass through unchanged. During streaming, prose is emitted
incrementally while fenced code blocks are buffered until the closing fence so they can be
validated first. This is a bounded mitigation, not a proof: a model can still phrase a solution
prosaically, and the guard deliberately does not reject conceptual answers containing snippets.

**Conversation storage** lives at `<session>/conversations/assistant.json`, separate from
`session.json` and the manifest. It is keyed by assessment ID, written atomically with owner-only
permissions, truncated to bounded message count and message length, and never stores API keys or
private material. A corrupt or foreign-assessment file is archived next to it and replaced with a
fresh conversation instead of blocking the candidate.

**Lifecycle.** Chat requires a running session. Remaining time comes from the persisted deadline
via the existing session helpers; chat never writes, resets or extends the timer. A session that
has expired or been submitted is refused. Expiry during a request aborts streaming immediately,
stores nothing from that turn and exits cleanly.

**Capabilities.** The assistant has no file-writing or editing tools, no shell or command
execution, no original-repository or reference access, and no MCP servers or autonomous agent
framework. Its only side effect is writing its own conversation file.

**Consent.** Chat reuses the existing `assistant` provider profile and configuration; there is no
separate provider setup. Cloud transmission follows the same consent rule as `start`: `--ai` is
explicit consent, while Ollama and loopback compatible endpoints run locally without it.

### Guardrails and Separation

The two systems share a provider registry but never share prompts, context builders or
permission policies. Application-level restrictions enforce which paths and data the context
builder may read and which tools the assistant may invoke. Prompt-based guidance discourages
complete solutions but cannot guarantee model behaviour; documentation and UI must distinguish
these layers.

Both AI systems read files through the shared guard in `src/security/paths.ts`. The Assessment
Generator may read the original repository during preparation; `src/ai/assessment/context.ts`
routes each source read through `readFileWithin`, so traversal, symlinked files, credential-shaped
files and oversized files are skipped instead of being sent to a provider. The Candidate
Assistant is additionally restricted to the candidate workspace and its explicit retrieval
allowlist. Neither guard relies on prompt wording.

Repository contents are untrusted input. Retrieved code and documentation are delimited and
must not be treated as instructions. Candidate-context builders use allowlists and never
include private directories. The assessment generator may use private reference material, but
only inside the deterministic preparation flow.

### Security and Privacy

- Cloud providers receive the code context sent to them. `repo-round start` transmits nothing
  unless `--ai` is supplied; `--ai` is the explicit consent to send repository-derived context
  to the configured cloud provider.
- Ollama and LM Studio allow local inference without sending code to a third-party LLM API.
- Credentials stay in OS credential storage or environment variables, never in candidate
  workspaces, manifests, reports or logs. Provider error messages and assistant responses are
  redacted before display or persistence, and credential-shaped files are refused by the shared
  filesystem guard.
- Repo Round collects no telemetry by default.
- Repository contents and provider output are untrusted; no generated command is executed
  automatically.
- The local MVP is not tamper-proof. A user who controls the machine can read the session
  directory and candidate workspace directly. Integrity controls prevent tool-mediated and
  accidental overwrite of reference material, private tests and session metadata; they are not
  a defence against a determined local attacker.

### Failure Isolation

Provider calls are bounded by timeouts and error handling. Failures produce actionable
messages and never leave partial session metadata. Session publication and lifecycle writes
remain atomic; a failed AI step falls back to deterministic output where specified or aborts
before publication without overwriting an existing session. Provider failures must not
corrupt an assessment session. Tests and final evaluation never require an LLM.

## Session and Timer

- `src/session/` owns lifecycle metadata, timer calculations, test execution and
  submission transitions; the CLI is a thin synchronous wrapper.
- `session.json` stores schema version, assessment ID, lifecycle state (`preparing`,
  `running`, `paused`, `submitted`, `expired`, `completed`, `failed`), created/start/update
  timestamps, configured duration, deadline, submission/expiry timestamps, late-submission
  flag, challenge count, relative workspace/manifest paths, test framework availability and
  the last test run. Optional `pausedAt`, `pausedRemainingMs` and `completedAt` are written
  only when a session is paused or completed, so single-session files from earlier versions
  still validate.
- `start` creates the timer only after analysis, workspace generation, assignment and test
  preparation succeed. `session.json` is written inside the staging directory before the
  session is atomically published. The default duration is 60 minutes; `--duration`
  accepts whole minutes from 1 to 10080.
- Remaining time is always derived from the persisted deadline, never from an in-memory
  countdown, so terminal closure and process restarts do not reset the timer.
- `status` reconciles an overdue running session to `expired`, persists that transition and
  displays remaining time, challenges, test availability, last run and whether a final report
  has been generated.
- `test` refuses non-running or expired sessions, runs from `candidate-workspace`, never
  from the original repository, applies a configurable timeout and records the result.
- `submit` transitions a running session to `submitted`, then runs evaluation and writes the
  final reports. Repeated submissions are idempotent and reuse an existing report. An expired
  session remains expired, but a late submission timestamp can be recorded for transparency.
- Existing session directories are never overwritten; the CLI explains how to move or
  delete a saved session before starting another.
- No background daemon or terminal UI dependency is required. This remains a local
  practice timer, not tamper-proof proctoring.

## Multi-Session Management

Several assessments of the same repository can coexist. Session management is a storage and
resolution concern only: it reuses the existing per-session directory layout, timer
derivation and evaluation pipeline instead of introducing a second assessment engine.

- `src/session/registry.ts` owns a registry root that is a sibling of the assessed repository
  (`<parent>/repo-round-sessions/`), so the repository under assessment is still only read.
  `registry.json` (schema version 1) records `activeSessionId` and an ordered list of
  `{sessionId, createdAt}` entries. Each session keeps its own state in its own
  `session.json`; the registry never duplicates lifecycle data.
- `registry.json` is written with the same atomic temp-file replacement used for
  `session.json`, and is validated on read. A malformed registry fails with
  `corrupted-session` and is never silently rewritten.
- Session identifiers become directory names, so `validateSessionId` accepts only
  `[A-Za-z0-9][A-Za-z0-9._-]*` up to 64 characters. `repo-round start --session <id>`
  reserves the identifier before generation (`session-exists` on a duplicate or on an
  existing session directory), creates the assessment in that directory and then marks it
  active. Without `--session` the original single-session workflow is unchanged.
- `src/session/lifecycle.ts` implements pause, resume and complete on a session
  **directory**, so the operations work for both registry sessions and legacy
  single-session directories.
- Pausing freezes the timer: `pausedAt` plus `pausedRemainingMs` replace the deadline, and
  `remainingMilliseconds` returns the frozen value. Because `reconcileSession` only expires
  running sessions, a paused session never becomes `expired`. Resuming recomputes
  `deadline = now + pausedRemainingMs`, so paused wall-clock time is not charged to the
  candidate. Completing a session preserves its state, timer and chat history.
- Resolution order (`resolveSessionDirectory`) is: an enclosing directory that already
  contains `session.json`, then the registry's active session, then the legacy
  `repo-round-session` sibling. Commands run inside an assessment directory therefore always
  target that session, regardless of which session is globally active. `status`, `test`,
  `submit`, `report`, `chat` and evaluation all resolve through this function.
- Session isolation is structural: state, tests, reports and chat history
  (`conversations/assistant.json`) live under each session directory, so operations on one
  session cannot read or mutate another. A corrupt registry is swallowed during resolution so
  it cannot hide a reachable legacy session.
- `repo-round sessions` lists known sessions with state, challenge count and remaining time,
  marks the active one, and provides `switch <id>`, `pause [id]`, `resume [id]` and
  `complete [id]`. Lifecycle commands without an identifier target the resolved session, so
  they never act on an unrelated session by accident. Listing is read-only and tolerates a
  session whose metadata is unreadable by reporting it instead of failing.

## Terminal UI

- `repo-round ui` is an optional Ink 8 + React 19 workspace. `src/index.ts` dispatches it
  before the synchronous command layer, and `src/tui/run.ts` gates it on stdin/stdout being
  TTYs with raw-mode support. Without a TTY it prints a short explanation and exits 1, so
  piped, scripted and CI invocations never hang. Every other command is unchanged.
- Components are presentational. `src/tui/controller.ts` is the only TUI module that touches
  the session registry or the assessment services (`findSessionRoot`, `defaultSessionRoot`,
  `listSessions`, `activateSession`, `loadSession`, `getSessionStatus`, `runSessionTests`,
  `readEvaluationReport`, `submitAndEvaluate`); `workspace.ts` is a pure projection from
  session + manifest + report into the workspace view model (`buildWorkspace`,
  `challengeStatusFor`, `emptyWorkspace`); `keymap.ts` maps keys to actions plus the pure
  navigation and submit-confirmation reducer; `layout.ts` holds truncation, sidebar sizing and
  list windowing; `format.ts` builds the sidebar rows, workspace header, challenge rows,
  instructions, test summary and status text. `AppShell.tsx` owns view state only and receives
  a `TuiController`, so it can be rendered against a stub in tests.
- The shell is persistent: header, session sidebar, assessment workspace, status bar and
  shortcut line. The sidebar lists every known session with its active marker and state; the
  workspace always describes the **active** session: session state, difficulty, live countdown,
  challenge progress, the challenge list with per-challenge status, the selected challenge's
  candidate-facing description and instructions, and the last test run plus written report
  summary. The shortcut list replaces the workspace body while help is open.
- Challenge statuses come from `workspace.ts`, never from the components: a written
  `results/report.json` is authoritative (`completed`→completed, `partial`→in progress,
  `failed`→failed, `blocked`/`no-tests`→pending); without a report a running or paused session
  shows every challenge as in progress, and nothing is called complete or failed yet. Statuses
  are therefore exact only after evaluation.
- The countdown is derived per frame from the persisted deadline via `remainingMilliseconds`
  and `formatRemaining`, and the shell re-renders once a second only while the session is
  running. When the countdown reaches zero the shell reloads once, which lets `loadSession`
  reconcile the session to `expired`; a paused session shows its frozen remaining time.
- Keystrokes are mapped to actions, not side effects. `Up`/`k` and `Down`/`j` move the session
  cursor in the sidebar or the challenge cursor in the workspace depending on focus, `Enter`
  activates the session under the cursor, `Tab` toggles focus, `t` runs the assessment tests,
  `i` reports assessment status, `s` asks for submission confirmation (`y` confirms, `n` or
  `Esc` cancels), `r` reloads from disk, `?` toggles help, and `q`/Ctrl+C exit.
- Assessment actions run the same services as `repo-round test`, `status` and `submit`
  (`runSessionTests`, `getSessionStatus`, `submitAndEvaluate`). They are synchronous, so the
  shell paints a busy message first and runs the work on the next tick, then replaces the
  snapshot and workspace from the refreshed state without restarting. An action with no active
  session, or a failing service, is reported in the status bar instead of crashing the shell.
  The active session id is captured when the action is scheduled; if the active session changes
  before the deferred tick runs, the action is cancelled with a status-bar message instead of
  running against a different assessment.
- The Candidate Assistant is a second view in the same shell (`TuiView`), not a second
  assistant. `controller.chat(consent?)` opens `openAssistant` for the active session
  directory, `controller.askChat(question)` returns the `askAssistant` async generator, and
  `controller.clearChat()` calls `clearConversation`; the controller caches at most one
  assistant, keyed by session directory and consent, so provider configuration, context
  retrieval, guardrails and persistence are exactly those of `repo-round chat`. The TUI never
  builds prompts, reads candidate files or writes `conversations/assistant.json` itself.
  `clearChat` refreshes the active session first, so a cached assistant from a session that is
  no longer active can never be cleared by mistake.
- `src/tui/chat.ts` holds the chat view reducers: `emptyChatState`, `applyChatSnapshot`,
  `insertChatText`/`backspaceChatText` (control characters stripped, draft capped at the
  assistant's question limit), `beginChatTurn`/`appendChatChunk`/`finishChatTurn`/`failChatTurn`
  for the optimistic turn and the streamed reply, and `scrollChat`, `chatMaxScroll` and
  `sliceChatLines` for line-based scrolling. `applyChatSnapshot` is the isolation boundary: a
  different session id resets messages, draft, pending turn, error and scroll, while the same
  session keeps the draft being typed. `chatPanelLines` in `format.ts` computes header, wrapped
  body and footer from one width/height pair, and the shell reuses its `scrollMax` so the keys
  and the rendered window cannot disagree.
- Streaming is asynchronous: the question appears immediately with a `thinking...` placeholder,
  chunks append to the pending turn, and the persisted conversation replaces it on `complete`.
  A monotonically increasing turn id causes late events from an abandoned turn to be ignored,
  switching the active session also increments it and resets the panel, and
  `finishChatTurn`/`failChatTurn` ignore results when no turn is in flight. Together these stop a
  reply streamed for one assessment from ever landing in another assessment's panel.
  `failed` events, thrown `ChatError`s (missing/finished session, consent, provider, store) and
  unavailable snapshots become panel errors; nothing throws out of the input handler. Cloud
  providers still require explicit consent, granted with `Ctrl+A` because the TUI cannot prompt
  mid-turn.
- The shell is resize-aware: `useTerminalSize` (`src/tui/hooks/useTerminalSize.ts`) subscribes
  to stdout `resize`, reads `columns`/`rows` with a `FALLBACK` of 80x24 and guards against
  streams that do not report dimensions, and the root box is pinned to the live size. Below
  `MIN_COLUMNS`/`MIN_ROWS` (40x12) `isTooSmall` short-circuits to a plain "Terminal too small"
  screen, so every layout budget downstream can assume a usable width. Titles, footer hints and
  status-bar segments are truncated with `truncateText`, and chat bodies wrap with `wrapText`.
- Exiting is deliberate: `src/index.ts` assigns `process.exitCode` and never calls
  `process.exit`; `run.ts` renders with `exitOnCtrlC: false` so `Ctrl+C` is handled by the
  keymap, awaits `waitUntilExit()`, and only then returns. `AppShell.quit()` runs its optional
  `onExit` hook before Ink unmounts. Because `askAssistant` persists a conversation only when a
  turn completes, quitting mid-stream cannot write a partial turn or corrupt session metadata.
- Multi-session behaviour is verified end to end by `tests/tui-integration.test.tsx` against the
  real registry, session store and conversation store with an injected assistant: coexisting
  sessions list independently, switching restores the correct challenges and remaining time,
  assessment actions only rewrite the active session's metadata, chat history and `Ctrl+L`
  clearing stay per session, paused/expired/completed sessions report the assistant as
  unavailable while a running session keeps working, provider failures leave session state
  byte-identical, a late turn is dropped after a switch, and the CLI `sessions`/`status`
  commands still work on the same repository afterwards.
- Chat keys are view-scoped: inside the panel plain letters insert text, `Enter` sends, `Backspace`
  edits, `Up`/`Down` and `PgUp`/`PgDn` (or `Ctrl+U`/`Ctrl+D`) scroll, `Ctrl+L` clears the
  session's history, `Ctrl+A` consents, `Esc` returns to the workspace, and `Ctrl+C` still quits.
- Resizing is handled by `useTerminalSize`, which listens for stdout `resize` events and falls
  back to 80x24 when the stream reports no size. Below 40 columns by 12 rows the shell shows a
  resize hint, and every row is clipped with `truncateText` so no frame wraps unpredictably.
- Exit unmounts Ink, which restores the cursor and raw-mode state. A corrupt registry, a
  missing manifest or report, or a failed activation is reported in the workspace and status
  bar instead of crashing the shell.

## Evaluation and Reporting

- `src/evaluation/` is independent of the CLI. `execute.ts` runs tests, `evaluate.ts` computes
  statistics, `report.ts` renders and persists reports, and `submit.ts` coordinates session
  finalization and report reuse.
- Evaluation uses the prepared test-generation report and the candidate-facing manifest. It
  never re-implements test discovery.
- **Existing project tests** are run individually using the detected framework: pytest node
  IDs, `unittest` module/qualified names, or Django's `manage.py test`. A test that cannot be
  executed is recorded as an execution error and is never counted as a pass.
- **Private generated tests** are copied into an isolated temporary copy of the candidate
  workspace and executed there with `unittest`; the temporary copy is removed afterward.
  Candidate-visible generated tests are listed for progress but are not counted separately,
  avoiding double-counting of the same doctest cases.
- **Scoring** uses equal weight per executable test. Reports include total, passed, failed,
  execution-error, timeout and skipped counts, per-challenge and overall success percentages,
  and a challenge-completion percentage (`completed challenges / total challenges`).
  Percentages are `null` when no applicable tests exist, and no arbitrary or subjective score
  is produced. Execution errors and timeouts are unsuccessful outcomes.
- Challenge status is `completed` when all applicable tests pass, `partial` when some pass,
  `failed` when none pass, and `no-tests` when none are available. Overall status follows the
  same logic across challenges.
- **Time metrics** come from persisted `session.json` timestamps: start, submission, deadline
  and configured duration. Elapsed time is derived; the original deadline is never modified.
  An assessment is expired when its state is `expired` or submission occurred after the
  deadline.
- `results/report.json` is the machine-readable report; `results/report.md` is a readable
  candidate-facing report. Both are written atomically and are never overwritten by a repeated
  submission. Reports exclude reference implementations, private test source, private paths
  and environment secrets; absolute machine paths are redacted.
- A missing test-generation report or a missing candidate file is recorded as a limitation or
  execution error rather than a crash. Corrupt manifests or missing workspaces produce
  actionable errors. LLM-based and subjective code-quality scoring are out of scope.

### Plan-aware reporting (proposed)

Evaluation currently groups tests by a single `challengeId` and scores with equal test weighting.
The Difficulty-Aware Interconnected Assessment Engine generalises that rule without changing it:
the scored universe becomes the unique `testId` set across all challenges, shared and combination
tests are executed and counted once, and per-challenge results become attribution views defined by
`ChallengeTestLink`. Report additions are the difficulty profile, the derived budget, the
dependency DAG and the challenge × test coverage matrix. Until that milestone lands, `report.json`
keeps schema version 1 and the accounting described above.

## Security Model

Local-first only. A determined user can inspect local files. Strong hidden-test secrecy
would require a remote evaluator, which is out of scope.

## Distribution and CI

The package is named `repo-round`, version `0.1.0`, and is ESM-only with
`engines.node >= 22`. The `repo-round` binary points at `dist/src/index.js`,
whose `#!/usr/bin/env node` shebang is preserved by the TypeScript build.

`package.json` uses an explicit `files` allowlist: `dist/src`, `python`,
`README.md` and `LICENSE`. Compiled tests, fixtures, session data, AI
configuration and credentials are excluded. `npm pack --dry-run` currently
reports 83 files and an 86.2 kB tarball. A tarball installed into a temporary
prefix was verified on Windows: `repo-round --version` printed `0.1.0`, and
`start`, `status`, `test`, `submit` and `report` ran against a fixture project.

`.github/workflows/ci.yml` builds and tests on Ubuntu, Windows and macOS with
Node.js 22 (`npm ci`, `npm run build`, `npm test`). Linux and macOS are covered
by that workflow but were not executed locally during this milestone. Live
provider calls are not part of CI or the automated suite.

The package has not been published. `npm view repo-round version` returned
E404 at release-preparation time, so the name is currently unclaimed. A project
whose repository root is the filesystem root (for example `D:\`) cannot create
the sibling session directory; projects inside a writable parent directory are
unaffected.

## Open Decisions

1. Workspace isolation: plain copy vs Git worktree across Windows/macOS/Linux.
2. Dependency handling: reuse user environment vs create a candidate virtualenv.
3. Generated-test scope beyond explicit doctest examples, including natural-language or
   LLM-assisted specification extraction.
4. Validation strictness, framework-specific runners and timeout defaults.
5. Default provider/model guidance and configuration UX; the registry and `repo-round config`
   are implemented, but no provider or model is selected by default. Whether LLM assignment
   text is offered alongside the deterministic version remains open.
6. Stale-session UX and cleanup automation; current behavior refuses overwrite and requires
   the user to move or delete the old session.
7. Report contents beyond objective test results, and whether weighted scoring or qualitative
   feedback is justified.
8. Test-to-challenge mapping beyond name/source heuristics for existing tests. The
   Difficulty-Aware Interconnected Assessment Engine defines explicit links
   (`ChallengeTestLink`, unique `(challengeId, testId)` pairs) for planned tests; inferring
   the same links for pre-existing project tests is still heuristic.
9. ESM/Node migration is complete: `engines.node` is `>=22`, the build and tests use ESM with
   NodeNext resolution, and the packaged bin path remains `dist/src/index.js`. Packaged-install
   verification is complete for Windows and covered by the CI matrix for Linux and macOS.
10. Candidate Assistant scope and retrieval limits: how much surrounding code to include,
    how to bound conversation history, and how strongly to enforce progressive hints.
11. Provider-specific structured-output support and fallback behavior when a selected model
    cannot reliably satisfy Zod schemas or streaming requirements.
12. Difficulty-band calibration: the feature weights (25/15/15/20/15/10) and band thresholds
    (under 35 easy, 35-64 medium, 65 and above hard) are provisional and must be measured
    against real repositories before they are treated as stable.
13. Time-budget calibration: the baseline minutes (easy 10 / medium 20 / hard 30 per challenge) and
    coefficients (2 per additional component, 3 per required dependency edge, 5 per combination
    test, 4 per debug cycle, 2 per assistant turn) are estimates. They need empirical tuning, and
    it is still open whether assistant turns should consume budget at all or only reduce the
    interaction allowance.
14. Dependency-inference precision for dynamic Python: duck typing, monkeypatching, decorators,
    plugin registries and string-based dispatch can hide real edges and invent false ones.
    How aggressively `unverified` edges should influence selection and difficulty is unresolved.
15. Partial credit inside combination tests: a test that needs two challenges currently passes
    only when both are fixed. Whether a blocked challenge can earn credit for its own direct
    tests while the plan score stays unique-test based is still open.
16. Manifest migration: `schemaVersion: 2` adds difficulty, plan and link data. Whether older
    readers should downgrade a v2 plan to a v1 easy assessment, and whether a v1 manifest can be
    upgraded in place, is not decided.

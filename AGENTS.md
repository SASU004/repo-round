# Repo Round — Development Instructions

## Product

Repo Round is a local-first CLI tool that transforms existing codebases into timed AI-assisted code-comprehension coding assessments.

- Correct name: **Repo Round**. Never "Repo Run".
- CLI command: `repo-round`.
- MVP: CLI only, Python repositories only.
- Editor-independent: candidates use any editor.
- AI assistance is optional and provider-agnostic; users choose the provider/model and supply their own credentials or local endpoint. Deterministic analysis, generation, testing and scoring must work without an LLM.
- AI integration is planned, not implemented: Vercel AI SDK 7.1 (Node.js 22+/ESM) with an extensible provider registry, Zod structured outputs and OS credential storage. Assessment Generator AI and the read-only Candidate Assistant AI (`repo-round chat`) must use separate prompts, contexts, permissions and models. Do not claim provider or chat support exists yet.

## Current MVP Scope

- Repository analysis.
- Challenge target selection.
- Incomplete code generation.
- Assignment/README generation.
- Test generation and validation.
- Isolated candidate workspace.
- Assessment timer and session management.
- Test execution.
- Evaluation and reporting.

## Development Rules

1. Never modify the original user repository.
2. Keep candidate workspace and reference solutions separate.
3. Never expose reference implementations to candidates.
4. Validate generated tests against original/reference solutions.
5. Do not introduce unnecessary dependencies.
6. Do not implement features outside the current milestone.
7. Avoid unnecessary architectural rewrites.
8. No website, hosted backend, VS Code extension, accounts, or remote proctoring in the MVP.

## Token Efficiency

1. Never read the entire repository unnecessarily.
2. Inspect only files relevant to the current task.
3. Never dump `node_modules`, lockfiles, virtual environments or build output.
4. Avoid repeatedly reading unchanged files.
5. Use targeted searches instead of extensive file dumps.
6. Keep terminal outputs concise.
7. Do not repeat completed implementation discussions.
8. Make targeted edits instead of rewriting entire files.

## Development Workflow

1. Understand the existing implementation.
2. Identify the relevant files.
3. Implement the requested functionality.
4. Run relevant tests.
5. Report changed files and test results.
6. Do not move to another milestone without instructions.

## Reference Documents

- `PRODUCT.md` — purpose, users, MVP scope.
- `ARCHITECTURE.md` — components, data flow, isolation.
- `DEVELOPMENT_PLAN.md` — milestones and status.

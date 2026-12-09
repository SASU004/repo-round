# Repo Round - Development Instructions

## Product

Repo Round is a local-first CLI tool that transforms existing codebases into timed AI-assisted code-comprehension coding assessments.

## Current MVP Scope

- CLI only.
- Python support initially.
- Repository analysis.
- Challenge generation.
- Incomplete code generation.
- Test generation and validation.
- Assessment timer.
- Evaluation and reporting.

## Development Rules

1. Never modify the original user repository.
2. Keep candidate workspace and reference solutions separate.
3. Never expose reference implementations to candidates.
4. Validate generated tests against original solutions.
5. Do not introduce unnecessary dependencies.
6. Do not implement features outside the current milestone.
7. Avoid unnecessary architectural rewrites.

## Token Efficiency

1. Never read the entire repository unnecessarily.
2. Inspect only files relevant to the current task.
3. Never dump entire package-lock files or node_modules.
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
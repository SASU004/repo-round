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
3. **Challenge selection** — choose safe, self-contained targets.
4. **Incomplete implementation generation** — remove/stub selected bodies while keeping signatures, imports and surrounding code.
5. **Assignment generation** — README/spec describing required behaviour without revealing the solution.
6. **Test preparation** — reuse existing tests where suitable and/or generate new ones.
7. **Validation** — run generated tests against the reference implementation before presenting a challenge.
8. **Isolated workspace** — candidate works on a separate copy; the source repo is untouched.
9. **Session + timer** — persisted start time/deadline, remaining time, session state.
10. **Test execution** — candidates run tests from the CLI.
11. **Submission + report** — test outcomes, completion status and assessment results.

## Commands (MVP)

```bash
repo-round start    # Analyse project, generate assessment, start timer
repo-round test     # Run assessment tests against candidate code
repo-round status   # Show session state and remaining time
repo-round submit   # End the round and generate a report
```

## Expected User Experience

1. `cd my-python-project`
2. `repo-round start`
3. Tool analyses the project, generates an isolated assessment and validates it.
4. Terminal announces the round has started and shows duration, challenge count,
   workspace path and remaining time.
5. Candidate opens `candidate-workspace` in any editor and implements the missing code.
6. Candidate runs `repo-round test`, checks `repo-round status`, finishes with `repo-round submit`.
7. A report is written with test results and completion status.

The timer starts only after generation/validation succeeds; the deadline is stored in
session metadata so closing the terminal does not reset it.

## Initial MVP Scope

- TypeScript + Node.js CLI distributed via npm.
- Python repositories only.
- Pytest (or detected existing framework) for test execution.
- One local assessment at a time.
- Ollama and/or user-supplied API credentials via an interchangeable provider layer.

## Non-Goals

- Generic AI code reviewer or code-quality scorer.
- Debugging-interview simulator or chatbot quiz.
- LeetCode-style bank of unrelated problems.
- VS Code extension, website, hosted SaaS, accounts, multiplayer.
- Remote proctoring or hidden-test secrecy guarantees.
- Multi-language support in the first version.

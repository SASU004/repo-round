# Changelog

All notable changes to Repo Round are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0] - 2026-12-13

### Added

- Repository analysis for Python projects and deterministic challenge selection.
- Incomplete-code generation, assignment/README generation and test preparation
  with reference validation.
- Isolated candidate workspace, timed assessment sessions, test execution and
  deterministic evaluation with JSON and Markdown reports.
- Optional AI integration through Vercel AI SDK 7.1 with a shared provider
  registry: OpenAI, Anthropic, Google Gemini, DeepSeek, OpenRouter, Ollama and
  OpenAI-compatible endpoints.
- Assessment Generator AI that enriches challenge descriptions and proposes
  literal doctest suggestions, falling back deterministically when disabled or
  unavailable.
- Read-only Candidate Assistant AI (`repo-round chat`) with bounded context,
  progressive hints, response guardrails and resumable conversations.
- OS credential storage, provider configuration (`repo-round config`),
  connectivity checks (`repo-round config test`) and explicit cloud consent.
- Shared filesystem path guard for model-driven reads, prompt-injection
  boundaries, conversation isolation and adversarial security tests.
- npm packaging with a `repo-round` binary and a GitHub Actions matrix for
  Ubuntu, Windows and macOS.

### Known limitations

- Assessments are local practice material, not tamper-proof proctoring.
- Only Python repositories are supported.
- Live provider calls are opt-in and were not part of the automated suite.
- The package has not been published to npm.

[0.1.0]: https://github.com/repo-round/repo-round/releases/tag/v0.1.0

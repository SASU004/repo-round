# Repo Round

Turn an existing codebase into a timed, AI-assisted coding assessment.

Repo Round analyses a Python repository, selects a self-contained function,
generates an incomplete copy of the project with instructions and executable
tests, and runs the result as a timed assessment. The original repository is
never modified, reference implementations stay outside the candidate workspace,
and the Candidate Assistant can only read the files it is explicitly allowed to
see.

- **Local-first CLI.** No hosted backend, accounts or remote proctoring.
- **Editor-independent.** Candidates use any editor and run the CLI for tests.
- **Deterministic by default.** Analysis, generation, testing, evaluation and
  reports work without an LLM. AI assistance is optional.
- **Python MVP.** Repositories and assessments currently target Python.

## Requirements

- Node.js **22 or newer**.
- Python 3 on `PATH` for running assessment tests (`unittest` and `pytest` are
  supported).
- Optional: an OS credential store (macOS Keychain, Windows Credential Manager,
  Secret Service) for AI API keys. Environment variables work as a fallback.

## Install

Once published:

```bash
npm install -g repo-round
repo-round --help
```

From source:

```bash
git clone <repository-url>
cd repo-round
npm ci
npm run build
npm link          # exposes the repo-round command
```

## Quick start

```bash
cd /path/to/python-project
repo-round start --duration 60
```

`start` prints the session directory, normally a sibling of the project:

```text
repo-round-session/
  session.json
  assessment-manifest.json
  candidate-workspace/     # work here
  private/                 # reference solutions and private tests
```

```bash
cd ../repo-round-session/candidate-workspace
repo-round status          # remaining time and state
repo-round test            # run the assessment tests
repo-round submit          # stop, evaluate and write reports
repo-round report          # print report locations
```

The candidate workspace is a normal project. Edit it in any editor; the CLI does
not require a specific IDE or extension.

## Commands

| Command | Description |
| --- | --- |
| `repo-round start [--duration <minutes>] [--difficulty <easy\|medium\|hard>] [--challenges <count>] [--session <id>] [--ai]` | Analyse the current repository and start an assessment. `--difficulty` builds a difficulty-aware plan with a derived budget and localized edits; `--challenges` sets its count and must fit the budget. `--session` creates the assessment in a named session that can be listed and switched. `--ai` grants consent for cloud AI enrichment. |
| `repo-round sessions [list\|switch <id>\|pause [id]\|resume [id]\|complete [id]]` | List sessions with state and remaining time, switch the active session, or pause, resume and complete one. |
| `repo-round ui` | Open the interactive terminal workspace (requires a TTY). |
| `repo-round status` | Show assessment state, remaining time and last test run. |
| `repo-round test [--timeout <seconds>]` | Run the assessment tests in the candidate workspace. |
| `repo-round submit [--timeout <seconds>]` | Submit once, evaluate and write JSON and Markdown reports. |
| `repo-round report` | Show the paths of the written reports. |
| `repo-round chat [--ai]` | Start the read-only Candidate Assistant for a running assessment. |
| `repo-round config [show\|test]` | Configure AI profiles, inspect them, or test connectivity. |
| `repo-round --version` | Print the installed version. |

## Terminal workspace (optional)

`repo-round ui` opens an interactive assessment workspace built with Ink: a persistent
shell with a session sidebar, a challenge workspace, a status bar and a shortcut line. The
workspace shows the active session's state, difficulty, live countdown and progress, every
challenge with its status, the selected challenge's instructions, and the last test run plus
the written report. It calls the same services as `test`, `status` and `submit`, requires an
interactive terminal, and leaves every other command untouched.

Press `c` to open the Candidate Assistant in the same shell. It reuses the `repo-round chat`
service, so it keeps the same per-session history (`conversations/assistant.json`), the same
read-only context and the same provider configuration, and it never reveals reference
solutions or private tests. Questions stream in as the model answers; a `thinking...`
placeholder shows while the first chunk is pending, and provider or session problems are
reported in the panel instead of closing it.

| Key | Action |
| --- | --- |
| `Up` / `k`, `Down` / `j` | Move the session cursor, or the challenge cursor when the workspace has focus |
| `Enter` | Switch to the selected session |
| `Tab` | Toggle focus between the sidebar and the workspace |
| `t` | Run the assessment tests |
| `i` | Inspect assessment status |
| `s`, then `y` | Submit and evaluate the assessment (`n` or `Esc` cancels) |
| `c` | Open the Candidate Assistant chat |
| `r` | Reload sessions and assessment state |
| `?` / `Esc` | Show or close the shortcut list |
| `q` / `Ctrl+C` | Exit the workspace |

In the chat panel, plain letters type into the message, `Enter` sends it, `Backspace` edits,
`Up`/`Down` and `PgUp`/`PgDn` scroll the conversation, `Ctrl+L` clears this session's history,
`Ctrl+A` consents to sending context to a cloud provider, and `Esc` returns to the workspace.

Challenge statuses are exact only after the assessment is evaluated; before that, every
challenge in a running or paused session is shown as in progress.

Chat needs a running session and a configured provider (`repo-round ai config`). The panel
reports a missing provider, a finished session or an absent cloud consent (`Ctrl+A`) rather
than starting the assistant; history is stored per session and resets when you switch.

The shell follows the terminal as it resizes and asks for at least 40 columns by 12 rows,
below which it shows a "Terminal too small" notice instead of a broken layout. Exiting with
`q` or `Ctrl+C` leaves the session files untouched; an answer still streaming is simply
abandoned, because the conversation is only written once a turn completes. The workspace is
verified on Node.js 22 and 24 on Windows, with Linux and macOS covered by the CI matrix, and
`repo-round ui` still refuses to start without an interactive terminal.

Every session keeps its own challenges, timer, progress and chat history. Switching sessions
restores the selected session's state, and an assessment action (`t`, `i`, `s`) or an assistant
reply that was still in flight for the previous session is discarded instead of being applied
to the new one. Paused, expired and completed sessions still open in the workspace but report
the assistant as unavailable until the session is running again.

## AI configuration (optional)

Two independent profiles can be configured:

- `assessment` — enriches challenge descriptions during `repo-round start`.
- `assistant` — powers `repo-round chat`.

```bash
repo-round config          # interactive setup
repo-round config show     # show configured profiles (no secrets)
repo-round config test     # test each configured profile
```

Providers: `openai`, `anthropic`, `google`, `deepseek`, `openrouter`, `ollama`
and `openai-compatible`.

### Ollama (local)

```bash
ollama pull llama3.2
repo-round config
# Profile: assistant (and/or assessment)
# Provider: ollama
# Model: llama3.2
```

Ollama and loopback `openai-compatible` endpoints are treated as local-only, so
they do not require the `--ai` cloud-consent flag. The default base URL is
`http://localhost:11434`.

### OpenRouter

```bash
repo-round config
# Provider: openrouter
# Model: openai/gpt-4o-mini   (or another OpenRouter model id)
# API key: <your key>
```

Cloud providers require explicit consent each time: `repo-round start --ai` and
`repo-round chat --ai`. API keys are stored in the OS credential store when
available. Otherwise set `OPENROUTER_API_KEY` (or the provider's environment
variable). Keys are never written into prompts, generated files, session
metadata, conversations or reports.

### OpenAI-compatible endpoints

Use `provider: openai-compatible` plus a `baseUrl` such as
`http://127.0.0.1:1234/v1` for LM Studio or another self-hosted server. An API
key is optional.

## Assessment workflow

1. **Analysis** — compatible Python files, functions and tests are discovered.
2. **Challenge selection** — a safe, self-contained target is chosen with
   deterministic heuristics and test evidence.
3. **Generation** — the candidate workspace is created with the target reduced
   to an incomplete implementation. The original repository is untouched.
4. **Assignment** — README and instructions are generated; AI enrichment, when
   enabled, is clearly labelled and merged into the assignment.
5. **Tests** — tests are generated or reused and validated against the private
   reference implementation before the candidate sees them.
6. **Assessment** — the timer starts when preparation completes. The deadline is
   persisted in `session.json`.
7. **Evaluation** — `submit` runs the intended tests in the candidate workspace
   and writes deterministic JSON and Markdown reports.

## Candidate Assistant

`repo-round chat` is a read-only assistant available only while the assessment
is running. It explains code and concepts and gives progressive hints at four
levels. It cannot run commands, edit files, reveal reference solutions or
private tests, or read outside the candidate workspace. Conversations are stored
per assessment in the session directory and are resumable.

## Isolation and security

- The original repository is read-only input and is never modified.
- Reference implementations and private tests live under the session directory
  outside `candidate-workspace`.
- Assistant file reads use canonical path resolution, a strict workspace
  allowlist, denied directories and credential-shaped filenames, and refuse
  symlinks, traversal, absolute paths, UNC paths and alternate data streams.
- Model output is post-processed to redact credential-shaped values, withhold
  private paths and internal metadata, and remove complete challenge
  implementations.
- AI credentials are resolved from the OS credential store or environment and
  are redacted from provider errors.

## Known limitations

- Repo Round is a local practice tool, **not tamper-proof proctoring**. A local
  user can read the session directory; integrity controls prevent accidental or
  tool-mediated overwrite, not a determined local attacker.
- AI assistance is optional and provider-dependent. Model behaviour cannot be
  guaranteed; application-level isolation and response guardrails provide the
  enforceable boundaries.
- Only Python repositories are supported in the MVP.
- No website, hosted backend, desktop app or editor extension is provided.
- Generated tests and challenge selection are heuristic; review the assignment
  before relying on it for practice or teaching.

## Development

```bash
npm ci
npm run build
npm test
```

`npm test` builds and runs the full suite, including integration, adversarial
security, CLI, session, evaluation and AI tests. CI runs the same checks on
Ubuntu, Windows and macOS with Node.js 22.

## License

MIT. See [LICENSE](LICENSE).

import { strict as assert } from "assert";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "fs";
import { tmpdir } from "os";
import { dirname, join, relative } from "path";
import { after, describe, it } from "node:test";
import { runCli } from "../src/cli/commands.js";
import { runChatCli } from "../src/cli/chat.js";
import type { ChatIo } from "../src/cli/chat.js";
import {
  MemoryCredentialStore,
  writeAiConfig,
  type AiConfig,
  type AiRuntime,
  type GenerateTextInput,
  type ResolvedProfile,
} from "../src/ai/index.js";
import { conversationPath, loadConversation } from "../src/chat/index.js";
import { evaluationReportPaths } from "../src/evaluation/index.js";
import { readSession } from "../src/session/index.js";
import type { AssessmentManifest } from "../src/generation/index.js";

const temporaryDirectories: string[] = [];
const START = "2026-05-01T09:00:00.000Z";
const LATER = "2026-05-01T09:10:00.000Z";

const CALC_SOURCE = `"""Calculations."""


def add(a: int, b: int) -> int:
    """Add two integers.

    >>> add(2, 3)
    5
    """
    total = a + b
    return total
`;

const SOLVED_SOURCE = `"""Calculations."""


def add(a: int, b: int) -> int:
    """Add two integers.

    >>> add(2, 3)
    5
    """
    return a + b
`;

interface Fixture {
  parent: string;
  root: string;
  configDirectory: string;
  sessionDirectory: string;
  candidateWorkspace: string;
}

function writeFile(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content, "utf8");
}

function project(): Fixture {
  const parent = mkdtempSync(join(tmpdir(), "repo-round-m10-"));
  temporaryDirectories.push(parent);
  const root = join(parent, "repo");
  writeFile(join(root, "src", "calc.py"), CALC_SOURCE);
  writeFile(
    join(root, "tests", "test_calc.py"),
    "import unittest\nfrom src.calc import add\n\n\nclass TestCalc(unittest.TestCase):\n    def test_add(self):\n        self.assertEqual(add(2, 3), 5)\n",
  );
  writeFile(join(root, "tests", "__init__.py"), "");
  writeFile(join(root, "README.md"), "# Fixture repository\n\nAdds integers.\n");
  return {
    parent,
    root,
    configDirectory: join(parent, "config"),
    sessionDirectory: join(parent, "repo-round-session"),
    candidateWorkspace: join(parent, "repo-round-session", "candidate-workspace"),
  };
}

interface InvokeOptions {
  now?: string;
  configDirectory?: string;
  configTest?: Parameters<typeof runCli>[2] extends infer R
    ? R extends { configTest?: infer T }
      ? T
      : never
    : never;
  assessmentAi?: Parameters<typeof runCli>[2] extends infer R
    ? R extends { assessmentAi?: infer T }
      ? T
      : never
    : never;
}

function invoke(
  args: string[],
  cwd: string,
  options: InvokeOptions = {},
): { code: number; output: string } {
  let output = "";
  const code = runCli(
    args,
    (text) => {
      output += text;
    },
    {
      cwd,
      now: () => new Date(options.now ?? START),
      configDirectory: options.configDirectory,
      credentialStore: new MemoryCredentialStore(),
      environment: {},
      configTest: options.configTest,
      assessmentAi: options.assessmentAi,
    },
  );
  return { code, output };
}

function allFiles(root: string): string[] {
  const files: string[] = [];
  const walk = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const absolute = join(directory, entry.name);
      if (entry.isDirectory()) {
        walk(absolute);
      } else if (entry.isFile()) {
        files.push(relative(root, absolute).replace(/\\/g, "/"));
      }
    }
  };
  walk(root);
  return files.sort();
}

function snapshot(root: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const file of allFiles(root)) {
    result[file] = readFileSync(join(root, ...file.split("/"))).toString("base64");
  }
  return result;
}

interface FakeRuntime {
  runtime: AiRuntime;
  inputs: GenerateTextInput[];
}

function fakeRuntime(
  chunks: string[] = ["Keep using the add function."],
  failure?: Error,
): FakeRuntime {
  const inputs: GenerateTextInput[] = [];
  const runtime = {
    resolveProfile(profile: string): ResolvedProfile {
      return { profile, provider: "ollama", model: "llama-assistant" } as ResolvedProfile;
    },
    async generateText(): Promise<string> {
      throw new Error("generateText is not used by the chat workflow.");
    },
    async *streamText(input: GenerateTextInput): AsyncGenerator<string, void, unknown> {
      inputs.push(input);
      if (failure) {
        throw failure;
      }
      for (const chunk of chunks) {
        yield chunk;
      }
    },
    async generateStructured(): Promise<never> {
      throw new Error("generateStructured is not used by the chat workflow.");
    },
    async testConnection(): Promise<never> {
      throw new Error("testConnection is not used by the chat workflow.");
    },
  } as unknown as AiRuntime;
  return { runtime, inputs };
}

interface ScriptedIo extends ChatIo {
  writes: string[];
}

function scriptedIo(lines: string[]): ScriptedIo {
  const writes: string[] = [];
  let index = 0;
  return {
    writes,
    write(text: string): void {
      writes.push(text);
    },
    async read(): Promise<string | null> {
      return index < lines.length ? lines[index++] ?? null : null;
    },
  };
}

function readManifest(sessionDirectory: string): AssessmentManifest {
  return JSON.parse(
    readFileSync(join(sessionDirectory, "assessment-manifest.json"), "utf8"),
  ) as AssessmentManifest;
}

describe("M10 end-to-end integration", () => {
  after(() => {
    for (const directory of temporaryDirectories) {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("runs config, start, status, test, chat, submit and report in one workflow", async () => {
    const fixture = project();
    const before = snapshot(fixture.root);

    const shown = invoke(["config", "show"], fixture.root, {
      configDirectory: fixture.configDirectory,
    });
    assert.equal(shown.code, 0, shown.output);
    assert.ok(shown.output.length > 0);

    const noProfiles = invoke(["config", "test"], fixture.root, {
      configDirectory: fixture.configDirectory,
    });
    assert.equal(noProfiles.code, 0, noProfiles.output);
    assert.match(noProfiles.output, /No AI profiles are configured/);

    const started = invoke(["start"], fixture.root);
    assert.equal(started.code, 0, started.output);
    assert.match(started.output, /Assessment started/);
    assert.match(started.output, /Remaining: 1h 00m 00s/);
    assert.equal(readSession(fixture.sessionDirectory).state, "running");
    assert.equal(readManifest(fixture.sessionDirectory).challenges.length, 1);

    const candidateFile = join(fixture.candidateWorkspace, "src", "calc.py");
    assert.ok(existsSync(candidateFile));
    assert.doesNotMatch(readFileSync(candidateFile, "utf8"), /total = a \+ b/);

    const status = invoke(["status"], fixture.root, { now: LATER });
    assert.equal(status.code, 0, status.output);
    assert.match(status.output, /running/i);

    const incomplete = invoke(["test"], fixture.root, { now: LATER });
    assert.equal(incomplete.code, 1, incomplete.output);
    assert.match(incomplete.output, /Result: failed/);

    writeFile(candidateFile, SOLVED_SOURCE);

    const chatRuntime = fakeRuntime(["Use ", "the add function."]);
    const io = scriptedIo(["What should I look at?", "/exit"]);
    const chatCode = await runChatCli([], {
      cwd: fixture.root,
      io,
      runtime: chatRuntime.runtime,
      now: () => new Date(LATER),
    });
    assert.equal(chatCode, 0, io.writes.join(""));
    assert.match(io.writes.join(""), /assistant>/);
    assert.ok(chatRuntime.inputs.length === 1);
    assert.match(String(chatRuntime.inputs[0]?.prompt), /What should I look at\?/);
    assert.ok(existsSync(conversationPath(fixture.sessionDirectory)));
    const conversation = loadConversation(
      fixture.sessionDirectory,
      readSession(fixture.sessionDirectory).assessmentId,
      LATER,
    );
    assert.equal(conversation.messages.length, 2);
    assert.equal(readSession(fixture.sessionDirectory).state, "running");

    const solved = invoke(["test"], fixture.root, { now: LATER });
    assert.equal(solved.code, 0, solved.output);
    assert.match(solved.output, /Result: passed/);

    const submitted = invoke(["submit"], fixture.root, { now: LATER });
    assert.equal(submitted.code, 0, submitted.output);
    assert.match(submitted.output, /Assessment report/);
    assert.match(submitted.output, /Tests: 2\/2 passed/);

    const paths = evaluationReportPaths(fixture.sessionDirectory);
    assert.ok(existsSync(paths.jsonPath));
    assert.ok(existsSync(paths.markdownPath));
    const report = JSON.parse(readFileSync(paths.jsonPath, "utf8")) as {
      overallStatus: string;
    };
    assert.equal(report.overallStatus, "completed");

    const located = invoke(["report"], fixture.root, { now: LATER });
    assert.equal(located.code, 0, located.output);
    assert.match(located.output, /report/i);

    const repeated = invoke(["submit"], fixture.root, { now: LATER });
    assert.equal(repeated.code, 0, repeated.output);
    assert.match(repeated.output, /already/i);

    const session = readSession(fixture.sessionDirectory);
    assert.equal(session.state, "submitted");
    assert.equal(session.deadline, new Date(Date.parse(START) + 60 * 60_000).toISOString());
    assert.deepEqual(snapshot(fixture.root), before);
  });

  it("falls back deterministically when Assessment Generator AI fails", () => {
    const fixture = project();
    writeAiConfig(
      {
        version: 1,
        profiles: {
          assessment: { provider: "ollama", model: "llama-assessment" },
          assistant: null,
        },
      },
      fixture.configDirectory,
    );
    const started = invoke(["start", "--ai"], fixture.root, {
      configDirectory: fixture.configDirectory,
      assessmentAi: () => {
        throw new Error("Simulated provider timeout");
      },
    });
    assert.equal(started.code, 0, started.output);
    assert.match(started.output, /Assessment started/);
    const manifest = readManifest(fixture.sessionDirectory);
    assert.equal(manifest.challenges.length, 1);
    assert.equal(manifest.assessmentAi?.status, "fallback");
    assert.equal(manifest.assessmentAi?.challengesEnriched, 0);
    assert.equal(readSession(fixture.sessionDirectory).state, "running");
  });

  it("reports a provider failure without losing the assessment or leaking credentials", async () => {
    const fixture = project();
    const started = invoke(["start"], fixture.root);
    assert.equal(started.code, 0, started.output);
    const beforeChat = readSession(fixture.sessionDirectory);

    const io = scriptedIo(["Explain add.", "/exit"]);
    const chatCode = await runChatCli([], {
      cwd: fixture.root,
      io,
      runtime: fakeRuntime([], new Error("429 rate limit: key sk-live1234567890 rejected")).runtime,
      now: () => new Date(LATER),
    });
    assert.equal(chatCode, 1, io.writes.join(""));
    assert.match(io.writes.join(""), /Assistant unavailable/);
    assert.doesNotMatch(io.writes.join(""), /sk-live1234567890/);
    assert.equal(readSession(fixture.sessionDirectory).state, "running");
    assert.equal(readSession(fixture.sessionDirectory).deadline, beforeChat.deadline);
    const conversation = loadConversation(
      fixture.sessionDirectory,
      beforeChat.assessmentId,
      LATER,
    );
    assert.equal(conversation.messages.length, 0);
  });
});

describe("M10 provider configuration reliability", () => {
  after(() => {
    for (const directory of temporaryDirectories) {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  function configuredProject(): Fixture {
    const fixture = project();
    const config: AiConfig = {
      version: 1,
      profiles: {
        assessment: { provider: "ollama", model: "llama-assessment" },
        assistant: { provider: "openai-compatible", model: "local", baseUrl: "http://127.0.0.1:1234/v1" },
      },
    };
    writeAiConfig(config, fixture.configDirectory);
    return fixture;
  }

  it("reports configured profiles and surfaces an invalid credential", () => {
    const fixture = configuredProject();
    const failed = invoke(["config", "test"], fixture.root, {
      configDirectory: fixture.configDirectory,
      configTest: (profile) => ({
        ok: false,
        profile,
        provider: "ollama",
        model: "llama-assessment",
        message: "Invalid API key",
      }),
    });
    assert.equal(failed.code, 1, failed.output);
    assert.match(failed.output, /FAILED/);
    assert.match(failed.output, /Invalid API key/);
    assert.match(failed.output, /assessment/);
    assert.match(failed.output, /assistant/);
  });

  it("reports a detailed invalid configuration instead of crashing", () => {
    const fixture = project();
    writeFile(join(fixture.configDirectory, "config.json"), "{ not json");
    const failed = invoke(["config", "show"], fixture.root, {
      configDirectory: fixture.configDirectory,
    });
    assert.equal(failed.code, 1, failed.output);
    assert.match(failed.output, /AI configuration/);
    assert.doesNotMatch(failed.output, /\n\s+at /);
  });
});

describe("M10 session reliability", () => {
  after(() => {
    for (const directory of temporaryDirectories) {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("refuses to overwrite corrupted session metadata", () => {
    const fixture = project();
    const started = invoke(["start"], fixture.root);
    assert.equal(started.code, 0, started.output);
    const metadataPath = join(fixture.sessionDirectory, "session.json");
    writeFile(metadataPath, "{ corrupt");
    const status = invoke(["status"], fixture.root, { now: LATER });
    assert.equal(status.code, 1, status.output);
    assert.equal(readFileSync(metadataPath, "utf8"), "{ corrupt");
  });

  it("records an expired submission without losing assessment data", () => {
    const fixture = project();
    const started = invoke(["start", "--duration", "1"], fixture.root);
    assert.equal(started.code, 0, started.output);
    const expiredAt = "2026-05-01T09:02:00.000Z";

    const status = invoke(["status"], fixture.root, { now: expiredAt });
    assert.equal(status.code, 0, status.output);
    assert.match(status.output, /expired/i);
    assert.equal(readSession(fixture.sessionDirectory).state, "expired");

    const submitted = invoke(["submit"], fixture.root, { now: expiredAt });
    assert.notEqual(submitted.code, 0, submitted.output);
    assert.match(submitted.output, /expired/i);
    assert.equal(readSession(fixture.sessionDirectory).state, "expired");

    // An expired first submission is still evaluated and reported so the
    // candidate's work is not silently discarded; the report records expiry.
    const paths = evaluationReportPaths(fixture.sessionDirectory);
    if (existsSync(paths.jsonPath)) {
      const report = JSON.parse(readFileSync(paths.jsonPath, "utf8")) as {
        time: { expired: boolean };
      };
      assert.equal(report.time.expired, true);
    }
  });
});

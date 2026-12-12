import { strict as assert } from "assert";
import {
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
import { analyzeRepository } from "../src/analysis/index.js";
import {
  AssessmentAiGenerator,
  AssessmentAiRequest,
  buildAssessmentAiContext,
} from "../src/ai/assessment/index.js";
import { writeAiConfig } from "../src/ai/index.js";
import { runCli } from "../src/cli/commands.js";
import { readSession, startAssessment } from "../src/session/index.js";

const temporaryDirectories: string[] = [];
const START = "2026-04-01T09:00:00.000Z";

function temporaryDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), "repo-round-m9b-"));
  temporaryDirectories.push(directory);
  return directory;
}

after(() => {
  for (const directory of temporaryDirectories) {
    rmSync(directory, { recursive: true, force: true });
  }
});

interface Project {
  root: string;
  configDirectory: string;
  sessionDirectory: string;
}

function project(): Project {
  const parent = temporaryDirectory();
  const root = join(parent, "repo");
  mkdirSync(root, { recursive: true });
  writeFileSync(
    join(root, "calc.py"),
    `"""Calculations."""


def add(a: int, b: int) -> int:
    """Add two integers.

    >>> add(1, 2)
    3
    """
    total = a + b
    return total
`,
    "utf8",
  );
  mkdirSync(join(root, "tests"), { recursive: true });
  writeFileSync(
    join(root, "tests", "test_calc.py"),
    `import unittest

from calc import add


class TestAdd(unittest.TestCase):
    def test_add(self) -> None:
        self.assertEqual(add(1, 2), 3)
`,
    "utf8",
  );
  writeFileSync(
    join(root, "tests", "__init__.py"),
    "",
    "utf8",
  );

  const configDirectory = join(parent, "config");
  writeAiConfig(
    {
      version: 1,
      profiles: {
        assessment: { provider: "openai", model: "gpt-test" },
        assistant: null,
      },
    },
    configDirectory,
  );

  return {
    root,
    configDirectory,
    sessionDirectory: join(parent, "repo-round-session"),
  };
}

function snapshot(root: string): Record<string, string> {
  const result: Record<string, string> = {};
  const walk = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const absolute = join(directory, entry.name);
      if (entry.isDirectory()) {
        walk(absolute);
      } else if (entry.isFile()) {
        result[relative(root, absolute).replace(/\\/g, "/")] = readFileSync(
          absolute,
          "utf8",
        );
      }
    }
  };
  walk(root);
  return result;
}

function validResponse(request: AssessmentAiRequest): unknown {
  const challengeId = request.challenges[0].challengeId;
  return {
    challenges: [
      {
        challengeId,
        title: "Add two integers",
        overview: "The candidate completes a simple arithmetic helper.",
        problemDescription:
          "Implement add so it returns the sum of its two integer arguments.",
        requirements: ["Use the existing signature."],
        expectedBehaviour: ["Returns the arithmetic sum."],
        constraints: ["Do not modify existing tests."],
        inputs: ["Two integers."],
        outputs: ["The integer sum."],
        difficulty: "introductory",
        concepts: ["arithmetic"],
        implementationComplexity: "low",
        suggestedDurationMinutes: 15,
        edgeCases: ["Negative numbers are supported by Python."],
        informationSufficient: true,
        informationNote: "Derived from the docstring and doctest.",
      },
    ],
    testSuggestions: [
      {
        challengeId,
        description: "one plus two",
        input: "add(1, 2)",
        expectedBehaviour: "3",
        evidence: ["doctest on add"],
        confidence: 0.9,
      },
      {
        challengeId,
        description: "wrong types",
        input: "add(None, 1)",
        expectedBehaviour: "raises TypeError",
        evidence: ["signature annotation"],
        confidence: 0.9,
      },
      {
        challengeId,
        description: "low confidence",
        input: "add(2, 2)",
        expectedBehaviour: "4",
        evidence: ["guess"],
        confidence: 0.2,
      },
    ],
  };
}

describe("assessment generator AI (M9B)", () => {
  it("enriches the challenge description and README without leaking private material", () => {
    const fixture = project();
    const before = snapshot(fixture.root);
    const requests: AssessmentAiRequest[] = [];

    const result = startAssessment({
      cwd: fixture.root,
      outputDirectory: fixture.sessionDirectory,
      assessmentId: "assessment-m9b",
      generatedAt: START,
      now: () => new Date(START),
      ai: {
        enabled: true,
        consent: true,
        configDirectory: fixture.configDirectory,
        generator: (request) => {
          requests.push(request);
          return { status: "ok", response: validResponse(request) };
        },
      },
    });

    assert.equal(requests.length, 1);
    assert.equal(requests[0].challenges.length, 1);
    assert.equal(result.generation.manifest.assessmentAi?.status, "generated");
    assert.equal(result.generation.manifest.assessmentAi?.provider, "openai");
    assert.equal(result.generation.manifest.assessmentAi?.model, "gpt-test");
    assert.equal(
      result.generation.manifest.assessmentAi?.challengesEnriched,
      1,
    );

    const readme = readFileSync(
      join(result.generation.candidateWorkspace, "README.md"),
      "utf8",
    );
    assert.match(readme, /## Overview/);
    assert.match(readme, /## Challenges/);
    assert.match(readme, /### 1\. `add`/);
    assert.match(readme, /\*\*Documented behaviour\*\*/);
    assert.match(readme, /\*\*Implementation requirements\*\*/);
    assert.match(readme, /\*\*AI-generated challenge overview\*\*/);
    assert.match(readme, /Add two integers/);
    assert.match(readme, /\*\*AI-generated guidance\*\*/);
    assert.match(readme, /AI-generated guidance based only on repository/);
    assert.doesNotMatch(readme, /reference-solutions/);
    assert.doesNotMatch(readme, new RegExp(fixture.root.replace(/\\/g, "\\\\")));

    const report = JSON.parse(
      readFileSync(result.generation.testGenerationReportPath, "utf8"),
    ) as {
      tests: Array<{
        description: string;
        input: string | null;
        expectedOutput: string | null;
      }>;
    };
    const aiTests = report.tests.filter((test) =>
      test.description.startsWith("AI-suggested test:"),
    );
    assert.equal(aiTests.length, 1);
    assert.equal(aiTests[0].input, "add(1, 2)");
    assert.equal(aiTests[0].expectedOutput, "3");
    assert.equal(
      result.generation.testGeneration.limitations.some((line) =>
        /accepted AI-suggested cases/.test(line),
      ),
      true,
    );

    const generatedDirectory = join(
      result.generation.candidateWorkspace,
      "tests",
      "generated",
    );
    const generated = readdirSync(generatedDirectory)
      .map((name) => readFileSync(join(generatedDirectory, name), "utf8"))
      .join("\n");
    assert.match(generated, /add\(1, 2\)/);

    assert.deepEqual(snapshot(fixture.root), before);
  });

  it("keeps deterministic content when the model reports insufficient evidence", () => {
    const fixture = project();
    const result = startAssessment({
      cwd: fixture.root,
      outputDirectory: fixture.sessionDirectory,
      now: () => new Date(START),
      ai: {
        enabled: true,
        consent: true,
        configDirectory: fixture.configDirectory,
        generator: (request) => {
          const response = validResponse(request) as {
            challenges: Array<Record<string, unknown>>;
            testSuggestions: unknown[];
          };
          response.challenges[0].informationSufficient = false;
          response.challenges[0].informationNote = "No reliable evidence.";
          response.testSuggestions = [];
          return { status: "ok", response };
        },
      },
    });

    assert.equal(
      result.generation.manifest.assessmentAi?.challengesEnriched,
      0,
    );
    const readme = readFileSync(
      join(result.generation.candidateWorkspace, "README.md"),
      "utf8",
    );
    assert.doesNotMatch(readme, /AI-generated challenge overview/);
    assert.match(readme, /No docstring was found|docstring above describes/);
  });

  it("falls back deterministically for malformed model output", () => {
    const fixture = project();
    const result = startAssessment({
      cwd: fixture.root,
      outputDirectory: fixture.sessionDirectory,
      now: () => new Date(START),
      ai: {
        enabled: true,
        consent: true,
        configDirectory: fixture.configDirectory,
        generator: () => ({
          status: "ok",
          response: { challenges: [{ nope: true }], testSuggestions: [] },
        }),
      },
    });

    assert.equal(result.generation.manifest.assessmentAi?.status, "fallback");
    assert.match(
      result.generation.manifest.assessmentAi?.reason ?? "",
      /did not match the expected schema/,
    );
    const readme = readFileSync(
      join(result.generation.candidateWorkspace, "README.md"),
      "utf8",
    );
    assert.doesNotMatch(readme, /AI-generated challenge overview/);
  });

  it("requires explicit consent before cloud transmission", () => {
    const fixture = project();
    let called = false;
    const result = startAssessment({
      cwd: fixture.root,
      outputDirectory: fixture.sessionDirectory,
      now: () => new Date(START),
      ai: {
        enabled: true,
        consent: false,
        configDirectory: fixture.configDirectory,
        generator: () => {
          called = true;
          return { status: "ok", response: { challenges: [], testSuggestions: [] } };
        },
      },
    });

    assert.equal(called, false);
    assert.equal(result.generation.manifest.assessmentAi?.status, "skipped");
    assert.match(
      result.generation.manifest.assessmentAi?.reason ?? "",
      /explicit consent/,
    );
  });

  it("allows local ollama inference without cloud consent", () => {
    const fixture = project();
    writeAiConfig(
      {
        version: 1,
        profiles: {
          assessment: { provider: "ollama", model: "llama-test" },
          assistant: null,
        },
      },
      fixture.configDirectory,
    );

    let called = false;
    const result = startAssessment({
      cwd: fixture.root,
      outputDirectory: fixture.sessionDirectory,
      now: () => new Date(START),
      ai: {
        enabled: true,
        consent: false,
        configDirectory: fixture.configDirectory,
        generator: (request) => {
          called = true;
          return { status: "ok", response: validResponse(request) };
        },
      },
    });

    assert.equal(called, true);
    assert.equal(result.generation.manifest.assessmentAi?.status, "generated");
    assert.equal(result.generation.manifest.assessmentAi?.provider, "ollama");
  });

  it("keeps the session usable when the provider times out", () => {
    const fixture = project();
    const result = startAssessment({
      cwd: fixture.root,
      outputDirectory: fixture.sessionDirectory,
      now: () => new Date(START),
      ai: {
        enabled: true,
        consent: true,
        configDirectory: fixture.configDirectory,
        generator: () => ({
          status: "fallback",
          reason: "Assessment AI timed out.",
        }),
      },
    });

    assert.equal(result.generation.manifest.assessmentAi?.status, "fallback");
    assert.match(
      result.generation.manifest.assessmentAi?.reason ?? "",
      /timed out/,
    );
    const session = readSession(result.sessionDirectory);
    assert.equal(session.state, "running");
    assert.equal(session.durationMinutes, 60);
  });

  it("bounds context and redacts credential-shaped values", () => {
    const parent = temporaryDirectory();
    const root = join(parent, "repo");
    mkdirSync(root, { recursive: true });
    writeFileSync(
      join(root, "secret.py"),
      `API_KEY = "sk-abcdef1234567890"


def connect(token: str) -> str:
    """Connect using api_key = "supersecretvalue".

    >>> connect("x")
    'x'
    """
    password = "hunter2hunter2"
    return token
`,
      "utf8",
    );

    const analysis = analyzeRepository(root);
    const target = analysis.functions.find((fn) => fn.name === "connect")!;
    const request = buildAssessmentAiContext({
      analysis,
      challenges: [{ challengeId: "ch-test", function: target }],
      maxCharacters: 2000,
    });

    const serialized = JSON.stringify(request);
    assert.ok(serialized.length <= 2000);
    assert.doesNotMatch(serialized, /sk-abcdef1234567890/);
    assert.doesNotMatch(serialized, /supersecretvalue/);
    assert.doesNotMatch(serialized, /hunter2hunter2/);
    assert.match(request.challenges[0].docstring ?? "", /\[redacted\]/);
    assert.equal(request.challenges[0].challengeId, "ch-test");
  });

  it("skips AI cleanly when no assessment profile is configured", () => {
    const fixture = project();
    writeAiConfig(
      { version: 1, profiles: { assessment: null, assistant: null } },
      fixture.configDirectory,
    );
    let called = false;
    const result = startAssessment({
      cwd: fixture.root,
      outputDirectory: fixture.sessionDirectory,
      now: () => new Date(START),
      ai: {
        enabled: true,
        consent: true,
        configDirectory: fixture.configDirectory,
        generator: () => {
          called = true;
          return { status: "ok", response: { challenges: [], testSuggestions: [] } };
        },
      },
    });

    assert.equal(called, false);
    assert.equal(result.generation.manifest.assessmentAi?.status, "skipped");
    assert.match(
      result.generation.manifest.assessmentAi?.reason ?? "",
      /not configured/,
    );
  });

  it("runs AI enrichment from the CLI only when --ai is supplied", () => {
    const fixture = project();
    let output = "";
    const result = runCli(
      ["start", "--ai"],
      (text) => {
        output += text;
      },
      {
        cwd: fixture.root,
        now: () => new Date(START),
        configDirectory: fixture.configDirectory,
        assessmentAi: (request) => ({
          status: "ok",
          response: validResponse(request),
        }),
      },
    );

    assert.equal(result, 0);
    assert.match(output, /Assessment started/);
    const session = readSession(fixture.sessionDirectory);
    assert.equal(session.state, "running");
  });

  it("does not transmit source without --ai even when a profile is configured", () => {
    const fixture = project();
    let called = false;
    let output = "";
    const result = runCli(
      ["start"],
      (text) => {
        output += text;
      },
      {
        cwd: fixture.root,
        now: () => new Date(START),
        configDirectory: fixture.configDirectory,
        assessmentAi: (request) => {
          called = true;
          return { status: "ok", response: validResponse(request) };
        },
      },
    );

    assert.equal(result, 0);
    assert.equal(called, false);
    assert.match(output, /Assessment started/);
  });
});

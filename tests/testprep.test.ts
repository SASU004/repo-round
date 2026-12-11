import { strict as assert } from "assert";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "fs";
import { tmpdir } from "os";
import { dirname, join, relative } from "path";
import { after, describe, it } from "node:test";
import { analyzeRepository } from "../src/analysis/index.js";
import { generateAssessment } from "../src/generation/index.js";
import { selectChallenges } from "../src/selection/index.js";

const temporaryDirectories: string[] = [];

function createProject(files: Record<string, string>): {
  root: string;
  outputDirectory: string;
} {
  const parent = mkdtempSync(join(tmpdir(), "repo-round-testprep-"));
  temporaryDirectories.push(parent);
  const root = join(parent, "repo");
  mkdirSync(root, { recursive: true });

  for (const [relativePath, content] of Object.entries(files)) {
    const absolutePath = join(root, ...relativePath.split("/"));
    mkdirSync(dirname(absolutePath), { recursive: true });
    writeFileSync(absolutePath, content, "utf8");
  }

  return { root, outputDirectory: join(parent, "session") };
}

function allFiles(root: string): string[] {
  const files: string[] = [];
  const walk = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const absolutePath = join(directory, entry.name);
      if (entry.isDirectory()) {
        walk(absolutePath);
      } else if (entry.isFile()) {
        files.push(relative(root, absolutePath).replace(/\\/g, "/"));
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

function read(path: string): string {
  return readFileSync(path, "utf8");
}

const EXAMPLES_PROJECT: Record<string, string> = {
  "src/__init__.py": "",
  "src/calc.py": `"""Small calculations."""
from __future__ import annotations


def add(a: int, b: int) -> int:
    """Add two integers.

    >>> add(2, 3)
    5
    >>> add(-1, 1)
    0
    """
    result = a + b
    return result


def divide(a: float, b: float) -> float:
    """Divide one number by another.

    >>> divide(6, 2)
    3.0
    >>> divide(1, 0)
    Traceback (most recent call last):
    ...
    ZeroDivisionError: division by zero
    """
    if b == 0:
        return a / b
    return a / b


def multiply(a: int, b: int) -> int:
    """Return the product of two integers."""
    result = a * b
    return result


def no_docs(a: int) -> int:
    result = a * 10
    return result
`,
  "tests/__init__.py": "",
  "tests/test_calc.py": `from src.calc import add


def test_add_only() -> None:
    assert add(2, 3) == 5
`,
  "tests/generated/__init__.py": "",
  "tests/generated/existing_note.py": "# Pre-existing candidate test helper.\n",
  "requirements.txt": "pytest==8.0.0\n",
  "pyproject.toml": `[tool.pytest.ini_options]
testpaths = ["tests"]
`,
  "README.md": "# Example calculator\n\nA tiny calculator project.\n",
};

describe("test preparation and reference validation", () => {
  after(() => {
    for (const directory of temporaryDirectories) {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("reuses existing tests and generates validated doctest tests with isolated artifacts", () => {
    const { root, outputDirectory } = createProject(EXAMPLES_PROJECT);
    const before = snapshot(root);
    const analysis = analyzeRepository(root);
    const selection = selectChallenges(analysis, {
      count: 4,
      maxPerFile: 4,
    });
    const selected = selection.selectedCandidates
      .map((candidate) => candidate.function.qualifiedName)
      .sort();
    assert.deepEqual(selected, ["add", "divide", "multiply", "no_docs"]);

    const result = generateAssessment(analysis, {
      selectionReport: selection,
      outputDirectory,
      assessmentId: "assessment-tests",
      generatedAt: "2026-03-04T05:06:07.000Z",
      testPreparation: {
        validate: true,
        validationTimeoutMs: 15000,
      },
    });

    const report = JSON.parse(read(result.testGenerationReportPath));
    assert.equal(report.generatedTests, 4);
    assert.equal(report.validatedTests, 4);
    assert.equal(report.rejectedTests, 0);
    assert.equal(report.existingTestsDiscovered, 1);
    assert.equal(report.existingTestsMapped, 1);
    assert.equal(report.validationRuns.length, 4);
    assert.ok(report.challengesWithoutSufficientCoverage.includes("multiply"));
    assert.ok(report.challengesWithoutSufficientCoverage.includes("no_docs"));
    assert.ok(
      report.tests.some(
        (test: { source: string; challengeId: string }) =>
          test.source === "existing" && test.challengeId !== null,
      ),
    );
    assert.ok(
      report.tests
        .filter((test: { source: string }) => test.source === "generated")
        .every(
          (test: { visibility: string; validationStatus: string }) =>
            test.visibility === "candidate-visible" &&
            test.validationStatus === "passed",
        ),
    );

    assert.equal(result.manifest.testGeneration.generatedTests.length, 4);
    assert.equal(
      result.manifest.testGeneration.validation.validatedTests,
      4,
    );
    assert.equal(
      result.manifest.testGeneration.reportPath,
      "results/test-generation-report.json",
    );

    const workspaceFiles = allFiles(result.candidateWorkspace);
    const generatedFiles = workspaceFiles.filter((file) =>
      file.startsWith("tests/generated/test_rr_"),
    );
    assert.equal(generatedFiles.length, 2);
    assert.ok(workspaceFiles.includes("tests/generated/existing_note.py"));
    assert.equal(
      read(join(result.candidateWorkspace, "tests", "generated", "existing_note.py")),
      "# Pre-existing candidate test helper.\n",
    );

    const privateFiles = allFiles(join(result.privateDirectory, "assessment-tests"));
    assert.ok(privateFiles.some((file) => file.startsWith("test_rr_")));
    assert.ok(privateFiles.includes("manifest.json"));
    assert.ok(!workspaceFiles.some((file) => file.startsWith("private/")));
    assert.ok(
      !workspaceFiles.some((file) => file.includes("reference-solutions")),
    );
    assert.ok(
      !allFiles(join(result.privateDirectory, "assessment-tests")).some((file) =>
        file.includes("reference-solutions"),
      ),
    );

    assert.ok(!read(result.assignmentPath).includes(root));
    assert.ok(!JSON.stringify(result.manifest).includes("reference-solutions"));
    assert.deepEqual(snapshot(root), before);
  });

  it("does not execute project code unless validation is explicitly enabled", () => {
    const markerProject: Record<string, string> = {
      "src/__init__.py": "",
      "src/side_effect.py": `from pathlib import Path


Path(__file__).with_name("executed.txt").write_text("executed", encoding="utf-8")


def value() -> int:
    """Return a constant.

    >>> value()
    1
    """
    result = 1
    return result
`,
      "tests/__init__.py": "",
      "tests/test_value.py": `from src.side_effect import value


def test_value() -> None:
    assert value() == 1
`,
      "requirements.txt": "pytest==8.0.0\n",
      "pyproject.toml": `[tool.pytest.ini_options]
testpaths = ["tests"]
`,
    };
    const { root, outputDirectory } = createProject(markerProject);
    const analysis = analyzeRepository(root);
    const selection = selectChallenges(analysis, {
      count: 1,
      maxPerFile: 1,
    });
    assert.equal(selection.selectedCandidates.length, 1);

    const result = generateAssessment(analysis, {
      selectionReport: selection,
      outputDirectory,
      assessmentId: "assessment-no-execution",
      generatedAt: "2026-03-04T05:06:08.000Z",
    });

    const report = JSON.parse(read(result.testGenerationReportPath));
    assert.equal(report.options.validate, false);
    assert.equal(report.validationRuns.length, 0);
    assert.equal(report.validatedTests, 0);
    assert.equal(report.notValidatedTests, 1);
    assert.equal(result.manifest.testGeneration.validation.requested, false);
    assert.equal(result.manifest.testGeneration.validation.executed, false);
    assert.ok(!existsSync(join(root, "src", "executed.txt")));
    assert.ok(!existsSync(join(result.candidateWorkspace, "src", "executed.txt")));
  });

  it("rejects generated tests that fail against the reference implementation", () => {
    const project: Record<string, string> = {
      "src/__init__.py": "",
      "src/broken.py": `def broken(a: int) -> int:
    """Return a deliberately wrong documented result.

    >>> broken(1)
    999
    """
    result = a + 1
    return result
`,
      "tests/__init__.py": "",
      "tests/test_broken.py": `from src.broken import broken


def test_broken() -> None:
    assert broken(1) == 2
`,
      "requirements.txt": "pytest==8.0.0\n",
      "pyproject.toml": `[tool.pytest.ini_options]
testpaths = ["tests"]
`,
    };
    const { root, outputDirectory } = createProject(project);
    const analysis = analyzeRepository(root);
    const selection = selectChallenges(analysis, {
      count: 1,
      maxPerFile: 1,
    });

    const result = generateAssessment(analysis, {
      selectionReport: selection,
      outputDirectory,
      assessmentId: "assessment-invalid",
      generatedAt: "2026-03-04T05:06:09.000Z",
      testPreparation: {
        validate: true,
        validationTimeoutMs: 15000,
      },
    });

    const report = JSON.parse(read(result.testGenerationReportPath));
    assert.equal(report.generatedTests, 1);
    assert.equal(report.validatedTests, 0);
    assert.equal(report.rejectedTests, 1);
    const generatedRecord = report.tests.find(
      (test: { source: string }) => test.source === "generated",
    );
    assert.equal(generatedRecord.validationStatus, "rejected");
    assert.match(generatedRecord.validationMessage, /reference implementation/);
    assert.deepEqual(
      allFiles(result.candidateWorkspace).filter((file) =>
        file.startsWith("tests/generated/test_rr_"),
      ),
      [],
    );
    assert.deepEqual(
      allFiles(join(result.privateDirectory, "assessment-tests")).filter((file) =>
        file.startsWith("test_rr_"),
      ),
      [],
    );
    assert.equal(result.manifest.testGeneration.generatedTests.length, 0);
  });

  it("times out reference validation and records the rejected test", () => {
    const project: Record<string, string> = {
      "src/__init__.py": "",
      "src/slow.py": `import time


def slow() -> int:
    """Return a value after a delay.

    >>> slow()
    1
    """
    time.sleep(2)
    return 1
`,
      "tests/__init__.py": "",
      "tests/test_slow.py": `from src.slow import slow


def test_slow() -> None:
    assert slow() == 1
`,
      "requirements.txt": "pytest==8.0.0\n",
      "pyproject.toml": `[tool.pytest.ini_options]
testpaths = ["tests"]
`,
    };
    const { root, outputDirectory } = createProject(project);
    const analysis = analyzeRepository(root);
    const selection = selectChallenges(analysis, {
      count: 1,
      maxPerFile: 1,
    });

    const result = generateAssessment(analysis, {
      selectionReport: selection,
      outputDirectory,
      assessmentId: "assessment-timeout",
      generatedAt: "2026-03-04T05:06:10.000Z",
      testPreparation: {
        validate: true,
        validationTimeoutMs: 100,
      },
    });

    const report = JSON.parse(read(result.testGenerationReportPath));
    assert.equal(report.rejectedTests, 1);
    const generatedRecord = report.tests.find(
      (test: { source: string }) => test.source === "generated",
    );
    assert.equal(generatedRecord.validationStatus, "timeout");
    assert.equal(report.validationRuns[0].timedOut, true);
    assert.equal(result.manifest.testGeneration.validation.rejectedTests, 1);
  });
});

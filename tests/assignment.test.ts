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
import { selectChallenges } from "../src/selection/index.js";
import { generateAssessment } from "../src/generation/index.js";

const temporaryDirectories: string[] = [];

function createProject(files: Record<string, string>): {
  root: string;
  outputDirectory: string;
  parent: string;
} {
  const parent = mkdtempSync(join(tmpdir(), "repo-round-assignment-"));
  temporaryDirectories.push(parent);
  const root = join(parent, "repo");
  mkdirSync(root, { recursive: true });

  for (const [relativePath, content] of Object.entries(files)) {
    const absolutePath = join(root, ...relativePath.split("/"));
    mkdirSync(dirname(absolutePath), { recursive: true });
    writeFileSync(absolutePath, content, "utf8");
  }

  return {
    root,
    outputDirectory: join(parent, "session"),
    parent,
  };
}

function read(path: string): string {
  return readFileSync(path, "utf8");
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

const MAIN_PROJECT: Record<string, string> = {
  "src/__init__.py": "",
  "src/discounts.py": `"""Discount calculations."""
from __future__ import annotations


def calculate_discount(price: float, percentage: float) -> float:
    """Calculate the discounted price."""
    if percentage < 0 or percentage > 100:
        raise ValueError("Invalid percentage")
    return price * (1 - percentage / 100)


def apply_tax(price: float, tax_rate: float) -> float:
    """Apply a tax rate to a price."""
    if tax_rate < 0:
        raise ValueError("Invalid tax rate")
    total = price * (1 + tax_rate)
    return round(total, 2)
`,
  "src/cart.py": `class Cart:
    """A shopping cart."""

    def __init__(self, items: list[float]) -> None:
        self.items = items

    def total(self, discount: float = 0.0) -> float:
        """Return the total after discount."""
        subtotal = 0.0
        for price in self.items:
            subtotal += price
        if discount:
            subtotal = subtotal * (1 - discount)
        return subtotal
`,
  "tests/__init__.py": "",
  "tests/test_discounts.py": `from src.discounts import calculate_discount


def test_calculate_discount() -> None:
    """Discounts are applied to the price."""
    assert calculate_discount(100, 10) == 90
`,
  "requirements.txt": "pytest==8.0.0\n",
  "pyproject.toml": `[tool.pytest.ini_options]
testpaths = ["tests"]
`,
  "README.md": "# Example shop\n\nA tiny shop demo.\n",
  "docs/architecture.md": "# Architecture\n\nExisting project notes.\n",
};

describe("assignment generation", () => {
  after(() => {
    for (const directory of temporaryDirectories) {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("generates a candidate README, preserves project docs and updates the manifest", () => {
    const { root, outputDirectory, parent } = createProject(MAIN_PROJECT);
    const before = snapshot(root);
    const analysis = analyzeRepository(root);
    const selection = selectChallenges(analysis, { count: 2, maxPerFile: 1 });
    assert.deepEqual(
      selection.selectedCandidates.map((item) => item.function.qualifiedName),
      ["calculate_discount", "Cart.total"],
    );

    const result = generateAssessment(analysis, {
      selectionReport: selection,
      outputDirectory,
      assessmentId: "assessment-assignment",
      generatedAt: "2026-02-03T04:05:06.000Z",
    });

    assert.equal(result.assignmentPath, join(result.candidateWorkspace, "README.md"));
    assert.ok(existsSync(result.assignmentPath));
    const readme = read(result.assignmentPath);

    assert.match(readme, /^# Example shop — Coding Assessment/m);
    assert.match(readme, /## Challenges/);
    assert.match(readme, /### 1\. `calculate_discount`/);
    assert.match(readme, /### 2\. `Cart\.total`/);
    assert.ok(readme.includes("`src/discounts.py`"));
    assert.ok(readme.includes("`src/cart.py`"));
    assert.ok(
      readme.includes(
        "def calculate_discount(price: float, percentage: float) -> float:",
      ),
    );
    assert.ok(readme.includes("def total(self, discount: float=0.0) -> float:"));
    assert.ok(readme.includes("> Calculate the discounted price."));
    assert.ok(readme.includes("> Return the total after discount."));
    assert.ok(readme.includes("> A shopping cart."));
    assert.ok(readme.includes("test_calculate_discount"));
    assert.ok(readme.includes("not a coverage guarantee"));
    assert.ok(readme.includes("pytest==8.0.0"));
    assert.ok(readme.includes("python -m pytest"));
    assert.ok(readme.includes("`docs/architecture.md`"));
    assert.ok(readme.includes("`PROJECT_README.md`"));

    assert.equal(
      read(join(result.candidateWorkspace, "PROJECT_README.md")),
      MAIN_PROJECT["README.md"],
    );
    assert.notEqual(readme, MAIN_PROJECT["README.md"]);

    for (const leaked of [
      root,
      parent,
      result.sessionDirectory,
      "reference-solutions",
      "private/",
      "return price * (1 - percentage / 100)",
      "subtotal = subtotal * (1 - discount)",
    ]) {
      assert.ok(!readme.includes(leaked), `README leaked ${leaked}`);
    }

    assert.deepEqual(snapshot(root), before);

    const manifestText = read(result.manifestPath);
    const manifest = JSON.parse(manifestText) as {
      assignment: {
        path: string;
        workspacePath: string;
        title: string;
        format: string;
        preservedOriginalReadme: string | null;
        documentationFiles: string[];
      };
      testing: {
        framework: string;
        command: string | null;
        dependencyFiles: string[];
        dependencies: string[];
        totalTests: number;
        files: Array<{
          filePath: string;
          tests: Array<{ name: string; qualifiedName: string; docstring: string | null }>;
        }>;
      };
      configuration: {
        challengeCount: number;
        testFileCount: number;
        existingTestCount: number;
        selection: { count: number };
      };
      challenges: Array<{
        qualifiedName: string;
        description: {
          documentedBehavior: string | null;
          informationSufficient: boolean;
          relatedTests: Array<{ qualifiedName: string; match: string }>;
        };
      }>;
    };

    assert.equal(manifest.assignment.path, "candidate-workspace/README.md");
    assert.equal(manifest.assignment.workspacePath, "README.md");
    assert.equal(manifest.assignment.title, "Example shop");
    assert.equal(manifest.assignment.format, "markdown");
    assert.equal(manifest.assignment.preservedOriginalReadme, "PROJECT_README.md");
    assert.ok(manifest.assignment.documentationFiles.includes("PROJECT_README.md"));

    assert.equal(manifest.testing.framework, "pytest");
    assert.equal(manifest.testing.command, "python -m pytest");
    assert.equal(manifest.testing.totalTests, 1);
    assert.ok(manifest.testing.dependencyFiles.includes("requirements.txt"));
    assert.ok(manifest.testing.dependencies.includes("pytest==8.0.0"));
    assert.equal(manifest.testing.files[0].filePath, "tests/test_discounts.py");
    assert.equal(
      manifest.testing.files[0].tests[0].qualifiedName,
      "test_calculate_discount",
    );
    assert.equal(
      manifest.testing.files[0].tests[0].docstring,
      "Discounts are applied to the price.",
    );

    assert.equal(manifest.configuration.challengeCount, 2);
    assert.equal(manifest.configuration.testFileCount, 1);
    assert.equal(manifest.configuration.existingTestCount, 1);
    assert.equal(manifest.configuration.selection.count, 2);

    const calculate = manifest.challenges.find(
      (challenge) => challenge.qualifiedName === "calculate_discount",
    );
    assert.ok(calculate);
    assert.equal(calculate.description.documentedBehavior, "Calculate the discounted price.");
    assert.equal(calculate.description.informationSufficient, true);
    assert.equal(calculate.description.relatedTests[0].qualifiedName, "test_calculate_discount");
    assert.equal(calculate.description.relatedTests[0].match, "name");

    for (const forbidden of [
      "referenceCode",
      "referenceFile",
      "referenceSnippet",
      "reference-solutions",
      "private/",
    ]) {
      assert.ok(!manifestText.includes(forbidden), `manifest leaked ${forbidden}`);
    }
  });

  it("handles missing docstrings without inventing behavioural requirements", () => {
    const { root, outputDirectory } = createProject({
      "src/logic.py": `def adjust_value(value: int) -> int:
    adjusted = value * 2
    return adjusted + 1
`,
    });
    const analysis = analyzeRepository(root);
    const selection = selectChallenges(analysis, { count: 1, maxPerFile: 1 });
    const result = generateAssessment(analysis, {
      selectionReport: selection,
      outputDirectory,
    });

    const readme = read(result.assignmentPath);
    assert.ok(readme.includes("No docstring was found."));
    assert.ok(readme.includes("no additional behaviour has been inferred"));
    assert.ok(readme.includes("Return a value compatible with the annotated return type `int`."));
    assert.ok(!readme.includes("TODO"));
    assert.ok(!readme.includes("returns twice the value"));

    const description = result.manifest.challenges[0].description;
    assert.equal(description.documentedBehavior, null);
    assert.equal(description.informationSufficient, false);
    assert.equal(description.relatedTests.length, 0);
  });

  it("discovers unittest tests and maps them to the selected challenge", () => {
    const { root, outputDirectory } = createProject({
      "src/names.py": `def normalize_name(value: str) -> str:
    """Normalize a display name."""
    cleaned = value.strip()
    return cleaned.title()
`,
      "tests/test_names.py": `import unittest


class TestNames(unittest.TestCase):
    """Tests for name helpers."""

    def test_normalize_name(self) -> None:
        """Names are normalized for display."""
        self.assertEqual(normalize_name(" ada "), "Ada")
`,
    });
    const analysis = analyzeRepository(root);
    const selection = selectChallenges(analysis, { count: 1, maxPerFile: 1 });
    assert.equal(selection.selectedCandidates[0].function.qualifiedName, "normalize_name");

    const result = generateAssessment(analysis, {
      selectionReport: selection,
      outputDirectory,
    });
    const readme = read(result.assignmentPath);

    assert.ok(readme.includes("Detected testing framework: **unittest**."));
    assert.ok(readme.includes("python -m unittest discover -v"));
    assert.ok(readme.includes("tests/test_names.py::TestNames.test_normalize_name"));
    assert.equal(result.manifest.testing.framework, "unittest");
    assert.equal(result.manifest.testing.totalTests, 1);
    assert.equal(
      result.manifest.testing.files[0].tests[0].qualifiedName,
      "TestNames.test_normalize_name",
    );
  });

  it("handles a repository without existing tests without claiming coverage", () => {
    const { root, outputDirectory } = createProject({
      "app/formatting.py": `def format_label(value: str) -> str:
    """Format a label for display."""
    cleaned = value.strip()
    return f"[{cleaned}]"
`,
    });
    const analysis = analyzeRepository(root);
    const selection = selectChallenges(analysis, { count: 1, maxPerFile: 1 });
    const result = generateAssessment(analysis, {
      selectionReport: selection,
      outputDirectory,
    });
    const readme = read(result.assignmentPath);

    assert.ok(readme.includes("No test runner was detected"));
    assert.ok(readme.includes("No existing test functions were detected"));
    assert.ok(readme.includes("_No related existing tests were identified."));
    assert.equal(result.manifest.testing.framework, "unknown");
    assert.equal(result.manifest.testing.command, null);
    assert.equal(result.manifest.testing.totalTests, 0);
    assert.equal(result.manifest.testing.files.length, 0);
    assert.equal(result.manifest.configuration.existingTestCount, 0);
  });

  it("sanitizes absolute paths from repository metadata", () => {
    const { root, outputDirectory } = createProject({
      "src/paths.py": `def locate(value: str) -> str:
    """Return a path for C:\\\\Users\\\\Example\\\\private-data."""
    cleaned = value.strip()
    return cleaned
`,
    });
    const analysis = analyzeRepository(root);
    const selection = selectChallenges(analysis, { count: 1, maxPerFile: 1 });
    const result = generateAssessment(analysis, {
      selectionReport: selection,
      outputDirectory,
    });
    const readme = read(result.assignmentPath);

    assert.ok(!readme.includes("C:\\Users"));
    assert.ok(!readme.includes("private-data"));
    assert.ok(!readme.includes(root));
    assert.ok(!readme.includes(result.candidateWorkspace));
    assert.ok(readme.includes("<path>"));
  });

  it("generates balanced Markdown fences and leaves no reference code in the workspace", () => {
    const { root, outputDirectory } = createProject(MAIN_PROJECT);
    const analysis = analyzeRepository(root);
    const selection = selectChallenges(analysis, { count: 2, maxPerFile: 1 });
    const result = generateAssessment(analysis, {
      selectionReport: selection,
      outputDirectory,
    });
    const readme = read(result.assignmentPath);

    assert.equal((readme.match(/```/g) ?? []).length % 2, 0);
    assert.match(readme, /^## Overview$/m);
    assert.match(readme, /^## Completing the assessment$/m);
    assert.ok(!readme.includes("raise NotImplementedError"));
    assert.ok(!readme.includes("reference-solutions"));

    const workspaceText = allFiles(result.candidateWorkspace)
      .map((file) => read(join(result.candidateWorkspace, ...file.split("/"))))
      .join("\n");
    assert.ok(!workspaceText.includes("return price * (1 - percentage / 100)"));
    assert.ok(!workspaceText.includes("subtotal = subtotal * (1 - discount)"));
  });
});

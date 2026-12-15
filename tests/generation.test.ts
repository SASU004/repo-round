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
import { dirname, join, parse, relative } from "path";
import { after, describe, it } from "node:test";
import { analyzeRepository } from "../src/analysis/index.js";
import { selectChallenges } from "../src/selection/index.js";
import {
  generateAssessment,
  GenerationError,
  transformPythonSources,
} from "../src/generation/index.js";

const temporaryDirectories: string[] = [];

function createProject(files: Record<string, string>): {
  root: string;
  outputDirectory: string;
} {
  const parent = mkdtempSync(join(tmpdir(), "repo-round-generation-"));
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
  "src/cart.py": `"""Cart totals."""
from __future__ import annotations


class Cart:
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

    def item_count(self) -> int:
        """Return the number of items."""
        return len(self.items)
`,
  "tests/__init__.py": "",
  "tests/test_discounts.py": `from src.discounts import calculate_discount


def test_calculate_discount() -> None:
    assert calculate_discount(100, 10) == 90
    assert calculate_discount(50, 0) == 50
`,
  "requirements.txt": "pytest==8.0.0\n",
  "pyproject.toml": `[tool.pytest.ini_options]
testpaths = ["tests"]
`,
  "README.md": "# Example shop\n",
  ".gitignore": "ignored.txt\n",
  "ignored.txt": "not copied\n",
  "assets/data.txt": "fixture data\n",
  ".env": "SECRET=topsecret\n",
  ".env.example": "SECRET=example\n",
  ".git/config": "[core]\n",
  "node_modules/example/index.js": "module.exports = 1;\n",
  ".venv/pyvenv.cfg": "home = /usr/bin\n",
};

describe("assessment generation", () => {
  after(() => {
    for (const directory of temporaryDirectories) {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("creates an isolated workspace, manifest and private reference store", () => {
    const { root, outputDirectory } = createProject(MAIN_PROJECT);
    const analysis = analyzeRepository(root);
    const selection = selectChallenges(analysis, { count: 2, maxPerFile: 1 });
    const selectedNames = selection.selectedCandidates.map(
      (candidate) => candidate.function.qualifiedName,
    );
    assert.deepEqual(selectedNames, ["calculate_discount", "Cart.total"]);

    const result = generateAssessment(analysis, {
      selectionReport: selection,
      outputDirectory,
      assessmentId: "assessment-test",
      generatedAt: "2026-01-02T03:04:05.000Z",
    });

    const workspaceFiles = allFiles(result.candidateWorkspace);
    for (const expected of [
      "src/discounts.py",
      "src/cart.py",
      "tests/test_discounts.py",
      "requirements.txt",
      "pyproject.toml",
      "README.md",
      ".gitignore",
      ".env.example",
      "assets/data.txt",
    ]) {
      assert.ok(workspaceFiles.includes(expected), `missing ${expected}`);
    }

    for (const excluded of [
      ".env",
      ".git/config",
      "node_modules/example/index.js",
      ".venv/pyvenv.cfg",
      "ignored.txt",
    ]) {
      assert.ok(!workspaceFiles.includes(excluded), `unexpected ${excluded}`);
    }

    assert.ok(existsSync(join(result.sessionDirectory, "private", "reference-solutions")));
    assert.ok(existsSync(result.manifestPath));
    const manifestText = read(result.manifestPath);
    const manifest = JSON.parse(manifestText) as {
      schemaVersion: number;
      assessmentId: string;
      generatedAt: string;
      repository: { name: string; root: string };
      challenges: Array<{
        challengeId: string;
        filePath: string;
        qualifiedName: string;
        signature: { parameters: unknown[]; decorators: string[] };
        sourceLocation: { startLine: number; endLine: number };
        candidateLocation: { startLine: number; endLine: number };
      }>;
    };

    assert.equal(manifest.schemaVersion, 1);
    assert.equal(manifest.assessmentId, "assessment-test");
    assert.equal(manifest.generatedAt, "2026-01-02T03:04:05.000Z");
    assert.equal(manifest.repository.name, "repo");
    assert.equal(manifest.challenges.length, 2);
    assert.equal(new Set(manifest.challenges.map((item) => item.challengeId)).size, 2);
    for (const forbidden of [
      "referenceCode",
      "referenceFile",
      "referenceSnippet",
      "reference-solutions",
      "private/",
    ]) {
      assert.ok(!manifestText.includes(forbidden), `manifest leaked ${forbidden}`);
    }
    assert.ok(!manifestText.includes("return price * (1 - percentage / 100)"));

    const calculate = manifest.challenges.find(
      (item) => item.qualifiedName === "calculate_discount",
    );
    assert.ok(calculate);
    assert.equal(calculate.filePath, "src/discounts.py");
    assert.equal(calculate.signature.parameters.length, 2);
    assert.deepEqual(calculate.signature.decorators, []);
    assert.ok(calculate.sourceLocation.startLine > 0);
    assert.ok(calculate.candidateLocation.startLine > 0);

    assert.deepEqual(
      result.challenges.map((item) => item.challengeId),
      manifest.challenges.map((item) => item.challengeId),
    );
  });

  it("replaces only selected bodies while preserving signatures, imports and unrelated code", () => {
    const { root, outputDirectory } = createProject(MAIN_PROJECT);
    const analysis = analyzeRepository(root);
    const selection = selectChallenges(analysis, { count: 2, maxPerFile: 1 });
    const result = generateAssessment(analysis, {
      selectionReport: selection,
      outputDirectory,
    });

    const discounts = read(join(result.candidateWorkspace, "src", "discounts.py"));
    assert.ok(
      discounts.includes(
        "def calculate_discount(price: float, percentage: float) -> float:",
      ),
    );
    assert.ok(discounts.includes('"""Calculate the discounted price."""'));
    assert.ok(
      discounts.includes('    raise NotImplementedError("Implement calculate_discount")'),
    );
    assert.ok(!discounts.includes("if percentage < 0 or percentage > 100:"));
    assert.ok(!discounts.includes("return price * (1 - percentage / 100)"));
    assert.ok(discounts.includes("from __future__ import annotations"));
    assert.ok(discounts.includes("def apply_tax(price: float, tax_rate: float) -> float:"));
    assert.ok(discounts.includes("return round(total, 2)"));

    const cart = read(join(result.candidateWorkspace, "src", "cart.py"));
    assert.ok(cart.includes("def total(self, discount: float = 0.0) -> float:"));
    assert.ok(cart.includes('"""Return the total after discount."""'));
    assert.ok(cart.includes('        raise NotImplementedError("Implement Cart.total")'));
    assert.ok(cart.includes("def __init__(self, items: list[float]) -> None:"));
    assert.ok(cart.includes("self.items = items"));
    assert.ok(cart.includes("def item_count(self) -> int:"));
    assert.ok(cart.includes("return len(self.items)"));
    assert.ok(!cart.includes("subtotal = subtotal * (1 - discount)"));

    const parsed = analyzeRepository(result.candidateWorkspace);
    assert.deepEqual(parsed.parsingErrors, []);

    const candidateText = allFiles(result.candidateWorkspace)
      .map((file) => read(join(result.candidateWorkspace, ...file.split("/"))))
      .join("\n");
    assert.ok(!candidateText.includes("return price * (1 - percentage / 100)"));
    assert.ok(!candidateText.includes("subtotal = subtotal * (1 - discount)"));
  });

  it("preserves decorators, multiline signatures and docstrings", () => {
    const { root, outputDirectory } = createProject({
      "src/decorated.py": `from functools import lru_cache


@lru_cache(maxsize=None)
def compute(
    value: int,
    factor: int = 2,
) -> int:
    """Compute a cached value."""
    adjusted = value * factor
    return adjusted + 1
`,
    });
    const analysis = analyzeRepository(root);
    const selection = selectChallenges(analysis, { count: 1, maxPerFile: 1 });
    assert.equal(selection.selectedCandidates.length, 1);

    const result = generateAssessment(analysis, {
      selection: { count: 1, maxPerFile: 1 },
      outputDirectory,
    });
    const candidate = read(join(result.candidateWorkspace, "src", "decorated.py"));

    assert.ok(candidate.includes("@lru_cache(maxsize=None)"));
    assert.ok(
      candidate.includes("def compute(\n    value: int,\n    factor: int = 2,\n) -> int:"),
    );
    assert.ok(
      candidate.includes(
        '    """Compute a cached value."""\n    raise NotImplementedError("Implement compute")',
      ),
    );
    assert.ok(!candidate.includes("adjusted = value * factor"));
    assert.deepEqual(analyzeRepository(result.candidateWorkspace).parsingErrors, []);
  });

  it("handles multiple selected functions in one file", () => {
    const { root, outputDirectory } = createProject({
      "src/multi.py": `def first(value: int) -> int:
    """Return the first result."""
    doubled = value * 2
    return doubled + 1


def second(value: int) -> int:
    """Return the second result."""
    adjusted = value - 1
    if adjusted < 0:
        return 0
    return adjusted


def untouched(value: int) -> int:
    """An unrelated function."""
    return value + 10
`,
    });
    const analysis = analyzeRepository(root);
    const selection = selectChallenges(analysis, { count: 2, maxPerFile: 2 });
    assert.deepEqual(
      selection.selectedCandidates.map((item) => item.function.qualifiedName).sort(),
      ["first", "second"],
    );

    const result = generateAssessment(analysis, {
      selectionReport: selection,
      outputDirectory,
    });
    const candidate = read(join(result.candidateWorkspace, "src", "multi.py"));

    assert.ok(candidate.includes('raise NotImplementedError("Implement first")'));
    assert.ok(candidate.includes('raise NotImplementedError("Implement second")'));
    assert.ok(!candidate.includes("doubled = value * 2"));
    assert.ok(!candidate.includes("adjusted = value - 1"));
    assert.ok(candidate.includes("def untouched(value: int) -> int:"));
    assert.ok(candidate.includes("return value + 10"));
    assert.equal(
      candidate.match(/raise NotImplementedError/g)?.length,
      2,
    );
    assert.deepEqual(analyzeRepository(result.candidateWorkspace).parsingErrors, []);
  });

  it("rejects unsafe inline function bodies without publishing a session", () => {
    const { root, outputDirectory } = createProject({
      "src/inline.py": `def inline(value): total = value + 1; return total
`,
    });
    const analysis = analyzeRepository(root);
    const selection = selectChallenges(analysis, { count: 1, maxPerFile: 1 });
    assert.equal(selection.selectedCandidates.length, 1);

    let caught: unknown;
    try {
      generateAssessment(analysis, {
        selectionReport: selection,
        outputDirectory,
      });
    } catch (error) {
      caught = error;
    }

    assert.ok(caught instanceof GenerationError);
    assert.equal(caught.code, "transform-failed");
    assert.match(caught.message, /inline|unsafe|share/i);
    assert.equal(existsSync(outputDirectory), false);
  });

  it("rejects nested or unknown transformation targets", () => {
    const { root } = createProject({
      "src/nested.py": `def outer(value: int) -> int:
    def inner(number: int) -> int:
        doubled = number * 2
        return doubled

    result = inner(value)
    return result + 1
`,
    });
    const workspace = mkdtempSync(join(tmpdir(), "repo-round-transform-"));
    temporaryDirectories.push(workspace);

    let caught: unknown;
    try {
      transformPythonSources(root, workspace, [
        {
          challengeId: "nested",
          filePath: "src/nested.py",
          qualifiedName: "outer.inner",
          startLine: 2,
          endLine: 4,
        },
      ]);
    } catch (error) {
      caught = error;
    }

    assert.ok(caught instanceof GenerationError);
    assert.equal(caught.code, "transform-failed");
    assert.match(caught.message, /not found|unsafe/i);
  });

  it("keeps the original repository unchanged and stores matching references", () => {
    const { root, outputDirectory } = createProject(MAIN_PROJECT);
    const before = snapshot(root);
    const analysis = analyzeRepository(root);
    const selection = selectChallenges(analysis, { count: 2, maxPerFile: 1 });
    const result = generateAssessment(analysis, {
      selectionReport: selection,
      outputDirectory,
    });

    assert.deepEqual(snapshot(root), before);

    for (const reference of result.referenceManifest.references) {
      assert.ok(
        existsSync(join(result.sessionDirectory, reference.referenceFile)),
        `missing ${reference.referenceFile}`,
      );
      assert.ok(
        existsSync(join(result.sessionDirectory, reference.referenceSnippet)),
        `missing ${reference.referenceSnippet}`,
      );
    }

    const calculate = result.referenceManifest.references.find(
      (item) => item.qualifiedName === "calculate_discount",
    );
    assert.ok(calculate);
    assert.equal(
      read(join(result.sessionDirectory, calculate.referenceFile)),
      MAIN_PROJECT["src/discounts.py"],
    );
    const snippet = read(join(result.sessionDirectory, calculate.referenceSnippet));
    assert.ok(snippet.includes("def calculate_discount(price: float, percentage: float) -> float:"));
    assert.ok(snippet.includes("return price * (1 - percentage / 100)"));
    assert.ok(!snippet.includes("def apply_tax"));

    const referenceText = allFiles(join(result.privateDirectory, "reference-solutions"))
      .map((file) =>
        read(join(result.privateDirectory, "reference-solutions", ...file.split("/"))),
      )
      .join("\n");
    assert.ok(referenceText.includes("subtotal = subtotal * (1 - discount)"));
    assert.ok(!referenceText.includes("raise NotImplementedError"));
  });

  it("refuses to overwrite an existing session directory", () => {
    const { root, outputDirectory } = createProject(MAIN_PROJECT);
    const analysis = analyzeRepository(root);
    const selection = selectChallenges(analysis, { count: 1, maxPerFile: 1 });
    generateAssessment(analysis, {
      selectionReport: selection,
      outputDirectory,
    });

    let caught: unknown;
    try {
      generateAssessment(analysis, {
        selectionReport: selection,
        outputDirectory,
      });
    } catch (error) {
      caught = error;
    }

    assert.ok(caught instanceof GenerationError);
    assert.equal(caught.code, "output-exists");
  });

  it("refuses session directories inside the original repository", () => {
    const { root } = createProject(MAIN_PROJECT);
    const analysis = analyzeRepository(root);
    const selection = selectChallenges(analysis, { count: 1, maxPerFile: 1 });

    let caught: unknown;
    try {
      generateAssessment(analysis, {
        selectionReport: selection,
        outputDirectory: join(root, "repo-round-session"),
      });
    } catch (error) {
      caught = error;
    }

    assert.ok(caught instanceof GenerationError);
    assert.equal(caught.code, "output-inside-repository");
  });

  it("creates the session when the repository sits directly under a filesystem root", () => {
    // Windows reproduction: a repository at `D:\project` defaults to the
    // session directory `D:\repo-round-session`, whose parent is the drive root
    // that already exists and must never be created again.
    const driveRoot = parse(tmpdir()).root;
    let repository: string;
    try {
      repository = mkdtempSync(join(driveRoot, "repo-round-drive-root-"));
    } catch {
      // Shared POSIX CI often refuses new directories at `/`; the sibling
      // parent cases below cover the same code path.
      return;
    }
    temporaryDirectories.push(repository);
    for (const [relativePath, content] of Object.entries(MAIN_PROJECT)) {
      const absolutePath = join(repository, ...relativePath.split("/"));
      mkdirSync(dirname(absolutePath), { recursive: true });
      writeFileSync(absolutePath, content, "utf8");
    }

    const sessionDirectory = join(dirname(repository), "repo-round-session");
    if (existsSync(sessionDirectory)) {
      // Never disturb an assessment that already lives at the drive root.
      return;
    }
    temporaryDirectories.push(sessionDirectory);

    const analysis = analyzeRepository(repository);
    const selection = selectChallenges(analysis, { count: 1, maxPerFile: 1 });
    const result = generateAssessment(analysis, { selectionReport: selection });

    assert.equal(result.sessionDirectory, sessionDirectory);
    assert.ok(existsSync(join(result.sessionDirectory, "assessment-manifest.json")));
    assert.ok(existsSync(join(result.candidateWorkspace, "README.md")));
    assert.deepEqual(
      readdirSync(driveRoot).filter((name) => name.startsWith(".repo-round-session-")),
      [],
      "staging directories must be published or removed",
    );
  });

  it("creates a missing parent chain for a custom output path", () => {
    const { root } = createProject(MAIN_PROJECT);
    const target = join(dirname(root), "custom", "nested", "session");
    const analysis = analyzeRepository(root);
    const selection = selectChallenges(analysis, { count: 1, maxPerFile: 1 });

    const result = generateAssessment(analysis, {
      selectionReport: selection,
      outputDirectory: target,
    });

    assert.equal(result.sessionDirectory, target);
    assert.ok(existsSync(join(target, "assessment-manifest.json")));
    assert.deepEqual(readdirSync(join(dirname(root), "custom", "nested")), ["session"]);
  });

  it("reuses an existing output parent directory", () => {
    const { root } = createProject(MAIN_PROJECT);
    const parent = join(dirname(root), "existing");
    mkdirSync(parent, { recursive: true });
    const target = join(parent, "session");
    const analysis = analyzeRepository(root);
    const selection = selectChallenges(analysis, { count: 1, maxPerFile: 1 });

    const result = generateAssessment(analysis, {
      selectionReport: selection,
      outputDirectory: target,
    });

    assert.equal(result.sessionDirectory, target);
    assert.deepEqual(
      readdirSync(parent),
      ["session"],
      "an existing parent is reused without leaving staging directories behind",
    );
  });

  it("leaves an existing session directory untouched", () => {
    const { root, outputDirectory } = createProject(MAIN_PROJECT);
    mkdirSync(outputDirectory, { recursive: true });
    writeFileSync(join(outputDirectory, "keep.txt"), "existing assessment\n", "utf8");
    const analysis = analyzeRepository(root);
    const selection = selectChallenges(analysis, { count: 1, maxPerFile: 1 });

    let caught: unknown;
    try {
      generateAssessment(analysis, { selectionReport: selection, outputDirectory });
    } catch (error) {
      caught = error;
    }

    assert.ok(caught instanceof GenerationError);
    assert.equal(caught.code, "output-exists");
    assert.deepEqual(readdirSync(outputDirectory), ["keep.txt"]);
  });

  it("reports an output parent that is not a directory", () => {
    const { root } = createProject(MAIN_PROJECT);
    const blocker = join(dirname(root), "blocker");
    writeFileSync(blocker, "not a directory\n", "utf8");
    const analysis = analyzeRepository(root);
    const selection = selectChallenges(analysis, { count: 1, maxPerFile: 1 });

    let caught: unknown;
    try {
      generateAssessment(analysis, {
        selectionReport: selection,
        outputDirectory: join(blocker, "session"),
      });
    } catch (error) {
      caught = error;
    }

    assert.ok(caught instanceof GenerationError);
    assert.equal(caught.code, "output-parent-invalid");
  });

  it("removes its staging directory when publishing fails", () => {
    const { root } = createProject(MAIN_PROJECT);
    const target = join(dirname(root), "failing", "session");
    const analysis = analyzeRepository(root);
    const selection = selectChallenges(analysis, { count: 1, maxPerFile: 1 });

    let caught: unknown;
    try {
      generateAssessment(analysis, {
        selectionReport: selection,
        outputDirectory: target,
        beforePublish: () => {
          throw new Error("publish blocked by test");
        },
      });
    } catch (error) {
      caught = error;
    }

    assert.ok(caught instanceof Error);
    assert.equal(caught.message, "publish blocked by test");
    assert.equal(existsSync(target), false, "a failed generation must not publish");
    assert.deepEqual(
      readdirSync(dirname(target)).filter((name) =>
        name.startsWith(".repo-round-session-"),
      ),
      [],
      "a failed generation must clean up its staging directory",
    );
  });
});

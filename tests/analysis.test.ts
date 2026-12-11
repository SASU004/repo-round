import { strict as assert } from "assert";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "fs";
import { tmpdir } from "os";
import { dirname, join, relative } from "path";
import { after, describe, it } from "node:test";
import {
  analyzeRepository,
  findRepositoryRoot,
  parsePythonFiles,
} from "../src/analysis/index.js";

const temporaryDirectories: string[] = [];

function createTempRepository(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "repo-round-analysis-"));
  temporaryDirectories.push(root);

  for (const [relativePath, content] of Object.entries(files)) {
    const absolutePath = join(root, ...relativePath.split("/"));
    mkdirSync(dirname(absolutePath), { recursive: true });
    writeFileSync(absolutePath, content, "utf8");
  }

  return root;
}

function createTempDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), "repo-round-outside-"));
  temporaryDirectories.push(directory);
  return directory;
}

function snapshot(root: string): Record<string, string> {
  const files: Record<string, string> = {};

  const walk = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const absolutePath = join(directory, entry.name);
      if (entry.isDirectory()) {
        walk(absolutePath);
      } else if (entry.isFile()) {
        files[relative(root, absolutePath).replace(/\\/g, "/")] = readFileSync(
          absolutePath,
          "utf8",
        );
      }
    }
  };

  walk(root);
  return files;
}

after(() => {
  for (const directory of temporaryDirectories) {
    rmSync(directory, { recursive: true, force: true });
  }
});

const CALCULATOR = `"""Calculator module."""
import math

def add(a: int, b: int = 1) -> int:
    """Add two numbers."""
    return a + b

async def fetch(url: str, *, timeout: float | None = None) -> str:
    """Fetch a URL."""
    return url

class Calculator:
    """Simple calculator."""

    def __init__(self, value: int = 0) -> None:
        self.value = value

    def multiply(self, x: int) -> int:
        """Multiply the value."""
        return self.value * x

    async def reset(self) -> None:
        self.value = 0
`;

describe("repository scanning", () => {
  it("discovers Python files and test files", () => {
    const root = createTempRepository({
      "src/app.py": "def run():\n    return 1\n",
      "tests/test_app.py": "def test_run():\n    assert True\n",
      "pkg/module_test.py": "def test_module():\n    assert True\n",
      "docs/conf.py": "project = 'demo'\n",
      "README.md": "# demo\n",
    });

    const analysis = analyzeRepository(root);

    assert.equal(analysis.summary.pythonFiles, 4);
    assert.equal(analysis.summary.testFiles, 2);
    assert.deepEqual(analysis.testFiles, ["pkg/module_test.py", "tests/test_app.py"]);
    assert.equal(analysis.summary.parsingErrors, 0);
  });

  it("finds the repository root from a nested directory", () => {
    const root = createTempRepository({
      ".git/HEAD": "ref: refs/heads/main\n",
      "src/app.py": "def run():\n    return 1\n",
    });

    assert.equal(findRepositoryRoot(join(root, "src")), root);
  });

  it("ignores virtual environments, generated output and gitignored paths", () => {
    const root = createTempRepository({
      ".git/config.py": "def hidden():\n    pass\n",
      ".gitignore": "ignored/\nsecret_*.py\n",
      "__pycache__/cached.py": "def cached():\n    pass\n",
      "build/generated.py": "def generated():\n    pass\n",
      "custom-env/pyvenv.cfg": "home = /usr\n",
      "custom-env/lib/site.py": "def site():\n    pass\n",
      "dist/bundle.py": "def bundled():\n    pass\n",
      "ignored/hidden.py": "def hidden():\n    pass\n",
      "keep.py": "def keep():\n    pass\n",
      "main.py": "def main():\n    pass\n",
      "node_modules/pkg/index.py": "def dependency():\n    pass\n",
      "secret_key.py": "def secret():\n    pass\n",
      "tests/test_main.py": "def test_main():\n    pass\n",
      "venv/lib/site.py": "def virtual():\n    pass\n",
    });

    const analysis = analyzeRepository(root);

    assert.deepEqual(
      analysis.functions.map((fn) => fn.filePath),
      ["keep.py", "main.py", "tests/test_main.py"],
    );
  });

  it("does not follow symbolic links outside the repository", (test) => {
    const root = createTempRepository({
      "main.py": "def main():\n    pass\n",
    });
    const outside = createTempDirectory();
    writeFileSync(join(outside, "escaped.py"), "def escaped():\n    pass\n", "utf8");

    try {
      symlinkSync(outside, join(root, "linked"), "dir");
    } catch {
      test.skip("Creating symlinks is not permitted on this system");
      return;
    }

    const analysis = analyzeRepository(root);

    assert.deepEqual(
      analysis.functions.map((fn) => fn.name),
      ["main"],
    );
  });
});

describe("Python code analysis", () => {
  it("identifies classes, functions and methods with metadata", () => {
    const root = createTempRepository({ "calculator.py": CALCULATOR });
    const analysis = analyzeRepository(root);

    assert.equal(analysis.summary.classes, 1);
    assert.equal(analysis.summary.functions, 2);
    assert.equal(analysis.summary.methods, 3);
    assert.equal(analysis.summary.totalFunctions, 5);
    assert.equal(analysis.summary.imports, 1);
    assert.deepEqual(analysis.imports[0], {
      filePath: "calculator.py",
      source: "math",
      name: "math",
      alias: null,
      startLine: 2,
    });

    const add = analysis.functions.find((fn) => fn.qualifiedName === "add");
    assert.ok(add);
    assert.equal(add.filePath, "calculator.py");
    assert.equal(add.parentClass, null);
    assert.deepEqual(add.parameters, [
      { name: "a", annotation: "int", default: null, kind: "positional" },
      { name: "b", annotation: "int", default: "1", kind: "positional" },
    ]);
    assert.equal(add.returnAnnotation, "int");
    assert.equal(add.docstring, "Add two numbers.");
    assert.equal(add.startLine, 4);
    assert.equal(add.endLine, 6);
    assert.equal(add.bodySize, 3);

    const fetch = analysis.functions.find((fn) => fn.qualifiedName === "fetch");
    assert.ok(fetch);
    assert.deepEqual(
      fetch.parameters.map((parameter) => ({
        name: parameter.name,
        kind: parameter.kind,
        default: parameter.default,
      })),
      [
        { name: "url", kind: "positional", default: null },
        { name: "timeout", kind: "keyword_only", default: "None" },
      ],
    );
    assert.equal(fetch.returnAnnotation, "str");

    const multiply = analysis.functions.find(
      (fn) => fn.qualifiedName === "Calculator.multiply",
    );
    assert.ok(multiply);
    assert.equal(multiply.parentClass, "Calculator");
    assert.equal(multiply.returnAnnotation, "int");
    assert.equal(multiply.startLine, 18);
    assert.equal(multiply.endLine, 20);

    const calculator = analysis.classes[0];
    assert.equal(calculator.name, "Calculator");
    assert.equal(calculator.qualifiedName, "Calculator");
    assert.equal(calculator.docstring, "Simple calculator.");
    assert.equal(calculator.startLine, 12);
    assert.equal(calculator.endLine, 23);
    assert.equal(calculator.methodCount, 3);
  });

  it("tracks the constructor and method parameters", () => {
    const root = createTempRepository({ "calculator.py": CALCULATOR });
    const analysis = analyzeRepository(root);

    const constructor = analysis.functions.find(
      (fn) => fn.qualifiedName === "Calculator.__init__",
    );
    assert.ok(constructor);
    assert.deepEqual(
      constructor.parameters.map((parameter) => ({
        name: parameter.name,
        annotation: parameter.annotation,
        default: parameter.default,
      })),
      [
        { name: "self", annotation: null, default: null },
        { name: "value", annotation: "int", default: "0" },
      ],
    );
    assert.equal(constructor.returnAnnotation, "None");
  });

  it("extracts plain, aliased, relative and star imports", () => {
    const root = createTempRepository({
      "imports.py": [
        "import os",
        "import numpy as np",
        "from .models import User as Account",
        "from pkg import *",
        "",
        "def run() -> str:",
        "    return os.getcwd()",
        "",
      ].join("\n"),
    });

    const analysis = analyzeRepository(root);

    assert.equal(analysis.summary.imports, 4);
    assert.deepEqual(
      analysis.imports.map(({ source, name, alias, startLine }) => ({
        source,
        name,
        alias,
        startLine,
      })),
      [
        { source: "os", name: "os", alias: null, startLine: 1 },
        { source: "numpy", name: "numpy", alias: "np", startLine: 2 },
        { source: ".models", name: "User", alias: "Account", startLine: 3 },
        { source: "pkg", name: "*", alias: null, startLine: 4 },
      ],
    );
  });

  it("handles syntax errors without losing valid files", () => {
    const root = createTempRepository({
      "broken.py": "def broken(:\n    pass\n",
      "good.py": "def good() -> str:\n    return 'ok'\n",
    });

    const analysis = analyzeRepository(root);

    assert.equal(analysis.summary.pythonFiles, 2);
    assert.equal(analysis.summary.parsingErrors, 1);
    assert.equal(analysis.parsingErrors[0].filePath, "broken.py");
    assert.match(analysis.parsingErrors[0].message, /SyntaxError/);
    assert.deepEqual(
      analysis.functions.map((fn) => fn.name),
      ["good"],
    );
  });

  it("handles files with invalid text encoding", () => {
    const root = createTempRepository({
      "good.py": "def good():\n    return 1\n",
    });
    writeFileSync(join(root, "binary.py"), Buffer.from([0x80, 0x81, 0x82]));

    const analysis = analyzeRepository(root);

    assert.equal(analysis.summary.parsingErrors, 1);
    assert.equal(analysis.parsingErrors[0].filePath, "binary.py");
    assert.match(analysis.parsingErrors[0].message, /Unicode|SyntaxError/);
    assert.deepEqual(
      analysis.functions.map((fn) => fn.name),
      ["good"],
    );
  });

  it("reports unreadable or missing files without crashing", () => {
    const root = createTempRepository({
      "valid.py": "def valid():\n    return 1\n",
    });

    const parsed = parsePythonFiles(root, ["missing.py", "valid.py"]);
    const missing = parsed.find((file) => file.path === "missing.py");
    const valid = parsed.find((file) => file.path === "valid.py");

    assert.ok(missing);
    assert.ok(missing.error);
    assert.match(missing.error, /OSError|No such file/i);
    assert.ok(valid);
    assert.equal(valid.error, null);
    assert.equal(valid.functions[0].name, "valid");
  });

  it("reports files with no read permission on POSIX systems", {
    skip: process.platform === "win32" ? "chmod is not reliable on Windows" : false,
  }, () => {
    const root = createTempRepository({
      "locked.py": "def locked():\n    pass\n",
    });
    const lockedPath = join(root, "locked.py");

    try {
      chmodSync(lockedPath, 0o000);
      const analysis = analyzeRepository(root);
      assert.equal(analysis.summary.parsingErrors, 1);
      assert.equal(analysis.parsingErrors[0].filePath, "locked.py");
      assert.match(analysis.parsingErrors[0].message, /Permission denied/);
    } finally {
      chmodSync(lockedPath, 0o644);
    }
  });
});

describe("analysis integrity", () => {
  it("does not modify the analysed repository", () => {
    const root = createTempRepository({
      "app.py": "def app():\n    return 1\n",
      "tests/test_app.py": "def test_app():\n    assert True\n",
    });
    const before = snapshot(root);

    analyzeRepository(root);

    assert.deepEqual(snapshot(root), before);
  });

  it("produces consistent results across repeated runs", () => {
    const root = createTempRepository({
      "calculator.py": CALCULATOR,
      "tests/test_calculator.py": "from calculator import add\n\ndef test_add():\n    assert add(1, 2) == 3\n",
    });

    assert.deepEqual(analyzeRepository(root), analyzeRepository(root));
  });
});

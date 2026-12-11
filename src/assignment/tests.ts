import { readFileSync } from "fs";
import { RepositoryAnalysis, ScannedFile } from "../analysis/index.js";
import { DependencyInfo } from "./project.js";
import {
  DetectedTestFramework,
  ExistingTestInfo,
  TestFileInventory,
  TestingMetadata,
} from "./types.js";

export function isTestFunctionName(name: string): boolean {
  return /^test(?:_|$|[A-Z])/.test(name);
}

function normalizedDocstring(value: string | null): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

function uniqueEvidence(values: string[]): string[] {
  return [...new Set(values)];
}

function hasDependency(dependencies: string[], name: string): boolean {
  const pattern = new RegExp(`^${name}(?:\\b|[-_.])`, "i");
  return dependencies.some((dependency) => pattern.test(dependency));
}

function readConfig(
  workspace: string,
  files: ScannedFile[],
  relativePath: string,
): string | null {
  const file = files.find(
    (candidate) => candidate.relativePath === relativePath,
  );
  if (!file) {
    return null;
  }

  try {
    return readFileSync(file.absolutePath, "utf8");
  } catch {
    return null;
  }
}

/**
 * Discovers existing tests copied into the workspace and infers a runner from
 * configuration, test imports and declared dependencies. It never executes
 * tests or claims that a challenge is covered.
 */
export function discoverTestingMetadata(
  analysis: RepositoryAnalysis,
  workspace: string,
  files: ScannedFile[],
  dependencies: DependencyInfo,
): TestingMetadata {
  const testFiles = [...analysis.testFiles].sort((left, right) =>
    left.localeCompare(right),
  );
  const testFileSet = new Set(testFiles);
  const byFile = new Map<string, ExistingTestInfo[]>();

  for (const filePath of testFiles) {
    byFile.set(filePath, []);
  }

  for (const functionInfo of analysis.functions) {
    if (
      !testFileSet.has(functionInfo.filePath) ||
      !isTestFunctionName(functionInfo.name)
    ) {
      continue;
    }

    byFile.get(functionInfo.filePath)?.push({
      name: functionInfo.name,
      qualifiedName: functionInfo.qualifiedName,
      filePath: functionInfo.filePath,
      startLine: functionInfo.startLine,
      endLine: functionInfo.endLine,
      docstring: normalizedDocstring(functionInfo.docstring),
    });
  }

  const inventory: TestFileInventory[] = testFiles
    .filter((filePath) => !/(^|\/)__init__\.py$/i.test(filePath))
    .map((filePath) => {
      const tests = (byFile.get(filePath) ?? []).sort(
        (left, right) =>
          left.startLine - right.startLine ||
          left.qualifiedName.localeCompare(right.qualifiedName),
      );
      return { filePath, tests };
    });

  const evidence: string[] = [];
  let pytest = false;
  let unittest = false;
  let django = false;

  for (const filePath of [
    "pytest.ini",
    "pyproject.toml",
    "setup.cfg",
    "tox.ini",
    "conftest.py",
    "manage.py",
  ]) {
    const content = readConfig(workspace, files, filePath);
    if (content === null) {
      continue;
    }

    if (filePath === "pytest.ini") {
      pytest = true;
      evidence.push("pytest configuration file pytest.ini");
    } else if (
      filePath === "pyproject.toml" &&
      content.includes("[tool.pytest.ini_options]")
    ) {
      pytest = true;
      evidence.push(
        "pytest configuration in pyproject.toml ([tool.pytest.ini_options])",
      );
    } else if (
      filePath === "setup.cfg" &&
      content.includes("[tool:pytest]")
    ) {
      pytest = true;
      evidence.push("pytest configuration in setup.cfg ([tool:pytest])");
    } else if (filePath === "tox.ini" && content.includes("[pytest]")) {
      pytest = true;
      evidence.push("pytest configuration in tox.ini ([pytest])");
    } else if (filePath === "conftest.py") {
      pytest = true;
      evidence.push("pytest conftest.py present");
    } else if (filePath === "manage.py") {
      django = true;
      evidence.push("Django management file manage.py present");
    }
  }

  for (const importInfo of analysis.imports) {
    if (!testFileSet.has(importInfo.filePath)) {
      continue;
    }

    const root = importInfo.source.split(".", 1)[0];
    if (root === "pytest") {
      pytest = true;
      evidence.push(`pytest imported by ${importInfo.filePath}`);
    } else if (root === "unittest") {
      unittest = true;
      evidence.push(`unittest imported by ${importInfo.filePath}`);
    } else if (root === "django") {
      django = true;
      evidence.push(`Django imported by ${importInfo.filePath}`);
    }
  }

  if (hasDependency(dependencies.dependencies, "pytest")) {
    pytest = true;
    evidence.push(
      `pytest declared in ${dependencies.dependencyFiles.join(", ") || "project dependencies"}`,
    );
  }
  if (
    hasDependency(dependencies.dependencies, "django") &&
    files.some((file) => file.relativePath === "manage.py")
  ) {
    django = true;
    evidence.push(
      `Django declared in ${dependencies.dependencyFiles.join(", ") || "project dependencies"}`,
    );
  }

  let framework: DetectedTestFramework = "unknown";
  if (pytest) {
    framework = "pytest";
  } else if (django) {
    framework = "django";
  } else if (unittest) {
    framework = "unittest";
  }

  const totalTests = inventory.reduce(
    (total, file) => total + file.tests.length,
    0,
  );

  if (framework === "unknown" && totalTests > 0) {
    evidence.push(
      "Test functions were found, but no test runner configuration or import was detected",
    );
  }

  return {
    framework,
    evidence: uniqueEvidence(evidence),
    command:
      framework === "pytest"
        ? "python -m pytest"
        : framework === "unittest"
          ? "python -m unittest discover -v"
          : framework === "django"
            ? "python manage.py test"
            : null,
    dependencyFiles: dependencies.dependencyFiles,
    dependencies: dependencies.dependencies,
    files: inventory,
    totalTests,
  };
}

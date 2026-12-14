import { existsSync, mkdirSync, writeFileSync } from "fs";
import { dirname, join, relative } from "path";
import { FunctionInfo, RepositoryAnalysis } from "../analysis/index.js";
import { extractDoctestCases, generatedMethodName, moduleNameFor, renderDoctestTestFile } from "./doctest.js";
import {
  DoctestCase,
  GeneratedTestArtifact,
  TestRecord,
  TestSuggestionCase,
} from "./types.js";

export interface GenerateTestArtifactsInput {
  analysis: RepositoryAnalysis;
  candidateWorkspace: string;
  sessionDirectory: string;
  challenges: Array<{
    challengeId: string;
    function: FunctionInfo;
    /** Additional related functions owned by the same challenge. */
    components?: FunctionInfo[];
    /** True when this challenge has required prerequisites, so its tests are combination tests. */
    combination?: boolean;
  }>;
  generateCandidateVisible: boolean;
  generatePrivate: boolean;
  /** AI-suggested cases that passed planning validation, keyed by challenge. */
  suggestions?: Record<string, TestSuggestionCase[]>;
}

export interface GeneratedTestArtifactsResult {
  artifacts: GeneratedTestArtifact[];
  records: TestRecord[];
  limitations: string[];
}

function safeFileStem(challengeId: string): string {
  const normalized = challengeId.replace(/[^A-Za-z0-9_]/g, "_");
  return `test_rr_${/^[A-Za-z_]/.test(normalized) ? normalized : `_${normalized}`}`;
}

function uniquePath(directory: string, stem: string): string {
  let candidate = join(directory, `${stem}.py`);
  let suffix = 1;
  while (existsSync(candidate)) {
    candidate = join(directory, `${stem}_${suffix}.py`);
    suffix += 1;
  }
  return candidate;
}

function ensurePackage(directory: string): void {
  mkdirSync(directory, { recursive: true });
  const initPath = join(directory, "__init__.py");
  if (!existsSync(initPath)) {
    writeFileSync(initPath, "", "utf8");
  }
}

function portableRelative(from: string, to: string): string {
  return relative(from, to).replace(/\\/g, "/");
}

/**
 * Creates one generated test file per challenge, only when explicit doctest
 * examples are present. Existing tests are never moved or overwritten.
 */
export function generateTestArtifacts(
  input: GenerateTestArtifactsInput,
): GeneratedTestArtifactsResult {
  const artifacts: GeneratedTestArtifact[] = [];
  const records: TestRecord[] = [];
  const limitations: string[] = [];
  const generatedRoot = join(input.candidateWorkspace, "tests", "generated");
  const privateRoot = join(input.sessionDirectory, "private", "assessment-tests");

  for (const challenge of input.challenges) {
    const { challengeId } = challenge;
    const seenComponents = new Set<string>();
    const componentFunctions: FunctionInfo[] = [];
    for (const functionInfo of [
      challenge.function,
      ...(challenge.components ?? []),
    ]) {
      const key = `${functionInfo.filePath}\u0000${functionInfo.qualifiedName}`;
      if (seenComponents.has(key)) {
        continue;
      }
      seenComponents.add(key);
      componentFunctions.push(functionInfo);
    }

    for (
      let componentIndex = 0;
      componentIndex < componentFunctions.length;
      componentIndex += 1
    ) {
      const functionInfo = componentFunctions[componentIndex];
      const isPrimaryComponent = componentIndex === 0;
      const entries: Array<{
        testCase: DoctestCase;
        suggestion: TestSuggestionCase | null;
      }> = extractDoctestCases(functionInfo.docstring).map((testCase) => ({
        testCase,
        suggestion: null,
      }));

      if (isPrimaryComponent) {
        for (const suggestion of input.suggestions?.[challengeId] ?? []) {
          entries.push({
            testCase: {
              input: suggestion.input,
              expectedOutput: suggestion.expectedBehaviour,
              expectedException: null,
              text: `>>> ${suggestion.input}\n${suggestion.expectedBehaviour}`,
              docstringLine: 0,
            },
            suggestion,
          });
        }
      }

      if (entries.length === 0) {
        limitations.push(
          `${functionInfo.qualifiedName} has no explicit doctest examples or accepted AI test suggestions, so no additional test was generated.`,
        );
        continue;
      }

      const cases = entries.map((entry) => entry.testCase);
      const moduleName = moduleNameFor(functionInfo.filePath);
      if (!moduleName) {
        limitations.push(
          `${functionInfo.qualifiedName} is in a file that cannot be imported as a Python module; its doctest examples were not converted into tests.`,
        );
        continue;
      }

      const stem =
        safeFileStem(challengeId) +
        (isPrimaryComponent ? "" : `_c${componentIndex + 1}`);
      const content = renderDoctestTestFile({
        challengeId,
        qualifiedName: functionInfo.qualifiedName,
        filePath: functionInfo.filePath,
        moduleName,
        cases,
      });

      let testFile: string | null = null;
      let privateTestFile: string | null = null;

      if (input.generateCandidateVisible) {
        ensurePackage(generatedRoot);
        const absolute = uniquePath(generatedRoot, stem);
        writeFileSync(absolute, content, "utf8");
        testFile = portableRelative(input.candidateWorkspace, absolute);
      }

      if (input.generatePrivate) {
        ensurePackage(privateRoot);
        const absolute = uniquePath(privateRoot, stem);
        writeFileSync(absolute, content, "utf8");
        privateTestFile = portableRelative(input.sessionDirectory, absolute);
      }

      if (!testFile && !privateTestFile) {
        limitations.push(
          `Generated tests for ${functionInfo.qualifiedName} were disabled by configuration.`,
        );
        continue;
      }

      const artifact: GeneratedTestArtifact = {
        challengeId,
        qualifiedName: functionInfo.qualifiedName,
        filePath: functionInfo.filePath,
        testFile,
        privateTestFile,
        filename: join(privateRoot, `${stem}.py`),
        content,
        cases,
      };
      artifacts.push(artifact);

      entries.forEach(({ testCase, suggestion }, index) => {
        const caseSuffix = isPrimaryComponent
          ? `${index + 1}`
          : `c${componentIndex + 1}:${index + 1}`;
        const description = suggestion
          ? `AI-suggested test: ${suggestion.description}`
          : isPrimaryComponent
            ? challenge.combination
              ? `Combination test example ${index + 1} for ${functionInfo.qualifiedName}`
              : `Doctest example ${index + 1} for ${functionInfo.qualifiedName}`
            : `Integration doctest example ${index + 1} for ${functionInfo.qualifiedName}`;
        records.push({
          testId: `generated:${challengeId}:${caseSuffix}`,
          challengeId,
          description,
          testName: generatedMethodName(index),
          qualifiedName: functionInfo.qualifiedName,
          startLine: null,
          input: testCase.input,
          expectedOutput: testCase.expectedOutput,
          expectedException: testCase.expectedException,
          source: "generated",
          visibility: testFile ? "candidate-visible" : "private",
          evidence: suggestion
            ? [`AI-suggested test evidence: ${suggestion.evidence.join("; ")}`]
            : [
                `Docstring example in ${functionInfo.filePath} (docstring line ${testCase.docstringLine}): ${testCase.text.trim()}`,
              ],
          testFile,
          privateTestFile,
          validationStatus: "not-run",
          validationMessage: null,
        });
      });
    }
  }

  return { artifacts, records, limitations };
}

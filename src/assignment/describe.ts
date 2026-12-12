import { readFileSync } from "fs";
import { join } from "path";
import { FunctionInfo, RepositoryAnalysis } from "../analysis/index.js";
import {
  ChallengeDescription,
  GeneratedChallengeContent,
  RelatedTest,
  TestingMetadata,
} from "./types.js";

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function nameTokens(value: string): string[] {
  return value
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

function containsSequence(haystack: string[], needle: string[]): boolean {
  if (needle.length === 0 || needle.length > haystack.length) {
    return false;
  }

  for (let start = 0; start <= haystack.length - needle.length; start += 1) {
    if (needle.every((token, offset) => haystack[start + offset] === token)) {
      return true;
    }
  }

  return false;
}

function testNameMatches(testName: string, functionName: string): boolean {
  const testTokens = nameTokens(testName);
  while (testTokens[0] === "test") {
    testTokens.shift();
  }
  return containsSequence(testTokens, nameTokens(functionName));
}

function readTestSource(
  workspace: string,
  filePath: string,
  cache: Map<string, string>,
): string | null {
  if (cache.has(filePath)) {
    return cache.get(filePath)!;
  }

  let content: string;
  try {
    content = readFileSync(join(workspace, ...filePath.split("/")), "utf8");
  } catch {
    content = "";
  }
  cache.set(filePath, content);
  return content || null;
}

function testSourceReferences(
  workspace: string,
  test: { filePath: string; startLine: number; endLine: number },
  functionName: string,
  cache: Map<string, string>,
): boolean {
  const content = readTestSource(workspace, test.filePath, cache);
  if (content === null) {
    return false;
  }

  const lines = content.split(/\r?\n/);
  const testSource = lines
    .slice(Math.max(0, test.startLine - 1), test.endLine)
    .join("\n");
  return new RegExp(`\\b${escapeRegExp(functionName)}\\b`).test(testSource);
}

function relatedTestsFor(
  workspace: string,
  testing: TestingMetadata,
  functionName: string,
  cache: Map<string, string>,
): RelatedTest[] {
  const related = new Map<string, RelatedTest>();

  for (const testFile of testing.files) {
    for (const test of testFile.tests) {
      const matchesName = testNameMatches(test.name, functionName);
      const matchesSource =
        !matchesName &&
        testSourceReferences(workspace, test, functionName, cache);

      if (!matchesName && !matchesSource) {
        continue;
      }

      const key = `${test.filePath}\u0000${test.qualifiedName}\u0000${test.startLine}`;
      related.set(key, {
        name: test.name,
        qualifiedName: test.qualifiedName,
        filePath: test.filePath,
        startLine: test.startLine,
        docstring: test.docstring,
        match: matchesName ? "name" : "source-reference",
      });
    }
  }

  return [...related.values()].sort(
    (left, right) =>
      left.filePath.localeCompare(right.filePath) ||
      left.startLine - right.startLine ||
      left.qualifiedName.localeCompare(right.qualifiedName),
  );
}

function meaningfulDocstring(docstring: string | null): boolean {
  if (!docstring) {
    return false;
  }

  const trimmed = docstring.trim();
  if (trimmed.length < 8) {
    return false;
  }

  return !/^(todo|fixme|tbd|implement|implementation|pass|none|\.\.\.)\b/i.test(
    trimmed,
  );
}

/**
 * Builds candidate-facing descriptions strictly from repository metadata.
 * Docstrings are quoted as-is; no behavioural requirements are invented.
 */
export function buildChallengeDescriptions(
  analysis: RepositoryAnalysis,
  workspace: string,
  testing: TestingMetadata,
  challenges: Array<{ challengeId: string; candidate: { function: FunctionInfo } }>,
  ai?: Record<string, GeneratedChallengeContent>,
): Record<string, ChallengeDescription> {
  const descriptions: Record<string, ChallengeDescription> = {};
  const sourceCache = new Map<string, string>();

  for (const { challengeId, candidate } of challenges) {
    const functionInfo = candidate.function;
    const documentedBehavior = functionInfo.docstring?.trim() || null;
    const informationSufficient = meaningfulDocstring(documentedBehavior);

    const parentClass = functionInfo.parentClass
      ? analysis.classes.find(
          (classInfo) =>
            classInfo.filePath === functionInfo.filePath &&
            classInfo.name === functionInfo.parentClass,
        )
      : undefined;

    const informationNote = informationSufficient
      ? "The repository docstring above describes the intended behaviour. Repo Round has not inferred any additional requirements."
      : documentedBehavior
        ? "The existing docstring is too brief or generic to establish a behavioural requirement."
        : "No docstring was found. The available metadata does not establish exact behavioural requirements.";

    const requirements = [
      `Implement the body of \`${functionInfo.qualifiedName}\` in \`${functionInfo.filePath}\`.`,
      "Keep the existing function name, parameters, annotations, decorators, and signature unchanged.",
      "Replace the `NotImplementedError` placeholder and leave surrounding code and unrelated files unchanged.",
    ];

    if (functionInfo.returnAnnotation) {
      requirements.push(
        `Return a value compatible with the annotated return type \`${functionInfo.returnAnnotation}\`.`,
      );
    }

    requirements.push(
      informationSufficient
        ? "Make the implementation satisfy the documented behaviour above."
        : "Use the signature, surrounding code, and related tests as guidance; no additional behaviour has been inferred.",
    );
    requirements.push("Do not modify existing tests or unrelated project files.");

    descriptions[challengeId] = {
      title: ai?.[challengeId]?.title.trim() || functionInfo.qualifiedName,
      filePath: functionInfo.filePath,
      qualifiedName: functionInfo.qualifiedName,
      functionName: functionInfo.name,
      parentClass: functionInfo.parentClass,
      signature: functionInfo.signature,
      decorators: [...functionInfo.decorators],
      documentedBehavior,
      classContext: parentClass?.docstring?.trim() || null,
      informationSufficient,
      informationNote,
      implementationRequirements: requirements,
      relatedTests: relatedTestsFor(
        workspace,
        testing,
        functionInfo.name,
        sourceCache,
      ),
      ai: ai?.[challengeId] ?? null,
    };
  }

  return descriptions;
}

import { ChallengeDescription, TestingMetadata } from "../assignment/types.js";
import { TestRecord, UnrelatedExistingTest } from "./types.js";

export interface ExistingTestMappingResult {
  records: TestRecord[];
  unrelated: UnrelatedExistingTest[];
  ambiguous: Array<{ testId: string; challengeIds: string[] }>;
  discovered: number;
}

function testKey(filePath: string, qualifiedName: string, startLine: number): string {
  return `${filePath}\u0000${qualifiedName}\u0000${startLine}`;
}

/**
 * Reuses the Milestone 5 test inventory and challenge mapping. Existing tests
 * remain in their original locations; they are only described in metadata.
 */
export function mapExistingTests(
  testing: TestingMetadata,
  descriptions: Record<string, ChallengeDescription>,
  challengeIds: string[],
): ExistingTestMappingResult {
  const known = new Map<
    string,
    {
      filePath: string;
      qualifiedName: string;
      name: string;
      startLine: number;
      endLine: number;
      docstring: string | null;
    }
  >();

  for (const testFile of testing.files) {
    for (const test of testFile.tests) {
      known.set(testKey(test.filePath, test.qualifiedName, test.startLine), {
        filePath: test.filePath,
        qualifiedName: test.qualifiedName,
        name: test.name,
        startLine: test.startLine,
        endLine: test.endLine,
        docstring: test.docstring,
      });
    }
  }

  const assigned = new Map<string, string>();
  const ambiguous: Array<{ testId: string; challengeIds: string[] }> = [];

  for (const challengeId of challengeIds) {
    const description = descriptions[challengeId];
    if (!description) {
      continue;
    }

    for (const related of description.relatedTests) {
      const key = testKey(related.filePath, related.qualifiedName, related.startLine);
      if (!known.has(key)) {
        continue;
      }

      const existingChallenge = assigned.get(key);
      if (existingChallenge && existingChallenge !== challengeId) {
        const entry = ambiguous.find((item) => item.testId === key);
        if (!entry) {
          ambiguous.push({
            testId: key,
            challengeIds: [existingChallenge, challengeId],
          });
        } else if (!entry.challengeIds.includes(challengeId)) {
          entry.challengeIds.push(challengeId);
        }
        continue;
      }

      if (!existingChallenge) {
        assigned.set(key, challengeId);
      }
    }
  }

  const records: TestRecord[] = [];
  for (const [key, challengeId] of assigned) {
    const test = known.get(key)!;
    const description = descriptions[challengeId];
    const related = description?.relatedTests.find(
      (item) =>
        item.filePath === test.filePath &&
        item.qualifiedName === test.qualifiedName &&
        item.startLine === test.startLine,
    );

    records.push({
      testId: `existing:${test.filePath}:${test.qualifiedName}:${test.startLine}`,
      challengeId,
      description: `Existing test ${test.qualifiedName} in ${test.filePath}`,
      testName: test.name,
      qualifiedName: test.qualifiedName,
      startLine: test.startLine,
      input: null,
      expectedOutput: null,
      expectedException: null,
      source: "existing",
      visibility: "candidate-visible",
      evidence: [
        related?.match === "name"
          ? "Matched to the challenge by test-name tokens."
          : "Matched to the challenge by a source reference inside the test.",
      ],
      testFile: test.filePath,
      privateTestFile: null,
      validationStatus: "not-run",
      validationMessage:
        "Existing tests are preserved for candidate use and were not executed during test preparation.",
    });
  }

  records.sort(
    (left, right) =>
      left.challengeId!.localeCompare(right.challengeId!) ||
      left.testFile!.localeCompare(right.testFile!) ||
      left.testId.localeCompare(right.testId),
  );

  const unrelated: UnrelatedExistingTest[] = [];
  for (const [key, test] of known) {
    if (assigned.has(key)) {
      continue;
    }
    unrelated.push({
      testId: `existing:${test.filePath}:${test.qualifiedName}:${test.startLine}`,
      filePath: test.filePath,
      qualifiedName: test.qualifiedName,
      reason: "No name or source-reference match to a selected challenge.",
    });
  }

  unrelated.sort(
    (left, right) =>
      left.filePath.localeCompare(right.filePath) ||
      left.qualifiedName.localeCompare(right.qualifiedName),
  );

  return {
    records,
    unrelated,
    ambiguous,
    discovered: known.size,
  };
}

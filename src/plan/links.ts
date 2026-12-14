import {
  ChallengeDependency,
  ChallengeTestLink,
  TestDefinition,
  TestKind,
} from "./types.js";

/**
 * Minimal shape of a prepared test needed to build challenge links. It matches
 * `TestRecord` structurally so test preparation can pass its records directly
 * without the plan module depending on the test-preparation package.
 */
export interface LinkableTestRecord {
  testId: string;
  challengeId: string | null;
  challengeIds?: string[];
  description: string;
  source: "existing" | "generated";
  visibility: "candidate-visible" | "private";
  testFile: string | null;
  privateTestFile: string | null;
  evidence?: string[];
}

export interface BuildTestLinksInput {
  records: LinkableTestRecord[];
  dependencies: ChallengeDependency[];
  challengeIds: string[];
}

export interface BuildTestLinksResult {
  tests: TestDefinition[];
  links: ChallengeTestLink[];
  /** Records that carried no challenge attribution and were left unattached. */
  unmappedTestIds: string[];
}

/**
 * Builds the many-to-many challenge↔test mapping.
 *
 * A test keeps its owning challenge as a `direct` link. Every required
 * prerequisite of that challenge becomes a `contributing` link, because the test
 * cannot pass until the prerequisite is fixed. Any test with two or more links
 * is a combination test.
 */
export function buildTestLinks(
  input: BuildTestLinksInput,
): BuildTestLinksResult {
  const known = new Set(input.challengeIds);
  const prerequisites = new Map<string, string[]>();
  for (const edge of input.dependencies) {
    if (!edge.required) {
      continue;
    }
    const list = prerequisites.get(edge.fromChallengeId) ?? [];
    if (!list.includes(edge.toChallengeId)) {
      list.push(edge.toChallengeId);
    }
    prerequisites.set(edge.fromChallengeId, list);
  }

  const tests: TestDefinition[] = [];
  const links: ChallengeTestLink[] = [];
  const unmappedTestIds: string[] = [];
  const seenTestIds = new Set<string>();
  const seenLinks = new Set<string>();

  for (const record of input.records) {
    if (seenTestIds.has(record.testId)) {
      continue;
    }
    if (record.challengeId === null || !known.has(record.challengeId)) {
      unmappedTestIds.push(record.testId);
      continue;
    }
    seenTestIds.add(record.testId);

    const linked: string[] = [record.challengeId];
    for (const prerequisite of prerequisites.get(record.challengeId) ?? []) {
      if (known.has(prerequisite) && !linked.includes(prerequisite)) {
        linked.push(prerequisite);
      }
    }
    for (const extra of record.challengeIds ?? []) {
      if (known.has(extra) && !linked.includes(extra)) {
        linked.push(extra);
      }
    }

    const kind: TestKind = linked.length > 1 ? "combination" : "unit";
    tests.push({
      testId: record.testId,
      source: record.source,
      visibility: record.visibility,
      filePath: record.testFile ?? record.privateTestFile ?? null,
      name: record.description,
      kind,
      challengeRequirement: linked.length > 1 ? "combination" : "single",
      evidence: record.evidence ?? [],
    });

    linked.forEach((challengeId, index) => {
      const key = `${challengeId}\u0000${record.testId}`;
      if (seenLinks.has(key)) {
        return;
      }
      seenLinks.add(key);
      links.push({
        challengeId,
        testId: record.testId,
        relation: index === 0 ? "direct" : "contributing",
        necessity: "required",
      });
    });
  }

  return { tests, links, unmappedTestIds };
}

/** One row of the challenge × test coverage matrix. */
export interface CoverageMatrixRow {
  challengeId: string;
  title: string;
  directTestIds: string[];
  contributingTestIds: string[];
  regressionTestIds: string[];
}

export interface CoverageMatrix {
  uniqueTestCount: number;
  combinationTestCount: number;
  directLinkCount: number;
  contributingLinkCount: number;
  rows: CoverageMatrixRow[];
  /** Challenges without a direct required test; a valid plan has none. */
  challengesWithoutDirectTests: string[];
}

/**
 * Builds the coverage matrix used by the report. Every test appears once in the
 * unique total, even when several challenges share it.
 */
export function buildCoverageMatrix(input: {
  challenges: Array<{ challengeId: string; title: string }>;
  tests: TestDefinition[];
  links: ChallengeTestLink[];
}): CoverageMatrix {
  const rows: CoverageMatrixRow[] = input.challenges.map((challenge) => {
    const links = input.links.filter(
      (link) => link.challengeId === challenge.challengeId,
    );
    const pick = (relation: ChallengeTestLink["relation"]): string[] =>
      links
        .filter((link) => link.relation === relation)
        .map((link) => link.testId)
        .sort();
    return {
      challengeId: challenge.challengeId,
      title: challenge.title,
      directTestIds: pick("direct"),
      contributingTestIds: pick("contributing"),
      regressionTestIds: pick("regression"),
    };
  });

  return {
    uniqueTestCount: new Set(input.tests.map((test) => test.testId)).size,
    combinationTestCount: input.tests.filter(
      (test) => test.challengeRequirement === "combination",
    ).length,
    directLinkCount: input.links.filter((link) => link.relation === "direct")
      .length,
    contributingLinkCount: input.links.filter(
      (link) => link.relation === "contributing",
    ).length,
    rows,
    challengesWithoutDirectTests: rows
      .filter((row) => row.directTestIds.length === 0)
      .map((row) => row.challengeId),
  };
}

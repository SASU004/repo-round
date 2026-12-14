import { DIFFICULTY_THRESHOLDS } from "./effort.js";
import {
  ChallengeDefinition,
  ChallengeDependency,
  DifficultyLevel,
  DifficultyProfile,
  PlanError,
} from "./types.js";

/** Structural facts a plan exposes to the difficulty classifier. */
export interface DifficultyInput {
  challenges: ChallengeDefinition[];
  dependencies: ChallengeDependency[];
  /** Combination tests the plan expects to generate (two or more challenges). */
  combinationTestCount: number;
  thresholds?: { easyMax: number; mediumMax: number };
}

const SEVERITY: Record<DifficultyLevel, number> = {
  easy: 0,
  medium: 1,
  hard: 2,
};

/** Weights from the documented classification model. They sum to 100. */
const WEIGHTS = {
  dependencyDensity: 25,
  fan: 15,
  components: 15,
  combinations: 20,
  crossFile: 15,
  editSize: 10,
} as const;

function median(values: number[]): number {
  if (values.length === 0) {
    return 0;
  }
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return sorted[middle];
  }
  return (sorted[middle - 1] + sorted[middle]) / 2;
}

/**
 * Longest path in required edges, measured in edges. The graph is validated as
 * acyclic before this runs, so a simple memoised DFS is sufficient.
 */
function longestChainLength(
  nodes: string[],
  edges: ChallengeDependency[],
): number {
  const outgoing = new Map<string, string[]>();
  for (const edge of edges) {
    if (!edge.required) {
      continue;
    }
    const list = outgoing.get(edge.fromChallengeId) ?? [];
    list.push(edge.toChallengeId);
    outgoing.set(edge.fromChallengeId, list);
  }
  const memo = new Map<string, number>();
  const visiting = new Set<string>();

  const depth = (node: string): number => {
    const cached = memo.get(node);
    if (cached !== undefined) {
      return cached;
    }
    if (visiting.has(node)) {
      return 0;
    }
    visiting.add(node);
    let best = 0;
    for (const next of outgoing.get(node) ?? []) {
      best = Math.max(best, 1 + depth(next));
    }
    visiting.delete(node);
    memo.set(node, best);
    return best;
  };

  let longest = 0;
  for (const node of nodes) {
    longest = Math.max(longest, depth(node));
  }
  return longest;
}

/**
 * Classifies a plan as easy, medium or hard.
 *
 * The structural rule decides the band first, then the weighted score is used
 * as a second opinion. The final level is the harder of the two so a plan can
 * never be labelled easier than its structure implies.
 */
export function classifyDifficulty(input: DifficultyInput): DifficultyProfile {
  const thresholds = input.thresholds ?? {
    easyMax: DIFFICULTY_THRESHOLDS.easyMax,
    mediumMax: DIFFICULTY_THRESHOLDS.mediumMax,
  };
  const challenges = input.challenges;
  const challengeIds = challenges.map((challenge) => challenge.challengeId);
  const componentCount = challenges.reduce(
    (total, challenge) => total + challenge.components.length,
    0,
  );
  const filePaths = new Set(
    challenges.flatMap((challenge) =>
      challenge.components.map((component) => component.filePath),
    ),
  );
  const requiredDependencies = input.dependencies.filter(
    (edge) => edge.required,
  );

  const fanIn = new Map<string, number>();
  const fanOut = new Map<string, number>();
  for (const edge of requiredDependencies) {
    fanOut.set(edge.fromChallengeId, (fanOut.get(edge.fromChallengeId) ?? 0) + 1);
    fanIn.set(edge.toChallengeId, (fanIn.get(edge.toChallengeId) ?? 0) + 1);
  }
  const maxFanIn = Math.max(0, ...fanIn.values());
  const maxFanOut = Math.max(0, ...fanOut.values());
  const maxChainDepth = longestChainLength(challengeIds, input.dependencies);

  const componentCounts = challenges.map(
    (challenge) => challenge.components.length,
  );
  const averageComponentsPerChallenge =
    challenges.length === 0 ? 0 : componentCount / challenges.length;
  const maxComponentsPerChallenge = Math.max(0, ...componentCounts);

  const crossFileComponents = challenges.reduce((total, challenge) => {
    const [first, ...rest] = challenge.components;
    if (!first) {
      return total;
    }
    return total + rest.filter((component) => component.filePath !== first.filePath).length;
  }, 0);
  const crossFileRatio =
    componentCount === 0 ? 0 : crossFileComponents / componentCount;

  const editSizes = challenges.flatMap((challenge) =>
    challenge.components.map((component) =>
      Math.max(1, component.editBudget.maxChangedStatements),
    ),
  );
  const medianEditSize = median(editSizes);

  const combinationTestCount = Math.max(0, input.combinationTestCount);
  const combinationTestRatio =
    combinationTestCount + challenges.length === 0
      ? 0
      : combinationTestCount / (combinationTestCount + challenges.length);

  // Structural classification: the shape decides the minimum band.
  const hasDependencies = requiredDependencies.length > 0;
  const hasCombinationTests = combinationTestCount > 0;
  const multiComponent = maxComponentsPerChallenge >= 2;
  const crossFileChallenge = challenges.some(
    (challenge) =>
      new Set(challenge.components.map((component) => component.filePath))
        .size > 1,
  );
  const multiHop = maxChainDepth >= 2;
  const multiEdge = maxFanIn >= 2 || maxFanOut >= 2;

  let structuralLevel: DifficultyLevel;
  if (!hasDependencies && !hasCombinationTests && !multiComponent) {
    structuralLevel = "easy";
  } else if (multiHop || multiEdge || crossFileChallenge) {
    structuralLevel = "hard";
  } else {
    structuralLevel = "medium";
  }

  // Weighted score, normalised per feature to 0..1 and then to its weight.
  const density =
    challenges.length === 0
      ? 0
      : requiredDependencies.length / challenges.length;
  const dependencyDensityScore =
    Math.min(1, density / 2) * WEIGHTS.dependencyDensity;
  const fanScore =
    Math.min(1, (maxFanIn + maxFanOut) / 4) * WEIGHTS.fan;
  const componentScore =
    Math.min(1, Math.max(0, averageComponentsPerChallenge - 1) / 2) *
    WEIGHTS.components;
  const combinationScore =
    Math.min(1, combinationTestRatio / 0.5) * WEIGHTS.combinations;
  const crossFileScore = Math.min(1, crossFileRatio) * WEIGHTS.crossFile;
  const editSizeScore =
    Math.min(1, Math.max(0, medianEditSize - 1) / 8) * WEIGHTS.editSize;

  const score = Math.round(
    dependencyDensityScore +
      fanScore +
      componentScore +
      combinationScore +
      crossFileScore +
      editSizeScore,
  );

  const scoreLevel: DifficultyLevel =
    score > thresholds.mediumMax
      ? "hard"
      : score > thresholds.easyMax
        ? "medium"
        : "easy";
  const level =
    SEVERITY[scoreLevel] > SEVERITY[structuralLevel]
      ? scoreLevel
      : structuralLevel;

  const rationale: string[] = [
    `${challenges.length} challenge(s) across ${filePaths.size} file(s).`,
    `${input.dependencies.length} dependency edge(s), ${requiredDependencies.length} required.`,
    `Longest required chain is ${maxChainDepth} edge(s); fan-in ${maxFanIn}, fan-out ${maxFanOut}.`,
    `${combinationTestCount} combination test(s) expected.`,
    `Structural band ${structuralLevel}; weighted score ${score}.`,
  ];
  if (crossFileRatio > 0) {
    rationale.push(
      `${Math.round(crossFileRatio * 100)}% of components live outside their challenge's first file.`,
    );
  }

  return {
    level,
    score,
    challengeCount: challenges.length,
    componentCount,
    fileCount: filePaths.size,
    dependencyEdgeCount: input.dependencies.length,
    requiredDependencyCount: requiredDependencies.length,
    maxFanIn,
    maxFanOut,
    maxChainDepth,
    averageComponentsPerChallenge:
      Math.round(averageComponentsPerChallenge * 100) / 100,
    combinationTestRatio: Math.round(combinationTestRatio * 1000) / 1000,
    crossFileRatio: Math.round(crossFileRatio * 1000) / 1000,
    medianEditSize,
    thresholds,
    rationale,
  };
}

/** Returns the harder of two difficulty levels. */
export function harder(a: DifficultyLevel, b: DifficultyLevel): DifficultyLevel {
  return SEVERITY[a] >= SEVERITY[b] ? a : b;
}

/**
 * Rejects a plan whose measured difficulty is weaker than the requested one.
 * A stronger-than-requested plan is allowed but reported as a warning; a
 * weaker one is never silently accepted or relabelled.
 */
export function assertDifficultyReachable(
  profile: DifficultyProfile,
  requested: DifficultyLevel,
): string[] {
  if (SEVERITY[profile.level] < SEVERITY[requested]) {
    throw new PlanError(
      "difficulty-unreachable",
      `The repository cannot support a ${requested} assessment: the best available plan classifies as ${profile.level} (score ${profile.score}). Choose a lower difficulty or a different repository.`,
      { requested, measured: profile.level, score: profile.score },
    );
  }
  if (SEVERITY[profile.level] > SEVERITY[requested]) {
    return [
      `The generated plan measures as ${profile.level} rather than the requested ${requested}; it was not relabelled.`,
    ];
  }
  return [];
}

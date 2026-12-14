import {
  DifficultyLevel,
  PlanCostConfig,
  PlanEffortConfig,
  PlanError,
} from "./types.js";

/**
 * Baseline effort estimates per challenge, in minutes. The value covers the
 * first component of a challenge; additional components are charged
 * separately through `PlanCostConfig.minutesPerComponent`.
 */
export const DEFAULT_PLAN_EFFORT: PlanEffortConfig = {
  easy: 10,
  medium: 20,
  hard: 30,
};

/**
 * Cost coefficients that turn a plan's shape into minutes. All values are
 * configurable so the formula can be recalibrated without code changes.
 */
export const DEFAULT_PLAN_COST: PlanCostConfig = {
  minutesPerComponent: 2,
  minutesPerDependency: 3,
  minutesPerCombinationTest: 5,
  minutesPerDebugCycle: 4,
  minutesPerAssistantTurn: 2,
  assistantTurns: 0,
  minimumMinutes: 10,
  maximumMinutes: 240,
  interactionFactor: 1,
};

/** How the challenges of a plan are allowed to relate to each other. */
export type DependencyShape = "none" | "pairwise" | "multi";

/**
 * Per-difficulty structural rules. These are the constraints that make an
 * "easy" plan easy and force a "hard" plan to carry real dependency depth
 * instead of a larger edit volume.
 */
export interface DifficultyRules {
  level: DifficultyLevel;
  /** Default number of challenges when the caller does not request one. */
  defaultChallengeCount: number;
  /** Hard ceiling on challenges regardless of the derived budget. */
  maxChallengeCount: number;
  minComponentsPerChallenge: number;
  maxComponentsPerChallenge: number;
  maxFilesPerChallenge: number;
  /** Upper bound on changed statements inside one localized component. */
  maxChangedStatementsPerComponent: number;
  dependencyShape: DependencyShape;
  /** Required dependency edges the plan must contain. */
  minDependencyEdges: number;
  /** Combination tests (linked to two or more challenges) the plan must contain. */
  minCombinationTests: number;
  /** Expected edit/diagnose/test cycles used by the interaction term. */
  expectedDebugCycles: number;
  /** Inclusive lower bound of the difficulty score band. */
  minScore: number;
  /** Inclusive upper bound of the difficulty score band. */
  maxScore: number;
}

/** Difficulty bands shared by classification and by every rule table. */
export const DIFFICULTY_THRESHOLDS = {
  easyMax: 34,
  mediumMax: 64,
} as const;

export const DIFFICULTY_RULES: Record<DifficultyLevel, DifficultyRules> = {
  easy: {
    level: "easy",
    defaultChallengeCount: 3,
    maxChallengeCount: 6,
    minComponentsPerChallenge: 1,
    maxComponentsPerChallenge: 1,
    maxFilesPerChallenge: 1,
    maxChangedStatementsPerComponent: 5,
    dependencyShape: "none",
    minDependencyEdges: 0,
    minCombinationTests: 0,
    expectedDebugCycles: 2,
    minScore: 0,
    maxScore: DIFFICULTY_THRESHOLDS.easyMax,
  },
  medium: {
    level: "medium",
    defaultChallengeCount: 2,
    maxChallengeCount: 6,
    minComponentsPerChallenge: 1,
    maxComponentsPerChallenge: 2,
    maxFilesPerChallenge: 2,
    maxChangedStatementsPerComponent: 6,
    dependencyShape: "pairwise",
    minDependencyEdges: 1,
    minCombinationTests: 1,
    expectedDebugCycles: 3,
    minScore: DIFFICULTY_THRESHOLDS.easyMax + 1,
    maxScore: DIFFICULTY_THRESHOLDS.mediumMax,
  },
  hard: {
    level: "hard",
    defaultChallengeCount: 3,
    maxChallengeCount: 6,
    minComponentsPerChallenge: 1,
    maxComponentsPerChallenge: 3,
    maxFilesPerChallenge: 3,
    maxChangedStatementsPerComponent: 7,
    dependencyShape: "multi",
    minDependencyEdges: 1,
    minCombinationTests: 1,
    expectedDebugCycles: 5,
    minScore: DIFFICULTY_THRESHOLDS.mediumMax + 1,
    maxScore: 100,
  },
};

/** Resolves the effort table, applying caller overrides. */
export function resolvePlanEffort(
  overrides: Partial<PlanEffortConfig> | undefined,
): PlanEffortConfig {
  const resolved = { ...DEFAULT_PLAN_EFFORT };
  if (!overrides) {
    return resolved;
  }
  for (const level of ["easy", "medium", "hard"] as DifficultyLevel[]) {
    const value = overrides[level];
    if (typeof value === "number" && Number.isFinite(value) && value > 0) {
      resolved[level] = Math.round(value);
    }
  }
  return resolved;
}

/** Resolves the cost table, applying caller overrides. */
export function resolvePlanCost(
  overrides: Partial<PlanCostConfig> | undefined,
): PlanCostConfig {
  const resolved: PlanCostConfig = { ...DEFAULT_PLAN_COST };
  if (!overrides) {
    return resolved;
  }
  const numericKeys: Array<keyof PlanCostConfig> = [
    "minutesPerComponent",
    "minutesPerDependency",
    "minutesPerCombinationTest",
    "minutesPerDebugCycle",
    "minutesPerAssistantTurn",
    "assistantTurns",
    "minimumMinutes",
    "maximumMinutes",
    "interactionFactor",
  ];
  for (const key of numericKeys) {
    const value = overrides[key];
    if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
      resolved[key] = value;
    }
  }
  if (resolved.maximumMinutes < resolved.minimumMinutes) {
    resolved.maximumMinutes = resolved.minimumMinutes;
  }
  return resolved;
}

/** Returns the structural rules for a difficulty band. */
export function rulesFor(difficulty: DifficultyLevel): DifficultyRules {
  return DIFFICULTY_RULES[difficulty];
}

/** Type guard for a difficulty value coming from the CLI or config. */
export function isDifficultyLevel(value: unknown): value is DifficultyLevel {
  return value === "easy" || value === "medium" || value === "hard";
}

/** Normalises a difficulty value, throwing when it is not recognised. */
export function parseDifficultyLevel(value: string): DifficultyLevel {
  const normalised = value.trim().toLowerCase();
  if (!isDifficultyLevel(normalised)) {
    throw new PlanError(
      "invalid-difficulty",
      `Unknown difficulty "${value}". Expected one of: easy, medium, hard.`,
    );
  }
  return normalised;
}

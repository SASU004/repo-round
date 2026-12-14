import {
  resolvePlanCost,
  resolvePlanEffort,
  rulesFor,
} from "./effort.js";
import {
  AssessmentBudget,
  DifficultyLevel,
  PlanCostConfig,
  PlanError,
  PlanEffortConfig,
} from "./types.js";

/** Everything the budget formula needs to know about a plan's shape. */
export interface BudgetInput {
  difficulty: DifficultyLevel;
  challengeCount: number;
  componentCount: number;
  requiredDependencyCount: number;
  combinationTestCount: number;
  overrideMinutes?: number | null;
  effort?: Partial<PlanEffortConfig>;
  cost?: Partial<PlanCostConfig>;
}

function roundToFive(value: number): number {
  return Math.round(value / 5) * 5;
}

/**
 * Derives the assessment budget from difficulty, plan shape and interaction
 * complexity. `--duration` is an explicit override and always wins.
 *
 * baseline     = effort[difficulty] per challenge (covers its first component)
 * edits        = minutesPerComponent per component beyond the first
 * dependencies = minutesPerDependency per required edge
 * combinations = minutesPerCombinationTest per combination test
 * interaction  = debug cycles and assistant turns, scaled by interactionFactor
 */
export function deriveBudget(input: BudgetInput): AssessmentBudget {
  const rules = rulesFor(input.difficulty);
  const effort = resolvePlanEffort(input.effort);
  const cost = resolvePlanCost(input.cost);

  const challengeCount = Math.max(0, input.challengeCount);
  const componentCount = Math.max(challengeCount, input.componentCount);
  const requiredDependencyCount = Math.max(0, input.requiredDependencyCount);
  const combinationTestCount = Math.max(0, input.combinationTestCount);

  const baseline = effort[input.difficulty] * challengeCount;
  const edits = cost.minutesPerComponent * (componentCount - challengeCount);
  const dependencies = cost.minutesPerDependency * requiredDependencyCount;
  const combinations =
    cost.minutesPerCombinationTest * combinationTestCount;
  const expectedDebugCycles = rules.expectedDebugCycles;
  const interaction = Math.round(
    cost.interactionFactor *
      (cost.minutesPerDebugCycle * expectedDebugCycles +
        cost.minutesPerAssistantTurn * cost.assistantTurns),
  );

  const raw = baseline + edits + dependencies + combinations + interaction;
  const clamped = Math.min(
    cost.maximumMinutes,
    Math.max(cost.minimumMinutes, raw),
  );
  const derivedMinutes = roundToFive(clamped);

  let cappedBy: AssessmentBudget["cappedBy"] = "none";
  if (raw > cost.maximumMinutes) {
    cappedBy = "maximum";
  } else if (raw < cost.minimumMinutes) {
    cappedBy = "minimum";
  }

  const overrideMinutes =
    typeof input.overrideMinutes === "number" && input.overrideMinutes > 0
      ? Math.round(input.overrideMinutes)
      : null;
  if (overrideMinutes !== null) {
    cappedBy = "override";
  }
  const appliedMinutes = overrideMinutes ?? derivedMinutes;

  const orientation = Math.round(appliedMinutes * 0.1);
  const implementation = Math.round(appliedMinutes * 0.7);
  const verification = Math.max(0, appliedMinutes - orientation - implementation);

  return {
    difficulty: input.difficulty,
    derivedMinutes,
    overrideMinutes,
    appliedMinutes,
    breakdown: {
      baseline,
      edits,
      dependencies,
      combinations,
      interaction,
    },
    phases: { orientation, implementation, verification },
    expectedDebugCycles,
    cappedBy,
  };
}

/** Minutes available to the plan: the override when present, else the ceiling. */
export function availableMinutes(input: BudgetInput): number {
  const cost = resolvePlanCost(input.cost);
  return typeof input.overrideMinutes === "number" && input.overrideMinutes > 0
    ? Math.round(input.overrideMinutes)
    : cost.maximumMinutes;
}

/**
 * Largest challenge count that still fits the available minutes, assuming the
 * leanest structure the band allows. Used to explain a rejection.
 */
export function maxAffordableChallengeCount(input: BudgetInput): number {
  const rules = rulesFor(input.difficulty);
  const available = availableMinutes(input);
  for (let count = rules.maxChallengeCount; count >= 1; count -= 1) {
    const budget = deriveBudget({
      ...input,
      challengeCount: count,
      componentCount: count,
      requiredDependencyCount: Math.min(
        rules.minDependencyEdges,
        Math.max(0, count - 1),
      ),
      combinationTestCount: Math.min(
        rules.minCombinationTests,
        Math.max(0, count - 1),
      ),
    });
    if (budget.appliedMinutes <= available) {
      return count;
    }
  }
  return 0;
}

/**
 * Validates an explicitly requested challenge count against the band ceiling
 * and the available budget. Over-budget requests are rejected; the difficulty
 * is never reduced to make them fit.
 */
export function validateChallengeCount(
  input: BudgetInput & { requestedCount: number | null },
): AssessmentBudget {
  const rules = rulesFor(input.difficulty);
  if (input.requestedCount !== null) {
    if (!Number.isInteger(input.requestedCount) || input.requestedCount < 1) {
      throw new PlanError(
        "invalid-challenge-count",
        `Challenge count must be a positive integer, received ${input.requestedCount}.`,
      );
    }
    if (input.requestedCount > rules.maxChallengeCount) {
      throw new PlanError(
        "invalid-challenge-count",
        `A ${input.difficulty} assessment supports at most ${rules.maxChallengeCount} challenges, but ${input.requestedCount} were requested.`,
        { requested: input.requestedCount, maximum: rules.maxChallengeCount },
      );
    }
  }

  const budget = deriveBudget(input);
  const available = availableMinutes(input);

  if (budget.derivedMinutes > available) {
    const feasible = maxAffordableChallengeCount(input);
    throw new PlanError(
      "budget-exceeded",
      `The requested plan needs about ${budget.derivedMinutes} minutes but only ${available} are available at ${input.difficulty} difficulty. At most ${feasible} challenge(s) fit; reduce the challenge count, lower the difficulty, or raise the duration.`,
      {
        difficulty: input.difficulty,
        derivedMinutes: budget.derivedMinutes,
        availableMinutes: available,
        maxAffordableChallenges: feasible,
        requestedChallengeCount: input.requestedCount,
      },
    );
  }

  return budget;
}

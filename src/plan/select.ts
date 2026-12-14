import { createHash } from "node:crypto";

import { FunctionInfo, RepositoryAnalysis } from "../analysis/index.js";
import { challengeIdFor } from "../generation/manifest.js";
import { Candidate, selectChallenges } from "../selection/index.js";
import { validateChallengeCount } from "./budget.js";
import { assertAcyclic, dependentChallengeCount, inferDependencies } from "./dependencies.js";
import { assertDifficultyReachable, classifyDifficulty } from "./difficulty.js";
import { isDifficultyLevel, resolvePlanCost, resolvePlanEffort, rulesFor } from "./effort.js";
import {
  AssessmentPlan,
  ChallengeComponent,
  ChallengeDefinition,
  ComponentChangeKind,
  DifficultyLevel,
  PlanConfig,
  PlanError,
  ScoringPolicy,
} from "./types.js";

/** Fixed scoring policy: unique tests only, shared tests attributed once. */
export const PLAN_SCORING: ScoringPolicy = {
  method: "unique-test-weighting",
  weightPerTest: 1,
  combinationPolicy: "all-required",
  attribution: "shared",
  challengeCompletionRule: "direct-tests-pass",
};

/** A localized transform target derived from a plan component. */
export interface PlanTransformTarget {
  challengeId: string;
  componentId: string;
  filePath: string;
  qualifiedName: string;
  startLine: number;
  endLine: number;
  mode: "localized";
  maxChangedStatements: number;
}

function normalizeName(value: string): string {
  const trimmed = value.trim();
  const dot = trimmed.lastIndexOf(".");
  return (dot >= 0 ? trimmed.slice(dot + 1) : trimmed).toLowerCase();
}

function functionKey(fn: FunctionInfo): string {
  return `${fn.filePath}\u0000${fn.qualifiedName}`;
}

function challengeIdForPlan(fn: FunctionInfo): string {
  return challengeIdFor(fn);
}

function planIdFor(difficulty: DifficultyLevel, challengeIds: string[]): string {
  const digest = createHash("sha256")
    .update(`${difficulty}\u0000${challengeIds.slice().sort().join("\u0000")}`)
    .digest("hex");
  return `plan-${digest.slice(0, 12)}`;
}

/** True when one function calls the other, ignoring direction. */
function linked(left: Candidate, right: Candidate): boolean {
  const leftCalls = new Set(left.function.calls.map(normalizeName));
  const rightCalls = new Set(right.function.calls.map(normalizeName));
  const leftName = normalizeName(left.function.name);
  const rightName = normalizeName(right.function.name);
  return leftCalls.has(rightName) || rightCalls.has(leftName);
}

/**
 * Builds every linked pair of candidates once, as an adjacency map keyed by
 * `functionKey`.
 */
function adjacency(pool: Candidate[]): Map<string, Set<string>> {
  const index = new Map<string, Candidate>();
  for (const candidate of pool) {
    index.set(functionKey(candidate.function), candidate);
  }
  const map = new Map<string, Set<string>>();
  for (const candidate of pool) {
    map.set(functionKey(candidate.function), new Set());
  }
  for (let i = 0; i < pool.length; i += 1) {
    for (let j = i + 1; j < pool.length; j += 1) {
      const left = pool[i];
      const right = pool[j];
      if (!linked(left, right)) {
        continue;
      }
      const leftKey = functionKey(left.function);
      const rightKey = functionKey(right.function);
      map.get(leftKey)?.add(rightKey);
      map.get(rightKey)?.add(leftKey);
    }
  }
  return map;
}

function orderIndex(pool: Candidate[]): Map<string, number> {
  const order = new Map<string, number>();
  pool.forEach((candidate, index) => {
    order.set(functionKey(candidate.function), index);
  });
  return order;
}

function changeKindFor(fn: FunctionInfo): ComponentChangeKind {
  return fn.bodyStatementCount >= 3 ? "extend-branch" : "replace-body";
}

/**
 * Builds one challenge from one or more related functions. The first candidate
 * is the primary function: it keeps the historical challenge identifier so
 * existing plans, manifests and reports stay compatible. Extra components add
 * related functions to the same challenge without inventing a new identity.
 */
function toDefinition(
  group: Candidate[],
  difficulty: DifficultyLevel,
  maxChangedStatements: number,
): ChallengeDefinition {
  const primary = group[0];
  const fn = primary.function;
  const challengeId = challengeIdForPlan(fn);
  const components: ChallengeComponent[] = group.map((candidate, index) => {
    const componentFn = candidate.function;
    return {
      componentId: `${challengeId}-c${index + 1}`,
      challengeId,
      filePath: componentFn.filePath,
      qualifiedName: componentFn.qualifiedName,
      parentClass: componentFn.parentClass ?? null,
      location: {
        startLine: componentFn.startLine,
        endLine: componentFn.endLine,
      },
      changeKind: changeKindFor(componentFn),
      editBudget: {
        maxChangedStatements,
        maxDeletedStatements: maxChangedStatements,
      },
      region: null,
    };
  });
  const files = new Set(group.map((candidate) => candidate.function.filePath));
  const behaviour = group
    .map((candidate) => candidate.function.docstring?.split("\n")[0]?.trim())
    .filter((line): line is string => Boolean(line));
  return {
    challengeId,
    title: fn.qualifiedName,
    kind: "localized-modification",
    difficulty,
    components,
    contract: {
      signatureText: fn.signature,
      behaviour,
      invariants: [
        "Keep the existing signatures, decorators and docstrings.",
        "Edit only the marked regions of the listed function bodies.",
      ],
    },
    editBudget: { maxChangedStatements, maxFiles: Math.max(1, files.size) },
    difficultyContribution: Math.min(100, Math.round(primary.score / 2)),
  };
}

function buildDefinitions(
  groups: Candidate[][],
  difficulty: DifficultyLevel,
  maxChangedStatements: number,
): ChallengeDefinition[] {
  return groups.map((group) =>
    toDefinition(group, difficulty, maxChangedStatements),
  );
}

/**
 * Attaches related functions from the same ranked pool to selected challenges.
 * Easy plans never group because their rules allow a single component. Medium
 * and hard plans prefer functions that call, or are called by, an existing
 * member of the group, honouring the per-challenge component and file limits.
 */
function groupRelated(
  selected: Candidate[],
  pool: Candidate[],
  maxComponents: number,
  maxFiles: number,
): Candidate[][] {
  const groups = selected.map((candidate) => [candidate]);
  if (maxComponents <= 1) {
    return groups;
  }
  const used = new Set(selected.map((candidate) => functionKey(candidate.function)));
  const graph = adjacency(pool);

  const relatedToGroup = (group: Candidate[], candidate: Candidate): boolean => {
    const key = functionKey(candidate.function);
    return group.some((member) => {
      const memberKey = functionKey(member.function);
      return (
        graph.get(key)?.has(memberKey) === true ||
        graph.get(memberKey)?.has(key) === true
      );
    });
  };

  for (const candidate of pool) {
    const key = functionKey(candidate.function);
    if (used.has(key)) {
      continue;
    }
    const candidateGroup = groups
      .filter((group) => {
        if (group.length >= maxComponents) {
          return false;
        }
        const files = new Set(group.map((member) => member.function.filePath));
        if (
          !files.has(candidate.function.filePath) &&
          files.size >= maxFiles
        ) {
          return false;
        }
        return relatedToGroup(group, candidate);
      })
      .sort((left, right) => left.length - right.length)[0];
    if (!candidateGroup) {
      continue;
    }
    candidateGroup.push(candidate);
    used.add(key);
  }

  return groups;
}

function selectEasy(
  pool: Candidate[],
  count: number,
): Candidate[] {
  const chosen: Candidate[] = [];
  for (const candidate of pool) {
    if (chosen.length >= count) {
      break;
    }
    const independent = chosen.every((other) => !linked(candidate, other));
    if (independent) {
      chosen.push(candidate);
    }
  }
  if (chosen.length < count) {
    throw new PlanError(
      "difficulty-unreachable",
      `Only ${chosen.length} independent challenge(s) are available but ${count} were requested. Easy plans never add dependencies; reduce the count or choose another difficulty.`,
      { available: chosen.length, requested: count },
    );
  }
  return chosen;
}

function selectMedium(pool: Candidate[], count: number): Candidate[] {
  const graph = adjacency(pool);
  const order = orderIndex(pool);
  const used = new Set<string>();
  const chosen: Candidate[] = [];

  for (const candidate of pool) {
    if (chosen.length >= count) {
      break;
    }
    const key = functionKey(candidate.function);
    if (used.has(key)) {
      continue;
    }
    const partners = [...(graph.get(key) ?? [])]
      .filter((partner) => !used.has(partner))
      .sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0));
    const partnerKey = partners[0];
    if (!partnerKey) {
      continue;
    }
    const partner = pool.find(
      (item) => functionKey(item.function) === partnerKey,
    );
    if (!partner) {
      continue;
    }
    used.add(key);
    used.add(partnerKey);
    chosen.push(candidate, partner);
  }

  if (chosen.length < count) {
    throw new PlanError(
      "difficulty-unreachable",
      `Only ${Math.floor(chosen.length / 2)} independent pair(s) of related functions were found but ${count / 2} were requested. A medium plan needs pairwise interactions; reduce the count or choose easy.`,
      { availablePairs: Math.floor(chosen.length / 2), requestedPairs: count / 2 },
    );
  }
  return chosen;
}

function selectHard(pool: Candidate[], count: number): Candidate[] {
  const graph = adjacency(pool);
  const order = orderIndex(pool);

  // Preferred shape: a hub with two or more related challenges.
  const ranked = [...pool].sort((a, b) => {
    const aDegree = graph.get(functionKey(a.function))?.size ?? 0;
    const bDegree = graph.get(functionKey(b.function))?.size ?? 0;
    if (bDegree !== aDegree) {
      return bDegree - aDegree;
    }
    return (order.get(functionKey(a.function)) ?? 0) -
      (order.get(functionKey(b.function)) ?? 0);
  });

  for (const hub of ranked) {
    const hubKey = functionKey(hub.function);
    const neighbours = [...(graph.get(hubKey) ?? [])].sort(
      (a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0),
    );
    if (neighbours.length < 2) {
      continue;
    }
    const group = [hub];
    for (const neighbourKey of neighbours) {
      if (group.length >= count) {
        break;
      }
      const neighbour = pool.find(
        (item) => functionKey(item.function) === neighbourKey,
      );
      if (neighbour) {
        group.push(neighbour);
      }
    }
    if (group.length >= count) {
      return group.slice(0, count);
    }
  }

  // Fallback shape: a chain of related challenges.
  const best = longestChain(pool, graph, order);
  if (best.length >= count) {
    return best.slice(0, count);
  }

  throw new PlanError(
    "difficulty-unreachable",
    `A hard plan needs at least ${count} connected challenges across multiple components, but the longest dependency chain in this repository is ${best.length}. Reduce the difficulty or choose another repository.`,
    { requested: count, longestChain: best.length },
  );
}

function longestChain(
  pool: Candidate[],
  graph: Map<string, Set<string>>,
  order: Map<string, number>,
): Candidate[] {
  const byKey = new Map<string, Candidate>();
  for (const candidate of pool) {
    byKey.set(functionKey(candidate.function), candidate);
  }
  let best: Candidate[] = [];

  const walk = (key: string, path: string[], seen: Set<string>): void => {
    const neighbours = [...(graph.get(key) ?? [])]
      .filter((neighbour) => !seen.has(neighbour))
      .sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0));
    if (path.length > best.length) {
      best = path
        .map((item) => byKey.get(item))
        .filter((item): item is Candidate => item !== undefined);
    }
    for (const neighbour of neighbours) {
      seen.add(neighbour);
      walk(neighbour, [...path, neighbour], seen);
      seen.delete(neighbour);
    }
  };

  for (const candidate of pool) {
    const key = functionKey(candidate.function);
    walk(key, [key], new Set([key]));
  }
  return best;
}

/**
 * Builds a difficulty-aware, interconnected assessment plan.
 *
 * Selection is seeded growth over the existing M3 candidate pool: easy keeps
 * seeds independent, medium pairs related challenges, and hard builds a
 * connected multi-challenge structure. The plan is rejected rather than
 * downgraded when the requested difficulty or budget cannot be met.
 */
export function buildAssessmentPlan(
  analysis: RepositoryAnalysis,
  config: PlanConfig,
): AssessmentPlan {
  if (!isDifficultyLevel(config.difficulty)) {
    throw new PlanError(
      "invalid-difficulty",
      `Unknown difficulty "${String(config.difficulty)}". Expected one of: easy, medium, hard.`,
    );
  }
  const difficulty = config.difficulty;
  const rules = rulesFor(difficulty);
  const effort = resolvePlanEffort(config.effort);
  const cost = resolvePlanCost(config.cost);

  const requested =
    config.challengeCount === undefined ? null : config.challengeCount;
  if (requested !== null && (!Number.isInteger(requested) || requested < 1)) {
    throw new PlanError(
      "invalid-challenge-count",
      `Challenge count must be a positive integer, received ${requested}.`,
    );
  }

  const count = requested ?? rules.defaultChallengeCount;
  if (difficulty === "medium" && count % 2 !== 0) {
    throw new PlanError(
      "invalid-challenge-count",
      `A medium assessment uses pairwise interactions, so the challenge count must be even; received ${count}.`,
      { requested: count },
    );
  }
  if (difficulty === "hard" && count < 3) {
    throw new PlanError(
      "invalid-challenge-count",
      `A hard assessment needs at least 3 interacting challenges; received ${count}.`,
      { requested: count },
    );
  }

  const selection = selectChallenges(analysis, { count: rules.maxChallengeCount });
  const pool = selection.rankedCandidates;
  if (pool.length === 0) {
    throw new PlanError(
      "no-challenges",
      "No eligible candidates were found, so no assessment plan can be built.",
    );
  }

  const selected =
    difficulty === "easy"
      ? selectEasy(pool, count)
      : difficulty === "medium"
        ? selectMedium(pool, count)
        : selectHard(pool, count);

  const groups = groupRelated(
    selected,
    pool,
    rules.maxComponentsPerChallenge,
    rules.maxFilesPerChallenge,
  );

  const definitions = buildDefinitions(
    groups,
    difficulty,
    rules.maxChangedStatementsPerComponent,
  );

  const nodes = groups.map((group, index) => ({
    challengeId: definitions[index].challengeId,
    functions: group.map((candidate) => candidate.function),
  }));
  const dependencies = inferDependencies(nodes, {
    imports: analysis.imports,
    testFiles: analysis.testFiles,
    testFunctions: analysis.functions.filter((fn) =>
      analysis.testFiles.includes(fn.filePath),
    ),
  });
  assertAcyclic(
    definitions.map((definition) => definition.challengeId),
    dependencies,
  );

  const combinationTestCount = dependentChallengeCount(definitions, dependencies);
  const profile = classifyDifficulty({
    challenges: definitions,
    dependencies,
    combinationTestCount,
  });
  const warnings = assertDifficultyReachable(profile, difficulty);

  const componentCount = definitions.reduce(
    (total, definition) => total + definition.components.length,
    0,
  );
  const requiredDependencyCount = dependencies.filter(
    (edge) => edge.required,
  ).length;

  const budget = validateChallengeCount({
    difficulty,
    challengeCount: definitions.length,
    componentCount,
    requiredDependencyCount,
    combinationTestCount,
    overrideMinutes: config.durationMinutes ?? null,
    effort,
    cost,
    requestedCount: requested,
  });

  const challengeIds = definitions.map((definition) => definition.challengeId);
  return {
    schemaVersion: 2,
    planId: planIdFor(difficulty, challengeIds),
    assessmentId: config.assessmentId ?? null,
    generatedAt: config.generatedAt ?? new Date().toISOString(),
    difficulty,
    difficultyProfile: profile,
    budget,
    challenges: definitions,
    dependencies,
    tests: [],
    links: [],
    scoring: { ...PLAN_SCORING },
    warnings,
  };
}

/** Converts plan components into localized transform targets. */
export function planTransformTargets(plan: AssessmentPlan): PlanTransformTarget[] {
  const targets: PlanTransformTarget[] = [];
  for (const challenge of plan.challenges) {
    for (const component of challenge.components) {
      targets.push({
        challengeId: challenge.challengeId,
        componentId: component.componentId,
        filePath: component.filePath,
        qualifiedName: component.qualifiedName,
        startLine: component.location.startLine,
        endLine: component.location.endLine,
        mode: "localized",
        maxChangedStatements: component.editBudget.maxChangedStatements,
      });
    }
  }
  return targets;
}

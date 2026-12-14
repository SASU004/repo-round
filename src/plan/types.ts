/**
 * Difficulty-Aware Interconnected Assessment Engine — plan contracts.
 *
 * The plan is the source of truth for difficulty, dependencies and
 * challenge-to-test relationships. It is produced by `buildAssessmentPlan`
 * and consumed by assessment generation, test preparation and evaluation.
 */

export type DifficultyLevel = "easy" | "medium" | "hard";

export type ComponentChangeKind =
  | "replace-body"
  | "add-guard"
  | "extend-branch"
  | "thread-parameter"
  | "introduce-abstraction";

export interface SourceLocation {
  startLine: number;
  endLine: number;
}

/**
 * One localized edit inside one existing file. A component never covers a
 * whole module and never overlaps another component of the same plan.
 */
export interface ChallengeComponent {
  componentId: string;
  challengeId: string;
  /** Repository-relative path with forward slashes. */
  filePath: string;
  qualifiedName: string;
  parentClass: string | null;
  location: SourceLocation;
  changeKind: ComponentChangeKind;
  editBudget: {
    maxChangedStatements: number;
    maxDeletedStatements: number;
  };
  /**
   * Body region that the localized transform replaces, when the plan can
   * determine it. `null` lets the transformer choose a deterministic region
   * inside the declared edit budget.
   */
  region: SourceLocation | null;
}

export interface ChallengeContract {
  /** Signature text exactly as analysed, for candidate-facing instructions. */
  signatureText: string;
  behaviour: string[];
  invariants: string[];
}

export interface ChallengeDefinition {
  challengeId: string;
  title: string;
  kind: "localized-modification";
  difficulty: DifficultyLevel;
  components: ChallengeComponent[];
  contract: ChallengeContract;
  editBudget: {
    maxChangedStatements: number;
    maxFiles: number;
  };
  /** 0-100 contribution to the plan difficulty score. */
  difficultyContribution: number;
}

export type DependencyKind =
  | "sequential-prerequisite"
  | "shared-contract"
  | "data-flow"
  | "cross-module"
  | "import-relationship"
  | "test-co-occurrence";

export interface ChallengeDependency {
  dependencyId: string;
  /** The dependent challenge. */
  fromChallengeId: string;
  /** The prerequisite challenge. */
  toChallengeId: string;
  kind: DependencyKind;
  required: boolean;
  rationale: string;
  evidence: string[];
  verification: "static" | "unverified";
}

export type TestKind = "unit" | "integration" | "combination" | "regression";

export interface TestDefinition {
  testId: string;
  source: "existing" | "generated";
  visibility: "candidate-visible" | "private";
  filePath: string | null;
  name: string;
  kind: TestKind;
  challengeRequirement: "single" | "combination";
  evidence: string[];
}

export type TestRelation = "direct" | "contributing" | "regression";

export interface ChallengeTestLink {
  challengeId: string;
  testId: string;
  relation: TestRelation;
  necessity: "required" | "supporting";
}

export interface DifficultyProfile {
  level: DifficultyLevel;
  /** 0-100 weighted score used only for reporting and band checks. */
  score: number;
  challengeCount: number;
  componentCount: number;
  fileCount: number;
  dependencyEdgeCount: number;
  requiredDependencyCount: number;
  maxFanIn: number;
  maxFanOut: number;
  maxChainDepth: number;
  averageComponentsPerChallenge: number;
  combinationTestRatio: number;
  crossFileRatio: number;
  medianEditSize: number;
  thresholds: { easyMax: number; mediumMax: number };
  rationale: string[];
}

export interface AssessmentBudget {
  difficulty: DifficultyLevel;
  derivedMinutes: number;
  overrideMinutes: number | null;
  appliedMinutes: number;
  breakdown: {
    baseline: number;
    edits: number;
    dependencies: number;
    combinations: number;
    interaction: number;
  };
  phases: {
    orientation: number;
    implementation: number;
    verification: number;
  };
  expectedDebugCycles: number;
  cappedBy: "none" | "minimum" | "maximum" | "override";
}

export interface ScoringPolicy {
  method: "unique-test-weighting";
  weightPerTest: 1;
  combinationPolicy: "all-required";
  attribution: "shared";
  challengeCompletionRule: "direct-tests-pass";
}

export interface AssessmentPlan {
  schemaVersion: 2;
  planId: string;
  assessmentId: string | null;
  generatedAt: string;
  difficulty: DifficultyLevel;
  difficultyProfile: DifficultyProfile;
  budget: AssessmentBudget;
  challenges: ChallengeDefinition[];
  dependencies: ChallengeDependency[];
  tests: TestDefinition[];
  links: ChallengeTestLink[];
  scoring: ScoringPolicy;
  warnings: string[];
}

export type PlanErrorCode =
  | "invalid-difficulty"
  | "invalid-challenge-count"
  | "budget-exceeded"
  | "difficulty-unreachable"
  | "dependency-cycle"
  | "edit-budget-exceeded"
  | "no-challenges"
  | "invalid-plan";

export class PlanError extends Error {
  constructor(
    readonly code: PlanErrorCode,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = "PlanError";
  }
}

export interface PlanConfig {
  difficulty: DifficultyLevel;
  /** Explicitly requested challenge count. Must fit the available budget. */
  challengeCount?: number;
  /** Explicit duration override in minutes. */
  durationMinutes?: number;
  effort?: Partial<Record<DifficultyLevel, number>>;
  cost?: Partial<PlanCostConfig>;
  assessmentId?: string | null;
  generatedAt?: string;
}

export interface PlanCostConfig {
  minutesPerComponent: number;
  minutesPerDependency: number;
  minutesPerCombinationTest: number;
  minutesPerDebugCycle: number;
  minutesPerAssistantTurn: number;
  assistantTurns: number;
  minimumMinutes: number;
  maximumMinutes: number;
  /** Interaction multiplier applied to the interaction term. */
  interactionFactor: number;
}

export interface PlanEffortConfig {
  easy: number;
  medium: number;
  hard: number;
}

export interface BuildPlanInput {
  analysis: unknown;
  config: PlanConfig;
}

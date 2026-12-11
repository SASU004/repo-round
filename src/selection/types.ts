import { FunctionInfo } from "../analysis/index.js";

export type TestEvidence = "strong" | "weak" | "none";

export type ExclusionCode =
  | "test-function"
  | "dunder-method"
  | "module-entry-point"
  | "abstract-method"
  | "framework-managed"
  | "initialization"
  | "stub"
  | "too-small"
  | "too-large"
  | "too-many-parameters"
  | "high-dependency";

export interface Candidate {
  function: FunctionInfo;
  eligible: boolean;
  score: number;
  rationale: string[];
  exclusionCode: ExclusionCode | null;
  exclusionReason: string | null;
  testEvidence: TestEvidence;
  dependencyComplexity: number;
}

export interface SelectionConfig {
  /** Number of challenges to select. Defaults to 4. */
  count?: number;
  /** Maximum selected candidates from one file. Defaults to 1. */
  maxPerFile?: number;
  /** Minimum executable statements. Defaults to 2. */
  minBodyStatements?: number;
  /** Maximum function line span. Defaults to 80. */
  maxBodySize?: number;
  /** Maximum approximate cyclomatic complexity. Defaults to 20. */
  maxComplexity?: number;
  /** Maximum parameters excluding self/cls. Defaults to 6. */
  maxParameters?: number;
  /** Maximum distinct dependencies and calls. Defaults to 8. */
  maxDependencyComplexity?: number;
}

export interface ResolvedSelectionConfig {
  count: number;
  maxPerFile: number;
  minBodyStatements: number;
  maxBodySize: number;
  maxComplexity: number;
  maxParameters: number;
  maxDependencyComplexity: number;
}

export interface RejectionReasonSummary {
  code: ExclusionCode;
  reason: string;
  count: number;
}

export interface SelectionReport {
  root: string;
  config: ResolvedSelectionConfig;
  totalCandidates: number;
  eligibleCandidates: number;
  rejectedCandidates: number;
  rejectionReasons: RejectionReasonSummary[];
  candidates: Candidate[];
  rankedCandidates: Candidate[];
  selectedCandidates: Candidate[];
  message: string;
}

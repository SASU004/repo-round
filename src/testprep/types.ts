import { FunctionInfo, RepositoryAnalysis } from "../analysis/index.js";
import { ChallengeDescription, TestingMetadata } from "../assignment/types.js";

export type TestSource = "existing" | "generated";
export type TestVisibility = "candidate-visible" | "private";
export type ValidationStatus =
  | "not-run"
  | "passed"
  | "failed"
  | "rejected"
  | "timeout";

export interface TestPreparationOptions {
  /**
   * Reference validation executes project code. It is disabled by default and
   * must be explicitly enabled by the caller.
   */
  validate?: boolean;
  /** Per-test-suite execution timeout. Defaults to 30 seconds. */
  validationTimeoutMs?: number;
  /** Python 3 executable override used for validation. */
  pythonPath?: string;
  /** Write generated tests into the candidate test suite. Defaults to true. */
  generateCandidateVisible?: boolean;
  /** Write generated assessment copies under `private/assessment-tests`. */
  generatePrivate?: boolean;
}

export interface DoctestCase {
  /** Source code from the example, without the doctest prompts. */
  input: string;
  /** Expected printed output, including any traceback text. */
  expectedOutput: string;
  /** Final exception line when the example expects an exception. */
  expectedException: string | null;
  /** Complete parsable doctest text for this example. */
  text: string;
  /** One-based line number within the docstring. */
  docstringLine: number;
}

export interface GeneratedTestArtifact {
  challengeId: string;
  qualifiedName: string;
  filePath: string;
  /** Candidate-workspace-relative path, when visible to the candidate. */
  testFile: string | null;
  /** Session-relative private path. */
  privateTestFile: string | null;
  filename: string;
  content: string;
  cases: DoctestCase[];
}

export interface TestRecord {
  testId: string;
  /** Null only for discovered tests that could not be mapped to a challenge. */
  challengeId: string | null;
  /**
   * Every challenge this test is required for. The first entry is the owning
   * challenge; additional entries make the test a combination test. Defaults to
   * `[challengeId]` when omitted.
   */
  challengeIds?: string[];
  description: string;
  testName: string | null;
  qualifiedName: string | null;
  startLine: number | null;
  input: string | null;
  expectedOutput: string | null;
  expectedException: string | null;
  source: TestSource;
  visibility: TestVisibility;
  evidence: string[];
  /** Candidate-workspace-relative path for generated tests; source path for existing tests. */
  testFile: string | null;
  privateTestFile: string | null;
  validationStatus: ValidationStatus;
  validationMessage: string | null;
}

export interface UnrelatedExistingTest {
  testId: string;
  filePath: string;
  qualifiedName: string;
  reason: string;
}

export interface ValidationRun {
  challengeId: string;
  mode: "reference" | "stub";
  passed: boolean;
  timedOut: boolean;
  exitCode: number | null;
  outputPreview: string;
}

export interface TestGenerationReport {
  schemaVersion: 1;
  assessmentId: string;
  generatedAt: string;
  options: {
    validate: boolean;
    validationTimeoutMs: number;
  };
  totalChallenges: number;
  existingTestsDiscovered: number;
  existingTestsMapped: number;
  unrelatedExistingTests: number;
  generatedTests: number;
  generatedTestFiles: number;
  validatedTests: number;
  rejectedTests: number;
  notValidatedTests: number;
  challengesWithoutSufficientCoverage: string[];
  limitations: string[];
  tests: TestRecord[];
  unrelatedTests: UnrelatedExistingTest[];
  validationRuns: ValidationRun[];
}

export interface GeneratedTestMetadata {
  testId: string;
  challengeId: string;
  description: string;
  testFile: string;
  validationStatus: ValidationStatus;
  evidence: string[];
}

export interface TestGenerationMetadata {
  /** Session-relative path to the structured report. */
  reportPath: string;
  generatedTests: GeneratedTestMetadata[];
  validation: {
    requested: boolean;
    executed: boolean;
    validationTimeoutMs: number;
    validatedTests: number;
    rejectedTests: number;
  };
  limitations: string[];
}

export interface TestSuggestionCase {
  description: string;
  /** Single Python expression evaluated against the target function. */
  input: string;
  /** Concrete literal result expected from the expression. */
  expectedBehaviour: string;
  evidence: string[];
}

export interface TestPreparationInput {
  analysis: RepositoryAnalysis;
  candidateWorkspace: string;
  sessionDirectory: string;
  assessmentId: string;
  generatedAt: string;
  challenges: Array<{
    challengeId: string;
    function: FunctionInfo;
    /** Additional related functions owned by the same challenge. */
    components?: FunctionInfo[];
    /** True when this challenge has required prerequisites. */
    combination?: boolean;
  }>;
  testing: TestingMetadata;
  descriptions: Record<string, ChallengeDescription>;
  /** AI-suggested cases that passed planning validation, keyed by challenge. */
  suggestions?: Record<string, TestSuggestionCase[]>;
  options?: TestPreparationOptions;
}

export interface TestPreparationResult {
  report: TestGenerationReport;
  reportPath: string;
  privateManifestPath: string;
  metadata: TestGenerationMetadata;
  artifacts: GeneratedTestArtifact[];
}

export type TestPreparationErrorCode =
  | "test-generation-failed"
  | "validation-failed";

export class TestPreparationError extends Error {
  constructor(
    readonly code: TestPreparationErrorCode,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = "TestPreparationError";
  }
}

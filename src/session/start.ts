import { existsSync } from "fs";
import { resolve } from "path";
import { analyzeRepository, findRepositoryRoot } from "../analysis/index.js";
import {
  AssessmentGenerationResult,
  GenerationError,
  challengeIdFor,
  generateAssessment,
} from "../generation/index.js";
import {
  AssessmentAiGenerator,
  AssessmentAiSettings,
  planAssessmentAi,
} from "../ai/assessment/index.js";
import { SelectionConfig, selectChallenges } from "../selection/index.js";
import {
  AssessmentPlan,
  DifficultyLevel,
  PlanError,
  buildAssessmentPlan,
} from "../plan/index.js";
import { TestPreparationOptions } from "../testprep/index.js";
import {
  DEFAULT_DURATION_MINUTES,
  createRunningSession,
  defaultSessionDirectory,
  findSessionDirectory,
  readSession,
  tryReadSession,
  validateDurationMinutes,
  writeSessionAtomic,
} from "./storage.js";
import { AssessmentSession, SessionError } from "./types.js";

export interface StartAssessmentAiOptions {
  /** Whether the user requested AI enrichment. */
  enabled: boolean;
  /** Explicit consent to send repository-derived source to a cloud provider. */
  consent: boolean;
  settings?: AssessmentAiSettings;
  generator?: AssessmentAiGenerator;
  configDirectory?: string;
  environment?: NodeJS.ProcessEnv;
  maxContextCharacters?: number;
}

export interface StartAssessmentOptions {
  cwd: string;
  durationMinutes?: number;
  /** Difficulty band. When set, a difficulty-aware plan drives the assessment. */
  difficulty?: DifficultyLevel;
  /** Explicit challenge count for the plan. Requires `difficulty`. */
  challengeCount?: number;
  selection?: SelectionConfig;
  testPreparation?: TestPreparationOptions;
  /** Intended for integration tests; the CLI uses the sibling default. */
  outputDirectory?: string;
  assessmentId?: string;
  generatedAt?: string;
  pythonPath?: string;
  excludePatterns?: string[];
  /** Injected clock for deterministic tests. */
  now?: () => Date;
  /** Optional Assessment Generator enrichment. Disabled by default. */
  ai?: StartAssessmentAiOptions;
}

export interface StartAssessmentResult {
  sessionDirectory: string;
  session: AssessmentSession;
  generation: AssessmentGenerationResult;
}

function existingSessionError(directory: string): SessionError {
  const { session, error } = tryReadSession(directory);
  const detail = session
    ? `assessment ${session.assessmentId} with state "${session.state}"`
    : error
      ? "metadata missing or unreadable"
      : "metadata unavailable";
  return new SessionError(
    "session-exists",
    `An assessment session already exists at ${directory} (${detail}). ` +
      "Repo Round will not overwrite an existing assessment. " +
      "To start a new assessment, move or delete that session directory after saving anything you need, " +
      "then run `repo-round start` again.",
  );
}

function mapPlanError(error: PlanError): SessionError {
  if (
    error.code === "invalid-difficulty" ||
    error.code === "invalid-challenge-count"
  ) {
    return new SessionError("invalid-option", error.message, error);
  }
  return new SessionError("preparation-failed", error.message, error);
}

function mapGenerationError(error: GenerationError): SessionError {
  if (error.code === "output-exists") {
    return new SessionError(
      "session-exists",
      "A session directory already exists. Repo Round will not overwrite it. " +
        "Move or delete the existing directory before starting again.",
      error,
    );
  }
  if (error.code === "no-challenges") {
    return new SessionError(
      "preparation-failed",
      "No suitable Python functions were found for an assessment. " +
        "Add or adjust tests and implementations so at least one safe challenge can be selected.",
      error,
    );
  }
  return new SessionError(
    "preparation-failed",
    `Assessment preparation failed: ${error.message}`,
    error,
  );
}

/**
 * Analyses the current repository, generates an isolated assessment and writes
 * the persistent session metadata before the staged session is published.
 * The timer starts only after all preparation has succeeded.
 */
export function startAssessment(
  options: StartAssessmentOptions,
): StartAssessmentResult {
  const now = options.now ?? (() => new Date());
  if (options.challengeCount !== undefined && !options.difficulty) {
    throw new SessionError(
      "invalid-option",
      "--challenges requires --difficulty so the count can be budgeted against a difficulty band.",
    );
  }
  if (options.durationMinutes !== undefined) {
    // Validate the explicit override up front, before any repository work.
    validateDurationMinutes(options.durationMinutes);
  }
  const cwd = resolve(options.cwd);
  const existing = findSessionDirectory(cwd);
  if (existing) {
    throw existingSessionError(existing);
  }

  const repositoryRoot = findRepositoryRoot(cwd);
  const outputDirectory = resolve(
    options.outputDirectory ?? defaultSessionDirectory(repositoryRoot),
  );
  if (existsSync(outputDirectory)) {
    throw new SessionError(
      "session-exists",
      `An assessment session directory already exists at ${outputDirectory}. ` +
        "Repo Round will not overwrite it. Move or delete it before starting again.",
    );
  }

  const createdAt = now().toISOString();
  const generatedAt = options.generatedAt ?? createdAt;
  const analysis = analyzeRepository(repositoryRoot);
  const selectionReport = selectChallenges(analysis, options.selection);

  let plan: AssessmentPlan | undefined;
  if (options.difficulty) {
    try {
      plan = buildAssessmentPlan(analysis, {
        difficulty: options.difficulty,
        challengeCount: options.challengeCount,
        durationMinutes: options.durationMinutes,
        assessmentId: options.assessmentId ?? null,
        generatedAt,
      });
    } catch (error) {
      if (error instanceof PlanError) {
        throw mapPlanError(error);
      }
      throw error;
    }
  }

  const durationMinutes = validateDurationMinutes(
    plan?.budget.appliedMinutes ??
      options.durationMinutes ??
      DEFAULT_DURATION_MINUTES,
  );

  const rankedById = new Map(
    selectionReport.rankedCandidates.map((candidate) => [
      challengeIdFor(candidate.function),
      candidate,
    ]),
  );
  const challengeInputs = plan
    ? plan.challenges.map((challenge) => {
        const candidate = rankedById.get(challenge.challengeId);
        if (!candidate) {
          throw new SessionError(
            "preparation-failed",
            `Planned challenge ${challenge.challengeId} could not be matched to an eligible function.`,
          );
        }
        return {
          challengeId: challenge.challengeId,
          function: candidate.function,
        };
      })
    : selectionReport.selectedCandidates.map((candidate) => ({
        challengeId: challengeIdFor(candidate.function),
        function: candidate.function,
      }));

  const aiPlan = planAssessmentAi({
    analysis,
    challenges: challengeInputs,
    enabled: options.ai?.enabled ?? false,
    consent: options.ai?.consent ?? false,
    configDirectory: options.ai?.configDirectory,
    environment: options.ai?.environment,
    settings: options.ai?.settings,
    generator: options.ai?.generator,
    maxContextCharacters: options.ai?.maxContextCharacters,
  });

  let generation: AssessmentGenerationResult;
  try {
    generation = generateAssessment(analysis, {
      selectionReport,
      outputDirectory,
      assessmentId: options.assessmentId,
      generatedAt,
      pythonPath: options.pythonPath,
      excludePatterns: options.excludePatterns,
      testPreparation: options.testPreparation,
      assessmentAi: aiPlan,
      ...(plan ? { plan } : {}),
      beforePublish: ({ sessionDirectory, manifest }) => {
        const startedAt = now().toISOString();
        const session = createRunningSession({
          assessmentId: manifest.assessmentId,
          durationMinutes,
          createdAt,
          startedAt,
          challengeCount: manifest.challenges.length,
          repositoryRoot,
          testing: {
            framework: manifest.testing.framework,
            command: manifest.testing.command,
            available: manifest.testing.framework !== "unknown",
            generatedTests: manifest.testGeneration.generatedTests.length,
          },
          ...(plan
            ? {
                difficulty: plan.difficulty,
                budget: {
                  derivedMinutes: plan.budget.derivedMinutes,
                  overrideMinutes: plan.budget.overrideMinutes,
                  appliedMinutes: plan.budget.appliedMinutes,
                  cappedBy: plan.budget.cappedBy,
                },
              }
            : {}),
        });
        writeSessionAtomic(sessionDirectory, session);
      },
    });
  } catch (error) {
    if (error instanceof SessionError) {
      throw error;
    }
    if (error instanceof GenerationError) {
      throw mapGenerationError(error);
    }
    const message = error instanceof Error ? error.message : String(error);
    throw new SessionError(
      "preparation-failed",
      `Assessment preparation failed: ${message}`,
      error,
    );
  }

  const session = readSession(generation.sessionDirectory);
  return {
    sessionDirectory: generation.sessionDirectory,
    session,
    generation,
  };
}

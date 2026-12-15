import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "fs";
import { dirname, isAbsolute, join, relative, resolve } from "path";
import { FunctionInfo, RepositoryAnalysis, isTestFile } from "../analysis/index.js";
import { buildAssignment } from "../assignment/index.js";
import { AssignmentBuildResult } from "../assignment/types.js";
import { Candidate, selectChallenges } from "../selection/index.js";
import {
  buildCoverageMatrix,
  buildTestLinks,
  planTransformTargets,
  validatePlan,
  writePlanArtifacts,
} from "../plan/index.js";
import { prepareAssessmentTests } from "../testprep/index.js";
import { TestPreparationResult } from "../testprep/types.js";
import { TestSuggestionCase } from "../testprep/types.js";
import { buildAssessmentManifest, challengeIdFor } from "./manifest.js";
import { transformPythonSources } from "./pythonTransform.js";
import { storeReferenceSolutions } from "./reference.js";
import {
  AssessmentGenerationResult,
  GenerateAssessmentOptions,
  GenerationError,
  TransformChange,
} from "./types.js";
import { copyRepositoryToWorkspace } from "./workspace.js";

function functionKey(functionInfo: FunctionInfo): string {
  return [
    functionInfo.filePath,
    functionInfo.qualifiedName,
    functionInfo.startLine,
    functionInfo.endLine,
  ].join("\u0000");
}

function isInside(root: string, candidate: string): boolean {
  const path = relative(root, candidate);
  return path === "" || (!path.startsWith("..") && !isAbsolute(path));
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Returns the directory that will hold the assessment session, creating it only
 * when it is genuinely missing.
 *
 * A filesystem root already exists, so it must never be handed to `mkdirSync`:
 * on Windows `mkdirSync("D:\\", { recursive: true })` fails with `EPERM` even
 * though the drive root is present. Repositories that live directly under a
 * drive root (`D:\project`) put their default session directory there
 * (`D:\repo-round-session`), so this is a normal case rather than an edge case.
 */
function prepareStagingParent(outputDirectory: string): string {
  const parent = dirname(outputDirectory);
  const existing = statSync(parent, { throwIfNoEntry: false });
  if (existing) {
    if (!existing.isDirectory()) {
      throw new GenerationError(
        "output-parent-invalid",
        `The assessment session cannot be created because ${parent} is not a directory.`,
      );
    }
    return parent;
  }

  try {
    mkdirSync(parent, { recursive: true });
  } catch (error) {
    throw new GenerationError(
      "output-parent-invalid",
      `The parent directory ${parent} for the assessment session could not be created: ${messageOf(error)}`,
    );
  }
  return parent;
}

/**
 * Stages the assessment inside the output parent so publishing stays a single
 * `renameSync` on one volume. `os.tmpdir()` would be cheaper to write but moves
 * the rename across volumes, which fails with `EXDEV` on Windows.
 */
function createStagingDirectory(stagingParent: string): string {
  try {
    return mkdtempSync(join(stagingParent, ".repo-round-session-"));
  } catch (error) {
    throw new GenerationError(
      "output-parent-unwritable",
      `Repo Round could not create a staging directory in ${stagingParent}: ${messageOf(error)}. ` +
        "Choose an output directory on a writable drive.",
    );
  }
}

function defaultAssessmentId(generatedAt: string): string {
  const timestamp = generatedAt.replace(/[^0-9]/g, "").slice(0, 14);
  return `assessment-${timestamp || "local"}`;
}

function groupTestSuggestions(
  plan: GenerateAssessmentOptions["assessmentAi"],
): Record<string, TestSuggestionCase[]> | undefined {
  if (!plan || plan.testSuggestions.length === 0) {
    return undefined;
  }

  const grouped: Record<string, TestSuggestionCase[]> = {};
  for (const suggestion of plan.testSuggestions) {
    const cases = grouped[suggestion.challengeId] ?? [];
    cases.push({
      description: suggestion.description,
      input: suggestion.input,
      expectedBehaviour: suggestion.expectedBehaviour,
      evidence: suggestion.evidence,
    });
    grouped[suggestion.challengeId] = cases;
  }
  return grouped;
}

/**
 * Generates an isolated assessment session from an existing analysis and
 * selection. The source repository is only read. Candidate files are copied,
 * selected function bodies are replaced with stubs, and original reference
 * material is stored under `private/`.
 */
export function generateAssessment(
  analysis: RepositoryAnalysis,
  options: GenerateAssessmentOptions = {},
): AssessmentGenerationResult {
  const selection =
    options.selectionReport ?? selectChallenges(analysis, options.selection);

  if (resolve(selection.root) !== resolve(analysis.root)) {
    throw new GenerationError(
      "invalid-selection",
      "Selection report does not belong to this repository analysis.",
    );
  }

  const selected = selection.selectedCandidates;
  const plan = options.plan;
  if (plan) {
    validatePlan(plan);
  }
  if (!plan && selected.length === 0) {
    throw new GenerationError(
      "no-challenges",
      `No eligible challenges were selected. ${selection.message}`.trim(),
    );
  }
  if (plan && plan.challenges.length === 0) {
    throw new GenerationError(
      "no-challenges",
      "The assessment plan contains no challenges.",
    );
  }

  const knownFunctions = new Set(analysis.functions.map(functionKey));
  const ratedByKey = new Map<string, Candidate>();
  for (const candidate of [
    ...selection.rankedCandidates,
    ...selection.candidates,
  ]) {
    const key = functionKey(candidate.function);
    if (!ratedByKey.has(key)) {
      ratedByKey.set(key, candidate);
    }
  }

  interface PendingSource {
    challengeId: string;
    functionInfo: FunctionInfo;
    primary: boolean;
    componentIndex: number;
  }

  const sources: PendingSource[] = plan
    ? plan.challenges.flatMap((challenge) =>
        challenge.components.map((component, componentIndex) => {
          if (challenge.components.length === 0) {
            throw new GenerationError(
              "invalid-selection",
              `Plan challenge ${challenge.challengeId} has no components.`,
            );
          }
          const matches = analysis.functions.filter(
            (fn) =>
              fn.filePath === component.filePath &&
              fn.qualifiedName === component.qualifiedName,
          );
          const functionInfo = matches.find(
            (fn) =>
              fn.startLine === component.location.startLine &&
              fn.endLine === component.location.endLine,
          );
          if (!functionInfo) {
            throw new GenerationError(
              "invalid-selection",
              `Plan component ${component.componentId} does not match a function in this repository analysis.`,
            );
          }
          return {
            challengeId: challenge.challengeId,
            functionInfo,
            primary: componentIndex === 0,
            componentIndex,
          };
        }),
      )
    : selected.map((candidate) => ({
        challengeId: challengeIdFor(candidate.function),
        functionInfo: candidate.function,
        primary: true,
        componentIndex: 0,
      }));

  const seenFunctions = new Set<string>();
  const seenNames = new Set<string>();
  const primarySeen = new Set<string>();
  const prepared = sources.map(({ challengeId, functionInfo, primary, componentIndex }) => {
    const key = functionKey(functionInfo);
    const nameKey = `${functionInfo.filePath}\u0000${functionInfo.qualifiedName}`;
    const candidate = ratedByKey.get(key);

    if (!candidate || !candidate.eligible || !knownFunctions.has(key)) {
      throw new GenerationError(
        "invalid-selection",
        `Selected function ${functionInfo.qualifiedName} is not an eligible function from this analysis.`,
      );
    }

    if (isTestFile(functionInfo.filePath)) {
      throw new GenerationError(
        "test-file-target",
        `Cannot create a challenge from test function ${functionInfo.filePath}:${functionInfo.qualifiedName}.`,
      );
    }

    if (seenFunctions.has(key) || seenNames.has(nameKey)) {
      throw new GenerationError(
        "invalid-selection",
        `Selected function ${functionInfo.filePath}:${functionInfo.qualifiedName} appears more than once.`,
      );
    }
    seenFunctions.add(key);
    seenNames.add(nameKey);

    if (primary && primarySeen.has(challengeId)) {
      throw new GenerationError(
        "invalid-selection",
        `Challenge identifier collision for ${functionInfo.qualifiedName}.`,
      );
    }
    if (primary) {
      primarySeen.add(challengeId);
    }

    return { candidate, challengeId, functionInfo, primary, componentIndex };
  });

  const primaryPrepared = prepared.filter((entry) => entry.primary);

  const repositoryRoot = resolve(analysis.root);
  const outputDirectory = resolve(
    options.outputDirectory ??
      join(dirname(repositoryRoot), "repo-round-session"),
  );

  if (isInside(repositoryRoot, outputDirectory)) {
    throw new GenerationError(
      "output-inside-repository",
      "The assessment session must be created outside the original repository.",
    );
  }

  if (existsSync(outputDirectory)) {
    throw new GenerationError(
      "output-exists",
      `Assessment session directory already exists: ${outputDirectory}`,
    );
  }

  const stagingParent = prepareStagingParent(outputDirectory);
  const stagingDirectory = createStagingDirectory(stagingParent);
  let published = false;

  try {
    const candidateWorkspace = join(stagingDirectory, "candidate-workspace");
    const privateDirectory = join(stagingDirectory, "private");
    const referenceRoot = join(privateDirectory, "reference-solutions");
    mkdirSync(candidateWorkspace, { recursive: true });
    mkdirSync(referenceRoot, { recursive: true });

    const copy = copyRepositoryToWorkspace(repositoryRoot, candidateWorkspace, {
      excludePatterns: options.excludePatterns,
    });

    const transforms = transformPythonSources(
      repositoryRoot,
      candidateWorkspace,
      plan
        ? planTransformTargets(plan).map((target) => ({
            challengeId: target.challengeId,
            filePath: target.filePath,
            qualifiedName: target.qualifiedName,
            startLine: target.startLine,
            endLine: target.endLine,
            mode: target.mode,
            maxChangedStatements: target.maxChangedStatements,
          }))
        : prepared.map(({ candidate, challengeId }) => ({
            challengeId,
            filePath: candidate.function.filePath,
            qualifiedName: candidate.function.qualifiedName,
            startLine: candidate.function.startLine,
            endLine: candidate.function.endLine,
          })),
      options.pythonPath,
    );

    const changeKey = (challengeId: string, qualifiedName: string): string =>
      `${challengeId}\u0000${qualifiedName}`;
    const changes = new Map<string, TransformChange>();
    for (const file of transforms.files) {
      for (const change of file.changes) {
        const key = changeKey(change.challengeId, change.qualifiedName);
        if (changes.has(key)) {
          throw new GenerationError(
            "transform-failed",
            `Source transformer returned duplicate changes for ${change.qualifiedName}.`,
          );
        }
        changes.set(key, change);
      }
    }

    const primaryChanges = new Map<string, TransformChange>();
    for (const { candidate, challengeId } of primaryPrepared) {
      const change = changes.get(
        changeKey(challengeId, candidate.function.qualifiedName),
      );
      if (!change) {
        throw new GenerationError(
          "transform-failed",
          `Source transformer did not report a change for ${candidate.function.qualifiedName}.`,
        );
      }
      primaryChanges.set(challengeId, change);
    }

    const generatedAt = options.generatedAt?.trim() || new Date().toISOString();
    const assessmentId =
      options.assessmentId?.trim() || defaultAssessmentId(generatedAt);

    const manifestInputs = primaryPrepared.map(({ candidate, challengeId }) => {
      const change = primaryChanges.get(challengeId)!;
      return {
        challengeId,
        candidate,
        change,
      };
    });

    let assignment: AssignmentBuildResult;
    try {
      assignment = buildAssignment({
        analysis,
        candidateWorkspace,
        sessionDirectory: stagingDirectory,
        selectionConfig: selection.config,
        challenges: primaryPrepared.map(({ candidate, challengeId }) => ({
          challengeId,
          candidate,
          candidateLocation: {
            startLine: primaryChanges.get(challengeId)!.candidateStartLine,
            endLine: primaryChanges.get(challengeId)!.candidateEndLine,
          },
        })),
        ai: options.assessmentAi?.generatedChallenges,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new GenerationError(
        "assignment-failed",
        `Could not generate the assignment README: ${message}`,
        error,
      );
    }

    const references = storeReferenceSolutions(
      repositoryRoot,
      referenceRoot,
      stagingDirectory,
      assessmentId,
      generatedAt,
      primaryPrepared.map(({ candidate, challengeId }) => {
        const change = primaryChanges.get(challengeId)!;
        const planned = plan?.challenges.find(
          (item) => item.challengeId === challengeId,
        );
        const referenceCode = planned
          ? planned.components
              .map(
                (component) =>
                  changes.get(changeKey(challengeId, component.qualifiedName))
                    ?.referenceCode ?? "",
              )
              .filter((code) => code.length > 0)
              .join("\n") || change.referenceCode
          : change.referenceCode;
        return {
          challengeId,
          filePath: candidate.function.filePath,
          qualifiedName: candidate.function.qualifiedName,
          sourceLocation: {
            startLine: candidate.function.startLine,
            endLine: candidate.function.endLine,
          },
          candidateLocation: {
            startLine: change.candidateStartLine,
            endLine: change.candidateEndLine,
          },
          referenceCode,
        };
      }),
    );

    let testPreparation: TestPreparationResult;
    try {
      testPreparation = prepareAssessmentTests({
        analysis,
        candidateWorkspace,
        sessionDirectory: stagingDirectory,
        assessmentId,
        generatedAt,
        challenges: primaryPrepared.map(({ candidate, challengeId }) => ({
          challengeId,
          function: candidate.function,
          components: prepared
            .filter((entry) => entry.challengeId === challengeId)
            .map((entry) => entry.functionInfo),
          combination:
            plan?.dependencies.some(
              (edge) =>
                edge.required && edge.fromChallengeId === challengeId,
            ) ?? false,
        })),
        testing: assignment.testing,
        descriptions: assignment.descriptions,
        suggestions: groupTestSuggestions(options.assessmentAi),
        options: options.testPreparation,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new GenerationError(
        "test-preparation-failed",
        `Could not prepare assessment tests: ${message}`,
        error,
      );
    }

    let publishedPlan = plan;
    let planArtifacts: AssessmentGenerationResult["planArtifacts"];
    if (plan) {
      const linked = buildTestLinks({
        records: testPreparation.report.tests,
        dependencies: plan.dependencies,
        challengeIds: plan.challenges.map(
          (challenge) => challenge.challengeId,
        ),
      });
      const coverage = buildCoverageMatrix({
        challenges: plan.challenges.map((challenge) => ({
          challengeId: challenge.challengeId,
          title: challenge.title,
        })),
        tests: linked.tests,
        links: linked.links,
      });
      publishedPlan = {
        ...plan,
        assessmentId,
        generatedAt,
        tests: linked.tests,
        links: linked.links,
        warnings: [
          ...plan.warnings,
          ...coverage.challengesWithoutDirectTests.map(
            (challengeId) =>
              `Challenge ${challengeId} has no direct required test in this repository.`,
          ),
          ...(linked.unmappedTestIds.length > 0
            ? [
                `${linked.unmappedTestIds.length} test(s) could not be attributed to a challenge and are not linked.`,
              ]
            : []),
          ...(coverage.combinationTestCount === 0 && plan.dependencies.some((edge) => edge.required)
            ? [
                "No combination test links two challenges, so interaction coverage rests on transitive calls only.",
              ]
            : []),
        ],
      };
      validatePlan(publishedPlan);
      planArtifacts = writePlanArtifacts(privateDirectory, publishedPlan);
    }

    const manifest = buildAssessmentManifest(
      analysis,
      assessmentId,
      generatedAt,
      manifestInputs,
      {
        info: assignment.info,
        testing: assignment.testing,
        configuration: assignment.configuration,
        descriptions: assignment.descriptions,
        testGeneration: testPreparation.metadata,
        assessmentAi: options.assessmentAi?.summary,
        ...(publishedPlan ? { plan: publishedPlan } : {}),
      },
    );

    const manifestPath = join(stagingDirectory, "assessment-manifest.json");
    writeFileSync(
      manifestPath,
      `${JSON.stringify(manifest, null, 2)}\n`,
      "utf8",
    );

    options.beforePublish?.({
      sessionDirectory: stagingDirectory,
      candidateWorkspace,
      privateDirectory,
      assessmentId,
      manifest,
    });

    renameSync(stagingDirectory, outputDirectory);
    published = true;

    const finalPath = (stagingPath: string): string =>
      join(outputDirectory, relative(stagingDirectory, stagingPath));

    return {
      sessionDirectory: outputDirectory,
      candidateWorkspace: join(outputDirectory, "candidate-workspace"),
      privateDirectory: join(outputDirectory, "private"),
      manifestPath: join(outputDirectory, "assessment-manifest.json"),
      referenceManifestPath: finalPath(references.manifestPath),
      assignmentPath: join(
        outputDirectory,
        "candidate-workspace",
        "README.md",
      ),
      testGenerationReportPath: finalPath(testPreparation.reportPath),
      ...(publishedPlan ? { plan: publishedPlan } : {}),
      ...(planArtifacts ? { planArtifacts } : {}),
      manifest,
      referenceManifest: references.manifest,
      testGeneration: testPreparation.metadata,
      challenges: primaryPrepared.map(({ candidate, challengeId }, index) => ({
        challengeId,
        candidate,
        manifest: manifest.challenges[index],
        referenceFilePath: finalPath(references.filesByChallenge[challengeId]),
        referenceSnippetPath: finalPath(
          references.snippetsByChallenge[challengeId],
        ),
      })),
      copiedFiles: copy.copiedFiles,
      excludedFiles: copy.excludedFiles,
      warnings: copy.warnings,
    };
  } catch (error) {
    if (!published) {
      rmSync(stagingDirectory, { recursive: true, force: true });
    }
    throw error;
  }
}

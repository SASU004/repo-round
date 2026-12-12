import { existsSync, readFileSync, statSync } from "fs";
import { basename, isAbsolute, join, relative, resolve } from "path";
import {
  FunctionInfo,
  RepositoryAnalysis,
  isTestFile,
} from "../../analysis/index.js";
import {
  AssessmentAiChallengeContext,
  AssessmentAiParameter,
  AssessmentAiRelatedTest,
  AssessmentAiRequest,
} from "./types.js";

/** Hard cap for the repository context sent to the assessment model. */
export const MAX_ASSESSMENT_CONTEXT_CHARACTERS = 24_000;

const DEFAULT_SURROUNDING_LINES = 10;
const MAX_SURROUNDING_CHARACTERS = 4_000;

const SECRET_PATTERNS: Array<[RegExp, string]> = [
  [/\bsk-[A-Za-z0-9_-]{8,}\b/g, "[redacted-key]"],
  [/\bgh[pousr]_[A-Za-z0-9]{10,}\b/g, "[redacted-key]"],
  [/\bAKIA[0-9A-Z]{12,}\b/g, "[redacted-key]"],
  [/\bxox[abposr]-[A-Za-z0-9-]{10,}\b/g, "[redacted-key]"],
  [/\bAIza[0-9A-Za-z_-]{20,}\b/g, "[redacted-key]"],
  [
    /((?:api[_-]?key|secret|token|password|passwd|pwd)\s*[:=]\s*)(["']?)[^\s"',;]{6,}\2/gi,
    "$1[redacted]",
  ],
  [
    /((?:authorization|bearer)\s*[:=]\s*)(["']?)[^\s"',;]{6,}\2/gi,
    "$1[redacted]",
  ],
  [
    /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
    "[redacted-private-key]",
  ],
];

/**
 * Removes credential-shaped values from text that may be sent to a provider.
 * This is defence in depth: sensitive files are never read in the first place.
 */
export function redactSensitiveText(value: string): string {
  let result = value;
  for (const [pattern, replacement] of SECRET_PATTERNS) {
    result = result.replace(pattern, replacement);
  }
  return result;
}

export function containsSensitiveData(value: string): boolean {
  return redactSensitiveText(value) !== value;
}

function isInside(root: string, candidate: string): boolean {
  const path = relative(root, candidate);
  return path !== "" && !path.startsWith("..") && !isAbsolute(path);
}

function safeReadSource(
  analysis: RepositoryAnalysis,
  filePath: string,
): string | null {
  const root = resolve(analysis.root);
  const absolute = resolve(join(root, ...filePath.split("/")));
  if (!isInside(root, absolute) || !existsSync(absolute)) {
    return null;
  }

  try {
    if (!statSync(absolute).isFile()) {
      return null;
    }
    return readFileSync(absolute, "utf8");
  } catch {
    return null;
  }
}

function surroundingCode(
  analysis: RepositoryAnalysis,
  functionInfo: FunctionInfo,
  lineRadius: number,
): string | null {
  const source = safeReadSource(analysis, functionInfo.filePath);
  if (!source) {
    return null;
  }

  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const start = Math.max(1, functionInfo.startLine - lineRadius);
  const end = Math.min(lines.length, functionInfo.endLine + lineRadius);
  const excerpt = lines.slice(start - 1, end).join("\n").trim();
  if (!excerpt) {
    return null;
  }

  const redacted = redactSensitiveText(excerpt);
  return redacted.length > MAX_SURROUNDING_CHARACTERS
    ? `${redacted.slice(0, MAX_SURROUNDING_CHARACTERS)}\n# ... truncated ...`
    : redacted;
}

function importsFor(
  analysis: RepositoryAnalysis,
  filePath: string,
): string[] {
  return analysis.imports
    .filter((entry) => entry.filePath === filePath)
    .map((entry) =>
      entry.alias && entry.alias !== entry.name
        ? `${entry.source} (${entry.name} as ${entry.alias})`
        : `${entry.source} (${entry.name})`,
    )
    .slice(0, 40);
}

function testNameTokens(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token && token !== "test");
}

function relatedTests(
  analysis: RepositoryAnalysis,
  functionInfo: FunctionInfo,
): AssessmentAiRelatedTest[] {
  const tokens = testNameTokens(functionInfo.name);
  const target = functionInfo.name.toLowerCase();

  return analysis.functions
    .filter(
      (candidate) =>
        candidate.filePath !== functionInfo.filePath &&
        candidate.name !== functionInfo.name &&
        (isTestFile(candidate.filePath) ||
          analysis.testFiles.includes(candidate.filePath)),
    )
    .filter((candidate) => {
      const lowerName = candidate.name.toLowerCase();
      return (
        lowerName.includes(target) ||
        candidate.calls.some((call) => call.toLowerCase() === target) ||
        candidate.dependencies.some(
          (dependency) => dependency.toLowerCase() === target,
        ) ||
        tokens.every((token) => lowerName.includes(token))
      );
    })
    .slice(0, 5)
    .map((candidate) => ({
      qualifiedName: candidate.qualifiedName,
      filePath: candidate.filePath,
      docstring: candidate.docstring
        ? redactSensitiveText(candidate.docstring).slice(0, 400)
        : null,
    }));
}

function parametersFor(functionInfo: FunctionInfo): AssessmentAiParameter[] {
  return functionInfo.parameters.map((parameter) => ({
    name: parameter.name,
    annotation: parameter.annotation,
    default: parameter.default,
    kind: parameter.kind,
  }));
}

function classDocstringFor(
  analysis: RepositoryAnalysis,
  functionInfo: FunctionInfo,
): string | null {
  if (!functionInfo.parentClass) {
    return null;
  }
  const klass = analysis.classes.find(
    (candidate) =>
      candidate.filePath === functionInfo.filePath &&
      candidate.name === functionInfo.parentClass,
  );
  return klass?.docstring
    ? redactSensitiveText(klass.docstring).slice(0, 600)
    : null;
}

export interface AssessmentAiContextInput {
  analysis: RepositoryAnalysis;
  challenges: Array<{ challengeId: string; function: FunctionInfo }>;
  /** Total character budget for the serialised context metadata. */
  maxCharacters?: number;
  /** Lines of surrounding source included around each target. */
  surroundingCodeLines?: number;
}

export function buildAssessmentAiContext(
  input: AssessmentAiContextInput,
): AssessmentAiRequest {
  const maxCharacters = Math.max(
    1000,
    input.maxCharacters ?? MAX_ASSESSMENT_CONTEXT_CHARACTERS,
  );
  const lineRadius = Math.max(
    0,
    input.surroundingCodeLines ?? DEFAULT_SURROUNDING_LINES,
  );
  const repositoryName = basename(resolve(input.analysis.root)) || "repository";

  const challenges: AssessmentAiChallengeContext[] = input.challenges.map(
    ({ challengeId, function: functionInfo }) => ({
      challengeId,
      qualifiedName: functionInfo.qualifiedName,
      functionName: functionInfo.name,
      filePath: functionInfo.filePath.replace(/\\/g, "/"),
      signature: redactSensitiveText(functionInfo.signature),
      docstring: functionInfo.docstring
        ? redactSensitiveText(functionInfo.docstring).slice(0, 1500)
        : null,
      parentClass: functionInfo.parentClass,
      classDocstring: classDocstringFor(input.analysis, functionInfo),
      decorators: functionInfo.decorators
        .slice(0, 10)
        .map((decorator) => redactSensitiveText(decorator)),
      parameters: parametersFor(functionInfo),
      returnAnnotation: functionInfo.returnAnnotation,
      calls: functionInfo.calls.slice(0, 20),
      dependencies: functionInfo.dependencies.slice(0, 20),
      imports: importsFor(input.analysis, functionInfo.filePath),
      relatedTests: relatedTests(input.analysis, functionInfo),
      surroundingCode: surroundingCode(input.analysis, functionInfo, lineRadius),
    }),
  );

  const request: AssessmentAiRequest = {
    schemaVersion: 1,
    repositoryName,
    challenges,
  };

  return trimToBudget(request, maxCharacters);
}

function serializedLength(request: AssessmentAiRequest): number {
  return JSON.stringify(request).length;
}

/**
 * Trims optional, lowest-value context first so the request always fits the
 * configured bound. Required identity/signature fields are never dropped.
 */
function trimToBudget(
  request: AssessmentAiRequest,
  maxCharacters: number,
): AssessmentAiRequest {
  let trimmed: AssessmentAiRequest = {
    ...request,
    challenges: request.challenges.map((challenge) => ({ ...challenge })),
  };

  while (serializedLength(trimmed) > maxCharacters) {
    let changed = false;

    for (const challenge of trimmed.challenges) {
      if (challenge.surroundingCode) {
        const half = Math.floor(challenge.surroundingCode.length / 2);
        challenge.surroundingCode =
          half > 200
            ? `${challenge.surroundingCode.slice(0, half)}\n# ... truncated ...`
            : null;
        changed = true;
        break;
      }
    }
    if (changed) {
      continue;
    }

    for (const challenge of trimmed.challenges) {
      if (challenge.relatedTests.length > 0) {
        challenge.relatedTests = challenge.relatedTests.slice(0, -1);
        changed = true;
        break;
      }
      if (challenge.imports.length > 0) {
        challenge.imports = [];
        changed = true;
        break;
      }
      if (challenge.docstring && challenge.docstring.length > 400) {
        challenge.docstring = `${challenge.docstring.slice(0, 400)}…`;
        changed = true;
        break;
      }
      if (challenge.classDocstring && challenge.classDocstring.length > 300) {
        challenge.classDocstring = `${challenge.classDocstring.slice(0, 300)}…`;
        changed = true;
        break;
      }
    }
    if (changed) {
      continue;
    }

    // Last resort: drop whole challenges that do not fit.
    if (trimmed.challenges.length > 1) {
      trimmed = {
        ...trimmed,
        challenges: trimmed.challenges.slice(0, -1),
      };
      continue;
    }
    break;
  }

  return trimmed;
}

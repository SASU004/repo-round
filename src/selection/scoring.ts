import { FunctionInfo } from "../analysis/index.js";
import { dependencyComplexity, meaningfulParameters } from "./metrics.js";
import { TestEvidence } from "./types.js";

export interface ScoreResult {
  score: number;
  rationale: string[];
}

function complexityPoints(complexity: number): number {
  if (complexity <= 1) return 5;
  if (complexity <= 3) return 15;
  if (complexity <= 8) return 25;
  if (complexity <= 15) return 15;
  return 5;
}

function sizePoints(bodySize: number): number {
  if (bodySize >= 5 && bodySize <= 30) return 15;
  if (bodySize >= 3 && bodySize < 5) return 10;
  if (bodySize > 30 && bodySize <= 50) return 10;
  if (bodySize > 50 && bodySize <= 80) return 5;
  return 2;
}

function dependencyPoints(complexity: number): number {
  if (complexity === 0) return 15;
  if (complexity <= 2) return 13;
  if (complexity <= 5) return 10;
  if (complexity <= 8) return 5;
  return 0;
}

function evidencePoints(evidence: TestEvidence): number {
  if (evidence === "strong") return 20;
  if (evidence === "weak") return 10;
  return 0;
}

/**
 * Transparent 100-point score:
 * - complexity fit: 25
 * - contract clarity (return annotation, parameter annotations, docstring): 25
 * - existing test evidence: 20
 * - implementation size fit: 15
 * - dependency simplicity: 15
 */
export function scoreFunction(fn: FunctionInfo, evidence: TestEvidence): ScoreResult {
  const rationale: string[] = [];
  let score = 0;

  const complexityScore = complexityPoints(fn.complexity);
  score += complexityScore;
  rationale.push(
    `Complexity ${fn.complexity} (${complexityScore}/25): favours functions in the 4-8 decision-point range.`,
  );

  let contractScore = 0;
  const contractNotes: string[] = [];
  if (fn.returnAnnotation) {
    contractScore += 10;
    contractNotes.push("return annotation (+10)");
  }
  const parameters = meaningfulParameters(fn);
  if (parameters.length === 0) {
    contractScore += 4;
    contractNotes.push("no parameters (+4)");
  } else {
    const annotated = parameters.filter((parameter) => parameter.annotation).length;
    if (annotated === parameters.length) {
      contractScore += 8;
      contractNotes.push("all parameters annotated (+8)");
    } else if (annotated > 0) {
      contractScore += 4;
      contractNotes.push("some parameters annotated (+4)");
    }
  }
  if (fn.docstring && fn.docstring.trim()) {
    contractScore += 7;
    contractNotes.push("docstring (+7)");
  }
  score += contractScore;
  rationale.push(
    `Contract ${contractScore}/25: ${contractNotes.length ? contractNotes.join(", ") : "no annotations or docstring"}.`,
  );

  const evidenceScore = evidencePoints(evidence);
  score += evidenceScore;
  rationale.push(
    `Test evidence ${evidenceScore}/20: ${evidence === "none" ? "no references found in test files" : `${evidence} evidence in existing tests`}.`,
  );

  const bodyScore = sizePoints(fn.bodySize);
  score += bodyScore;
  rationale.push(
    `Size ${fn.bodySize} lines (${bodyScore}/15): favours implementations of roughly 5-30 lines.`,
  );

  const dependencies = dependencyComplexity(fn);
  const dependencyScore = dependencyPoints(dependencies);
  score += dependencyScore;
  rationale.push(
    `Dependencies ${dependencies} (${dependencyScore}/15): favours functions with few external dependencies.`,
  );

  return { score: Math.min(100, score), rationale };
}

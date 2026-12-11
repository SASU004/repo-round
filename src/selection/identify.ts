import { RepositoryAnalysis } from "../analysis/index.js";
import { FILTER_RULES } from "./filter.js";
import { dependencyComplexity } from "./metrics.js";
import { scoreFunction } from "./scoring.js";
import {
  classifyTestEvidence,
  collectTestEvidence,
} from "./testEvidence.js";
import {
  Candidate,
  ResolvedSelectionConfig,
} from "./types.js";

export function identifyCandidates(
  analysis: RepositoryAnalysis,
  config: ResolvedSelectionConfig,
): Candidate[] {
  const evidence = collectTestEvidence(analysis);
  const context = {
    config,
    testFiles: new Set(analysis.testFiles),
  };

  return analysis.functions.map((fn) => {
    const stats = evidence.get(fn.name) ?? { files: 0, occurrences: 0 };
    const testEvidence = classifyTestEvidence(stats);
    const scored = scoreFunction(fn, testEvidence);
    const rule = FILTER_RULES.find((candidateRule) =>
      candidateRule.applies(fn, context),
    );

    return {
      function: fn,
      eligible: !rule,
      score: scored.score,
      rationale: [
        ...scored.rationale,
        `Test references: ${stats.files} file(s), ${stats.occurrences} occurrence(s).`,
      ],
      exclusionCode: rule?.code ?? null,
      exclusionReason: rule ? rule.reason(fn, context) : null,
      testEvidence,
      dependencyComplexity: dependencyComplexity(fn),
    };
  });
}

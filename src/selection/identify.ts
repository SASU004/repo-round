import { RepositoryAnalysis } from "../analysis";
import { FILTER_RULES } from "./filter";
import { dependencyComplexity } from "./metrics";
import { scoreFunction } from "./scoring";
import {
  classifyTestEvidence,
  collectTestEvidence,
} from "./testEvidence";
import {
  Candidate,
  ResolvedSelectionConfig,
} from "./types";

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

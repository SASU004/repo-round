import { assertAcyclic } from "./dependencies.js";
import { AssessmentPlan, PlanError } from "./types.js";

interface LineRange {
  filePath: string;
  startLine: number;
  endLine: number;
  componentId: string;
}

function overlaps(left: LineRange, right: LineRange): boolean {
  return (
    left.filePath === right.filePath &&
    left.startLine <= right.endLine &&
    right.startLine <= left.endLine
  );
}

/**
 * Validates every structural invariant the plan promises. Generation refuses to
 * publish a plan that fails any of them, so a broken plan can never reach the
 * candidate workspace.
 *
 * `requireDirectTests` is off by default because test preparation legitimately
 * reports challenges without sufficient coverage rather than failing; callers
 * that must not publish an untested edit can turn it on.
 */
export function validatePlan(
  plan: AssessmentPlan,
  options: { requireDirectTests?: boolean } = {},
): void {
  if (plan.schemaVersion !== 2) {
    throw new PlanError(
      "invalid-plan",
      `Unsupported plan schema version ${String(plan.schemaVersion)}.`,
    );
  }
  if (plan.challenges.length === 0) {
    throw new PlanError("invalid-plan", "A plan must contain at least one challenge.");
  }

  const challengeIds = new Set<string>();
  const ranges: LineRange[] = [];

  for (const challenge of plan.challenges) {
    if (challengeIds.has(challenge.challengeId)) {
      throw new PlanError(
        "invalid-plan",
        `Duplicate challenge id ${challenge.challengeId}.`,
      );
    }
    challengeIds.add(challenge.challengeId);

    if (challenge.components.length === 0) {
      throw new PlanError(
        "invalid-plan",
        `Challenge ${challenge.challengeId} has no components.`,
      );
    }
    const files = new Set(
      challenge.components.map((component) => component.filePath),
    );
    if (files.size > challenge.editBudget.maxFiles) {
      throw new PlanError(
        "edit-budget-exceeded",
        `Challenge ${challenge.challengeId} edits ${files.size} file(s) but its budget allows ${challenge.editBudget.maxFiles}.`,
      );
    }
    for (const component of challenge.components) {
      if (component.challengeId !== challenge.challengeId) {
        throw new PlanError(
          "invalid-plan",
          `Component ${component.componentId} belongs to ${component.challengeId}, not ${challenge.challengeId}.`,
        );
      }
      ranges.push({
        filePath: component.filePath,
        startLine: component.location.startLine,
        endLine: component.location.endLine,
        componentId: component.componentId,
      });
    }
  }

  for (let i = 0; i < ranges.length; i += 1) {
    for (let j = i + 1; j < ranges.length; j += 1) {
      if (overlaps(ranges[i], ranges[j])) {
        throw new PlanError(
          "invalid-plan",
          `Components ${ranges[i].componentId} and ${ranges[j].componentId} overlap in ${ranges[i].filePath}.`,
        );
      }
    }
  }

  assertAcyclic([...challengeIds], plan.dependencies);

  const testIds = new Set<string>();
  for (const test of plan.tests) {
    if (testIds.has(test.testId)) {
      throw new PlanError("invalid-plan", `Duplicate test id ${test.testId}.`);
    }
    testIds.add(test.testId);
  }

  const linkKeys = new Set<string>();
  for (const link of plan.links) {
    if (!challengeIds.has(link.challengeId)) {
      throw new PlanError(
        "invalid-plan",
        `Test link references unknown challenge ${link.challengeId}.`,
      );
    }
    if (testIds.size > 0 && !testIds.has(link.testId)) {
      throw new PlanError(
        "invalid-plan",
        `Test link references unknown test ${link.testId}.`,
      );
    }
    const key = `${link.challengeId}\u0000${link.testId}`;
    if (linkKeys.has(key)) {
      throw new PlanError(
        "invalid-plan",
        `Duplicate challenge/test link for ${link.challengeId} and ${link.testId}.`,
      );
    }
    linkKeys.add(key);
  }

  if (options.requireDirectTests) {
    for (const known of challengeIds) {
      const hasDirect = plan.links.some(
        (link) => link.challengeId === known && link.relation === "direct",
      );
      if (!hasDirect) {
        throw new PlanError(
          "invalid-plan",
          `Challenge ${known} has no direct test, so it is an untested edit.`,
        );
      }
    }
  }
}

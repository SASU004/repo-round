import { Box, Text } from "ink";
import type { JSX } from "react";
import {
  challengeDetailLines,
  helpLines,
  testSummaryLines,
  workspaceHeaderLines,
} from "../format.js";
import { truncateText } from "../layout.js";
import type { TuiFocus, WorkspaceSnapshot } from "../types.js";
import { ChallengeList } from "./ChallengeList.js";
import { DetailLines } from "./DetailLines.js";

interface WorkspacePanelProps {
  workspace: WorkspaceSnapshot;
  challengeIndex: number;
  focus: TuiFocus;
  helpVisible: boolean;
  width: number;
  height: number;
  now: Date;
}

/**
 * Assessment workspace: active session facts, live timer, progress, challenge
 * list with statuses, the selected challenge's instructions and test results.
 * All values come from the controller-built snapshot.
 */
export function WorkspacePanel({
  workspace,
  challengeIndex,
  focus,
  helpVisible,
  width,
  height,
  now,
}: WorkspacePanelProps): JSX.Element {
  const inner = Math.max(width - 2, 1);
  const bodyBudget = Math.max(height - 3, 1);
  const selected = workspace.challenges[challengeIndex] ?? null;

  const header = helpVisible ? [] : workspaceHeaderLines(workspace, now, inner).slice(0, 2);
  const tests = helpVisible ? [] : testSummaryLines(workspace, inner).slice(0, 3);
  const help = helpVisible ? helpLines(inner) : [];

  const remaining = Math.max(bodyBudget - header.length - tests.length, 0);
  const listCapacity = helpVisible
    ? 0
    : Math.min(
        workspace.challenges.length,
        Math.max(1, Math.floor(remaining * 0.4)),
        6,
      );
  const detailBudget = Math.max(remaining - listCapacity - 1, 0);
  const detail = helpVisible
    ? help.slice(0, bodyBudget)
    : challengeDetailLines(selected, inner).slice(0, detailBudget);

  return (
    <Box
      flexDirection="column"
      width={width}
      height={height}
      paddingLeft={1}
      borderStyle="round"
      borderColor={focus === "content" ? "cyan" : "gray"}
      borderDimColor={focus !== "content"}
    >
      <Text bold color={focus === "content" ? "cyan" : undefined}>
        {truncateText(
          helpVisible ? "Help" : `Assessment - ${selected ? selected.title : "no challenges"}`,
          inner,
        )}
      </Text>
      <DetailLines lines={header} />
      <DetailLines lines={tests} />
      {!helpVisible && listCapacity > 0 ? (
        <ChallengeList
          challenges={workspace.challenges}
          selectedIndex={challengeIndex}
          focus={focus}
          width={inner}
          capacity={listCapacity}
        />
      ) : null}
      <DetailLines lines={detail} />
    </Box>
  );
}

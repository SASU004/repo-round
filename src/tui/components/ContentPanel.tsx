import { Box, Text } from "ink";
import type { JSX } from "react";
import { helpLines, sessionDetailLines, type DetailLine } from "../format.js";
import { truncateText } from "../layout.js";
import type { SessionSummary, TuiFocus, TuiSnapshot } from "../types.js";

interface ContentPanelProps {
  session: SessionSummary | null;
  snapshot: TuiSnapshot;
  focus: TuiFocus;
  helpVisible: boolean;
  width: number;
  height: number;
}

const COLORS: Partial<Record<DetailLine["tone"], string>> = {
  title: "cyan",
  label: "gray",
  error: "red",
  accent: "green",
};

function renderLine(line: DetailLine, index: number): JSX.Element {
  return (
    <Text key={`line-${index}`} color={COLORS[line.tone]} dimColor={line.tone === "dim"}>
      {line.text}
    </Text>
  );
}

/**
 * Main panel. It renders the selected session's persisted facts, or the
 * shortcut list while help is open. No assessment screens live here yet.
 */
export function ContentPanel({
  session,
  snapshot,
  focus,
  helpVisible,
  width,
  height,
}: ContentPanelProps): JSX.Element {
  const lines = helpVisible
    ? helpLines(width - 2)
    : sessionDetailLines(session, snapshot, width - 2);
  const visible = lines.slice(0, Math.max(height, 1));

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
        {truncateText(helpVisible ? "Help" : "Session", width - 2)}
      </Text>
      <Text> </Text>
      {visible.map(renderLine)}
    </Box>
  );
}

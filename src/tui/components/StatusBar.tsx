import { Box, Text } from "ink";
import type { JSX } from "react";
import { statusBarText } from "../format.js";
import type { SessionSummary, TuiFocus, TuiSnapshot } from "../types.js";

interface StatusBarProps {
  snapshot: TuiSnapshot;
  focus: TuiFocus;
  selected: SessionSummary | null;
  message: string | null;
  helpVisible: boolean;
  columns: number;
  progress?: string;
  pendingAction?: "submit" | null;
}

/** Bottom status line: active session, focus, selection and last message. */
export function StatusBar({
  snapshot,
  focus,
  selected,
  message,
  helpVisible,
  columns,
  progress,
  pendingAction,
}: StatusBarProps): JSX.Element {
  const text = statusBarText(
    {
      snapshot,
      focus,
      selected,
      message,
      columns,
      helpVisible,
      progress,
      pendingAction,
    },
    columns - 2,
  );
  return (
    <Box paddingX={1}>
      <Text inverse>{text}</Text>
    </Box>
  );
}

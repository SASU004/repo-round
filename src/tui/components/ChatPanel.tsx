import { Box, Text } from "ink";
import type { JSX } from "react";
import type { ChatPanelLines } from "../format.js";
import { DetailLines } from "./DetailLines.js";

export interface ChatPanelProps {
  /** Pre-computed lines from `chatPanelLines`, so this stays presentational. */
  lines: ChatPanelLines;
  width: number;
  height: number;
}

/** Candidate Assistant panel: header, conversation rows and the input line. */
export function ChatPanel({ lines, width, height }: ChatPanelProps): JSX.Element {
  return (
    <Box
      flexDirection="column"
      width={width}
      height={height}
      paddingLeft={1}
      borderStyle="round"
      borderColor="cyan"
    >
      <Text bold color="cyan">
        {lines.title}
      </Text>
      <DetailLines lines={lines.header} />
      <DetailLines lines={lines.body} />
      <DetailLines lines={lines.footer} />
    </Box>
  );
}

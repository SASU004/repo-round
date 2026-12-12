import { createInterface } from "readline";
import {
  formatRemaining,
  loadSession,
  remainingMilliseconds,
} from "../session/index.js";
import {
  askAssistant,
  clearConversation,
  openAssistant,
  type OpenAssistantOptions,
} from "../chat/index.js";
import { ChatError } from "../chat/types.js";

export interface ChatIo {
  write(text: string): void;
  /** Reads one line without echoing the prompt twice. Null means end of input. */
  read(prompt: string): Promise<string | null>;
}

export interface RunChatOptions extends OpenAssistantOptions {
  cwd?: string;
  io?: ChatIo;
}

export const CHAT_HELP = `Repo Round — Candidate Assistant

Chat during an active assessment. The assistant explains candidate-visible code
and gives progressive hints. It cannot run code, edit files or reveal reference
solutions or private tests.

Usage:
  repo-round chat [--ai]

Options:
  --ai               Grant consent to send candidate context to the configured
                     cloud provider. Local providers such as Ollama do not
                     require this flag.

Commands:
  /help              Show this help.
  /hint [1-4]        Ask for a stronger hint at a specific level.
  /failure <text>    Attach test failure output to your next question.
  /clear             Start a new conversation for this assessment.
  /exit, /quit       Leave the Candidate Assistant.
`;

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function formatFailure(error: unknown): string {
  return `Repo Round — Candidate Assistant\n\n${messageOf(error)}\n`;
}

interface TerminalChannel {
  io: ChatIo;
  close(): void;
}

function terminalChannel(): TerminalChannel {
  const readline = createInterface({
    input: process.stdin,
    output: process.stdout,
    terminal: Boolean(process.stdin.isTTY),
  });
  const write = (text: string): void => {
    process.stdout.write(text);
  };

  readline.on("SIGINT", () => {
    write("\n");
    readline.close();
  });

  return {
    io: {
      write,
      read: (prompt) =>
        new Promise<string | null>((resolvePromise) => {
          let settled = false;
          const finish = (value: string | null): void => {
            if (!settled) {
              settled = true;
              resolvePromise(value);
            }
          };
          readline.once("close", () => finish(null));
          readline.question(prompt, (answer) => finish(answer));
        }),
    },
    close: () => readline.close(),
  };
}

function formatHeader(
  assessmentId: string,
  remaining: string,
  provider: string,
  model: string,
  restored: number,
): string {
  return `Repo Round — Candidate Assistant

Assessment: ${assessmentId}
Remaining: ${remaining}
Provider: ${provider} / ${model}
${
  restored > 0
    ? `Conversation: ${restored} previous message(s) restored.`
    : "Conversation: new"
}

Type /help for commands, /exit to leave.
`;
}

function parseChatArgs(argv: string[]): { consent: boolean; help: boolean } | string {
  let consent = false;
  for (const argument of argv) {
    if (argument === "-h" || argument === "--help") {
      return { consent, help: true };
    }
    if (argument === "--ai") {
      consent = true;
      continue;
    }
    return `Unknown option for chat: ${argument}`;
  }
  return { consent, help: false };
}

/**
 * Runs the interactive Candidate Assistant. The caller supplies the terminal
 * channel in tests; the CLI path uses readline directly. Streaming responses
 * are written as they arrive and the assessment deadline is re-checked on
 * every chunk.
 */
export async function runChatCli(
  argv: string[],
  options: RunChatOptions = {},
): Promise<number> {
  const parsed = parseChatArgs(argv);
  const channel = options.io ? null : terminalChannel();
  const io = options.io ?? channel!.io;

  if (typeof parsed === "string") {
    io.write(formatFailure(new ChatError("chat-usage", parsed)));
    channel?.close();
    return 1;
  }
  if (parsed.help) {
    io.write(CHAT_HELP);
    channel?.close();
    return 0;
  }

  let assistant;
  try {
    assistant = openAssistant(options.cwd ?? process.cwd(), {
      ...options,
      consent: options.consent === true || parsed.consent,
    });
  } catch (error) {
    io.write(formatFailure(error));
    channel?.close();
    if (error instanceof ChatError) {
      return error.code === "chat-session-inactive" ? 0 : 1;
    }
    return 1;
  }

  const now = assistant.now;
  io.write(
    formatHeader(
      assistant.session.assessmentId,
      formatRemaining(remainingMilliseconds(assistant.session, now())),
      assistant.profile.provider,
      assistant.profile.model,
      assistant.conversation.messages.length,
    ),
  );

  let pendingFailure: string | undefined;

  try {
    while (true) {
      const current = loadSession(assistant.sessionDirectory, now());
      if (current.state !== "running") {
        io.write(
          `\nThe assessment is ${current.state}. The Candidate Assistant is now closed.\n`,
        );
        return 0;
      }

      const line = await io.read("\nyou> ");
      if (line === null) {
        io.write("\nLeaving the Candidate Assistant.\n");
        return 0;
      }

      const input = line.trim();
      if (!input) {
        continue;
      }
      if (input === "/exit" || input === "/quit") {
        io.write("Leaving the Candidate Assistant.\n");
        return 0;
      }
      if (input === "/help") {
        io.write(CHAT_HELP);
        continue;
      }
      if (input === "/clear") {
        assistant.conversation = clearConversation(
          assistant.sessionDirectory,
          assistant.session.assessmentId,
          now().toISOString(),
          assistant.limits,
        );
        io.write("Conversation cleared for this assessment.\n");
        continue;
      }
      if (input.startsWith("/failure")) {
        const text = input.slice("/failure".length).trim();
        if (!text) {
          io.write("Usage: /failure <test output>\n");
          continue;
        }
        pendingFailure = text;
        io.write("Test output attached to your next question.\n");
        continue;
      }

      let question = input;
      const hint = /^\/hint(?:\s+([1-4]))?$/i.exec(input);
      if (input.startsWith("/hint")) {
        if (!hint) {
          io.write("Usage: /hint [1-4]\n");
          continue;
        }
        question = hint[1]
          ? `Give me a stronger hint at level ${hint[1]}.`
          : "Give me a stronger hint.";
      }

      io.write("\nassistant> ");
      let failed = false;
      for await (const event of askAssistant(assistant, question, {
        failureOutput: pendingFailure,
      })) {
        if (event.kind === "chunk") {
          io.write(event.text);
          continue;
        }
        if (event.kind === "failed") {
          io.write(`\n\nAssistant unavailable: ${event.error.message}\n`);
          failed = true;
          continue;
        }
        io.write("\n");
        if (event.expired) {
          io.write(
            "\nThe assessment timer has expired. The Candidate Assistant is now closed.\n",
          );
          return 0;
        }
      }
      pendingFailure = undefined;
      if (failed) {
        return 1;
      }

      const latest = loadSession(assistant.sessionDirectory, now());
      io.write(
        `Remaining: ${formatRemaining(remainingMilliseconds(latest, now()))}\n`,
      );
    }
  } finally {
    channel?.close();
  }
}

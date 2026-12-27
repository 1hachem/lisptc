import type { WireMessage } from "@repo/ai";
import { ranOutput } from "@repo/chat-client";
import { ENTRY_TYPE } from "@repo/shared/journal";
import { envelopeOf } from "@repo/shared/messages";

const SNIPPET = 90;

const SPEAKERS: Record<string, string> = {
	human: "you",
	ai: "agent",
	tool: "repl",
	system: "event",
};

function section(label: string, body: string): string | undefined {
	const trimmed = body.trim();
	return trimmed === "" ? undefined : `## ${label}\n\n${trimmed}`;
}

function rendered(message: WireMessage): string | undefined {
	switch (message.type) {
		case "tool": {
			const { output, failure, failed } = ranOutput(message);
			return section(
				failed ? "repl (error)" : "repl",
				[output, failure].filter((part) => part !== "").join("\n"),
			);
		}
		case "system":
			return section("system", message.content);
		case "human":
			return section("user", message.content);
		case "ai":
			return section("assistant", message.content);
		default:
			return undefined;
	}
}

export function transcriptText(messages: readonly WireMessage[]): string {
	return messages
		.map(rendered)
		.filter((part): part is string => part !== undefined)
		.join("\n\n");
}

export interface ForkChoice {
	readonly id: string;
	readonly label: string;
}

function snippet(text: string): string {
	const line = text.replace(/\s+/g, " ").trim();
	return line.length > SNIPPET ? `${line.slice(0, SNIPPET - 1)}…` : line;
}

export function forkChoices(
	messages: readonly WireMessage[],
): readonly ForkChoice[] {
	return messages
		.filter((message) => message.type !== ENTRY_TYPE)
		.map((message) => ({
			id: message.id,
			label: `${SPEAKERS[message.type] ?? message.type}: ${
				snippet(
					message.type === "tool"
						? ranOutput(message).output || ranOutput(message).failure
						: message.content,
				) || "(empty)"
			}`,
		}));
}

export function keptUpTo(
	messages: readonly WireMessage[],
	messageId: string,
): readonly WireMessage[] | undefined {
	const at = messages.findIndex((message) => message.id === messageId);
	return at < 0 ? undefined : messages.slice(0, at + 1);
}

export function sentPrompts(
	transcripts: readonly (readonly WireMessage[])[],
): readonly string[] {
	const sent = transcripts
		.flat()
		.filter(
			(message) =>
				message.type === "human" &&
				envelopeOf(message.additional_kwargs).source === undefined,
		)
		.map((message) => message.content.trim())
		.filter((text) => text !== "");
	return [...new Set(sent.reverse())];
}

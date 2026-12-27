import { ENTRY_TYPE, type Entry, entryOf } from "@repo/shared/journal";
import {
	contentToText,
	envelopeOf,
	type MessageKwargs,
} from "@repo/shared/messages";

export type TurnState = "running" | "idle" | "waiting" | "errored";

export interface ProtocolMessage {
	readonly id?: string;
	readonly type: string;
	readonly content?: unknown;
	readonly additional_kwargs?: MessageKwargs;
	readonly entries?: readonly Entry[];
}

export interface StreamMessage extends ProtocolMessage {
	readonly id: string;
	readonly content: string;
}

export interface RanOutput {
	readonly output: string;
	readonly failure: string;
	readonly failed: boolean;
}

export function messageContent(message: ProtocolMessage): string {
	return contentToText(message.content);
}

export function messageEntries(message: ProtocolMessage): readonly Entry[] {
	if (message.type === ENTRY_TYPE) {
		const entry = entryOf(message);
		return entry === undefined ? [] : [entry];
	}
	return message.entries ?? [];
}

export function entriesInMessages(
	messages: readonly ProtocolMessage[],
): Entry[] {
	const out: Entry[] = [];
	for (const message of messages) {
		for (const entry of messageEntries(message)) out.push(entry);
	}
	return out;
}

export function startsTurn(message: ProtocolMessage): boolean {
	if (message.type === "human" || message.type === "user") return true;
	return (
		message.type === "system" &&
		(envelopeOf(message.additional_kwargs).source?.startsWith("agent:") ??
			false)
	);
}

export function splitTurns<M extends ProtocolMessage>(
	messages: readonly M[],
): readonly (readonly M[])[] {
	const turns: M[][] = [];
	for (const message of messages) {
		const open = turns.at(-1);
		if (startsTurn(message) || open === undefined) turns.push([message]);
		else open.push(message);
	}
	return turns;
}

export function ranOutput(message: ProtocolMessage): RanOutput {
	const { display, results, failure, failed } = envelopeOf(
		message.additional_kwargs,
	);
	return {
		output: [display ?? "", ...(results ?? [])]
			.filter((part) => part !== "")
			.join("\n"),
		failure: failure ?? "",
		failed: failed === true,
	};
}

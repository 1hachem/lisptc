import type { WireMessage } from "@repo/ai";
import { type Ask, asksKind, unansweredAsks } from "@repo/journal-catalog/asks";
import {
	type Intent,
	intentKind,
	type Question,
	questionKind,
} from "@repo/journal-catalog/intent";
import { viewKind } from "@repo/journal-catalog/view";
import { ENTRY_TYPE, entriesIn, view } from "@repo/shared/journal";
import { envelopeOf } from "@repo/shared/messages";

export type TurnState = "running" | "idle" | "waiting" | "errored";

export interface ChatSnapshot {
	readonly messages: readonly WireMessage[];
	readonly state: TurnState;
	readonly failure?: string;
}

export interface SseEvent {
	readonly event: string;
	readonly data: unknown;
}

function splitSse(buffer: string): { events: SseEvent[]; rest: string } {
	const blocks = buffer.split("\n\n");
	const rest = blocks.pop() ?? "";
	const events = blocks.flatMap((block) => {
		let event = "message";
		const data: string[] = [];
		for (const line of block.split("\n")) {
			if (line.startsWith("event:")) event = line.slice(6).trim();
			else if (line.startsWith("data:")) data.push(line.slice(5).trimStart());
		}
		if (data.length === 0) return [];
		try {
			return [{ event, data: JSON.parse(data.join("\n")) as unknown }];
		} catch {
			return [];
		}
	});
	return { events, rest };
}

export async function follow(
	response: Response,
	onEvent: (event: SseEvent) => void,
): Promise<void> {
	const reader = response.body?.getReader();
	if (reader === undefined) return;
	const decoder = new TextDecoder();
	let buffer = "";
	for (;;) {
		const { done, value } = await reader.read();
		if (done) return;
		buffer += decoder.decode(value, { stream: true });
		const { events, rest } = splitSse(buffer);
		buffer = rest;
		for (const event of events) onEvent(event);
	}
}

interface Delta {
	readonly id: string;
	readonly type: string;
	readonly content?: string;
	readonly additional_kwargs?: { reasoning_content?: string };
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}

function isWire(value: unknown): value is WireMessage {
	return (
		isRecord(value) &&
		typeof value.id === "string" &&
		typeof value.type === "string"
	);
}

export class ChatFeed {
	private messages: WireMessage[];
	private state: TurnState = "idle";
	private failure: string | undefined;

	constructor(history: readonly WireMessage[] = []) {
		this.messages = [...history];
	}

	apply({ event, data }: SseEvent): void {
		switch (event) {
			case "values":
				if (isRecord(data) && Array.isArray(data.messages))
					this.messages = data.messages.filter(isWire);
				return;
			case "messages":
				if (Array.isArray(data) && isWire(data[0]))
					this.delta(data[0] as Delta);
				return;
			case "relayed":
				if (isWire(data)) this.place(data);
				return;
			case "status":
				if (isRecord(data) && typeof data.status === "string") {
					this.state = data.status as TurnState;
					this.failure =
						typeof data.failure === "string" ? data.failure : undefined;
				}
				return;
			case "error":
				if (isRecord(data) && typeof data.message === "string")
					this.failure = data.message;
				return;
		}
	}

	private place(message: WireMessage): void {
		const at = this.messages.findIndex((held) => held.id === message.id);
		if (at < 0) this.messages.push(message);
		else this.messages[at] = message;
	}

	private delta(chunk: Delta): void {
		const at = this.messages.findIndex((held) => held.id === chunk.id);
		const held: WireMessage =
			at < 0
				? { id: chunk.id, type: chunk.type, content: "" }
				: this.messages[at];
		const reasoning = chunk.additional_kwargs?.reasoning_content;
		const before = held.additional_kwargs?.reasoning_content;
		const grown: WireMessage = {
			...held,
			content: held.content + (chunk.content ?? ""),
			...(reasoning === undefined
				? {}
				: {
						additional_kwargs: {
							...held.additional_kwargs,
							reasoning_content: `${typeof before === "string" ? before : ""}${reasoning}`,
						},
					}),
		};
		if (at < 0) this.messages.push(grown);
		else this.messages[at] = grown;
	}

	snapshot(): ChatSnapshot {
		return {
			messages: [...this.messages],
			state: this.state,
			...(this.failure === undefined ? {} : { failure: this.failure }),
		};
	}
}

export function openAsks(messages: readonly WireMessage[]): readonly Ask[] {
	return unansweredAsks(view(entriesIn(messages), asksKind));
}

export function currentIntent(
	messages: readonly WireMessage[],
): Intent | undefined {
	return view(entriesIn(messages), intentKind);
}

export function openQuestion(
	messages: readonly WireMessage[],
): Question | undefined {
	for (let at = messages.length - 1; at >= 0; at--) {
		const message = messages[at];
		if (message === undefined || message.type === "human") return undefined;
		const question = view(entriesIn([message]), questionKind);
		if (question !== undefined) return question;
	}
	return undefined;
}

export interface RanOutput {
	readonly output: string;
	readonly failure: string;
	readonly failed: boolean;
}

export function ranOutput(message: WireMessage): RanOutput {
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

function shown(message: WireMessage): boolean {
	if (message.type === "ai") return true;
	if (message.type !== "tool") return message.content.trim() !== "";
	const { output, failure } = ranOutput(message);
	return output !== "" || failure !== "";
}

export type FeedItem =
	| { readonly kind: "message"; readonly message: WireMessage }
	| { readonly kind: "view"; readonly id: string; readonly viewId: string };

export function feedItems(
	messages: readonly WireMessage[],
): readonly FeedItem[] {
	const seen = new Set<string>();
	return messages.flatMap((message): FeedItem[] => {
		if (message.type !== ENTRY_TYPE)
			return shown(message) ? [{ kind: "message", message }] : [];
		const ref = view(entriesIn([message]), viewKind);
		if (ref === undefined || seen.has(ref.viewId)) return [];
		seen.add(ref.viewId);
		return [{ kind: "view", id: message.id, viewId: ref.viewId }];
	});
}

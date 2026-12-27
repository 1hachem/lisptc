import type { ProtocolMessage, StreamMessage, TurnState } from "./message.ts";

export interface SseEvent {
	readonly event: string;
	readonly data: unknown;
}

export interface ChatSnapshot<M extends ProtocolMessage = StreamMessage> {
	readonly messages: readonly M[];
	readonly state: TurnState;
	readonly failure?: string;
}

export interface StreamState<M extends ProtocolMessage = StreamMessage> {
	readonly snapshot: readonly M[];
	readonly relayed: readonly M[];
	readonly status: TurnState;
	readonly failure?: string;
}

export const INITIAL_STREAM: StreamState<never> = {
	snapshot: [],
	relayed: [],
	status: "idle",
};

export function readSse(buffer: string): { events: SseEvent[]; rest: string } {
	const blocks = buffer.split("\n\n");
	const rest = blocks.pop() ?? "";
	const events: SseEvent[] = [];
	for (const block of blocks) {
		let event = "message";
		const data: string[] = [];
		for (const line of block.split("\n")) {
			if (line.startsWith("event:")) event = line.slice(6).trim();
			else if (line.startsWith("data:")) data.push(line.slice(5).trimStart());
		}
		if (data.length === 0) continue;
		try {
			events.push({ event, data: JSON.parse(data.join("\n")) as unknown });
		} catch {}
	}
	return { events, rest };
}

export async function followSse(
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
		const { events, rest } = readSse(buffer);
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

function isStreamMessage(value: unknown): value is StreamMessage {
	return (
		isRecord(value) &&
		typeof value.id === "string" &&
		typeof value.type === "string"
	);
}

function withDelta<M extends ProtocolMessage>(
	messages: readonly M[],
	chunk: Delta,
): M[] {
	const at = messages.findIndex((held) => held.id === chunk.id);
	const held =
		at < 0
			? ({ id: chunk.id, type: chunk.type, content: "" } as unknown as M)
			: (messages[at] as M);
	const reasoning = chunk.additional_kwargs?.reasoning_content;
	const before = held.additional_kwargs?.reasoning_content;
	const currentText = typeof held.content === "string" ? held.content : "";
	const grown = {
		...held,
		content: `${currentText}${chunk.content ?? ""}`,
		...(reasoning === undefined
			? {}
			: {
					additional_kwargs: {
						...held.additional_kwargs,
						reasoning_content: `${typeof before === "string" ? before : ""}${reasoning}`,
					},
				}),
	} as M;
	if (at < 0) return [...messages, grown];
	return messages.map((message, index) => (index === at ? grown : message));
}

function applyStatus<M extends ProtocolMessage>(
	state: StreamState<M>,
	data: unknown,
): StreamState<M> {
	if (!isRecord(data) || typeof data.status !== "string") return state;
	const status = data.status as TurnState;
	const failure = typeof data.failure === "string" ? data.failure : undefined;
	return failure === undefined
		? { snapshot: state.snapshot, relayed: state.relayed, status }
		: { snapshot: state.snapshot, relayed: state.relayed, status, failure };
}

export function applyStreamEvent<M extends ProtocolMessage>(
	state: StreamState<M>,
	{ event, data }: SseEvent,
): StreamState<M> {
	if (event === "values" && isRecord(data) && Array.isArray(data.messages)) {
		return {
			...state,
			snapshot: data.messages.filter(isStreamMessage) as unknown as M[],
		};
	}
	if (event === "messages" && Array.isArray(data) && isStreamMessage(data[0])) {
		return { ...state, snapshot: withDelta(state.snapshot, data[0] as Delta) };
	}
	if (event === "relayed" && isStreamMessage(data)) {
		return { ...state, relayed: [...state.relayed, data as unknown as M] };
	}
	if (event === "status") return applyStatus(state, data);
	if (event === "error" && isRecord(data) && typeof data.message === "string") {
		return { ...state, failure: data.message };
	}
	return state;
}

export function shownStreamMessages<M extends ProtocolMessage>(
	state: StreamState<M>,
	stored: readonly M[] = [],
): M[] {
	const ids = new Set(state.snapshot.map((message) => message.id));
	const latest = new Map(stored.map((message) => [message.id, message]));
	return [
		...state.snapshot,
		...state.relayed
			.filter((message) => !ids.has(message.id))
			.map((message) => latest.get(message.id) ?? message),
	];
}

export class ChatStream<M extends ProtocolMessage = StreamMessage> {
	private messages: M[];
	private state: TurnState = "idle";
	private failure: string | undefined;

	constructor(history: readonly M[] = []) {
		this.messages = [...history];
	}

	apply({ event, data }: SseEvent): void {
		switch (event) {
			case "values":
				if (isRecord(data) && Array.isArray(data.messages))
					this.messages = data.messages.filter(
						isStreamMessage,
					) as unknown as M[];
				return;
			case "messages":
				if (Array.isArray(data) && isStreamMessage(data[0]))
					this.messages = withDelta(this.messages, data[0] as Delta);
				return;
			case "relayed":
				if (isStreamMessage(data)) this.place(data as unknown as M);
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

	private place(message: M): void {
		const at = this.messages.findIndex((held) => held.id === message.id);
		if (at < 0) this.messages.push(message);
		else this.messages[at] = message;
	}

	snapshot(): ChatSnapshot<M> {
		return {
			messages: [...this.messages],
			state: this.state,
			...(this.failure === undefined ? {} : { failure: this.failure }),
		};
	}
}

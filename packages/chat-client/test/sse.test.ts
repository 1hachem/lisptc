import { describe, expect, it } from "vitest";
import type { StreamMessage } from "../src/message.ts";
import {
	applyStreamEvent,
	ChatStream,
	followSse,
	INITIAL_STREAM,
	readSse,
	type SseEvent,
	shownStreamMessages,
} from "../src/sse.ts";

function sse(event: string, data: unknown): string {
	return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

function responseOf(...chunks: string[]): Response {
	const encoder = new TextEncoder();
	return new Response(
		new ReadableStream({
			start(controller) {
				for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
				controller.close();
			},
		}),
	);
}

describe("SSE parsing and streaming", () => {
	it("reassembles events split across chunk boundaries", async () => {
		const seen: SseEvent[] = [];
		await followSse(
			responseOf(
				'event: status\ndata: {"sta',
				'tus":"running"}\n\nevent: st',
				'atus\ndata: {"status":"idle"}\n\n',
			),
			(event) => seen.push(event),
		);
		expect(seen).toEqual([
			{ event: "status", data: { status: "running" } },
			{ event: "status", data: { status: "idle" } },
		]);
	});

	it("grows streamed text and reasoning deltas and replaces on values", () => {
		const stream = new ChatStream<StreamMessage>([
			{ id: "h1", type: "human", content: "hi" },
		]);
		stream.apply({
			event: "messages",
			data: [
				{
					id: "a1",
					type: "ai",
					content: "hel",
					additional_kwargs: { reasoning_content: "plan " },
				},
				{},
			],
		});
		stream.apply({
			event: "messages",
			data: [
				{
					id: "a1",
					type: "ai",
					content: "lo",
					additional_kwargs: { reasoning_content: "done" },
				},
				{},
			],
		});
		expect(stream.snapshot().messages[1]).toMatchObject({
			content: "hello",
			additional_kwargs: { reasoning_content: "plan done" },
		});
		stream.apply({
			event: "values",
			data: { messages: [{ id: "h1", type: "human", content: "hi" }] },
		});
		expect(stream.snapshot().messages).toHaveLength(1);
	});

	it("keeps relayed messages below the snapshot and prefers stored updates", () => {
		const human: StreamMessage = { id: "h", type: "human", content: "hi" };
		const step: StreamMessage = { id: "s", type: "ai", content: "(+ 1 2)" };
		const ask: StreamMessage = { id: "ask", type: "tool", content: "waiting" };
		const answered: StreamMessage = {
			...ask,
			additional_kwargs: { quiet: true },
		};
		const { events } = readSse(
			[
				sse("status", { status: "running" }),
				sse("values", { messages: [human] }),
				sse("relayed", ask),
				sse("values", { messages: [human, step] }),
			].join(""),
		);
		const state = events.reduce<
			ReturnType<typeof applyStreamEvent<StreamMessage>>
		>(applyStreamEvent, INITIAL_STREAM);
		expect(shownStreamMessages(state)).toEqual([human, step, ask]);
		expect(shownStreamMessages(state, [human, answered])).toEqual([
			human,
			step,
			answered,
		]);
	});

	it("records failures from errored status or error events", () => {
		const stream = new ChatStream();
		stream.apply({
			event: "status",
			data: { status: "errored", failure: "no key" },
		});
		expect(stream.snapshot()).toMatchObject({
			state: "errored",
			failure: "no key",
		});
	});
});

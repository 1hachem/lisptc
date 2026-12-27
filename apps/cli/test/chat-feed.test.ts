import { entryMessage } from "@repo/ai";
import {
	ChatStream,
	feedItems,
	followSse,
	openAsks,
	openQuestion,
	type SseEvent,
} from "@repo/chat-client";
import { asksKind } from "@repo/journal-catalog/asks";
import { questionKind } from "@repo/journal-catalog/intent";
import { viewKind } from "@repo/journal-catalog/view";
import { describe, expect, it } from "vitest";

function streamOf(...chunks: string[]): Response {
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

describe("following a thread", () => {
	it("reads events split across chunks", async () => {
		const seen: SseEvent[] = [];
		await followSse(
			streamOf(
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

	it("grows a streamed reply and takes a snapshot as the whole history", () => {
		const feed = new ChatStream([{ id: "h", type: "human", content: "hi" }]);
		feed.apply({
			event: "messages",
			data: [{ id: "a", type: "ai", content: "hel" }, {}],
		});
		feed.apply({
			event: "messages",
			data: [{ id: "a", type: "ai", content: "lo" }, {}],
		});
		expect(feed.snapshot().messages.map((m) => m.content)).toEqual([
			"hi",
			"hello",
		]);
		feed.apply({
			event: "values",
			data: { messages: [{ id: "h", type: "human", content: "hi" }] },
		});
		expect(feed.snapshot().messages).toHaveLength(1);
	});

	it("reports a failed turn", () => {
		const feed = new ChatStream();
		feed.apply({
			event: "status",
			data: { status: "errored", failure: "no key" },
		});
		expect(feed.snapshot()).toMatchObject({
			state: "errored",
			failure: "no key",
		});
	});
});

describe("asks", () => {
	const ask = {
		id: "q1",
		title: "fetch",
		prompt: "This call needs your approval.",
		choices: [
			{
				label: "Allow once",
				accepts: true,
				answer: { action: "decide", values: { id: "q1" } },
			},
		],
	};

	it("shows an ask until it is answered", () => {
		const opened = entryMessage({
			id: "e1",
			kind: asksKind.name,
			value: { open: [ask] },
		});
		expect(openAsks([opened]).map((open) => open.id)).toEqual(["q1"]);
		const answered = entryMessage({
			id: "e2",
			kind: asksKind.name,
			value: { answered: { q1: { accepted: true, label: "Allowed" } } },
		});
		expect(openAsks([opened, answered])).toEqual([]);
	});
});

describe("the agent's question", () => {
	const asked = entryMessage({
		id: "e1",
		kind: questionKind.name,
		value: {
			id: "q1",
			prompt: "Which one?",
			choices: ["A", "B"],
			multi: false,
		},
	});

	it("stays open until the user writes back", () => {
		const reply = { id: "m2", type: "ai", content: "waiting" };
		expect(openQuestion([asked, reply])?.prompt).toBe("Which one?");
		const answer = { id: "m3", type: "human", content: "A" };
		expect(openQuestion([asked, reply, answer])).toBeUndefined();
	});
});

describe("the feed", () => {
	it("shows a drawn view once, where it was first drawn", () => {
		const drawn = (id: string) =>
			entryMessage({ id, kind: viewKind.name, value: { viewId: "v1" } });
		const items = feedItems([
			{ id: "m1", type: "human", content: "draw it" },
			drawn("e1"),
			{ id: "m2", type: "ai", content: "done" },
			drawn("e2"),
		]);
		expect(items.map((item) => item.kind)).toEqual([
			"message",
			"view",
			"message",
		]);
	});
});

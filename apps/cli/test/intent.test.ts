import { entryMessage } from "@repo/ai";
import {
	currentDoing,
	feedItems,
	formatElapsed,
	latestTodos,
	turnTimeline,
} from "@repo/chat-client";
import {
	type ActivityEntry,
	activityKind,
} from "@repo/journal-catalog/activity";
import { type Intent, intentKind } from "@repo/journal-catalog/intent";
import { describe, expect, it } from "vitest";

function intentEntry(id: string, value: Intent) {
	return entryMessage({ id, kind: intentKind.name, value });
}

function activityEntry(id: string, value: ActivityEntry) {
	return entryMessage({ id, kind: activityKind.name, value });
}

describe("latestTodos", () => {
	it("returns undefined when no todos have been recorded", () => {
		expect(latestTodos([{ id: "h1", type: "human", content: "hi" }])).toBe(
			undefined,
		);
		expect(
			latestTodos([intentEntry("e1", { doing: "thinking" })]),
		).toBeUndefined();
	});

	it("returns the latest non-empty todo list with counts and progress", () => {
		const todos = latestTodos([
			{ id: "h1", type: "human", content: "plan" },
			intentEntry("e1", {
				todos: [
					{ label: "read files", done: true },
					{ label: "write fix", done: false },
				],
				progress: { done: 1, total: 2, label: "steps" },
			}),
		]);
		expect(todos).toEqual({
			todos: [
				{ label: "read files", done: true },
				{ label: "write fix", done: false },
			],
			progress: { done: 1, total: 2, label: "steps" },
			done: 1,
			total: 2,
			turnIndex: 0,
		});
	});

	it("hides the todo list when cleared with an empty list", () => {
		expect(
			latestTodos([
				{ id: "h1", type: "human", content: "plan" },
				intentEntry("e1", { todos: [{ label: "a", done: false }] }),
				{ id: "h2", type: "human", content: "clear" },
				intentEntry("e2", {
					todos: [],
					progress: { done: 1, total: 1 },
				}),
			]),
		).toBeUndefined();
	});

	it("keeps an earlier turn's todos when a later turn only reports doing", () => {
		const todos = latestTodos([
			{ id: "h1", type: "human", content: "plan" },
			intentEntry("e1", { todos: [{ label: "ship", done: false }] }),
			{ id: "h2", type: "human", content: "status?" },
			intentEntry("e2", { doing: "checking" }),
		]);
		expect(todos?.todos).toEqual([{ label: "ship", done: false }]);
	});
});

describe("currentDoing", () => {
	it("only reports doing while the current turn is running", () => {
		const messages = [
			{ id: "h1", type: "human", content: "work" },
			intentEntry("e1", { doing: "searching files" }),
		];
		expect(currentDoing(messages, true)).toBe("searching files");
		expect(currentDoing(messages, false)).toBeUndefined();
	});

	it("does not leak doing from a previous turn into a new turn", () => {
		const messages = [
			{ id: "h1", type: "human", content: "first" },
			intentEntry("e1", { doing: "old work" }),
			{ id: "a1", type: "ai", content: "done" },
			{ id: "h2", type: "human", content: "second" },
		];
		expect(currentDoing(messages, true)).toBeUndefined();
	});

	it("falls back to the running log step text when doing is omitted", () => {
		const messages = [
			{ id: "h1", type: "human", content: "work" },
			intentEntry("e1", {
				log: [
					{ text: "first", startedAt: 10, ms: 5, state: "done" },
					{ text: "second", startedAt: 20, state: "running" },
				],
			}),
		];
		expect(currentDoing(messages, true)).toBe("second");
	});
});

describe("turnTimeline", () => {
	it("nests activities under the intent step running when they started", () => {
		const entries = turnTimeline(
			{
				log: [
					{ text: "reading", startedAt: 100, ms: 50, state: "done" },
					{ text: "testing", startedAt: 200, state: "running" },
				],
			},
			[
				{
					id: "a0",
					kind: "tool",
					label: "init",
					state: "done",
					startedAt: 50,
					ms: 10,
				},
				{
					id: "a1",
					kind: "tool",
					label: "read",
					detail: "app.tsx",
					state: "done",
					startedAt: 120,
					ms: 30,
				},
				{
					id: "a2",
					kind: "tool",
					label: "vitest",
					state: "started",
					startedAt: 210,
				},
			],
			true,
		);
		expect(entries).toEqual([
			{
				id: "activity:a0",
				kind: "activity",
				label: "init",
				state: "done",
				ms: 10,
				children: [],
			},
			{
				id: "intent:0",
				kind: "intent",
				label: "reading",
				state: "done",
				ms: 50,
				children: [
					{
						id: "activity:a1",
						kind: "activity",
						label: "read",
						detail: "app.tsx",
						state: "done",
						ms: 30,
						children: [],
					},
				],
			},
			{
				id: "intent:1",
				kind: "intent",
				label: "testing",
				state: "running",
				children: [
					{
						id: "activity:a2",
						kind: "activity",
						label: "vitest",
						state: "running",
						children: [],
					},
				],
			},
		]);
	});

	it("settles a trailing running intent step when the turn is no longer live", () => {
		const entries = turnTimeline(
			{ log: [{ text: "finishing", startedAt: 10, state: "running" }] },
			[],
			false,
		);
		expect(entries[0]?.state).toBe("done");
	});
});

describe("formatElapsed", () => {
	it("formats milliseconds, seconds, and minutes", () => {
		expect(formatElapsed(42)).toBe("42ms");
		expect(formatElapsed(1250)).toBe("1.3s");
		expect(formatElapsed(125_000)).toBe("2m 05s");
	});
});

describe("intent blocks in feedItems", () => {
	it("places intent blocks where introduced and updates them with later turn entries", () => {
		const items = feedItems(
			[
				{ id: "h1", type: "human", content: "inspect" },
				{ id: "a1", type: "ai", content: "" },
				intentEntry("e1", {
					doing: "reading",
					progress: { done: 1, total: 2, label: "files" },
					log: [{ text: "reading", startedAt: 100, state: "running" }],
				}),
				activityEntry("e2", {
					id: "read-1",
					kind: "tool",
					label: "read",
					state: "started",
					startedAt: 110,
				}),
				{ id: "t1", type: "tool", content: "" },
				{ id: "a2", type: "ai", content: "" },
				activityEntry("e3", {
					id: "read-1",
					kind: "tool",
					label: "read",
					state: "done",
					startedAt: 110,
					ms: 40,
				}),
				intentEntry("e4", {
					doing: "summarizing",
					progress: { done: 2, total: 2, label: "files" },
					log: [
						{ text: "reading", startedAt: 100, ms: 80, state: "done" },
						{ text: "summarizing", startedAt: 200, state: "running" },
					],
				}),
				{ id: "a3", type: "ai", content: "all set" },
			],
			true,
		);
		const blocks = items.filter((item) => item.kind === "intent");
		expect(blocks).toHaveLength(2);
		expect(blocks[0]?.block.entries[0]).toMatchObject({
			id: "intent:0",
			label: "reading",
			state: "done",
			ms: 80,
		});
		expect(blocks[0]?.block.entries[0]?.children[0]).toMatchObject({
			id: "activity:read-1",
			state: "done",
			ms: 40,
		});
		expect(blocks[0]?.block.progress).toEqual({
			done: 2,
			total: 2,
			label: "files",
		});
		expect(blocks[1]?.block.entries[0]).toMatchObject({
			id: "intent:1",
			label: "summarizing",
			state: "running",
		});
		expect(blocks[1]?.block.progress).toBeUndefined();
	});

	it("omits empty intent blocks when an entry only updates todos", () => {
		const items = feedItems([
			{ id: "h1", type: "human", content: "plan" },
			intentEntry("e1", { todos: [{ label: "task", done: false }] }),
			{ id: "a1", type: "ai", content: "planned" },
		]);
		expect(items.map((item) => item.kind)).toEqual(["message", "message"]);
	});
});

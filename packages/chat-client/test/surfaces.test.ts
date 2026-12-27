import {
	type ActivityEntry,
	activityKind,
} from "@repo/journal-catalog/activity";
import { asksKind } from "@repo/journal-catalog/asks";
import {
	type Intent,
	intentKind,
	questionKind,
} from "@repo/journal-catalog/intent";
import { viewKind } from "@repo/journal-catalog/view";
import { ENTRY_TYPE } from "@repo/shared/journal";
import { describe, expect, it } from "vitest";
import type { StreamMessage } from "../src/message.ts";
import { agentStatus, pickStatusLine, statusLabel } from "../src/status.ts";
import {
	answerOf,
	currentDoing,
	feedItems,
	latestTodos,
	openAsks,
	openQuestion,
	projectSession,
	questionText,
} from "../src/surfaces.ts";
import { formatElapsed, turnTimeline } from "../src/timeline.ts";

function entryRow(id: string, kind: string, value: unknown): StreamMessage {
	return {
		id,
		type: ENTRY_TYPE,
		content: "",
		additional_kwargs: { kind, value },
	};
}

function intentRow(id: string, value: Intent): StreamMessage {
	return entryRow(id, intentKind.name, value);
}

function activityRow(id: string, value: ActivityEntry): StreamMessage {
	return entryRow(id, activityKind.name, value);
}

describe("session surface projection", () => {
	it("projects live status with active doing, progress, and step while running", () => {
		const messages: StreamMessage[] = [
			{ id: "h1", type: "human", content: "build it" },
			intentRow("e1", {
				doing: "reading files",
				progress: { done: 1, total: 3, label: "files" },
				log: [{ text: "reading files", startedAt: 100, state: "running" }],
			}),
			{ id: "a1", type: "ai", content: '(ui/card (ui/text "hi"))' },
		];
		const live = projectSession({ messages, state: "running" });
		expect(live.status).toEqual({
			loading: true,
			phase: "preparing",
			doing: "reading files",
			progress: { done: 1, total: 3, label: "files" },
			step: { text: "reading files", startedAt: 100, state: "running" },
			queued: 0,
		});

		const settled = projectSession({ messages, state: "idle" });
		expect(settled.status).toEqual({ loading: false, queued: 0 });
	});

	it("tracks todos across turns and hides them when cleared", () => {
		const kept = latestTodos([
			{ id: "h1", type: "human", content: "plan" },
			intentRow("e1", {
				todos: [
					{ label: "read", done: true },
					{ label: "write", done: false },
				],
				progress: { done: 1, total: 2 },
			}),
			{ id: "h2", type: "human", content: "status?" },
			intentRow("e2", { doing: "checking" }),
		]);
		expect(kept).toEqual({
			todos: [
				{ label: "read", done: true },
				{ label: "write", done: false },
			],
			progress: { done: 1, total: 2 },
			done: 1,
			total: 2,
			turnIndex: 0,
		});
		expect(
			latestTodos([
				{ id: "h1", type: "human", content: "plan" },
				intentRow("e1", { todos: [{ label: "a", done: false }] }),
				{ id: "h2", type: "human", content: "clear" },
				intentRow("e2", { todos: [] }),
			]),
		).toBeUndefined();
	});

	it("prioritizes open asks over open questions as the active interrupt", () => {
		const ask = {
			id: "ask-1",
			title: "fetch",
			prompt: "Allow?",
			choices: [
				{
					label: "Allow",
					accepts: true,
					answer: { action: "decide", values: { id: "ask-1" } },
				},
			],
		};
		const question = {
			id: "q1",
			prompt: "Pick one",
			choices: ["A", "B"],
			multi: false,
		};
		const messages: StreamMessage[] = [
			{ id: "h1", type: "human", content: "go" },
			entryRow("e1", asksKind.name, { open: [ask] }),
			entryRow("e2", questionKind.name, question),
		];
		const withAsk = projectSession({ messages, state: "waiting" });
		expect(withAsk.interrupt).toMatchObject({ kind: "ask", ask });
		expect(withAsk.status.phase).toBe("waiting");

		const afterAsk = projectSession({
			messages,
			state: "waiting",
			answered: new Set(["ask-1"]),
		});
		expect(afterAsk.interrupt).toEqual({ kind: "question", question });

		const dismissed = projectSession({
			messages,
			state: "waiting",
			answered: new Set(["ask-1"]),
			dismissed: { questionId: "q1" },
		});
		expect(dismissed.interrupt).toBeUndefined();
	});

	it("closes open questions when the user replies and formats answers", () => {
		const question = {
			id: "q1",
			prompt: "Pick",
			choices: ["Alpha", "Beta"],
			multi: true,
		};
		const asked = entryRow("e1", questionKind.name, question);
		expect(openQuestion([asked])?.id).toBe("q1");
		expect(
			openQuestion([asked, { id: "h2", type: "human", content: "Alpha" }]),
		).toBeUndefined();
		expect(answerOf(question, [0, 1])).toBe("Alpha, Beta");
		expect(questionText(question)).toContain("pick several");
	});

	it("hides asks once answered in the journal", () => {
		const ask = {
			id: "q1",
			title: "fetch",
			prompt: "Approve?",
			choices: [
				{
					label: "Yes",
					accepts: true,
					answer: { action: "decide", values: { id: "q1" } },
				},
			],
		};
		const opened = entryRow("e1", asksKind.name, { open: [ask] });
		const answered = entryRow("e2", asksKind.name, {
			answered: { q1: { accepted: true, label: "Yes" } },
		});
		expect(openAsks([opened]).map((item) => item.id)).toEqual(["q1"]);
		expect(openAsks([opened, answered])).toEqual([]);
	});

	it("does not leak doing from an earlier turn into a new turn", () => {
		expect(
			currentDoing(
				[
					{ id: "h1", type: "human", content: "first" },
					intentRow("e1", { doing: "old" }),
					{ id: "h2", type: "human", content: "second" },
				],
				true,
			),
		).toBeUndefined();
	});

	it("nests activity entries under their running intent step and deduplicates views in feedItems", () => {
		const timeline = turnTimeline(
			{
				log: [
					{ text: "reading", startedAt: 100, ms: 50, state: "done" },
					{ text: "testing", startedAt: 200, state: "running" },
				],
			},
			[
				{
					id: "a1",
					kind: "tool",
					label: "read",
					state: "done",
					startedAt: 120,
					ms: 30,
				},
			],
			false,
		);
		expect(timeline[0]?.children[0]?.id).toBe("activity:a1");
		expect(timeline[1]?.state).toBe("done");
		expect(formatElapsed(1250)).toBe("1.3s");

		const items = feedItems(
			[
				{ id: "h1", type: "human", content: "draw" },
				activityRow("e0", {
					id: "x",
					kind: "tool",
					label: "run",
					state: "done",
					startedAt: 10,
				}),
				entryRow("e1", viewKind.name, { viewId: "v1" }),
				{ id: "a1", type: "ai", content: "done" },
				entryRow("e2", viewKind.name, { viewId: "v1" }),
			],
			false,
		);
		expect(items.map((item) => item.kind)).toEqual([
			"message",
			"intent",
			"view",
			"message",
		]);
	});

	it("classifies agent status phases and status lines", () => {
		expect(agentStatus({ loading: true, writing: '(memory/recall "x")' })).toBe(
			"learning",
		);
		expect(
			agentStatus({
				loading: true,
				writing: '(memory/recall "x") (ui/text "hi")',
			}),
		).toBe("preparing");
		expect(agentStatus({ loading: true, writing: undefined, queued: 1 })).toBe(
			"steering",
		);
		expect(statusLabel("waiting")).toBe("waiting on you");
		expect(pickStatusLine("thinking", 0)).toBeTruthy();
	});
});

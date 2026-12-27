import type { WireMessage } from "@repo/ai";
import { statusFromMessages } from "@repo/chat-client";
import { describe, expect, it } from "vitest";
import { completed, completionAt, problemIn } from "../src/view/completion.ts";
import { metaLine } from "../src/view/meta.ts";
import { forkChoices, transcriptText } from "../src/view/transcript.ts";

const ran: WireMessage = {
	id: "t1",
	type: "tool",
	content: "",
	additional_kwargs: { display: "3" },
};

describe("copying the conversation", () => {
	it("writes each message under its speaker and leaves out empty ones", () => {
		expect(
			transcriptText([
				{ id: "h", type: "human", content: "add them" },
				{ id: "a", type: "ai", content: "(+ 1 2)" },
				ran,
				{ id: "e", type: "ai", content: "  " },
			]),
		).toBe("## user\n\nadd them\n\n## assistant\n\n(+ 1 2)\n\n## repl\n\n3");
	});
});

describe("forking", () => {
	it("offers every message with its speaker and a short line", () => {
		expect(
			forkChoices([{ id: "h", type: "human", content: "one\ntwo" }, ran]),
		).toEqual([
			{ id: "h", label: "you: one two" },
			{ id: "t1", label: "repl: 3" },
		]);
	});
});

describe("the metadata line", () => {
	const answer: WireMessage = {
		id: "a",
		type: "ai",
		content: "done",
		additional_kwargs: {
			meta: {
				at: "2026-01-01T09:05:00",
				durationMs: 2300,
				provider: "openrouter",
				model: "openai/gpt",
				inputTokens: 1500,
			},
		},
	};

	it("shows only the fields that are on", () => {
		expect(metaLine(answer, { duration: true, input: true, model: true })).toBe(
			"took 2.3s · 1.5k in · gpt",
		);
	});

	it("shows nothing for a message without a timed step", () => {
		expect(
			metaLine({ id: "b", type: "ai", content: "x" }, { duration: true }),
		).toBeUndefined();
	});
});

describe("the agent status", () => {
	it("tells thinking, running forms, preparing a view and waiting apart", () => {
		const human: WireMessage = { id: "h", type: "human", content: "hi" };
		expect(statusFromMessages("running", [human], false)).toBe("thinking");
		expect(statusFromMessages("running", [human, ran], false)).toBe("running");
		expect(
			statusFromMessages(
				"running",
				[human, { id: "a", type: "ai", content: "(ui/draw x)" }],
				false,
			),
		).toBe("preparing");
		expect(statusFromMessages("idle", [human], true)).toBe("waiting");
		expect(statusFromMessages("idle", [human], false)).toBeUndefined();
	});
});

describe("completing lisp in the input", () => {
	const table = new Map([
		["define", { name: "define" }],
		["defun", { name: "defun" }],
		["car", { name: "car", arity: { min: 1, max: 1 } }],
	]);

	it("offers the symbols that match what is typed inside a form", () => {
		const completion = completionAt("look at (de", 11, table);
		expect(completion?.labels).toEqual(
			expect.arrayContaining(["define", "defun"]),
		);
		expect(completion && completed("look at (de", completion, "defun")).toEqual(
			{ text: "look at (defun", offset: 14 },
		);
	});

	it("offers symbols immediately upon opening a form and ignores strings", () => {
		const opened = completionAt("(", 1, table);
		expect(opened?.labels).toEqual(
			expect.arrayContaining(["define", "defun", "car"]),
		);
		expect(opened?.start).toBe(1);
		expect(opened?.end).toBe(1);
		expect(completionAt('(car "de', 8, table)).toBeUndefined();
	});

	it("offers nothing in prose", () => {
		expect(completionAt("look at de", 10, table)).toBeUndefined();
	});

	it("names a call with the wrong number of arguments", () => {
		expect(problemIn("(car 1 2)", table)).toBeDefined();
		expect(problemIn("(car 1)", table)).toBeUndefined();
	});
});

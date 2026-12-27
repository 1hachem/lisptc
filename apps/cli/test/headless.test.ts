import { describe, expect, it } from "vitest";
import { projectExtensions } from "../src/extensions.ts";
import { openProject } from "../src/threads.ts";
import { HeadlessStream, printedTurn } from "../src/view/headless.ts";
import { Session } from "../src/view/session.ts";
import { tempProject } from "./helpers.ts";

async function headless(text: string) {
	const layout = await tempProject();
	const session = new Session(
		openProject({ layout, roster: projectExtensions }),
	);
	const chat = await session.newChat();
	const { added, outcome } = await session.exchange(chat.id, text);
	return printedTurn(added, outcome);
}

async function streamed(text: string) {
	const layout = await tempProject();
	const session = new Session(
		openProject({ layout, roster: projectExtensions }),
	);
	const chat = await session.newChat();
	const out: string[] = [];
	const err: string[] = [];
	const { failed } = await session.stream(chat.id, text, {
		stdout: (chunk) => out.push(chunk),
		stderr: (chunk) => err.push(chunk),
	});
	return { out: out.join(""), err: err.join(""), failed };
}

describe("one message, headless", () => {
	it("prints what a typed form returned", async () => {
		expect(await headless("(quietly (+ 1 2))")).toEqual({
			out: "3\n",
			err: "",
			failed: false,
		});
	});

	it("reports a failing form on stderr and fails the run", async () => {
		const printed = await headless("(quietly (car 1))");
		expect(printed.out).toBe("");
		expect(printed.err).toMatch(/list expected/);
		expect(printed.failed).toBe(true);
	});

	it("streams a typed form result through Session.stream", async () => {
		expect(await streamed("(quietly (+ 1 2))")).toEqual({
			out: "3\n",
			err: "",
			failed: false,
		});
		const failed = await streamed("(quietly (car 1))");
		expect(failed.out).toBe("");
		expect(failed.err).toMatch(/list expected/);
		expect(failed.failed).toBe(true);
	});

	it("streams assistant deltas as they arrive without duplicating on finish", () => {
		const out: string[] = [];
		const err: string[] = [];
		const stream = new HeadlessStream(
			{
				stdout: (chunk) => out.push(chunk),
				stderr: (chunk) => err.push(chunk),
			},
			new Set(["prior"]),
		);
		stream.apply({
			event: "values",
			data: { messages: [{ id: "prior", type: "ai", content: "old" }] },
		});
		expect(out).toEqual([]);
		stream.apply({
			event: "messages",
			data: [{ id: "a1", type: "ai", content: "hel" }, {}],
		});
		stream.apply({
			event: "messages",
			data: [{ id: "a1", type: "ai", content: "lo" }, {}],
		});
		expect(out).toEqual(["hel", "lo"]);
		const done = stream.finish([{ id: "a1", type: "ai", content: "hello" }], {
			answer: "hello",
		});
		expect(done.failed).toBe(false);
		expect(out.join("")).toBe("hello\n");
		expect(err).toEqual([]);
	});
});

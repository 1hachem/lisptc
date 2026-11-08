import { describe, expect, it } from "vitest";
import { projectExtensions } from "../src/extensions.ts";
import { openProject } from "../src/threads.ts";
import { printedTurn } from "../src/view/headless.ts";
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
});

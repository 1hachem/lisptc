import type { WireMessage } from "@repo/ai";
import { describe, expect, it } from "vitest";
import { projectExtensions } from "../src/extensions.ts";
import { readConfig } from "../src/project/config.ts";
import { openProject } from "../src/threads.ts";
import { Session } from "../src/view/session.ts";
import { tempProject } from "./helpers.ts";

const HISTORY: WireMessage[] = [
	{ id: "h1", type: "human", content: "first question" },
	{ id: "a1", type: "ai", content: "first answer" },
	{ id: "h2", type: "human", content: "second question" },
	{ id: "a2", type: "ai", content: "second answer" },
];

async function session() {
	const layout = await tempProject();
	const held = new Session(openProject({ layout, roster: projectExtensions }));
	const chat = await held.newChat();
	await held.project.transcripts.append(chat.id, HISTORY);
	return { session: held, chat, layout };
}

describe("session", () => {
	it("forks a chat into a new one that ends at the chosen message", async () => {
		const { session: held, chat } = await session();
		const forked = await held.fork(chat.id, "a1");
		expect(forked.title).toBe("New chat (fork)");
		expect((await held.messages(forked.id)).map((one) => one.content)).toEqual([
			"first question",
			"first answer",
		]);
		expect(await held.messages(chat.id)).toHaveLength(HISTORY.length);
	});

	it("refuses to fork at a message the chat does not hold", async () => {
		const { session: held, chat } = await session();
		await expect(held.fork(chat.id, "nowhere")).rejects.toThrow();
	});

	it("renames, archives and deletes a chat", async () => {
		const { session: held, chat } = await session();
		await held.rename(chat.id, "renamed");
		await held.archive(chat.id, true);
		expect((await held.searchChats("")).map((one) => one.id)).not.toContain(
			chat.id,
		);
		expect((await held.searchChats("", true)).map((one) => one.title)).toEqual([
			"renamed",
		]);
		await held.remove(chat.id);
		expect(await held.chats()).toEqual([]);
	});

	it("offers the prompts sent across chats, newest first and once each", async () => {
		const { session: held } = await session();
		const other = await held.newChat();
		await held.project.transcripts.append(other.id, [
			{ id: "h3", type: "human", content: "first question" },
			{ id: "h4", type: "human", content: "third question" },
		]);
		expect(await held.prompts()).toEqual([
			"third question",
			"first question",
			"second question",
		]);
	});

	it("writes the chosen model into salsal.ptc", async () => {
		const { session: held, layout } = await session();
		const [, chosen] = held.models();
		await held.chooseModel(chosen ?? "");
		const config = await readConfig(layout.config);
		expect(`${config.provider}/${config.model}`).toBe(chosen);
	});
});

import { describe, expect, it } from "vitest";
import { readConfig } from "../src/project/config.ts";
import { FileChats } from "../src/stores/chats.ts";
import { FileKnowledgeStore } from "../src/stores/knowledge-store.ts";
import { FileSourceFolder } from "../src/stores/source-folder.ts";
import { FileTranscriptStore } from "../src/stores/transcript-store.ts";
import { FileViews } from "../src/stores/view-store.ts";
import { FileWorkspaceStore } from "../src/stores/workspace-store.ts";
import { tempProject } from "./helpers.ts";

const bytes = (text: string) => new TextEncoder().encode(text);
const text = (held: Uint8Array | undefined) =>
	held === undefined ? undefined : new TextDecoder().decode(held);

describe("transcript", () => {
	it("keeps what was appended and revised across a reopen", async () => {
		const layout = await tempProject();
		const writing = new FileTranscriptStore(layout);
		await writing.append("c1", [
			{ id: "m1", type: "human", content: "hi" },
			{
				id: "m2",
				type: "ai",
				content: "hello",
				additional_kwargs: { a: { b: 1 } },
			},
		]);
		await writing.revise("c1", "m2", { a: { c: 2 } });
		const reading = new FileTranscriptStore(layout);
		expect(await reading.read("c1")).toEqual([
			{ id: "m1", type: "human", content: "hi" },
			{
				id: "m2",
				type: "ai",
				content: "hello",
				additional_kwargs: { a: { b: 1, c: 2 } },
			},
		]);
	});

	it("refuses to revise a message it does not hold", async () => {
		const layout = await tempProject();
		await expect(
			new FileTranscriptStore(layout).revise("c1", "nope", {}),
		).rejects.toThrow(/nope/);
	});
});

describe("chats and workspace", () => {
	it("lists chats newest first and hides archived ones", async () => {
		const layout = await tempProject();
		let now = 1;
		const chats = new FileChats(layout, { now: () => now++ });
		const older = await chats.create("older");
		const newer = await chats.create("newer");
		const workspace = new FileWorkspaceStore(
			layout,
			chats,
			new FileTranscriptStore(layout),
		);
		await workspace.archive(older.id);
		expect(
			(await workspace.chats({ limit: 10 })).chats.map((c) => c.id),
		).toEqual([newer.id]);
		expect(
			(await workspace.chats({ limit: 10, archived: true })).chats.map(
				(c) => c.title,
			),
		).toEqual(["older"]);
	});

	it("writes a chosen model and a new name into salsal.ptc", async () => {
		const layout = await tempProject();
		const workspace = new FileWorkspaceStore(
			layout,
			new FileChats(layout),
			new FileTranscriptStore(layout),
		);
		await workspace.rename("renamed");
		await workspace.choose("openrouter/openai/gpt-6-luna");
		expect(await readConfig(layout.config)).toMatchObject({
			name: "renamed",
			provider: "openrouter",
			model: "openai/gpt-6-luna",
		});
		expect((await workspace.settings()).model).toBe(
			"openrouter/openai/gpt-6-luna",
		);
	});

	it("refuses a model it does not offer", async () => {
		const layout = await tempProject();
		const workspace = new FileWorkspaceStore(
			layout,
			new FileChats(layout),
			new FileTranscriptStore(layout),
		);
		await expect(workspace.choose("acme/model")).rejects.toThrow(/acme/);
	});
});

describe("source folder", () => {
	it("keeps sources across a reopen and forgets a removed one", async () => {
		const layout = await tempProject();
		await new FileSourceFolder(layout.root).write(
			"local",
			"sub-agents",
			"scout.ptc",
			"(agent scout)",
		);
		const reopened = new FileSourceFolder(layout.root);
		expect(await reopened.list("local", "sub-agents")).toEqual(["scout.ptc"]);
		expect(await reopened.read("local", "sub-agents", "scout.ptc")).toBe(
			"(agent scout)",
		);
		expect(await reopened.remove("local", "sub-agents", "scout.ptc")).toBe(
			true,
		);
		expect(await reopened.list("local", "sub-agents")).toEqual([]);
	});
});

describe("knowledge", () => {
	it("bins a replaced file and restores it under a free name", async () => {
		const layout = await tempProject();
		const store = new FileKnowledgeStore(layout);
		await store.write("knowledge", "notes.md", bytes("one"), "text/markdown");
		await store.write("knowledge", "notes.md", bytes("two"), "text/markdown");
		expect(text(await store.read("knowledge", "notes.md"))).toBe("two");
		expect(await store.binned()).toEqual([
			{ name: "notes.md", from: "knowledge" },
		]);
		const restored = await new FileKnowledgeStore(layout).restore("notes.md");
		expect(restored.name).not.toBe("notes.md");
		expect(text(await store.read("knowledge", restored.name))).toBe("one");
	});

	it("keeps an attachment as knowledge", async () => {
		const layout = await tempProject();
		const store = new FileKnowledgeStore(layout);
		const name = await store.write(
			"attachments",
			"photo.png",
			bytes("png"),
			"image/png",
		);
		await store.keep(name);
		expect(await store.names("knowledge")).toEqual(["photo.png"]);
		expect(await store.names("attachments")).toEqual([]);
	});

	it("refuses a name that would leave its folder", async () => {
		const layout = await tempProject();
		await expect(
			new FileKnowledgeStore(layout).write(
				"knowledge",
				"../escape",
				bytes("x"),
				"text/plain",
			),
		).rejects.toThrow(/escape/);
	});
});

describe("views", () => {
	it("keeps a drawn view per chat and marks it expired", async () => {
		const layout = await tempProject();
		const node = { tag: "text", props: { text: "hi" }, children: [] };
		await new FileViews(layout).forChat("c1").put({ viewId: "v1", node });
		const reading = new FileViews(layout);
		expect(await reading.get("c1", "v1")).toEqual({ node, expired: false });
		expect(await reading.get("c2", "v1")).toBeUndefined();
		await reading.forChat("c1").expire("v1");
		expect((await new FileViews(layout).get("c1", "v1"))?.expired).toBe(true);
	});

	it("tells a watcher which view changed", async () => {
		const layout = await tempProject();
		const views = new FileViews(layout);
		const seen: string[] = [];
		views.watch((chatId, viewId) => seen.push(`${chatId}/${viewId}`));
		await views.forChat("c1").put({
			viewId: "v1",
			node: { tag: "text", props: { text: "hi" }, children: [] },
		});
		expect(seen).toEqual(["c1/v1"]);
	});
});

import { readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { viewKind } from "@repo/journal-catalog/view";
import { view } from "@repo/shared/journal";
import { describe, expect, it } from "vitest";
import { projectExtensions } from "../src/extensions.ts";
import { readPreferences } from "../src/project/preferences.ts";
import { FileViews } from "../src/stores/view-store.ts";
import { openProject } from "../src/threads.ts";
import { ranOutput } from "../src/view/chat-feed.ts";
import { openChatRepl, tempProject } from "./helpers.ts";

describe("a chat's REPL on files", () => {
	it("resumes its definitions after it is rebuilt", async () => {
		const layout = await tempProject();
		const first = await openChatRepl(layout, "chat-1");
		await first.repl.eval("(setq x 41)");
		await first.repl.recover();
		const second = await openChatRepl(layout, "chat-1");
		expect(await second.repl.eval("(+ x 1)")).toContain("42");
	});

	it("keeps one chat's definitions out of another", async () => {
		const layout = await tempProject();
		const first = await openChatRepl(layout, "chat-1");
		await first.repl.eval("(setq only-here 1)");
		await first.repl.recover();
		const other = await openChatRepl(layout, "chat-2");
		expect(await other.repl.eval("(+ only-here 1)")).toMatch(/void variable/);
	});

	it("loads defs/ into every chat, over what the image held", async () => {
		const layout = await tempProject();
		const first = await openChatRepl(layout, "chat-1");
		await first.repl.eval('(setq greeting "from the image")');
		await first.repl.recover();
		await writeFile(
			join(layout.defs, "greeting.ptc"),
			'(setq greeting "from defs")',
		);
		const second = await openChatRepl(layout, "chat-1");
		expect(await second.repl.eval('(concat greeting "!")')).toContain(
			"from defs!",
		);
	});

	it("reports a def file that fails", async () => {
		const layout = await tempProject();
		await writeFile(join(layout.defs, "broken.ptc"), "(car 1)");
		const { failures } = await openChatRepl(layout, "chat-1");
		expect(failures.map((failure) => failure.file)).toEqual(["broken.ptc"]);
	});

	it("writes a remembered memory into memory/", async () => {
		const layout = await tempProject();
		const { repl } = await openChatRepl(layout, "chat-1");
		await repl.eval('(memory/remember "deploy" "run task up first")');
		expect(await readdir(layout.memory)).toEqual(["deploy.ptc"]);
	});

	it("stores a drawn view, and a click on it redraws it in place", async () => {
		const layout = await tempProject();
		const { repl } = await openChatRepl(layout, "chat-1");
		const drawn = await repl.evalOutput(
			'(ui/render (ui/button "go" (lambda () (ui/render (ui/text "clicked")))))',
			"test",
		);
		const ref = view(drawn.entries, viewKind);
		if (ref === undefined) throw new Error("no view was drawn");
		const views = new FileViews(layout);
		const button = (await views.get("chat-1", ref.viewId))?.node;
		expect(button?.tag).toBe("button");
		await repl.invokeUi(String(button?.props.action), {});
		expect((await views.get("chat-1", ref.viewId))?.node).toMatchObject({
			tag: "text",
			props: { text: "clicked" },
		});
	});

	it("writes a preference the agent sets into preferences.ptc", async () => {
		const layout = await tempProject();
		const { repl } = await openChatRepl(layout, "chat-1");
		await repl.eval("(preferences/set :input '(:lisp nil))");
		expect((await readPreferences(layout.preferences)).input?.lisp).toBe(false);
	});

	it("runs the forms a user types and keeps what they printed", async () => {
		const layout = await tempProject();
		const project = openProject({ layout, roster: projectExtensions });
		const chat = await project.chats.create();
		const typed = async (id: string, text: string) => {
			const posted = await project.threads
				.get(chat.id)
				.post({ kind: "user", id, text, forms: true });
			await posted.ended;
		};
		await typed("m1", "(quietly (+ 1 2))");
		await typed("m2", "(quietly (car 1))");
		const [added, failed] = (await project.transcripts.messages(chat.id))
			.filter((message) => message.type === "tool")
			.map(ranOutput);
		expect(added).toMatchObject({ output: "3", failed: false });
		expect(failed?.failed).toBe(true);
		expect(failed?.failure).toMatch(/list expected/);
	});
});

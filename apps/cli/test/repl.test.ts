import { readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { ranOutput } from "@repo/chat-client";
import { recognizedKind } from "@repo/journal-catalog/memory";
import { viewKind } from "@repo/journal-catalog/view";
import { view } from "@repo/shared/journal";
import type { SystemOneModel } from "@repo/shared/system-one";
import { describe, expect, it } from "vitest";
import { projectExtensions } from "../src/extensions.ts";
import { readConfig } from "../src/project/config.ts";
import { upgradeLayout } from "../src/project/init.ts";
import { readPreferences } from "../src/project/preferences.ts";
import { FileViews } from "../src/stores/view-store.ts";
import { openProject } from "../src/threads.ts";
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
		await repl.eval(
			'(memory/remember "deploy" "run task up first" :when "the agent is about to deploy")',
		);
		expect(await readdir(layout.memory)).toEqual(["deploy.ptc"]);
		const listed = await repl.eval("(memory/remembered)");
		expect(listed).toContain('"deploy"');
		expect(listed).not.toContain('"internal/');
	});

	it("fires a project :when memory through System One recognition", async () => {
		const layout = await tempProject();
		const systemOne: SystemOneModel = {
			provider: "openrouter",
			model: "stub/jev",
			async judge({ questions }) {
				const answers: Record<
					string,
					| { type: "noul"; noul: number }
					| {
							type: "choice";
							choice: string;
							confidence: number;
							probabilities: Record<string, number>;
					  }
				> = {};
				for (const [id, question] of Object.entries(questions)) {
					if (question.type === "noul") {
						answers[id] = { type: "noul", noul: 0 };
					} else if (question.type === "choice") {
						const matched = "deploy" in question.criteria;
						answers[id] = {
							type: "choice",
							choice: matched ? "deploy" : "none",
							confidence: 0.95,
							probabilities: matched ? { deploy: 0.95 } : {},
						};
					}
				}
				return { answers, model: "stub/jev" };
			},
		};
		const { repl } = await openChatRepl(layout, "chat-1", (scope) =>
			projectExtensions(scope, systemOne),
		);
		await repl.eval(
			'(memory/remember "deploy" "run task up first" :when "the agent is about to deploy")',
		);
		repl.seed([{ role: "user", content: "deploy the service" }], 0);
		const { notes, entries } = await repl.beginStep();
		expect(notes.map((note) => note.content).join("")).toContain(
			"deploy: run task up first",
		);
		expect(view(entries, recognizedKind)[0]?.fired?.map((m) => m.key)).toEqual([
			"deploy",
		]);
		expect(await repl.eval('(memory/builtins "ai")')).toContain(
			'"internal/ai/identity"',
		);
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

	it("changes preferences.ptc through the preferences form it holds", async () => {
		const layout = await tempProject();
		const { repl } = await openChatRepl(layout, "chat-1");
		await repl.eval("(preferences :panel-motion nil)");
		expect((await readPreferences(layout.preferences)).panelMotion).toBe(false);
		expect(await repl.eval("(get-in (preferences) :panel-motion)")).toMatch(
			/nil/,
		);
	});

	it("reads salsal.ptc back through the project form it holds", async () => {
		const layout = await tempProject("my-agent");
		const { repl } = await openChatRepl(layout, "chat-1");
		const config = await readConfig(layout.config);
		expect(await repl.eval("(get-in (project) :name)")).toContain("my-agent");
		expect(await repl.eval("(get-in (project) :provider)")).toContain(
			config.provider,
		);
		expect(await repl.eval("(get-in (project) :model)")).toContain(
			config.model,
		);
	});

	it("recalls a memory an older salsal wrote, once the layout is upgraded", async () => {
		const layout = await tempProject();
		await writeFile(
			join(layout.memory, "deploy.ptc"),
			`(memory "deploy" :body "run task up first" :links nil :score 1.0 :used 0.0 :last-used ${Date.now()}.0)\n`,
		);
		await writeFile(layout.version, "2\n");
		await upgradeLayout(layout);
		const { repl } = await openChatRepl(layout, "chat-1");
		expect(
			await repl.eval('(if (assoc "deploy" (memories)) "kept" "lost")'),
		).toContain("kept");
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

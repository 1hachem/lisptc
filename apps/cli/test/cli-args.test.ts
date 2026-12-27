import { describe, expect, it } from "vitest";
import { projectExtensions } from "../src/extensions.ts";
import {
	parseCliArgs,
	type RunCommand,
	resolveFlags,
	resolveSession,
} from "../src/main.ts";
import { openProject } from "../src/threads.ts";
import { Session } from "../src/view/session.ts";
import { tempProject } from "./helpers.ts";

function asRun(argv: readonly string[]): RunCommand {
	const parsed = parseCliArgs(argv);
	if (parsed.kind !== "run")
		throw new Error(`expected run, got ${parsed.kind}`);
	return parsed;
}

describe("parseCliArgs", () => {
	it("parses default, prompt, print, continue, and resume shapes", () => {
		expect(asRun([])).toMatchObject({
			print: false,
			continue: false,
			forkSession: false,
			outputFormat: "text",
		});
		expect(asRun(["explain", "this"]).prompt).toBe("explain this");
		expect(asRun(["-p", "hello"])).toMatchObject({
			print: true,
			prompt: "hello",
		});
		const barePrint = asRun(["-p"]);
		expect(barePrint.print).toBe(true);
		expect(barePrint.prompt).toBeUndefined();
		expect(asRun(["-c", "-p", "follow up"])).toMatchObject({
			continue: true,
			print: true,
			prompt: "follow up",
		});
		expect(asRun(["-r"])).toMatchObject({ resume: { kind: "pick" } });
		expect(asRun(["--resume", "--fork-session"])).toMatchObject({
			resume: { kind: "pick" },
			forkSession: true,
		});
		expect(asRun(["-r", "abc123", "more context"])).toMatchObject({
			resume: { kind: "target", value: "abc123" },
			prompt: "more context",
		});
		expect(asRun(["--resume=deploy"])).toMatchObject({
			resume: { kind: "target", value: "deploy" },
		});
	});

	it("parses subcommands and scripting flags", () => {
		expect(parseCliArgs(["init", "my-dir"])).toEqual({
			kind: "init",
			dir: "my-dir",
		});
		expect(parseCliArgs(["repl", "a.ptc", "-"])).toEqual({
			kind: "repl",
			args: ["a.ptc", "-"],
		});
		expect(parseCliArgs(["sessions", "--project", "/tmp/p"])).toEqual({
			kind: "sessions",
			project: "/tmp/p",
		});
		expect(parseCliArgs(["ls"])).toEqual({ kind: "sessions" });
		expect(parseCliArgs(["-v"])).toEqual({ kind: "version" });
		expect(parseCliArgs(["-h"])).toEqual({ kind: "help" });
		expect(
			asRun([
				"-p",
				"-m",
				"openai/gpt-5",
				"--max-steps",
				"4",
				"--no-forms",
				"--output-format",
				"json",
				"-n",
				"audit",
				"--",
				"-literal",
			]),
		).toMatchObject({
			print: true,
			model: "openai/gpt-5",
			maxSteps: 4,
			runsForms: false,
			outputFormat: "json",
			name: "audit",
			prompt: "-literal",
		});
	});

	it("rejects conflicting or malformed flags", () => {
		expect(() => parseCliArgs(["-c", "-r"])).toThrow(/cannot combine/);
		expect(() => parseCliArgs(["--fork-session"])).toThrow(/requires/);
		expect(() => parseCliArgs(["--max-steps", "0"])).toThrow(
			/positive integer/,
		);
		expect(() => parseCliArgs(["--output-format", "yaml"])).toThrow(
			/unknown output format/,
		);
	});
});

describe("resolveFlags", () => {
	it("splits provider/model shorthand when provider is omitted", () => {
		expect(resolveFlags({ model: "openrouter/openai/gpt-6-luna" })).toEqual({
			provider: "openrouter",
			model: "openai/gpt-6-luna",
		});
		expect(resolveFlags({ model: "openai/gpt-6-luna" })).toEqual({
			model: "openai/gpt-6-luna",
		});
		expect(
			resolveFlags({ provider: "digitalocean", model: "glm-5.3-flash" }),
		).toEqual({
			provider: "digitalocean",
			model: "glm-5.3-flash",
		});
	});
});

describe("resolveSession", () => {
	it("opens a new session by default, continues latest with -c, and forks with --fork-session", async () => {
		const layout = await tempProject();
		const session = new Session(
			openProject({ layout, roster: projectExtensions }),
		);
		const first = await session.newChat("deploy fix");
		await session.project.transcripts.append(first.id, [
			{ id: "h1", type: "human", content: "ship it" },
		]);

		const fresh = await resolveSession(
			session,
			asRun(["-n", "fresh session"]),
			false,
		);
		expect(fresh.chat.id).not.toBe(first.id);
		expect(fresh.chat.title).toBe("fresh session");

		const continued = await resolveSession(session, asRun(["-c"]), false);
		expect(continued.chat.id).toBe(fresh.chat.id);

		const resumedByPrefix = await resolveSession(
			session,
			asRun(["-r", first.id.slice(0, 8)]),
			false,
		);
		expect(resumedByPrefix.chat.id).toBe(first.id);

		const resumedByQuery = await resolveSession(
			session,
			asRun(["-r", "deploy"]),
			false,
		);
		expect(resumedByQuery.chat.id).toBe(first.id);

		const forked = await resolveSession(
			session,
			asRun(["-r", first.id, "--fork-session", "-n", "branch"]),
			false,
		);
		expect(forked.chat.id).not.toBe(first.id);
		expect(forked.chat.title).toBe("branch");
		expect(
			(await session.messages(forked.chat.id)).map((m) => m.content),
		).toEqual(["ship it"]);
	});

	it("opens the picker for bare -r in TUI and rejects it in headless mode", async () => {
		const layout = await tempProject();
		const session = new Session(
			openProject({ layout, roster: projectExtensions }),
		);
		await session.newChat("alpha");

		const picked = await resolveSession(session, asRun(["-r"]), false);
		expect(picked.openResume).toBe("");

		await expect(
			resolveSession(session, asRun(["-r", "-p", "hi"]), true),
		).rejects.toThrow(/requires a session id or query/);
	});
});

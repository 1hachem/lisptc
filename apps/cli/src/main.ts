#!/usr/bin/env bun
import { readFileSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import { text } from "node:stream/consumers";
import { fileURLToPath } from "node:url";
import { isProviderName } from "@repo/shared/providers";
import { projectExtensions } from "./extensions.ts";
import { type ConfigFlags, readConfig, withFlags } from "./project/config.ts";
import { initProject, upgradeLayout } from "./project/init.ts";
import { findProject, layoutOf } from "./project/layout.ts";
import { runRepl } from "./repl.ts";
import type { ChatRecord } from "./stores/chats.ts";
import { modelName } from "./stores/workspace-store.ts";
import { openProject } from "./threads.ts";
import { since } from "./view/commands.ts";
import { Session } from "./view/session.ts";

export type OutputFormat = "text" | "json" | "stream-json";

export type ResumeOption =
	| { readonly kind: "pick" }
	| { readonly kind: "target"; readonly value: string };

export interface RunCommand {
	readonly kind: "run";
	readonly prompt?: string;
	readonly print: boolean;
	readonly continue: boolean;
	readonly resume?: ResumeOption;
	readonly forkSession: boolean;
	readonly name?: string;
	readonly project?: string;
	readonly provider?: string;
	readonly model?: string;
	readonly maxSteps?: number;
	readonly runsForms?: boolean;
	readonly outputFormat: OutputFormat;
}

export type CliCommand =
	| { readonly kind: "help" }
	| { readonly kind: "version" }
	| { readonly kind: "repl"; readonly args: readonly string[] }
	| { readonly kind: "init"; readonly dir?: string }
	| { readonly kind: "sessions"; readonly project?: string }
	| RunCommand;

export const USAGE = `salsal: the agent and its REPL in a terminal

usage:
  salsal [options] [prompt]         start a new session in the terminal (optionally sending prompt)
  salsal -p [options] [prompt]      run headless, print output, and exit (reads stdin if prompt is "-" or omitted)
  salsal -c [options] [prompt]      continue the most recent session
  salsal -r [id|query] [options]    resume a session (opens the picker when no target is given)
  salsal sessions [--project <dir>] list sessions in the project
  salsal init [dir]                 start a project in dir (default: the current directory)
  salsal repl [file.ptc ...] [-]    a plain REPL, outside any project

options:
  -p, --print                       run headless and exit; also implied when stdin/stdout is not a TTY
  -c, --continue                    continue the most recent open session
  -r, --resume [id|query]           resume a session by id, id prefix, or search query (or open picker)
  --fork-session                    fork the continued or resumed session into a new chat
  -n, --name <title>                set the session title
  -m, --model <id>                  override the model for this run (accepts provider/model shorthand)
  --provider <name>                 override the provider in salsal.ptc for this run
  --project <dir>                   the project root, instead of searching up from here
  --max-steps <n>                   cap the number of agent steps for this run
  --no-forms                        disable inline Lisp form evaluation for this run
  --output-format <format>          headless output format: text (default), json, or stream-json
  -v, --version                     show version
  -h, --help                        show this

repl:
  Each file runs in order on one interpreter; a trailing "-" (the default with no
  files) drops into a prompt afterwards. Relative paths resolve against the
  directory pnpm was invoked from. At the prompt, text around the forms is prose;
  a .ptc file is read strictly. A call that waits for approval asks y/N at the
  prompt, and stops a file instead.
  --attach                          forward input to the shared session REPL (pnpm repl:attach)
  --kill [name]                     stop the named (or default, cwd-keyed) session server
                                    (pnpm repl:kill)`;

const OUTPUT_FORMATS: ReadonlySet<string> = new Set([
	"text",
	"json",
	"stream-json",
]);

function readVersion(): string {
	const raw = readFileSync(new URL("../package.json", import.meta.url), "utf8");
	const parsed = JSON.parse(raw) as { version?: unknown };
	return typeof parsed.version === "string" ? parsed.version : "0.0.0";
}

function needValue(
	argv: readonly string[],
	at: number,
	flag: string,
	inline?: string,
): { readonly value: string; readonly next: number } {
	if (inline !== undefined) return { value: inline, next: at };
	const value = argv[at + 1];
	if (value === undefined) throw new Error(`missing value for ${flag}`);
	return { value, next: at + 1 };
}

function parsePositiveInt(raw: string, flag: string): number {
	const value = Number(raw);
	if (!Number.isInteger(value) || value <= 0)
		throw new Error(`${flag} expects a positive integer, got "${raw}"`);
	return value;
}

interface ParsedFlags {
	print: boolean;
	continue: boolean;
	resume?: ResumeOption;
	forkSession: boolean;
	name?: string;
	project?: string;
	provider?: string;
	model?: string;
	maxSteps?: number;
	runsForms?: boolean;
	outputFormat: OutputFormat;
	help: boolean;
	version: boolean;
	readonly positionals: string[];
}

function emptyFlags(): ParsedFlags {
	return {
		print: false,
		continue: false,
		forkSession: false,
		outputFormat: "text",
		help: false,
		version: false,
		positionals: [],
	};
}

function parseResumeFlag(
	argv: readonly string[],
	at: number,
	inline?: string,
): { readonly resume: ResumeOption; readonly next: number } {
	if (inline !== undefined) {
		return {
			resume:
				inline === "" ? { kind: "pick" } : { kind: "target", value: inline },
			next: at,
		};
	}
	const peek = argv[at + 1];
	if (peek !== undefined && !peek.startsWith("-"))
		return { resume: { kind: "target", value: peek }, next: at + 1 };
	return { resume: { kind: "pick" }, next: at };
}

function parseOutputFormat(raw: string): OutputFormat {
	if (!OUTPUT_FORMATS.has(raw))
		throw new Error(
			`unknown output format "${raw}" (expected text, json, or stream-json)`,
		);
	return raw as OutputFormat;
}

const VALUE_SETTERS: Record<
	string,
	(state: ParsedFlags, value: string) => void
> = {
	"-n": (state, value) => {
		state.name = value;
	},
	"--name": (state, value) => {
		state.name = value;
	},
	"--project": (state, value) => {
		state.project = value;
	},
	"--provider": (state, value) => {
		state.provider = value;
	},
	"-m": (state, value) => {
		state.model = value;
	},
	"--model": (state, value) => {
		state.model = value;
	},
	"--max-steps": (state, value) => {
		state.maxSteps = parsePositiveInt(value, "--max-steps");
	},
	"--output-format": (state, value) => {
		state.outputFormat = parseOutputFormat(value);
	},
};

const BOOL_SETTERS: Record<string, (state: ParsedFlags) => void> = {
	"-h": (state) => {
		state.help = true;
	},
	"--help": (state) => {
		state.help = true;
	},
	"-v": (state) => {
		state.version = true;
	},
	"--version": (state) => {
		state.version = true;
	},
	"-p": (state) => {
		state.print = true;
	},
	"--print": (state) => {
		state.print = true;
	},
	"-c": (state) => {
		state.continue = true;
	},
	"--continue": (state) => {
		state.continue = true;
	},
	"--fork-session": (state) => {
		state.forkSession = true;
	},
	"--no-forms": (state) => {
		state.runsForms = false;
	},
};

function applyFlagToken(
	state: ParsedFlags,
	argv: readonly string[],
	at: number,
	token: string,
): number {
	const eq = token.startsWith("--") ? token.indexOf("=") : -1;
	const flag = eq === -1 ? token : token.slice(0, eq);
	const inline = eq === -1 ? undefined : token.slice(eq + 1);

	if (flag === "-r" || flag === "--resume") {
		const parsed = parseResumeFlag(argv, at, inline);
		state.resume = parsed.resume;
		return parsed.next;
	}
	const boolSetter = BOOL_SETTERS[flag];
	if (boolSetter !== undefined) {
		boolSetter(state);
		return at;
	}
	const valueSetter = VALUE_SETTERS[flag];
	if (valueSetter !== undefined) {
		const parsed = needValue(argv, at, flag, inline);
		valueSetter(state, parsed.value);
		return parsed.next;
	}
	throw new Error(`unknown option ${flag}\n\n${USAGE}`);
}

function subcommandOf(state: ParsedFlags): CliCommand | undefined {
	if (
		state.print ||
		state.continue ||
		state.resume !== undefined ||
		state.forkSession
	)
		return undefined;
	const [first, second] = state.positionals;
	if (first === "init")
		return { kind: "init", ...(second === undefined ? {} : { dir: second }) };
	if (first === "sessions" || first === "ls")
		return {
			kind: "sessions",
			...(state.project === undefined ? {} : { project: state.project }),
		};
	return undefined;
}

function toRunCommand(state: ParsedFlags): RunCommand {
	const prompt =
		state.positionals.length > 0 ? state.positionals.join(" ") : undefined;
	const out: Record<string, unknown> = {
		kind: "run",
		print: state.print,
		continue: state.continue,
		forkSession: state.forkSession,
		outputFormat: state.outputFormat,
	};
	for (const [key, value] of Object.entries({
		prompt,
		resume: state.resume,
		name: state.name,
		project: state.project,
		provider: state.provider,
		model: state.model,
		maxSteps: state.maxSteps,
		runsForms: state.runsForms,
	})) {
		if (value !== undefined) out[key] = value;
	}
	return out as unknown as RunCommand;
}

export function parseCliArgs(argv: readonly string[]): CliCommand {
	if (argv[0] === "repl") {
		if (argv.includes("--help") || argv.includes("-h")) return { kind: "help" };
		return { kind: "repl", args: argv.slice(1) };
	}

	const state = emptyFlags();
	for (let at = 0; at < argv.length; at++) {
		const token = argv[at];
		if (token === undefined) continue;
		if (token === "--") {
			state.positionals.push(...argv.slice(at + 1));
			break;
		}
		if (!token.startsWith("-") || token === "-") {
			state.positionals.push(token);
			continue;
		}
		at = applyFlagToken(state, argv, at, token);
	}

	if (state.help) return { kind: "help" };
	if (state.version) return { kind: "version" };
	const subcommand = subcommandOf(state);
	if (subcommand !== undefined) return subcommand;

	if (state.continue && state.resume !== undefined)
		throw new Error("cannot combine --continue and --resume");
	if (state.forkSession && !state.continue && state.resume === undefined)
		throw new Error("--fork-session requires --continue or --resume");

	return toRunCommand(state);
}

export function resolveFlags(values: {
	readonly provider?: string;
	readonly model?: string;
}): ConfigFlags {
	let provider = values.provider;
	let model = values.model;
	if (provider === undefined && model !== undefined) {
		const slash = model.indexOf("/");
		if (slash > 0) {
			const maybeProvider = model.slice(0, slash);
			if (isProviderName(maybeProvider)) {
				provider = maybeProvider;
				model = model.slice(slash + 1);
			}
		}
	}
	if (provider !== undefined && !isProviderName(provider))
		throw new Error(`unknown provider ${provider}`);
	return {
		...(provider === undefined ? {} : { provider }),
		...(model === undefined ? {} : { model }),
	};
}

async function resolveResume(
	session: Session,
	resume: ResumeOption,
	headlessMode: boolean,
): Promise<{ readonly chat: ChatRecord; readonly openResume?: string }> {
	if (resume.kind === "pick") {
		if (headlessMode)
			throw new Error(
				"--resume requires a session id or query in headless (-p) mode",
			);
		return { chat: await session.latestOrNew(), openResume: "" };
	}
	const found = await session.findChat(resume.value);
	if (found.match !== undefined) return { chat: found.match };
	if (headlessMode) {
		throw new Error(
			found.matches.length === 0
				? `no session matching "${resume.value}"`
				: `multiple sessions match "${resume.value}"; pass an exact session id`,
		);
	}
	return { chat: await session.latestOrNew(), openResume: resume.value };
}

export async function resolveSession(
	session: Session,
	command: RunCommand,
	headlessMode: boolean,
): Promise<{ readonly chat: ChatRecord; readonly openResume?: string }> {
	const resolved = command.continue
		? { chat: await session.latestOrNew() }
		: command.resume !== undefined
			? await resolveResume(session, command.resume, headlessMode)
			: { chat: await session.newChat(command.name) };

	if (resolved.openResume !== undefined) return resolved;

	let chat = resolved.chat;
	if (command.forkSession) {
		chat = await session.forkChat(chat.id, command.name);
	} else if (
		command.name !== undefined &&
		(command.continue || command.resume !== undefined)
	) {
		chat = await session.rename(chat.id, command.name);
	}
	return { chat };
}

async function flushStream(stream: NodeJS.WriteStream): Promise<void> {
	await new Promise<void>((done) => stream.write("", () => done()));
}

async function headless(
	session: Session,
	chat: ChatRecord,
	message: string,
	format: OutputFormat,
): Promise<void> {
	if (message.trim() === "") throw new Error(`no message to send\n\n${USAGE}`);
	console.log = () => {};
	if (format === "text") {
		const { failed } = await session.stream(chat.id, message, {
			stdout: (chunk) => {
				process.stdout.write(chunk);
			},
			stderr: (chunk) => {
				process.stderr.write(chunk);
			},
		});
		await flushStream(process.stdout);
		await flushStream(process.stderr);
		process.exit(failed ? 1 : 0);
	}
	if (format === "stream-json") {
		const result = await session.stream(
			chat.id,
			message,
			{ stdout: () => {}, stderr: () => {} },
			(event) => {
				process.stdout.write(`${JSON.stringify(event)}\n`);
			},
		);
		process.stdout.write(
			`${JSON.stringify({
				event: "done",
				data: {
					chatId: chat.id,
					failed: result.failed,
					outcome: result.outcome,
				},
			})}\n`,
		);
		await flushStream(process.stdout);
		process.exit(result.failed ? 1 : 0);
	}
	const result = await session.stream(chat.id, message, {
		stdout: () => {},
		stderr: () => {},
	});
	process.stdout.write(
		`${JSON.stringify({
			chatId: chat.id,
			failed: result.failed,
			outcome: result.outcome,
			messages: result.added,
		})}\n`,
	);
	await flushStream(process.stdout);
	process.exit(result.failed ? 1 : 0);
}

async function listSessions(projectDir: string | undefined): Promise<void> {
	const layout =
		projectDir === undefined
			? findProject(process.cwd())
			: layoutOf(projectDir);
	await upgradeLayout(layout);
	const project = openProject({ layout, roster: projectExtensions });
	const chats = await project.chats.list();
	if (chats.length === 0) {
		console.log("no sessions in this project yet");
		return;
	}
	const now = Date.now();
	for (const chat of chats) {
		const tag = chat.archived === true ? " [archived]" : "";
		console.log(
			`${chat.id.slice(0, 8)}  ${since(chat.active, now).padEnd(10)}  ${chat.title}${tag}`,
		);
	}
}

async function main(argv: string[]): Promise<void> {
	const parsed = parseCliArgs(argv);
	switch (parsed.kind) {
		case "help":
			console.log(USAGE);
			return;
		case "version":
			console.log(readVersion());
			return;
		case "repl":
			await runRepl([...parsed.args]);
			return;
		case "init": {
			const layout = await initProject(parsed.dir ?? process.cwd());
			console.log(`started a salsal project in ${layout.root}`);
			return;
		}
		case "sessions":
			await listSessions(parsed.project);
			return;
		case "run":
			break;
	}

	const layout =
		parsed.project === undefined
			? findProject(process.cwd())
			: layoutOf(parsed.project);
	await upgradeLayout(layout);
	const flags = resolveFlags(parsed);
	const config = withFlags(await readConfig(layout.config), flags);
	const project = openProject({
		layout,
		roster: projectExtensions,
		flags,
		...(parsed.maxSteps === undefined ? {} : { maxSteps: parsed.maxSteps }),
		...(parsed.runsForms === undefined ? {} : { runsForms: parsed.runsForms }),
		onDefFailure: (_chatId, failures) => {
			for (const { file, failure } of failures)
				console.error(`defs/${file}: ${failure}`);
		},
	});
	const session = new Session(project);
	const terminal =
		process.stdin.isTTY === true && process.stdout.isTTY === true;
	const headlessMode = parsed.print || !terminal;
	const { chat, openResume } = await resolveSession(
		session,
		parsed,
		headlessMode,
	);
	if (headlessMode) {
		const message =
			parsed.prompt === undefined || parsed.prompt === "-"
				? await text(process.stdin)
				: parsed.prompt;
		await headless(session, chat, message, parsed.outputFormat);
		return;
	}
	const { runTui } = await import("./ui/run.tsx");
	await runTui(session, chat, modelName(config), {
		...(parsed.prompt === undefined ? {} : { initialPrompt: parsed.prompt }),
		...(openResume === undefined ? {} : { openResume }),
	});
}

function isDirectRun(): boolean {
	const entry = process.argv[1];
	if (entry === undefined) return false;
	const self = fileURLToPath(import.meta.url);
	try {
		return realpathSync(entry) === realpathSync(self);
	} catch {
		return resolve(entry) === resolve(self);
	}
}

if (isDirectRun()) {
	main(process.argv.slice(2)).catch((error: unknown) => {
		console.error(error instanceof Error ? error.message : String(error));
		process.exit(1);
	});
}

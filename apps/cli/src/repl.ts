import { fileURLToPath } from "node:url";
import { replEnv } from "@repo/env/repl";
import { ConversationInterpreter, note } from "@repo/interpreter/conversation";
import { setExit } from "@repo/interpreter/core-builtins";
import { EvalException, StepHold } from "@repo/interpreter/errors";
import {
	bufferSink,
	type Hitch,
	hitch,
	type Printed,
	printed,
	type Sink,
} from "@repo/interpreter/journal";
import { boot, runAsync } from "@repo/interpreter/lisp";
import { EndOfFile, Unspecified } from "@repo/interpreter/objects";
import { str } from "@repo/interpreter/print";
import { Reader } from "@repo/interpreter/reader";
import { openSession } from "@repo/interpreter/session";
import type { Ask, AskChoice } from "@repo/journal-catalog/asks";
import { openAsks, question, runAsking } from "@repo/repl/asks";
import type { Repl } from "@repo/repl/repl";
import {
	connectOrSpawn,
	killSession,
	socketPathFor,
} from "@repo/repl/session-server";
import { formsOnly } from "@repo/shared/lisp-forms";
import { cliExtensions } from "./extensions.ts";

const SESSION_ENTRY = fileURLToPath(new URL("./session.ts", import.meta.url));

let readLine: (prompt: string) => Promise<string | null>;

const write = (s: string): void => {
	process.stdout.write(s);
};

const stdoutSink = (): Sink => ({
	send(e) {
		if (e.kind === printed.name) {
			const p = e.value as Printed;
			if (p.to.includes("user")) write(p.text);
		} else if (e.kind === hitch.name) {
			const n = e.value as Hitch;
			if (n.kind === "skipped") write(`skipped ${n.text}\n`);
		}
		return true;
	},
});

class InteractiveRepl implements Repl {
	private currentInterp: ConversationInterpreter;
	private readonly extensions = cliExtensions();
	private readonly hooks = openSession(this.extensions);
	private stepping = false;
	private depth = 0;

	constructor() {
		this.currentInterp = this.freshInterp();
	}

	get interp(): ConversationInterpreter {
		return this.currentInterp;
	}

	private freshInterp(): ConversationInterpreter {
		const interp = new ConversationInterpreter({
			extensions: this.extensions,
		});
		boot(interp);
		interp.journal.pipe(stdoutSink());
		const repl = this;
		interp.hooks.evalForm.use(function* (i, form, next) {
			if (!repl.stepping) return yield* next(i, form);
			repl.depth++;
			let value: unknown;
			try {
				value = yield* next(i, form);
			} finally {
				repl.depth--;
			}
			if (repl.depth === 0 && value !== Unspecified) write(`${str(value)}\n`);
			return value;
		});
		return interp;
	}

	reset(): void {
		this.currentInterp.dispose();
		this.currentInterp = this.freshInterp();
	}

	async readEvalPrintLoop(): Promise<void> {
		let buffer = "";
		for (;;) {
			const line = await readLine(buffer === "" ? "> " : "  ");
			if (line === null) {
				write("Goodbye\n");
				return;
			}
			buffer += `${line}\n`;
			if (!isComplete(buffer)) continue;
			const text = buffer;
			buffer = "";
			try {
				const refused = await runAsking({
					run: () => this.step(text),
					reply: (ask) => readLine(question(ask)),
					answer: (choice) => this.answer(choice),
				});
				for (const line of refused) write(`${line}\n`);
			} catch (ex) {
				if (ex instanceof EvalException) write(`${ex}\n`);
				else if (ex === EndOfFile)
					write("unbalanced expression (unexpected end of input)\n");
				else throw ex;
			}
		}
	}

	async step(code: string): Promise<readonly Ask[]> {
		const interp = this.currentInterp;
		const buffer = bufferSink();
		const detach = interp.journal.pipe(buffer);
		this.stepping = true;
		this.depth = 0;
		try {
			await this.hooks.evalStep.run(
				async (ctx) => {
					await runAsync(ctx.interp, ctx.code);
				},
				{ interp, code, author: "user" },
			);
		} catch (ex) {
			if (!(ex instanceof StepHold)) throw ex;
		} finally {
			this.stepping = false;
			detach();
			for (const { content } of buffer.collect(note)) write(`${content}\n`);
		}
		return openAsks(buffer.entries);
	}

	private async answer(choice: AskChoice): Promise<void> {
		const { action, values } = choice.answer;
		const interp = this.currentInterp;
		const buffer = bufferSink();
		const detach = interp.journal.pipe(buffer);
		try {
			await this.hooks.invoke.run(
				() => {
					throw new EvalException("no ui surface on this repl", action, false);
				},
				{ interp, action, values },
			);
		} finally {
			detach();
			for (const { content } of buffer.collect(note)) write(`${content}\n`);
		}
	}
}

export function isComplete(text: string): boolean {
	const reader = new Reader();
	reader.push(formsOnly(text));
	while (!reader.isEmpty()) {
		try {
			reader.read();
		} catch (ex) {
			if (ex === EndOfFile) return false;
			return true;
		}
	}
	return true;
}

async function attachLoop(): Promise<void> {
	const client = await connectOrSpawn(socketPathFor(), SESSION_ENTRY);
	let accum = "";
	for (;;) {
		const line = await readLine(accum === "" ? "> " : "  ");
		if (line === null) {
			write("Goodbye\n");
			client.close();
			return;
		}
		accum += `${line}\n`;
		if (accum.trim() === "") {
			accum = "";
			continue;
		}
		if (!isComplete(accum)) continue;
		const code = accum;
		accum = "";
		const refused = await runAsking({
			run: async () => {
				const { output, results, asks } = await client.step(code);
				write(output);
				for (const result of results) write(`${result}\n`);
				return asks;
			},
			reply: (ask) => readLine(question(ask)),
			answer: async (choice) => {
				write(await client.answer(choice.answer.action, choice.answer.values));
			},
		});
		for (const line of refused) write(`${line}\n`);
	}
}

function createTerminalReader(): (prompt: string) => Promise<string | null> {
	const CLEAR_SCREEN = "\x1b[2J\x1b[3J\x1b[H";
	const isTTY = process.stdin.isTTY === true;
	let rl: import("node:readline").Interface | null = null;
	let closed = false;
	let lastInput = "";
	const pending: string[] = [];
	let waiter: ((line: string | null) => void) | null = null;

	const deliver = (value: string | null) => {
		const w = waiter;
		if (w === null) return false;
		waiter = null;
		w(value);
		return true;
	};

	const ensureRl = async () => {
		if (rl !== null) return rl;
		const { createInterface } = await import("node:readline");
		rl = createInterface({
			input: process.stdin,
			output: process.stdout,
			terminal: isTTY,
			historySize: 500,
		});
		rl.on("line", (l) => {
			if (!deliver(l)) pending.push(l);
		});
		rl.on("close", () => {
			closed = true;
			deliver(null);
		});
		rl.on("SIGINT", () => {
			write("\n");
			deliver("");
		});
		return rl;
	};

	return async (prompt) => {
		const activeRl = await ensureRl();
		const line = await new Promise<string | null>((resolve) => {
			if (pending.length > 0) {
				write(prompt);
				resolve(pending.shift() as string);
				return;
			}
			if (closed) {
				resolve(null);
				return;
			}
			waiter = resolve;
			if (isTTY) {
				activeRl.setPrompt(prompt);
				activeRl.prompt();
			} else {
				write(prompt);
			}
		});
		if (line === null) return null;
		const trimmed = line.trim();
		if (trimmed === ":clear" || trimmed === "clear") {
			write(CLEAR_SCREEN);
			return "";
		}
		if (trimmed === ":up" || trimmed === "\x1b[A") {
			if (!isTTY && lastInput !== "") write(`${lastInput}\n`);
			return lastInput;
		}
		if (trimmed !== "") lastInput = line;
		return line;
	};
}

async function runReplFile(
	repl: InteractiveRepl,
	launchDir: string,
	fileName: string,
): Promise<void> {
	const fs = (await import("node:fs")).default;
	const path = await import("node:path");
	const abs = path.resolve(launchDir, fileName);
	const text = fs.readFileSync(abs, "utf8");
	repl.interp.importStack.push(path.dirname(abs));
	let asks: readonly Ask[];
	try {
		asks = await repl.step(text);
	} finally {
		repl.interp.importStack.pop();
	}
	if (asks.length > 0) {
		const held = asks.map((ask) => ask.title).join(", ");
		console.error(
			`${fileName}: ${held} waits for approval, and a file cannot ask. Run it at the prompt, or allow it in the permissions config.`,
		);
		process.exit(1);
	}
}

async function runReplItems(
	repl: InteractiveRepl,
	launchDir: string,
	items: readonly string[],
): Promise<void> {
	let started = false;
	for (const fileName of items) {
		if (fileName === "-") {
			if (!started) {
				started = true;
				await repl.readEvalPrintLoop();
			}
			continue;
		}
		if (fileName.startsWith("--")) {
			console.error(`unknown option "${fileName}" (try --help)`);
			process.exit(1);
		}
		await runReplFile(repl, launchDir, fileName);
	}
}

export async function runRepl(args: readonly string[]): Promise<void> {
	if (args.includes("--kill")) {
		const i = args.indexOf("--kill");
		const name = args[i + 1];
		const killed = await killSession(name);
		console.log(
			killed
				? `killed session${name ? ` "${name}"` : ""}`
				: `no session running${name ? ` for "${name}"` : ""}`,
		);
		return;
	}

	readLine = createTerminalReader();
	setExit(process.exit);

	if (args.includes("--attach")) {
		await attachLoop();
		return;
	}

	const repl = new InteractiveRepl();
	const launchDir = replEnv.INIT_CWD || process.cwd();
	try {
		await runReplItems(repl, launchDir, args.length > 0 ? args : ["-"]);
	} catch (ex) {
		console.log(ex);
		process.exit(1);
	}
}

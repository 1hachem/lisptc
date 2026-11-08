#!/usr/bin/env bun
import { text } from "node:stream/consumers";
import { parseArgs } from "node:util";
import { isProviderName } from "@repo/shared/providers";
import { projectExtensions } from "./extensions.ts";
import { type ConfigFlags, readConfig, withFlags } from "./project/config.ts";
import { initProject, upgradeLayout } from "./project/init.ts";
import { findProject, layoutOf } from "./project/layout.ts";
import { runRepl } from "./repl.ts";
import type { ChatRecord } from "./stores/chats.ts";
import { modelName } from "./stores/workspace-store.ts";
import { openProject } from "./threads.ts";
import { printedTurn } from "./view/headless.ts";
import { Session } from "./view/session.ts";

const USAGE = `salsal: the agent and its REPL in a terminal

usage:
  salsal [options]                  open the most recent chat of the project around you
  salsal [options] chat <id>        open one chat
  salsal [options] -p <message>     send one message, print what ran and the answer, exit
  salsal init [dir]                 start a project in dir (default: the current directory)
  salsal repl [file.ptc ...] [-]    a plain REPL, outside any project

options:
  -p, --print <message>  run headless; "-" reads the message from stdin. Without a
                         chat id it starts a new chat. When stdin or stdout is not a
                         terminal, salsal reads the message from stdin and runs headless.
  --project <dir>        the project root, instead of searching up from here
  --provider <name>      override the provider in salsal.ptc for this run
  --model <id>           override the model in salsal.ptc for this run
  -h, --help             show this

repl:
  Each file runs in order on one interpreter; a trailing "-" (the default with no
  files) drops into a prompt afterwards. Relative paths resolve against the
  directory pnpm was invoked from. At the prompt, text around the forms is prose;
  a .ptc file is read strictly. A call that waits for approval asks y/N at the
  prompt, and stops a file instead.
  --attach               forward input to the shared session REPL (pnpm repl:attach)
  --kill [name]          stop the named (or default, cwd-keyed) session server
                         (pnpm repl:kill)`;

function flagsFrom(values: { provider?: string; model?: string }): ConfigFlags {
	if (values.provider !== undefined && !isProviderName(values.provider))
		throw new Error(`unknown provider ${values.provider}`);
	return {
		...(values.provider === undefined ? {} : { provider: values.provider }),
		...(values.model === undefined ? {} : { model: values.model }),
	};
}

async function headless(
	session: Session,
	chat: ChatRecord,
	message: string,
): Promise<void> {
	if (message.trim() === "") throw new Error(`no message to send\n\n${USAGE}`);
	console.log = () => {};
	const { added, outcome } = await session.exchange(chat.id, message);
	const { out, err, failed } = printedTurn(added, outcome);
	const flushed = (stream: NodeJS.WriteStream, chunk: string) =>
		new Promise<void>((done) => stream.write(chunk, () => done()));
	await flushed(process.stdout, out);
	await flushed(process.stderr, err);
	process.exit(failed ? 1 : 0);
}

async function main(argv: string[]): Promise<void> {
	if (argv[0] === "repl") {
		if (argv.includes("--help") || argv.includes("-h")) console.log(USAGE);
		else await runRepl(argv.slice(1));
		return;
	}
	const { values, positionals } = parseArgs({
		args: argv,
		allowPositionals: true,
		options: {
			print: { type: "string", short: "p" },
			project: { type: "string" },
			provider: { type: "string" },
			model: { type: "string" },
			help: { type: "boolean", short: "h" },
		},
	});
	if (values.help) {
		console.log(USAGE);
		return;
	}
	const [command, argument] = positionals;
	if (command === "init") {
		const layout = await initProject(argument ?? process.cwd());
		console.log(`started a salsal project in ${layout.root}`);
		return;
	}
	if (command !== undefined && command !== "chat")
		throw new Error(`unknown command ${command}\n\n${USAGE}`);

	const layout =
		values.project === undefined
			? findProject(process.cwd())
			: layoutOf(values.project);
	await upgradeLayout(layout);
	const flags = flagsFrom(values);
	const config = withFlags(await readConfig(layout.config), flags);
	const project = openProject({
		layout,
		roster: projectExtensions,
		flags,
		onDefFailure: (_chatId, failures) => {
			for (const { file, failure } of failures)
				console.error(`defs/${file}: ${failure}`);
		},
	});
	const session = new Session(project);
	const named =
		command === "chat" && argument !== undefined
			? await project.chats.require(argument)
			: undefined;
	const terminal =
		process.stdin.isTTY === true && process.stdout.isTTY === true;
	if (values.print !== undefined || !terminal) {
		const message =
			values.print === undefined || values.print === "-"
				? await text(process.stdin)
				: values.print;
		await headless(session, named ?? (await session.newChat()), message);
		return;
	}
	const { runTui } = await import("./ui/run.tsx");
	await runTui(
		session,
		named ?? (await session.latestOrNew()),
		modelName(config),
	);
}

main(process.argv.slice(2)).catch((error: unknown) => {
	console.error(error instanceof Error ? error.message : String(error));
	process.exit(1);
});

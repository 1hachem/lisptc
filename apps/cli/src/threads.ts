import { join } from "node:path";
import { MemoryMailbox, Threads, type TurnSetup } from "@repo/ai";
import type { InterpExtension } from "@repo/interpreter/session";
import { AgentRepl } from "@repo/repl/repl";
import { type ConfigFlags, readConfig, withFlags } from "./project/config.ts";
import { listFiles, readText } from "./project/files.ts";
import { chatPaths, type Layout } from "./project/layout.ts";
import { lispInput, readPreferences } from "./project/preferences.ts";
import { FileChats } from "./stores/chats.ts";
import { FileImageStore } from "./stores/image-store.ts";
import { MemoryPanel } from "./stores/panel-store.ts";
import { FileTranscriptStore } from "./stores/transcript-store.ts";
import { FileViews } from "./stores/view-store.ts";

export interface DefFailure {
	readonly file: string;
	readonly failure: string;
}

export interface RosterScope {
	readonly layout: Layout;
	readonly chats: FileChats;
	readonly transcripts: FileTranscriptStore;
	readonly views: FileViews;
	readonly panel: MemoryPanel;
	readonly chatId: string;
}

export type Roster = (scope: RosterScope) => InterpExtension[];

export interface ProjectOptions {
	readonly layout: Layout;
	readonly roster: Roster;
	readonly flags?: ConfigFlags;
	readonly maxSteps?: number;
	readonly runsForms?: boolean;
	readonly onDefFailure?: (
		chatId: string,
		failures: readonly DefFailure[],
	) => void;
}

export interface Project {
	readonly layout: Layout;
	readonly chats: FileChats;
	readonly transcripts: FileTranscriptStore;
	readonly views: FileViews;
	readonly threads: Threads;
	setup(): Promise<TurnSetup>;
}

const DEF_EXTENSION = ".ptc";

async function loadDefs(
	repl: AgentRepl,
	layout: Layout,
): Promise<DefFailure[]> {
	const failures: DefFailure[] = [];
	const files = (await listFiles(layout.defs)).filter((file) =>
		file.endsWith(DEF_EXTENSION),
	);
	for (const file of files) {
		const source = await readText(join(layout.defs, file));
		if (source === undefined || source.trim() === "") continue;
		const ran = await repl.evalOutput(source, `defs/${file}`);
		if (ran.failed) failures.push({ file, failure: ran.failure ?? ran.model });
	}
	return failures;
}

export async function chatRepl(
	scope: RosterScope,
	roster: Roster,
): Promise<{ repl: AgentRepl; failures: DefFailure[] }> {
	const repl = new AgentRepl({
		extensions: roster(scope),
		images: new FileImageStore(chatPaths(scope.layout, scope.chatId)),
	});
	await repl.resume();
	return { repl, failures: await loadDefs(repl, scope.layout) };
}

export function openProject({
	layout,
	roster,
	flags = {},
	maxSteps,
	runsForms,
	onDefFailure,
}: ProjectOptions): Project {
	const chats = new FileChats(layout);
	const transcripts = new FileTranscriptStore(layout);
	const views = new FileViews(layout);
	const panel = new MemoryPanel();
	const setup = async (): Promise<TurnSetup> => {
		const { provider, model } = withFlags(
			await readConfig(layout.config),
			flags,
		);
		return {
			config: { provider, model },
			runsForms:
				runsForms ?? lispInput(await readPreferences(layout.preferences)),
			...(maxSteps === undefined ? {} : { maxSteps }),
		};
	};
	const threads = new Threads({
		ports: {
			mailbox: new MemoryMailbox(),
			transcript: transcripts,
			status: chats.status(),
			setup,
		},
		repl: async (chatId) => {
			const { repl, failures } = await chatRepl(
				{ layout, chats, transcripts, views, panel, chatId },
				roster,
			);
			if (failures.length > 0) onDefFailure?.(chatId, failures);
			return repl;
		},
		lineage: async (chatId) => {
			const chat = await chats.get(chatId);
			return chat === undefined ? {} : { title: chat.title };
		},
	});
	return { layout, chats, transcripts, views, threads, setup };
}

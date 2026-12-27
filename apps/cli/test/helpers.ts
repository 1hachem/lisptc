import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { projectExtensions } from "../src/extensions.ts";
import { initProject } from "../src/project/init.ts";
import type { Layout } from "../src/project/layout.ts";
import { FileChats } from "../src/stores/chats.ts";
import { MemoryPanel } from "../src/stores/panel-store.ts";
import { FileTranscriptStore } from "../src/stores/transcript-store.ts";
import { FileViews } from "../src/stores/view-store.ts";
import { chatRepl, type Roster } from "../src/threads.ts";

export async function tempDir(): Promise<string> {
	return mkdtemp(join(tmpdir(), "salsal-"));
}

export async function tempProject(name = "demo"): Promise<Layout> {
	return initProject(join(await tempDir(), name));
}

export function openChatRepl(
	layout: Layout,
	chatId: string,
	roster: Roster = projectExtensions,
) {
	return chatRepl(
		{
			layout,
			chats: new FileChats(layout),
			transcripts: new FileTranscriptStore(layout),
			views: new FileViews(layout),
			panel: new MemoryPanel(),
			chatId,
		},
		roster,
	);
}

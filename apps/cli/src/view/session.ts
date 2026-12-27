import { randomUUID } from "node:crypto";
import {
	entryMessage,
	type TurnOutcome,
	type UiActionResult,
	type WireMessage,
} from "@repo/ai";
import {
	type ChatSnapshot,
	ChatStream,
	followSse,
	type SseEvent,
} from "@repo/chat-client";
import type { AskChoice } from "@repo/journal-catalog/asks";
import {
	type SymbolTable,
	symbolsOf,
	symbolTable,
} from "@repo/language-service";
import type { Preferences } from "@repo/preferences-extension/ports";
import type { StoreFolder } from "@repo/shared/files";
import { CATALOGUED_CHOICES } from "@repo/shared/providers";
import type { HeldView } from "@repo/ui-catalog";
import { readConfig, writeConfig } from "../project/config.ts";
import { watchReplaced } from "../project/files.ts";
import { readPreferences } from "../project/preferences.ts";
import { type ChatRecord, UNTITLED } from "../stores/chats.ts";
import { FileKnowledgeStore } from "../stores/knowledge-store.ts";
import { modelName, OFFERED_MODELS } from "../stores/workspace-store.ts";
import type { Project } from "../threads.ts";
import { matchesQuery } from "./commands.ts";
import { type HeadlessSink, HeadlessStream } from "./headless.ts";
import { keptUpTo, sentPrompts } from "./transcript.ts";

const SETTLE_MS = 50;

export class Session {
	private readonly texts = new Map<
		string,
		{ readonly active: number; readonly text: string }
	>();

	constructor(readonly project: Project) {}

	private async textOf(chat: ChatRecord): Promise<string> {
		const held = this.texts.get(chat.id);
		if (held?.active === chat.active) return held.text;
		const text = (await this.project.transcripts.messages(chat.id))
			.map((message) => message.content)
			.join("\n");
		this.texts.set(chat.id, { active: chat.active, text });
		return text;
	}

	async searchChats(query: string, archived = false): Promise<ChatRecord[]> {
		const open = (await this.chats()).filter(
			(chat) => (chat.archived ?? false) === archived,
		);
		if (query.trim() === "") return open;
		const texts = await Promise.all(open.map((chat) => this.textOf(chat)));
		return open.filter((chat, at) =>
			matchesQuery(query, [chat.title, texts[at] ?? ""]),
		);
	}

	private watchSettled(path: string, reread: () => void): () => void {
		let timer: ReturnType<typeof setTimeout> | undefined;
		const stop = watchReplaced(path, () => {
			clearTimeout(timer);
			timer = setTimeout(reread, SETTLE_MS);
		});
		return () => {
			clearTimeout(timer);
			stop();
		};
	}

	watchModel(
		onModel: (model: string) => void,
		onFailure: (error: unknown) => void,
	): () => void {
		return this.watchSettled(this.project.layout.config, () => {
			this.project.setup().then(({ config: { provider, model } = {} }) => {
				if (provider !== undefined && model !== undefined)
					onModel(modelName({ provider, model }));
			}, onFailure);
		});
	}

	preferences(): Promise<Preferences> {
		return readPreferences(this.project.layout.preferences);
	}

	watchPreferences(
		onPreferences: (preferences: Preferences) => void,
		onFailure: (error: unknown) => void,
	): () => void {
		const reread = () => this.preferences().then(onPreferences, onFailure);
		reread();
		return this.watchSettled(this.project.layout.preferences, reread);
	}

	models(): readonly string[] {
		return OFFERED_MODELS;
	}

	async chooseModel(model: string): Promise<void> {
		const choice = CATALOGUED_CHOICES.find(
			(offered) => modelName(offered) === model,
		);
		if (choice === undefined) throw new Error(`model not offered: ${model}`);
		const { config } = this.project.layout;
		await writeConfig(config, { ...(await readConfig(config)), ...choice });
	}

	storedFile(folder: StoreFolder, name: string): string {
		return new FileKnowledgeStore(this.project.layout).fileOf(folder, name);
	}

	editable(): { readonly preferences: string; readonly settings: string } {
		const { preferences, config } = this.project.layout;
		return { preferences, settings: config };
	}

	async prompts(): Promise<readonly string[]> {
		const chats = (await this.chats()).reverse();
		return sentPrompts(
			await Promise.all(
				chats.map((chat) => this.project.transcripts.messages(chat.id)),
			),
		);
	}

	async symbols(chatId: string): Promise<SymbolTable> {
		const repl = await this.project.threads.repl(chatId);
		return symbolTable(symbolsOf(repl.interp));
	}

	messages(chatId: string): Promise<WireMessage[]> {
		return this.project.transcripts.messages(chatId);
	}

	rename(chatId: string, title: string): Promise<ChatRecord> {
		return this.project.chats.update(chatId, { title });
	}

	archive(chatId: string, archived: boolean): Promise<ChatRecord> {
		return this.project.chats.update(chatId, { archived });
	}

	async remove(chatId: string): Promise<void> {
		await this.project.threads.stop(chatId);
		await this.project.chats.remove(chatId);
	}

	async fork(chatId: string, messageId: string): Promise<ChatRecord> {
		const chat = await this.project.chats.require(chatId);
		const kept = keptUpTo(
			await this.project.transcripts.messages(chatId),
			messageId,
		);
		if (kept === undefined) throw new Error("no such message to fork at");
		const forked = await this.project.chats.fork(
			chatId,
			`${chat.title} (fork)`,
		);
		await this.project.transcripts.replace(forked.id, kept);
		return forked;
	}

	async forkChat(chatId: string, title?: string): Promise<ChatRecord> {
		const chat = await this.project.chats.require(chatId);
		const messages = await this.project.transcripts.messages(chatId);
		const forked = await this.project.chats.fork(
			chatId,
			title ?? `${chat.title} (fork)`,
		);
		await this.project.transcripts.replace(forked.id, messages);
		return forked;
	}

	async findChat(target: string): Promise<{
		readonly match?: ChatRecord;
		readonly matches: readonly ChatRecord[];
	}> {
		const all = await this.chats();
		const exact = all.find((chat) => chat.id === target);
		if (exact !== undefined) return { match: exact, matches: [exact] };
		const byPrefix = all.filter((chat) => chat.id.startsWith(target));
		if (byPrefix.length === 1 && byPrefix[0] !== undefined)
			return { match: byPrefix[0], matches: byPrefix };
		const searched = await this.searchChats(target);
		if (searched.length === 1 && searched[0] !== undefined)
			return { match: searched[0], matches: searched };
		return { matches: searched };
	}

	chats(): Promise<ChatRecord[]> {
		return this.project.chats.list();
	}

	async latestOrNew(): Promise<ChatRecord> {
		const open = (await this.chats()).filter((chat) => !chat.archived);
		return open[0] ?? (await this.project.chats.create());
	}

	newChat(title?: string): Promise<ChatRecord> {
		return this.project.chats.create(title);
	}

	watch(
		chatId: string,
		onChange: (snapshot: ChatSnapshot<WireMessage>) => void,
	): () => void {
		const abort = new AbortController();
		void (async () => {
			const feed = new ChatStream<WireMessage>(
				await this.project.transcripts.messages(chatId),
			);
			if (abort.signal.aborted) return;
			onChange(feed.snapshot());
			await followSse(
				this.project.threads.watch(chatId, abort.signal),
				(event) => {
					feed.apply(event);
					onChange(feed.snapshot());
				},
			);
		})();
		return () => abort.abort();
	}

	private async post(chatId: string, text: string, id: string = randomUUID()) {
		const chat = await this.project.chats.require(chatId);
		if (chat.title === UNTITLED && text.trim() !== "")
			await this.project.chats.update(chatId, {
				title: text.trim().split("\n")[0].slice(0, 60),
			});
		return this.project.threads.get(chatId).post({
			kind: "user",
			id,
			text,
			forms: true,
		});
	}

	async send(chatId: string, text: string, id?: string): Promise<void> {
		await this.post(chatId, text, id);
	}

	withdraw(chatId: string, id: string): Promise<boolean> {
		return this.project.threads.get(chatId).withdraw(id);
	}

	async exchange(
		chatId: string,
		text: string,
	): Promise<{ added: WireMessage[]; outcome: TurnOutcome }> {
		const before = (await this.project.transcripts.messages(chatId)).length;
		const outcome = await (await this.post(chatId, text)).ended;
		const added = (await this.project.transcripts.messages(chatId)).slice(
			before,
		);
		return { added, outcome };
	}

	async stream(
		chatId: string,
		text: string,
		sink: HeadlessSink,
		onEvent?: (event: SseEvent) => void,
	): Promise<{
		readonly added: WireMessage[];
		readonly outcome: TurnOutcome;
		readonly failed: boolean;
	}> {
		const existing = await this.project.transcripts.messages(chatId);
		const streamer = new HeadlessStream(
			sink,
			new Set(existing.map((message) => message.id)),
		);
		const abort = new AbortController();
		const watching = followSse(
			this.project.threads.watch(chatId, abort.signal),
			(event) => {
				onEvent?.(event);
				streamer.apply(event);
			},
		).catch(() => {});
		try {
			const outcome = await (await this.post(chatId, text)).ended;
			abort.abort();
			await watching;
			const added = (await this.project.transcripts.messages(chatId)).slice(
				existing.length,
			);
			const { failed } = streamer.finish(added, outcome);
			return { added, outcome, failed };
		} catch (error) {
			abort.abort();
			await watching;
			throw error;
		}
	}

	stop(chatId: string): Promise<boolean> {
		return this.project.threads.stop(chatId);
	}

	view(chatId: string, viewId: string): Promise<HeldView | undefined> {
		return this.project.views.get(chatId, viewId);
	}

	watchViews(onChange: (chatId: string, viewId: string) => void): () => void {
		return this.project.views.watch(onChange);
	}

	act(
		chatId: string,
		action: string,
		values: Readonly<Record<string, string | boolean>>,
	): Promise<UiActionResult> {
		return this.project.threads.answer(chatId, action, { ...values });
	}

	async answer(chatId: string, choice: AskChoice): Promise<UiActionResult> {
		const result = await this.project.threads.answer(
			chatId,
			choice.answer.action,
			{ ...choice.answer.values },
		);
		const thread = this.project.threads.get(chatId);
		for (const entry of result.entries) await thread.place(entryMessage(entry));
		return result;
	}
}

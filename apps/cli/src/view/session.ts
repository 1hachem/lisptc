import { randomUUID } from "node:crypto";
import {
	entryMessage,
	type TurnOutcome,
	type UiActionResult,
	type WireMessage,
} from "@repo/ai";
import type { AskChoice } from "@repo/journal-catalog/asks";
import { watchReplaced } from "../project/files.ts";
import { lispInput, readPreferences } from "../project/preferences.ts";
import { type ChatRecord, UNTITLED } from "../stores/chats.ts";
import type { HeldView } from "../stores/view-store.ts";
import { modelName } from "../stores/workspace-store.ts";
import type { Project } from "../threads.ts";
import { ChatFeed, type ChatSnapshot, follow } from "./chat-feed.ts";
import { matchesQuery } from "./commands.ts";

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

	async searchChats(query: string): Promise<ChatRecord[]> {
		const open = (await this.chats()).filter((chat) => !chat.archived);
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

	lispInput(): Promise<boolean> {
		return readPreferences(this.project.layout.preferences).then(lispInput);
	}

	watchLispInput(
		onLisp: (on: boolean) => void,
		onFailure: (error: unknown) => void,
	): () => void {
		const reread = () => this.lispInput().then(onLisp, onFailure);
		reread();
		return this.watchSettled(this.project.layout.preferences, reread);
	}

	chats(): Promise<ChatRecord[]> {
		return this.project.chats.list();
	}

	async latestOrNew(): Promise<ChatRecord> {
		const open = (await this.chats()).filter((chat) => !chat.archived);
		return open[0] ?? (await this.project.chats.create());
	}

	newChat(): Promise<ChatRecord> {
		return this.project.chats.create();
	}

	watch(
		chatId: string,
		onChange: (snapshot: ChatSnapshot) => void,
	): () => void {
		const abort = new AbortController();
		void (async () => {
			const feed = new ChatFeed(
				await this.project.transcripts.messages(chatId),
			);
			if (abort.signal.aborted) return;
			onChange(feed.snapshot());
			await follow(
				this.project.threads.watch(chatId, abort.signal),
				(event) => {
					feed.apply(event);
					onChange(feed.snapshot());
				},
			);
		})();
		return () => abort.abort();
	}

	private async post(chatId: string, text: string) {
		const chat = await this.project.chats.require(chatId);
		if (chat.title === UNTITLED && text.trim() !== "")
			await this.project.chats.update(chatId, {
				title: text.trim().split("\n")[0].slice(0, 60),
			});
		return this.project.threads.get(chatId).post({
			kind: "user",
			id: randomUUID(),
			text,
			forms: true,
		});
	}

	async send(chatId: string, text: string): Promise<void> {
		await this.post(chatId, text);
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

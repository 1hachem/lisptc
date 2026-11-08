import { ENTRY_TYPE } from "@repo/shared/journal";
import {
	CATALOGUED_CHOICES,
	type CataloguedChoice,
} from "@repo/shared/providers";
import type {
	ChatLine,
	ChatPage,
	ChatQuery,
	Settings,
	WorkspaceStore,
} from "@repo/workspace-extension/ports";
import {
	type ProjectConfig,
	readConfig,
	writeConfig,
} from "../project/config.ts";
import type { Layout } from "../project/layout.ts";
import type { FileChats } from "./chats.ts";
import type { FileTranscriptStore } from "./transcript-store.ts";

export function modelName(choice: { provider: string; model: string }): string {
	return `${choice.provider}/${choice.model}`;
}

export const OFFERED_MODELS: readonly string[] =
	CATALOGUED_CHOICES.map(modelName);

export class FileWorkspaceStore implements WorkspaceStore {
	constructor(
		private readonly layout: Layout,
		private readonly chatRecords: FileChats,
		private readonly transcripts: FileTranscriptStore,
	) {}

	private async edit(
		change: (config: ProjectConfig) => ProjectConfig,
	): Promise<void> {
		const config = await readConfig(this.layout.config);
		await writeConfig(this.layout.config, change(config));
	}

	async settings(): Promise<Settings> {
		const config = await readConfig(this.layout.config);
		return {
			name: config.name,
			model: modelName(config),
			icon: config.icon ?? "",
			theme: config.theme ?? "",
		};
	}

	rename(name: string): Promise<void> {
		return this.edit((config) => ({ ...config, name }));
	}

	async choose(model: string): Promise<void> {
		const choice: CataloguedChoice | undefined = CATALOGUED_CHOICES.find(
			(offered) => modelName(offered) === model,
		);
		if (choice === undefined) throw new Error(`model not offered: ${model}`);
		await this.edit((config) => ({ ...config, ...choice }));
	}

	pickIcon(icon: string): Promise<void> {
		return this.edit((config) => ({ ...config, icon }));
	}

	pickTheme(theme: string): Promise<void> {
		return this.edit((config) => ({ ...config, theme }));
	}

	async chats({
		search,
		limit,
		archived = false,
	}: ChatQuery): Promise<ChatPage> {
		const shown = (await this.chatRecords.list()).filter(
			(chat) =>
				(chat.archived ?? false) === archived &&
				(search === undefined ||
					chat.title.toLowerCase().includes(search.toLowerCase())),
		);
		return {
			chats: shown
				.slice(0, limit)
				.map(({ id, title, active }) => ({ id, title, active })),
			more: shown.length > limit,
		};
	}

	async retitle(chatId: string, title: string): Promise<void> {
		await this.chatRecords.update(chatId, { title });
	}

	async archive(chatId: string): Promise<void> {
		await this.chatRecords.update(chatId, { archived: true });
	}

	async unarchive(chatId: string): Promise<void> {
		await this.chatRecords.update(chatId, { archived: false });
	}

	async transcript(chatId: string): Promise<ChatLine[]> {
		await this.chatRecords.require(chatId);
		return (await this.transcripts.messages(chatId))
			.filter((message) => message.type !== ENTRY_TYPE)
			.map((message) => ({ role: message.type, text: message.content }));
	}
}

import { randomUUID } from "node:crypto";
import type { ThreadStatus } from "@repo/ai";
import { type Clock, systemClock } from "@repo/shared/host";
import { z } from "zod";
import {
	copyTree,
	listDirs,
	readText,
	removeTree,
	writeAtomic,
} from "../project/files.ts";
import { chatPaths, fileToKey, type Layout } from "../project/layout.ts";

const chatRecord = z.object({
	id: z.string(),
	title: z.string(),
	created: z.number(),
	active: z.number(),
	archived: z.boolean().optional(),
	failure: z.string().optional(),
});

export type ChatRecord = z.infer<typeof chatRecord>;

export type ChatPatch = Partial<Omit<ChatRecord, "id" | "created">>;

export const UNTITLED = "New chat";

class NoSuchChat extends Error {
	constructor(readonly chatId: string) {
		super(`no chat ${chatId} in this project`);
	}
}

export class FileChats {
	constructor(
		private readonly layout: Layout,
		private readonly clock: Clock = systemClock,
	) {}

	async get(chatId: string): Promise<ChatRecord | undefined> {
		const text = await readText(chatPaths(this.layout, chatId).record);
		if (text === undefined) return undefined;
		const parsed = chatRecord.safeParse(JSON.parse(text));
		return parsed.success ? parsed.data : undefined;
	}

	async require(chatId: string): Promise<ChatRecord> {
		const held = await this.get(chatId);
		if (held === undefined) throw new NoSuchChat(chatId);
		return held;
	}

	async list(): Promise<ChatRecord[]> {
		const ids = (await listDirs(this.layout.chats)).flatMap((dir) => {
			const id = fileToKey(dir);
			return id === undefined ? [] : [id];
		});
		const held = await Promise.all(ids.map((id) => this.get(id)));
		return held
			.filter((chat): chat is ChatRecord => chat !== undefined)
			.sort((a, b) => b.active - a.active);
	}

	async create(title: string = UNTITLED): Promise<ChatRecord> {
		const now = this.clock.now();
		const chat: ChatRecord = {
			id: randomUUID(),
			title,
			created: now,
			active: now,
		};
		await this.write(chat);
		return chat;
	}

	async update(chatId: string, patch: ChatPatch): Promise<ChatRecord> {
		const chat = { ...(await this.require(chatId)), ...patch };
		await this.write(chat);
		return chat;
	}

	async remove(chatId: string): Promise<void> {
		await this.require(chatId);
		await removeTree(chatPaths(this.layout, chatId).dir);
	}

	async fork(chatId: string, title: string): Promise<ChatRecord> {
		const from = chatPaths(this.layout, chatId);
		const forked = await this.create(title);
		const to = chatPaths(this.layout, forked.id);
		await copyTree(from.image, to.image);
		await copyTree(from.views, to.views);
		return forked;
	}

	private async write(chat: ChatRecord): Promise<void> {
		await writeAtomic(
			chatPaths(this.layout, chat.id).record,
			`${JSON.stringify(chatRecord.parse(chat), null, 2)}\n`,
		);
	}

	status(): ThreadStatus {
		return {
			start: async (chatId) => {
				await this.update(chatId, {
					active: this.clock.now(),
					failure: undefined,
				});
			},
			settle: async (chatId, ending) => {
				await this.update(chatId, {
					active: this.clock.now(),
					failure:
						ending !== undefined && "failure" in ending
							? ending.failure
							: undefined,
				});
			},
		};
	}
}

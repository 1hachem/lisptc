import type { ChatMessageInput, TranscriptStore, WireMessage } from "@repo/ai";
import type { MessageKwargs } from "@repo/shared/messages";
import { appendText, readText, writeAtomic } from "../project/files.ts";
import { chatPaths, type Layout } from "../project/layout.ts";

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function deepMerge(
	into: Record<string, unknown>,
	from: Record<string, unknown>,
): Record<string, unknown> {
	const merged: Record<string, unknown> = { ...into };
	for (const [key, value] of Object.entries(from)) {
		const standing = merged[key];
		merged[key] =
			isPlainObject(standing) && isPlainObject(value)
				? deepMerge(standing, value)
				: value;
	}
	return merged;
}

function parseLines(text: string): WireMessage[] {
	return text.split("\n").flatMap((line) => {
		if (line.trim() === "") return [];
		try {
			return [JSON.parse(line) as WireMessage];
		} catch {
			return [];
		}
	});
}

function lines(messages: readonly WireMessage[]): string {
	return messages.map((message) => `${JSON.stringify(message)}\n`).join("");
}

class MessageNotFound extends Error {
	constructor(
		readonly threadId: string,
		readonly id: string,
	) {
		super(`chat ${threadId} holds no message ${id}`);
	}
}

export class FileTranscriptStore implements TranscriptStore {
	private readonly queues = new Map<string, Promise<unknown>>();

	constructor(private readonly layout: Layout) {}

	private path(threadId: string): string {
		return chatPaths(this.layout, threadId).transcript;
	}

	private queued<T>(threadId: string, work: () => Promise<T>): Promise<T> {
		const run = (this.queues.get(threadId) ?? Promise.resolve()).then(
			work,
			work,
		);
		this.queues.set(threadId, run);
		return run;
	}

	async messages(threadId: string): Promise<WireMessage[]> {
		return parseLines((await readText(this.path(threadId))) ?? "");
	}

	read(threadId: string): Promise<ChatMessageInput[]> {
		return this.queued(threadId, () => this.messages(threadId));
	}

	append(threadId: string, messages: WireMessage[]): Promise<void> {
		if (messages.length === 0) return Promise.resolve();
		return this.queued(threadId, () =>
			appendText(this.path(threadId), lines(messages)),
		);
	}

	replace(threadId: string, messages: readonly WireMessage[]): Promise<void> {
		return this.queued(threadId, () =>
			writeAtomic(this.path(threadId), lines(messages)),
		);
	}

	revise(threadId: string, id: string, kwargs: MessageKwargs): Promise<void> {
		return this.queued(threadId, async () => {
			const held = await this.messages(threadId);
			const at = held.findIndex((message) => message.id === id);
			if (at < 0) throw new MessageNotFound(threadId, id);
			const message = held[at];
			held[at] = {
				...message,
				additional_kwargs: deepMerge(
					message.additional_kwargs ?? {},
					kwargs,
				) as MessageKwargs,
			};
			await writeAtomic(this.path(threadId), lines(held));
		});
	}
}

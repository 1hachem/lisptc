import { join } from "node:path";
import { type HeldView, heldView } from "@repo/ui-catalog";
import type { ViewStore } from "@repo/ui-extension";
import { readText, writeAtomic } from "../project/files.ts";
import { chatPaths, keyToFile, type Layout } from "../project/layout.ts";

export class FileViews {
	private readonly listeners = new Set<
		(chatId: string, viewId: string) => void
	>();

	constructor(private readonly layout: Layout) {}

	private file(chatId: string, viewId: string): string {
		return join(
			chatPaths(this.layout, chatId).views,
			`${keyToFile(viewId)}.json`,
		);
	}

	async get(chatId: string, viewId: string): Promise<HeldView | undefined> {
		const text = await readText(this.file(chatId, viewId));
		if (text === undefined) return undefined;
		const parsed = heldView.safeParse(JSON.parse(text));
		return parsed.success ? parsed.data : undefined;
	}

	private async write(
		chatId: string,
		viewId: string,
		view: { readonly node: unknown; readonly expired: boolean },
	): Promise<void> {
		await writeAtomic(this.file(chatId, viewId), JSON.stringify(view));
		for (const listener of this.listeners) listener(chatId, viewId);
	}

	forChat(chatId: string): ViewStore {
		return {
			put: ({ viewId, node }) =>
				this.write(chatId, viewId, { node, expired: false }),
			expire: async (viewId) => {
				const held = await this.get(chatId, viewId);
				if (held !== undefined)
					await this.write(chatId, viewId, { ...held, expired: true });
			},
		};
	}

	watch(onChange: (chatId: string, viewId: string) => void): () => void {
		this.listeners.add(onChange);
		return () => this.listeners.delete(onChange);
	}
}

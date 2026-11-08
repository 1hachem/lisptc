import { join } from "node:path";
import type { ViewStore } from "@repo/ui-extension";
import { z } from "zod";
import { readText, writeAtomic } from "../project/files.ts";
import { chatPaths, keyToFile, type Layout } from "../project/layout.ts";

export const viewNode = z.object({
	tag: z.string(),
	props: z.record(z.string(), z.json()),
	get children() {
		return z.array(viewNode);
	},
});

export type ViewNode = z.infer<typeof viewNode>;

const heldView = z.object({ node: viewNode, expired: z.boolean() });

export type HeldView = z.infer<typeof heldView>;

type Changed = (chatId: string, viewId: string) => void;

export class FileViews {
	private readonly listeners = new Set<Changed>();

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

	watch(onChange: Changed): () => void {
		this.listeners.add(onChange);
		return () => this.listeners.delete(onChange);
	}
}

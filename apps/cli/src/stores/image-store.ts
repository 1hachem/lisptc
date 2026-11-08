import { join } from "node:path";
import type { Image } from "@repo/interpreter/image";
import type { Layer } from "@repo/repl/image-layer";
import {
	type Checkpoint,
	type ImageStore,
	LayerCursor,
} from "@repo/repl/image-store";
import {
	listFiles,
	readText,
	removeFile,
	writeAtomic,
} from "../project/files.ts";
import type { ChatPaths } from "../project/layout.ts";

interface Stored {
	readonly origin?: string;
	readonly layer: Layer;
}

const LAYER_FILE = /^(\d+)\.json$/;

function layerFile(depth: number): string {
	return `${String(depth).padStart(8, "0")}.json`;
}

export class FileImageStore implements ImageStore {
	private readonly cursor = new LayerCursor();
	private depth: number | undefined;

	constructor(private readonly paths: ChatPaths) {}

	private async head(): Promise<number> {
		if (this.depth !== undefined) return this.depth;
		const held = (await readText(this.paths.head))?.trim();
		this.depth = held === undefined || held === "" ? 0 : Number(held);
		return this.depth;
	}

	private async layerAt(depth: number): Promise<Stored | undefined> {
		const text = await readText(join(this.paths.image, layerFile(depth)));
		return text === undefined ? undefined : (JSON.parse(text) as Stored);
	}

	async save(image: Image, origin?: string): Promise<void> {
		const layer = this.cursor.over(image);
		const depth = (await this.head()) + 1;
		const stored: Stored = origin === undefined ? { layer } : { origin, layer };
		await writeAtomic(
			join(this.paths.image, layerFile(depth)),
			JSON.stringify(stored),
		);
		await writeAtomic(this.paths.head, `${depth}\n`);
		this.depth = depth;
		if (layer.whole) await this.dropBelow(depth);
	}

	private async dropBelow(depth: number): Promise<void> {
		for (const file of await listFiles(this.paths.image)) {
			const match = LAYER_FILE.exec(file);
			if (match !== null && Number(match[1]) < depth)
				await removeFile(join(this.paths.image, file));
		}
	}

	async latest(): Promise<Checkpoint | undefined> {
		const top = await this.head();
		const run: Layer[] = [];
		for (let depth = top; depth > 0; depth--) {
			const stored = await this.layerAt(depth);
			if (stored === undefined) break;
			run.unshift(stored.layer);
			if (stored.layer.whole) break;
		}
		if (run.length === 0 || !run[0].whole) {
			this.cursor.lose();
			return undefined;
		}
		return { depth: top, image: this.cursor.restack(run) };
	}
}

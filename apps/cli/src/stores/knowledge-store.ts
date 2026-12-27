import { stat } from "node:fs/promises";
import { join } from "node:path";
import type {
	BinnedFile,
	KnowledgeStore,
} from "@repo/knowledge-extension/ports";
import {
	fittedFileName,
	STORE_FOLDERS,
	type StoreFolder,
} from "@repo/shared/files";
import {
	listFiles,
	readBytes,
	removeFile,
	writeAtomic,
} from "../project/files.ts";
import type { Layout } from "../project/layout.ts";

const REPLACES_ON_WRITE: Record<StoreFolder, boolean> = {
	attachments: false,
	knowledge: true,
};

const MAX_RENAMES = 100;

class UnsafeFileName extends Error {
	constructor(readonly name: string) {
		super(`${JSON.stringify(name)} cannot name a file`);
	}
}

function checked(name: string): string {
	if (
		name === "" ||
		name === "." ||
		name === ".." ||
		name.startsWith(".") ||
		/[/\\\0]/.test(name)
	)
		throw new UnsafeFileName(name);
	return name;
}

async function freeAmong(
	taken: () => Promise<ReadonlySet<string>>,
	name: string,
): Promise<string> {
	const held = await taken();
	if (!held.has(name)) return name;
	for (let n = 2; n <= MAX_RENAMES; n++) {
		const candidate = fittedFileName(name, ` (${n})`);
		if (!held.has(candidate)) return candidate;
	}
	throw new Error(`every numbered name for ${name} is taken`);
}

export class FileKnowledgeStore implements KnowledgeStore {
	constructor(private readonly layout: Layout) {}

	private dir(folder: StoreFolder): string {
		return folder === "knowledge"
			? this.layout.knowledge
			: this.layout.attachments;
	}

	private binDir(folder: StoreFolder): string {
		return join(this.layout.bin, folder);
	}

	fileOf(folder: StoreFolder, name: string): string {
		return join(this.dir(folder), checked(name));
	}

	private async binnedNames(): Promise<Set<string>> {
		const names = await Promise.all(
			STORE_FOLDERS.map((folder) => listFiles(this.binDir(folder))),
		);
		return new Set(names.flat());
	}

	private async move(from: string, to: string): Promise<void> {
		const bytes = await readBytes(from);
		if (bytes === undefined) throw new Error(`no file at ${from}`);
		await writeAtomic(to, bytes);
		await removeFile(from);
	}

	private async toBin(folder: StoreFolder, name: string): Promise<void> {
		const from = this.fileOf(folder, name);
		const binned = await freeAmong(() => this.binnedNames(), name);
		await this.move(from, join(this.binDir(folder), binned));
	}

	async names(folder: StoreFolder): Promise<string[]> {
		return (await listFiles(this.dir(folder))).filter(
			(name) => !name.startsWith("."),
		);
	}

	read(folder: StoreFolder, name: string): Promise<Uint8Array | undefined> {
		return readBytes(this.fileOf(folder, name));
	}

	async write(
		folder: StoreFolder,
		name: string,
		bytes: Uint8Array,
		_contentType: string,
	): Promise<string> {
		const held = new Set(await this.names(folder));
		const replacing = REPLACES_ON_WRITE[folder] && held.has(checked(name));
		if (replacing) await this.toBin(folder, name);
		const stored = replacing ? name : await freeAmong(async () => held, name);
		await writeAtomic(this.fileOf(folder, stored), bytes);
		return stored;
	}

	async remove(folder: StoreFolder, name: string): Promise<void> {
		if ((await readBytes(this.fileOf(folder, name))) === undefined)
			throw new Error(`no file ${name} in ${folder}`);
		await this.toBin(folder, name);
	}

	async keep(name: string): Promise<void> {
		await this.cross("attachments", "knowledge", name);
	}

	async unkeep(name: string): Promise<void> {
		await this.cross("knowledge", "attachments", name);
	}

	private async cross(
		from: StoreFolder,
		to: StoreFolder,
		name: string,
	): Promise<void> {
		if ((await readBytes(this.fileOf(from, name))) === undefined)
			throw new Error(`no file ${name} in ${from}`);
		if ((await readBytes(this.fileOf(to, name))) !== undefined)
			throw new Error(`${to} already holds ${name}`);
		await this.move(this.fileOf(from, name), this.fileOf(to, name));
	}

	async binned(): Promise<BinnedFile[]> {
		const held = await Promise.all(
			STORE_FOLDERS.map(async (from) =>
				Promise.all(
					(await listFiles(this.binDir(from))).map(async (name) => ({
						name,
						from,
						at: (await stat(join(this.binDir(from), name))).mtimeMs,
					})),
				),
			),
		);
		return held
			.flat()
			.sort((a, b) => b.at - a.at)
			.map(({ name, from }) => ({ name, from }));
	}

	private async binnedFrom(name: string): Promise<StoreFolder> {
		checked(name);
		for (const from of STORE_FOLDERS)
			if ((await listFiles(this.binDir(from))).includes(name)) return from;
		throw new Error(`no file ${name} in the bin`);
	}

	async restore(name: string): Promise<BinnedFile> {
		const from = await this.binnedFrom(name);
		const held = new Set(await this.names(from));
		const restored = await freeAmong(async () => held, name);
		await this.move(join(this.binDir(from), name), this.fileOf(from, restored));
		return { name: restored, from };
	}

	async erase(name: string): Promise<void> {
		const from = await this.binnedFrom(name);
		await removeFile(join(this.binDir(from), name));
	}
}

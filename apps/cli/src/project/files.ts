import { randomUUID } from "node:crypto";
import { watch } from "node:fs";
import {
	appendFile,
	cp,
	mkdir,
	readdir,
	readFile,
	rename,
	rm,
	writeFile,
} from "node:fs/promises";
import { basename, dirname } from "node:path";

export function watchReplaced(path: string, onChange: () => void): () => void {
	const name = basename(path);
	const watcher = watch(dirname(path), (_event, changed) => {
		if (changed === name) onChange();
	});
	return () => watcher.close();
}

export async function writeAtomic(
	path: string,
	data: string | Uint8Array,
	mode?: number,
): Promise<void> {
	await mkdir(dirname(path), { recursive: true });
	const temp = `${path}.${randomUUID()}.tmp`;
	try {
		await writeFile(temp, data, mode === undefined ? {} : { mode });
		await rename(temp, path);
	} catch (error) {
		await rm(temp, { force: true });
		throw error;
	}
}

export async function appendText(path: string, text: string): Promise<void> {
	await mkdir(dirname(path), { recursive: true });
	await appendFile(path, text);
}

function missing(error: unknown): boolean {
	return (error as NodeJS.ErrnoException).code === "ENOENT";
}

export async function readText(path: string): Promise<string | undefined> {
	try {
		return await readFile(path, "utf8");
	} catch (error) {
		if (missing(error)) return undefined;
		throw error;
	}
}

export async function readBytes(path: string): Promise<Uint8Array | undefined> {
	try {
		return new Uint8Array(await readFile(path));
	} catch (error) {
		if (missing(error)) return undefined;
		throw error;
	}
}

export async function listFiles(dir: string): Promise<string[]> {
	try {
		const entries = await readdir(dir, { withFileTypes: true });
		return entries
			.filter((entry) => entry.isFile() && !entry.name.endsWith(".tmp"))
			.map((entry) => entry.name)
			.sort();
	} catch (error) {
		if (missing(error)) return [];
		throw error;
	}
}

export async function listDirs(dir: string): Promise<string[]> {
	try {
		const entries = await readdir(dir, { withFileTypes: true });
		return entries
			.filter((entry) => entry.isDirectory())
			.map((entry) => entry.name)
			.sort();
	} catch (error) {
		if (missing(error)) return [];
		throw error;
	}
}

export async function removeFile(path: string): Promise<boolean> {
	try {
		await rm(path);
		return true;
	} catch (error) {
		if (missing(error)) return false;
		throw error;
	}
}

export async function removeTree(path: string): Promise<void> {
	await rm(path, { recursive: true, force: true });
}

export async function copyTree(from: string, to: string): Promise<void> {
	try {
		await cp(from, to, { recursive: true });
	} catch (error) {
		if (!missing(error)) throw error;
	}
}

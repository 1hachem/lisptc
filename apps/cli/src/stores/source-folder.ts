import { join } from "node:path";
import type { SourceFolder } from "@repo/shared/host";
import {
	listFiles,
	readText,
	removeFile,
	writeAtomic,
} from "../project/files.ts";
import { fileToKey, keyToFile } from "../project/layout.ts";

export class FileSourceFolder implements SourceFolder {
	constructor(private readonly root: string) {}

	private dir(folder: string): string {
		return join(this.root, keyToFile(folder));
	}

	async list(_workspace: string, folder: string): Promise<string[]> {
		return (await listFiles(this.dir(folder))).flatMap((file) => {
			const name = fileToKey(file);
			return name === undefined ? [] : [name];
		});
	}

	read(
		_workspace: string,
		folder: string,
		name: string,
	): Promise<string | undefined> {
		return readText(join(this.dir(folder), keyToFile(name)));
	}

	write(
		_workspace: string,
		folder: string,
		name: string,
		text: string,
	): Promise<void> {
		return writeAtomic(join(this.dir(folder), keyToFile(name)), text);
	}

	remove(_workspace: string, folder: string, name: string): Promise<boolean> {
		return removeFile(join(this.dir(folder), keyToFile(name)));
	}
}

import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

export const CONFIG_FILE = "salsal.ptc";

export const STATE_DIR = ".salsal";

export const LAYOUT_VERSION = 2;

export interface Layout {
	readonly root: string;
	readonly config: string;
	readonly permissions: string;
	readonly preferences: string;
	readonly defs: string;
	readonly memory: string;
	readonly knowledge: string;
	readonly attachments: string;
	readonly bin: string;
	readonly gitignore: string;
	readonly state: string;
	readonly version: string;
	readonly chats: string;
	readonly oauth: string;
	readonly cache: string;
}

export interface ChatPaths {
	readonly dir: string;
	readonly record: string;
	readonly transcript: string;
	readonly image: string;
	readonly head: string;
	readonly views: string;
}

export function layoutOf(root: string): Layout {
	const at = resolve(root);
	const state = join(at, STATE_DIR);
	return {
		root: at,
		config: join(at, CONFIG_FILE),
		permissions: join(at, "permissions.ptc"),
		preferences: join(at, "preferences.ptc"),
		defs: join(at, "defs"),
		memory: join(at, "memory"),
		knowledge: join(at, "knowledge"),
		attachments: join(state, "attachments"),
		bin: join(state, "bin"),
		gitignore: join(at, ".gitignore"),
		state,
		version: join(state, "version"),
		chats: join(state, "chats"),
		oauth: join(state, "oauth"),
		cache: join(state, "cache"),
	};
}

export function chatPaths(layout: Layout, chatId: string): ChatPaths {
	const dir = join(layout.chats, keyToFile(chatId));
	const image = join(dir, "image");
	return {
		dir,
		record: join(dir, "chat.json"),
		transcript: join(dir, "transcript.jsonl"),
		image,
		head: join(image, "head"),
		views: join(dir, "views"),
	};
}

export class NotAProject extends Error {
	constructor(readonly from: string) {
		super(
			`no ${CONFIG_FILE} in ${from} or any directory above it; run \`salsal init\` to start a project`,
		);
	}
}

export function findProject(from: string): Layout {
	let at = resolve(from);
	for (;;) {
		if (existsSync(join(at, CONFIG_FILE))) return layoutOf(at);
		const up = dirname(at);
		if (up === at) throw new NotAProject(from);
		at = up;
	}
}

const KEPT = /^[a-z0-9_-]$/;

function encodeChar(char: string, first: boolean): string {
	if (KEPT.test(char) || (char === "." && !first)) return char;
	return [...new TextEncoder().encode(char)]
		.map((byte) => `%${byte.toString(16).toUpperCase().padStart(2, "0")}`)
		.join("");
}

export function keyToFile(key: string, extension = ""): string {
	if (key === "") throw new Error("a key cannot be empty");
	const chars = [...key];
	return `${chars.map((char, at) => encodeChar(char, at === 0)).join("")}${extension}`;
}

export function fileToKey(file: string, extension = ""): string | undefined {
	if (!file.endsWith(extension)) return undefined;
	const stem = file.slice(0, file.length - extension.length);
	try {
		return decodeURIComponent(stem);
	} catch {
		return undefined;
	}
}

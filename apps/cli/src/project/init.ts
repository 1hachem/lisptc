import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { basename } from "node:path";
import { defaultConfig, writeConfig } from "./config.ts";
import { readText, writeAtomic } from "./files.ts";
import {
	CONFIG_FILE,
	LAYOUT_VERSION,
	type Layout,
	layoutOf,
	STATE_DIR,
} from "./layout.ts";
import { moveMemoryBodiesLast } from "./memory-files.ts";
import { DEFAULT_PREFERENCES, writePreferences } from "./preferences.ts";

export class AlreadyAProject extends Error {
	constructor(readonly root: string) {
		super(`${root} already holds a ${CONFIG_FILE}`);
	}
}

const IGNORED = [`${STATE_DIR}/`, ".env"];

async function ignoreState(layout: Layout): Promise<void> {
	const held = (await readText(layout.gitignore)) ?? "";
	const lines = held.split("\n").map((line) => line.trim());
	const adding = IGNORED.filter((entry) => !lines.includes(entry));
	if (adding.length === 0) return;
	const lead = held === "" || held.endsWith("\n") ? held : `${held}\n`;
	await writeAtomic(layout.gitignore, `${lead}${adding.join("\n")}\n`);
}

async function writeDefaultPreferences(layout: Layout): Promise<void> {
	if (!existsSync(layout.preferences))
		await writePreferences(layout.preferences, DEFAULT_PREFERENCES);
}

const MIGRATIONS: Readonly<Record<number, (layout: Layout) => Promise<void>>> =
	{
		2: writeDefaultPreferences,
		3: (layout) => moveMemoryBodiesLast(layout.memory),
	};

export async function initProject(root: string): Promise<Layout> {
	const layout = layoutOf(root);
	if (existsSync(layout.config)) throw new AlreadyAProject(layout.root);
	for (const dir of [
		layout.defs,
		layout.memory,
		layout.knowledge,
		layout.attachments,
		layout.bin,
		layout.chats,
		layout.oauth,
		layout.cache,
	])
		await mkdir(dir, { recursive: true });
	await writeAtomic(layout.version, `${LAYOUT_VERSION}\n`);
	if (!existsSync(layout.permissions))
		await writeAtomic(layout.permissions, "");
	await writeDefaultPreferences(layout);
	await ignoreState(layout);
	await writeConfig(layout.config, defaultConfig(basename(layout.root)));
	return layout;
}

class NewerLayout extends Error {
	constructor(
		readonly root: string,
		readonly version: number,
	) {
		super(
			`${root} was written by a newer salsal (layout ${version}, this one reads ${LAYOUT_VERSION})`,
		);
	}
}

export async function upgradeLayout(layout: Layout): Promise<void> {
	const held = Number(
		(await readText(layout.version))?.trim() ?? LAYOUT_VERSION,
	);
	if (held > LAYOUT_VERSION) throw new NewerLayout(layout.root, held);
	if (held === LAYOUT_VERSION) return;
	for (let version = held + 1; version <= LAYOUT_VERSION; version++)
		await MIGRATIONS[version]?.(layout);
	await writeAtomic(layout.version, `${LAYOUT_VERSION}\n`);
}

import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readConfig } from "../src/project/config.ts";
import {
	AlreadyAProject,
	initProject,
	upgradeLayout,
} from "../src/project/init.ts";
import {
	fileToKey,
	findProject,
	keyToFile,
	LAYOUT_VERSION,
	NotAProject,
} from "../src/project/layout.ts";
import {
	DEFAULT_PREFERENCES,
	readPreferences,
} from "../src/project/preferences.ts";
import { tempDir, tempProject } from "./helpers.ts";

describe("init", () => {
	it("lays out the project and names it after its directory", async () => {
		const layout = await tempProject("my-agent");
		expect((await readConfig(layout.config)).name).toBe("my-agent");
		for (const dir of [
			layout.defs,
			layout.memory,
			layout.knowledge,
			layout.chats,
		])
			expect(existsSync(dir)).toBe(true);
		const ignored = await readFile(layout.gitignore, "utf8");
		expect(ignored.split("\n")).toEqual(
			expect.arrayContaining([".salsal/", ".env"]),
		);
	});

	it("refuses a directory that already holds a project", async () => {
		const layout = await tempProject();
		await expect(initProject(layout.root)).rejects.toBeInstanceOf(
			AlreadyAProject,
		);
	});
});

describe("findProject", () => {
	it("finds the root from a directory nested inside it", async () => {
		const layout = await tempProject();
		const nested = join(layout.root, "a", "b");
		await mkdir(nested, { recursive: true });
		expect(findProject(nested).root).toBe(layout.root);
	});

	it("fails outside any project", async () => {
		const outside = await tempDir();
		expect(() => findProject(outside)).toThrow(NotAProject);
	});
});

describe("keys as file names", () => {
	it.each([
		"plain-key",
		"with space",
		"a/b",
		"Ünïcode",
		".hidden",
		"x.ptc",
	])("%s round-trips through its file name", (key) => {
		const file = keyToFile(key, ".ptc");
		expect(file).not.toMatch(/[/\\ ]/);
		expect(file.startsWith(".")).toBe(false);
		expect(fileToKey(file, ".ptc")).toBe(key);
	});
});

describe("opening a project an older salsal laid out", () => {
	it("adds preferences.ptc with the defaults and records the new layout", async () => {
		const layout = await tempProject();
		await rm(layout.preferences);
		await writeFile(layout.version, "1\n");
		await upgradeLayout(layout);
		expect(await readFile(layout.preferences, "utf8")).toContain(":lisp t");
		expect((await readFile(layout.version, "utf8")).trim()).toBe(
			String(LAYOUT_VERSION),
		);
	});

	it("keeps a preferences.ptc that is already there", async () => {
		const layout = await tempProject();
		await writeFile(layout.preferences, "(preferences :input (:lisp nil))");
		await writeFile(layout.version, "1\n");
		await upgradeLayout(layout);
		expect((await readPreferences(layout.preferences)).input).toEqual({
			...DEFAULT_PREFERENCES.input,
			lisp: false,
		});
	});

	it("refuses a layout from a newer salsal", async () => {
		const layout = await tempProject();
		await writeFile(layout.version, `${LAYOUT_VERSION + 1}\n`);
		await expect(upgradeLayout(layout)).rejects.toThrow(/newer/);
	});
});

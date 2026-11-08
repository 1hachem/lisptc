import { writeFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { projectExtensions } from "../src/extensions.ts";
import { BadConfig } from "../src/project/config.ts";
import {
	DEFAULT_PREFERENCES,
	parsePreferences,
	readPreferences,
	writePreferences,
} from "../src/project/preferences.ts";
import { FilePreferencesStore } from "../src/stores/preferences-store.ts";
import { openProject } from "../src/threads.ts";
import { tokenRanges } from "../src/view/lisp-input.ts";
import { tempProject } from "./helpers.ts";

describe("preferences.ptc", () => {
	it("is written by init with the defaults", async () => {
		const layout = await tempProject();
		expect(await readPreferences(layout.preferences)).toEqual(
			DEFAULT_PREFERENCES,
		);
	});

	it("reads back every kind of preference it wrote", async () => {
		const layout = await tempProject();
		const preferences = {
			...DEFAULT_PREFERENCES,
			font: "mono",
			sidebar: ["chats", "files"],
			input: { attach: false, lisp: false },
			traceLink: false,
		};
		await writePreferences(layout.preferences, preferences);
		expect(await readPreferences(layout.preferences)).toEqual(preferences);
	});

	it("fills what a hand-written file leaves out with the defaults", async () => {
		const layout = await tempProject();
		await writeFile(layout.preferences, "(preferences :input (:lisp nil))");
		expect((await readPreferences(layout.preferences)).input).toEqual({
			attach: true,
			lisp: false,
		});
	});

	it("names a preference it does not know", () => {
		expect(() =>
			parsePreferences("(preferences :colour t)", "preferences.ptc"),
		).toThrow(BadConfig);
	});

	it("keeps what a change leaves out", async () => {
		const layout = await tempProject();
		const store = new FilePreferencesStore(layout.preferences);
		await store.write({ font: "mono" });
		await store.write({ input: { lisp: false } });
		const read = await new FilePreferencesStore(layout.preferences).read();
		expect(read.font).toBe("mono");
		expect(read.input?.lisp).toBe(false);
	});

	it("stops running typed forms when lisp input is off", async () => {
		const layout = await tempProject();
		const project = openProject({ layout, roster: projectExtensions });
		expect((await project.setup()).runsForms).toBe(true);
		await writeFile(layout.preferences, "(preferences :input (:lisp nil))");
		expect((await project.setup()).runsForms).toBe(false);
	});
});

describe("lisp in the chat input", () => {
	it("colours each part of a form and leaves prose plain", () => {
		const text = 'see (concat "a" 1)';
		const coloured = tokenRanges(text).map(({ start, end, kind }) => [
			text.slice(start, end),
			kind,
		]);
		expect(coloured).toContainEqual(["concat", "function"]);
		expect(coloured).toContainEqual(['"a"', "string"]);
		expect(coloured).toContainEqual(["1", "number"]);
		expect(coloured.map(([part]) => part)).not.toContain("see");
	});
});

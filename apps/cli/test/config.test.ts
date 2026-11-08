import { writeFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { projectExtensions } from "../src/extensions.ts";
import {
	BadConfig,
	parseConfig,
	readConfig,
	withFlags,
	writeConfig,
} from "../src/project/config.ts";
import { openProject } from "../src/threads.ts";
import { Session } from "../src/view/session.ts";
import { tempProject } from "./helpers.ts";

describe("salsal.ptc", () => {
	it("reads back what was written", async () => {
		const layout = await tempProject();
		const config = {
			name: "agent",
			provider: "openrouter",
			model: "openai/gpt-6-luna",
		} as const;
		await writeConfig(layout.config, config);
		expect(await readConfig(layout.config)).toEqual(config);
	});

	it("names an unknown key", () => {
		expect(() =>
			parseConfig(
				'(project :name "a" :provider "openrouter" :model "m" :colour "red")',
				"salsal.ptc",
			),
		).toThrow(/colour/);
	});

	it("rejects a provider it does not know", () => {
		expect(() =>
			parseConfig(
				'(project :name "a" :provider "acme" :model "m")',
				"salsal.ptc",
			),
		).toThrow(BadConfig);
	});

	it("rejects anything but one project form", async () => {
		const layout = await tempProject();
		await writeFile(layout.config, '(workspace :name "a")');
		await expect(readConfig(layout.config)).rejects.toThrow(/project/);
	});

	it("lets a flag override the file", async () => {
		const layout = await tempProject();
		const config = withFlags(await readConfig(layout.config), {
			model: "openai/gpt-6-luna",
		});
		expect(config.model).toBe("openai/gpt-6-luna");
	});

	it("tells an open session the model it was changed to", async () => {
		const layout = await tempProject();
		const session = new Session(
			openProject({ layout, roster: projectExtensions }),
		);
		const seen = new Promise<string>((resolve, reject) => {
			const stop = session.watchModel((model) => {
				stop();
				resolve(model);
			}, reject);
		});
		await writeConfig(layout.config, {
			...(await readConfig(layout.config)),
			provider: "openrouter",
			model: "openai/gpt-6-luna",
		});
		expect(await seen).toBe("openrouter/openai/gpt-6-luna");
	});
});

import { Cell, type List, Sym } from "@repo/interpreter/objects";
import { parsePlist } from "@repo/interpreter/plist";
import { str } from "@repo/interpreter/print";
import { Reader } from "@repo/interpreter/reader";
import { DEFAULT_CHOICE, PROVIDER_NAMES } from "@repo/shared/providers";
import { z } from "zod";
import { readText, writeAtomic } from "./files.ts";

const projectConfig = z.strictObject({
	name: z.string().min(1),
	provider: z.enum(PROVIDER_NAMES),
	model: z.string().min(1),
	icon: z.string().min(1).optional(),
	theme: z.string().min(1).optional(),
});

export type ProjectConfig = z.infer<typeof projectConfig>;

export type ConfigFlags = Partial<Pick<ProjectConfig, "provider" | "model">>;

const FIELD_ORDER: readonly (keyof ProjectConfig)[] = [
	"name",
	"provider",
	"model",
	"icon",
	"theme",
];

export class BadConfig extends Error {
	constructor(
		readonly path: string,
		detail: string,
	) {
		super(`${path}: ${detail}`);
	}
}

export function defaultConfig(name: string): ProjectConfig {
	return { name, ...DEFAULT_CHOICE };
}

function readOneForm(text: string, path: string): unknown {
	const reader = new Reader();
	reader.push(text);
	if (reader.isEmpty())
		throw new BadConfig(path, "expected a (project …) form");
	const form = reader.read();
	if (!reader.isEmpty())
		throw new BadConfig(path, "expected exactly one (project …) form");
	return form;
}

export function parseConfig(text: string, path: string): ProjectConfig {
	let form: unknown;
	try {
		form = readOneForm(text, path);
	} catch (error) {
		if (error instanceof BadConfig) throw error;
		throw new BadConfig(
			path,
			error instanceof Error ? error.message : String(error),
		);
	}
	if (
		!(form instanceof Cell) ||
		!(form.car instanceof Sym) ||
		form.car.name !== "project"
	)
		throw new BadConfig(path, "expected a (project …) form");
	let fields: Map<string, unknown>;
	try {
		fields = parsePlist(form.cdr as List);
	} catch (error) {
		throw new BadConfig(
			path,
			error instanceof Error ? error.message : String(error),
		);
	}
	const parsed = projectConfig.safeParse(Object.fromEntries(fields));
	if (!parsed.success)
		throw new BadConfig(
			path,
			parsed.error.issues
				.map((issue) =>
					issue.path.length === 0
						? issue.message
						: `:${issue.path.join(".")} ${issue.message}`,
				)
				.join("; "),
		);
	return parsed.data;
}

function configText(config: ProjectConfig): string {
	const lines = FIELD_ORDER.flatMap((key) => {
		const value = config[key];
		return value === undefined ? [] : [`  :${key} ${str(value)}`];
	});
	return `(project\n${lines.join("\n")})\n`;
}

export function withFlags(
	config: ProjectConfig,
	flags: ConfigFlags,
): ProjectConfig {
	return projectConfig.parse({ ...config, ...flags });
}

export async function readConfig(path: string): Promise<ProjectConfig> {
	const text = await readText(path);
	if (text === undefined) throw new BadConfig(path, "the file is missing");
	return parseConfig(text, path);
}

export async function writeConfig(
	path: string,
	config: ProjectConfig,
): Promise<void> {
	await writeAtomic(path, configText(projectConfig.parse(config)));
}

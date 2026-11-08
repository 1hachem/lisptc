import { Cell, type List, listToArray, Sym } from "@repo/interpreter/objects";
import { parsePlist } from "@repo/interpreter/plist";
import { str } from "@repo/interpreter/print";
import { Reader } from "@repo/interpreter/reader";
import type { Preferences, Toggles } from "@repo/preferences-extension/ports";
import { BadConfig } from "./config.ts";
import { readText, writeAtomic } from "./files.ts";

type Field = keyof Preferences;
type Kind = "string" | "toggles" | "strings" | "boolean";

const FIELDS: readonly { key: string; field: Field; kind: Kind }[] = [
	{ key: "font", field: "font", kind: "string" },
	{ key: "motion", field: "motion", kind: "string" },
	{ key: "input", field: "input", kind: "toggles" },
	{ key: "metadata", field: "metadata", kind: "toggles" },
	{ key: "sidebar", field: "sidebar", kind: "strings" },
	{ key: "sidebar-right", field: "sidebarRight", kind: "strings" },
	{ key: "hidden", field: "hidden", kind: "strings" },
	{ key: "status-bar", field: "statusBar", kind: "strings" },
	{ key: "status-bar-hidden", field: "statusBarHidden", kind: "strings" },
	{ key: "panel-motion", field: "panelMotion", kind: "boolean" },
	{ key: "trace-beside-chat", field: "traceBesideChat", kind: "boolean" },
	{ key: "trace-link", field: "traceLink", kind: "boolean" },
];

export const DEFAULT_PREFERENCES = {
	input: { attach: true, lisp: true },
	metadata: {
		time: true,
		duration: true,
		steps: true,
		input: false,
		cached: false,
		output: false,
		model: false,
		provider: false,
	},
	panelMotion: true,
	traceBesideChat: false,
	traceLink: true,
} as const satisfies Preferences;

function withDefaults(stored: Preferences): Preferences {
	return {
		...DEFAULT_PREFERENCES,
		...stored,
		input: { ...DEFAULT_PREFERENCES.input, ...stored.input },
		metadata: { ...DEFAULT_PREFERENCES.metadata, ...stored.metadata },
	};
}

export function lispInput(preferences: Preferences): boolean {
	return preferences.input?.lisp !== false;
}

function flag(value: unknown, path: string, key: string): boolean {
	if (value === true) return true;
	if (value === null) return false;
	throw new BadConfig(path, `:${key} takes t or nil`);
}

function strings(value: unknown, path: string, key: string): string[] {
	if (value !== null && !(value instanceof Cell))
		throw new BadConfig(path, `:${key} takes a list of strings`);
	return listToArray(value).map((item) => {
		if (typeof item !== "string")
			throw new BadConfig(path, `:${key} takes a list of strings`);
		return item;
	});
}

function toggles(value: unknown, path: string, key: string): Toggles {
	if (value !== null && !(value instanceof Cell))
		throw new BadConfig(path, `:${key} takes (:id t-or-nil ...)`);
	return Object.fromEntries(
		[...parsePlist(value).entries()].map(([id, on]) => [
			id,
			flag(on, path, `${key} :${id}`),
		]),
	);
}

function fieldValue(kind: Kind, value: unknown, path: string, key: string) {
	switch (kind) {
		case "string":
			if (typeof value !== "string")
				throw new BadConfig(path, `:${key} takes a string`);
			return value;
		case "boolean":
			return flag(value, path, key);
		case "strings":
			return strings(value, path, key);
		case "toggles":
			return toggles(value, path, key);
	}
}

function formOf(text: string, path: string): Cell {
	const reader = new Reader();
	let form: unknown;
	try {
		reader.push(text);
		form = reader.isEmpty() ? undefined : reader.read();
		if (!reader.isEmpty())
			throw new BadConfig(path, "expected exactly one (preferences …) form");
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
		form.car.name !== "preferences"
	)
		throw new BadConfig(path, "expected a (preferences …) form");
	return form;
}

export function parsePreferences(text: string, path: string): Preferences {
	let fields: Map<string, unknown>;
	try {
		fields = parsePlist(formOf(text, path).cdr as List);
	} catch (error) {
		if (error instanceof BadConfig) throw error;
		throw new BadConfig(
			path,
			error instanceof Error ? error.message : String(error),
		);
	}
	const preferences: Record<string, unknown> = {};
	for (const [key, value] of fields) {
		const known = FIELDS.find((held) => held.key === key);
		if (known === undefined)
			throw new BadConfig(path, `:${key} is not a preference`);
		preferences[known.field] = fieldValue(known.kind, value, path, key);
	}
	return preferences as Preferences;
}

function printed(kind: Kind, value: unknown): string {
	switch (kind) {
		case "toggles":
			return `(${Object.entries(value as Toggles)
				.map(([id, on]) => `:${id} ${on ? "t" : "nil"}`)
				.join(" ")})`;
		case "strings":
			return `(${(value as string[]).map((item) => str(item)).join(" ")})`;
		case "boolean":
			return value === true ? "t" : "nil";
		case "string":
			return str(value);
	}
}

function preferencesText(preferences: Preferences): string {
	const lines = FIELDS.flatMap(({ key, field, kind }) => {
		const value = preferences[field];
		return value === undefined ? [] : [`  :${key} ${printed(kind, value)}`];
	});
	return `(preferences\n${lines.join("\n")})\n`;
}

export async function readPreferences(path: string): Promise<Preferences> {
	const text = await readText(path);
	return withDefaults(text === undefined ? {} : parsePreferences(text, path));
}

export async function writePreferences(
	path: string,
	preferences: Preferences,
): Promise<void> {
	await writeAtomic(path, preferencesText(preferences));
}

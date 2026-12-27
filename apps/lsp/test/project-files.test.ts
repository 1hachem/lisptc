import { boot, Interp } from "@repo/interpreter/lisp";
import {
	languageService,
	symbolsOf,
	symbolTable,
} from "@repo/language-service";
import { describe, expect, it } from "vitest";
import { TextDocument } from "vscode-languageserver-textdocument";
import { docExtensions } from "../src/extensions.ts";

function service() {
	const interp = new Interp({ extensions: docExtensions() });
	boot(interp);
	return languageService(symbolTable(symbolsOf(interp)));
}

function document(name: string, text: string): TextDocument {
	return TextDocument.create(`file:///project/${name}`, "lisptc", 1, text);
}

function keysOffered(name: string, text: string): string[] {
	const lines = text.split("\n");
	const position = {
		line: lines.length - 1,
		character: lines.at(-1)?.length ?? 0,
	};
	return service()
		.completions(document(name, text), position)
		.map((item) => item.label);
}

function hovered(name: string, text: string): string {
	const hover = service().hover(document(name, text), {
		line: 0,
		character: 2,
	});
	return JSON.stringify(hover?.contents ?? "");
}

describe("a salsal project's files in the editor", () => {
	it("offers the keys of the project form salsal.ptc holds", () => {
		expect(keysOffered("salsal.ptc", '(project\n  :name "demo"\n  :')).toEqual(
			expect.arrayContaining([":provider", ":model", ":icon", ":theme"]),
		);
	});

	it("explains the project form on hover", () => {
		expect(hovered("salsal.ptc", '(project :name "demo")')).toContain(
			"salsal.ptc",
		);
	});

	it("offers the keys of the preferences form preferences.ptc holds", () => {
		expect(
			keysOffered("preferences.ptc", "(preferences\n  :panel-motion t\n  :"),
		).toEqual(expect.arrayContaining([":metadata", ":input", ":trace-link"]));
	});

	it("explains the preferences form on hover", () => {
		expect(
			hovered("preferences.ptc", "(preferences :panel-motion t)"),
		).toContain("preferences.ptc");
	});

	it("flags nothing in the files salsal init writes", () => {
		const diagnostics = (name: string, text: string) =>
			service().diagnostics(document(name, text));
		expect(
			diagnostics(
				"salsal.ptc",
				'(project\n  :name "demo"\n  :provider "openrouter"\n  :model "anthropic/claude-haiku-5.5")\n',
			),
		).toEqual([]);
		expect(
			diagnostics(
				"preferences.ptc",
				"(preferences\n  :input (:attach t :lisp t)\n  :panel-motion t)\n",
			),
		).toEqual([]);
	});
});

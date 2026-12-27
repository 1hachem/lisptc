import {
	insideForm,
	insideString,
	languageService,
	lispIn,
	rankCompletions,
	type SymbolTable,
	UNCLOSED,
} from "@repo/language-service";
import { TextDocument } from "vscode-languageserver-textdocument";

export interface CompletionItem {
	readonly label: string;
	readonly detail?: string;
}

export interface Completion {
	readonly start: number;
	readonly end: number;
	readonly labels: readonly string[];
	readonly items: readonly CompletionItem[];
}

const TYPED = /[^\s()'"`,;]*$/;
const MAX_LABELS = 50;

function documentOf(text: string): TextDocument {
	return TextDocument.create(
		"inmemory://salsal-input",
		"lisptc",
		0,
		lispIn(text),
	);
}

export function completionAt(
	text: string,
	offset: number,
	table: SymbolTable,
): Completion | undefined {
	const document = documentOf(text);
	const position = document.positionAt(offset);
	if (!insideForm(document, position) || insideString(document, position))
		return undefined;
	const typed = TYPED.exec(text.slice(0, offset))?.[0] ?? "";
	const ranked = rankCompletions(
		languageService(table).completions(document, position),
		typed,
	).slice(0, MAX_LABELS);
	if (ranked.length === 0) return undefined;
	const items: CompletionItem[] = ranked.map(({ item }) => ({
		label: item.label,
		...(item.detail === undefined ? {} : { detail: item.detail }),
	}));
	return {
		start: offset - typed.length,
		end: offset,
		labels: items.map((item) => item.label),
		items,
	};
}

export function problemIn(
	text: string,
	table: SymbolTable,
): string | undefined {
	if (table.size === 0) return undefined;
	return languageService(table)
		.diagnostics(documentOf(text))
		.find((diagnostic) => diagnostic.code !== UNCLOSED)?.message;
}

export function completed(
	text: string,
	completion: Completion,
	label: string,
): { readonly text: string; readonly offset: number } {
	return {
		text: `${text.slice(0, completion.start)}${label}${text.slice(completion.end)}`,
		offset: completion.start + label.length,
	};
}

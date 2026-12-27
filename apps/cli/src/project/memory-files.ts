import { join } from "node:path";
import {
	arrayToList,
	Cell,
	type List,
	newLispKeyword,
	Sym,
} from "@repo/interpreter/objects";
import { parsePlist } from "@repo/interpreter/plist";
import { str } from "@repo/interpreter/print";
import { Reader } from "@repo/interpreter/reader";
import { listFiles, readText, writeAtomic } from "./files.ts";

const MEMORY_FILE = ".ptc";
const DECLARED = [
	"on",
	"when",
	"unless",
	"links",
	"score",
	"used",
	"last-used",
];

function situationNamed(key: string): string {
	return key.replace(/[-_/]+/g, " ").trim();
}

function bodyLast(source: string): string | undefined {
	const reader = new Reader();
	reader.push(source);
	if (reader.isEmpty()) return undefined;
	const form = reader.read();
	if (
		!(form instanceof Cell) ||
		!(form.car instanceof Sym) ||
		form.car.name !== "memory" ||
		!(form.cdr instanceof Cell)
	)
		return undefined;
	const options = parsePlist(form.cdr.cdr as List);
	if (!options.has("body")) return undefined;
	const hooked = options.has("on") || options.has("when");
	const situation = hooked
		? []
		: [newLispKeyword("when"), situationNamed(String(form.cdr.car))];
	const declared = [
		...situation,
		...DECLARED.flatMap((key) =>
			options.has(key) ? [newLispKeyword(key), options.get(key)] : [],
		),
	];
	return `${str(
		arrayToList([
			form.car,
			form.cdr.car,
			...declared,
			options.get("body") ?? null,
		]),
	)}\n`;
}

export async function moveMemoryBodiesLast(dir: string): Promise<void> {
	for (const file of await listFiles(dir)) {
		if (!file.endsWith(MEMORY_FILE)) continue;
		const path = join(dir, file);
		const source = await readText(path);
		if (source === undefined) continue;
		let rewritten: string | undefined;
		try {
			rewritten = bodyLast(source);
		} catch {
			continue;
		}
		if (rewritten !== undefined) await writeAtomic(path, rewritten);
	}
}

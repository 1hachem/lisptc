import { RGBA } from "@opentui/core";

export interface Palette {
	readonly fg: RGBA;
	readonly dim: RGBA;
	readonly faint: RGBA;
	readonly accent: RGBA;
	readonly user: RGBA;
	readonly ok: RGBA;
	readonly warn: RGBA;
	readonly bad: RGBA;
	readonly info: RGBA;
	readonly func: RGBA;
	readonly string: RGBA;
	readonly number: RGBA;
	readonly keyword: RGBA;
	readonly literal: RGBA;
	readonly type: RGBA;
}

const ANSI = {
	red: 1,
	green: 2,
	yellow: 3,
	blue: 4,
	magenta: 5,
	cyan: 6,
	brightBlack: 8,
} as const;

export const TERMINAL: Palette = {
	fg: RGBA.defaultForeground(),
	dim: RGBA.fromIndex(ANSI.brightBlack),
	faint: RGBA.fromIndex(ANSI.brightBlack),
	accent: RGBA.fromIndex(ANSI.blue),
	user: RGBA.fromIndex(ANSI.cyan),
	ok: RGBA.fromIndex(ANSI.green),
	warn: RGBA.fromIndex(ANSI.yellow),
	bad: RGBA.fromIndex(ANSI.red),
	info: RGBA.fromIndex(ANSI.cyan),
	func: RGBA.fromIndex(ANSI.blue),
	string: RGBA.fromIndex(ANSI.green),
	number: RGBA.fromIndex(ANSI.magenta),
	keyword: RGBA.fromIndex(ANSI.magenta),
	literal: RGBA.fromIndex(ANSI.yellow),
	type: RGBA.fromIndex(ANSI.cyan),
};

export function syntaxColors(palette: Palette): Record<string, RGBA> {
	const heading = Object.fromEntries(
		[1, 2, 3, 4, 5, 6].map((level) => [
			`markup.heading.${level}`,
			palette.accent,
		]),
	);
	return {
		...heading,
		default: palette.fg,
		function: palette.func,
		variable: palette.fg,
		attr: palette.info,
		number: palette.number,
		string: palette.string,
		operator: palette.dim,
		keyword: palette.keyword,
		literal: palette.literal,
		boolean: palette.literal,
		constant: palette.literal,
		comment: palette.dim,
		punctuation: palette.dim,
		"code-inline": palette.fg,
		command: palette.func,
		deleted: palette.bad,
		heading: palette.accent,
		inserted: palette.ok,
		link: palette.info,
		meta: palette.dim,
		property: palette.info,
		selector: palette.func,
		tag: palette.bad,
		type: palette.type,
		conceal: palette.dim,
		label: palette.info,
		"markup.heading": palette.accent,
		"markup.strong": palette.fg,
		"markup.italic": palette.fg,
		"markup.strikethrough": palette.dim,
		"markup.raw": palette.string,
		"markup.raw.block": palette.fg,
		"markup.link": palette.info,
		"markup.link.label": palette.info,
		"markup.link.url": palette.dim,
		"markup.list": palette.accent,
		"markup.list.checked": palette.ok,
		"markup.list.unchecked": palette.dim,
		"markup.quote": palette.dim,
	};
}

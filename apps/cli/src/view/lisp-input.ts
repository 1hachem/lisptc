import { tokensIn } from "@repo/syntax";

export type TokenKind = NonNullable<
	ReturnType<typeof tokensIn>[number]["className"]
>;

export interface TokenRange {
	readonly start: number;
	readonly end: number;
	readonly kind: TokenKind;
}

export function tokenRanges(text: string): TokenRange[] {
	const ranges: TokenRange[] = [];
	let at = 0;
	for (const token of tokensIn(text)) {
		const start = at;
		at += token.value.length;
		if (token.className !== undefined)
			ranges.push({ start, end: at, kind: token.className });
	}
	return ranges;
}

import type { FormSpan } from "@repo/shared/lisp-forms";
import { sourceTokensIn, tokensIn } from "@repo/syntax";

export type TokenKind = NonNullable<
	ReturnType<typeof tokensIn>[number]["className"]
>;

export interface TokenRange {
	readonly start: number;
	readonly end: number;
	readonly kind: TokenKind;
}

export interface StyledToken {
	readonly value: string;
	readonly kind?: TokenKind;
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

export function lispTokens(
	text: string,
	skipped: readonly FormSpan[] = [],
): StyledToken[] {
	return tokensIn(text, skipped).map((token) =>
		token.className === undefined
			? { value: token.value }
			: { value: token.value, kind: token.className },
	);
}

export function lispSourceTokens(text: string): StyledToken[] {
	return sourceTokensIn(text).map((token) =>
		token.className === undefined
			? { value: token.value }
			: { value: token.value, kind: token.className },
	);
}

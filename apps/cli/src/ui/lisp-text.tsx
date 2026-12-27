import type { FormSpan } from "@repo/shared/lisp-forms";
import { lispTokens } from "../view/lisp-input.ts";
import { syntaxColors } from "../view/terminal-colors.ts";
import { usePalette } from "./palette.tsx";

export function LispText({
	text,
	skipped,
}: {
	readonly text: string;
	readonly skipped?: readonly FormSpan[];
}) {
	const palette = usePalette();
	const colors = syntaxColors(palette);
	let at = 0;
	return (
		<text fg={palette.fg}>
			{lispTokens(text, skipped).map((token) => {
				const key = at;
				at += token.value.length;
				const color = token.kind === undefined ? undefined : colors[token.kind];
				return color === undefined ? (
					token.value
				) : (
					<span key={key} fg={color}>
						{token.value}
					</span>
				);
			})}
		</text>
	);
}

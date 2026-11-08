import { type InputRenderable, SyntaxStyle } from "@opentui/core";
import { useRenderer } from "@opentui/react";
import { useEffect, useMemo, useRef } from "react";
import { type TokenKind, tokenRanges } from "../view/lisp-input.ts";

const TOKEN_COLORS: Record<TokenKind, string> = {
	function: "#7aa2f7",
	variable: "#c0caf5",
	attr: "#7dcfff",
	number: "#bb9af7",
	string: "#9ece6a",
	operator: "#565f89",
	keyword: "#bb9af7",
	literal: "#ff9e64",
	comment: "#565f89",
	"code-inline": "#c0caf5",
	command: "#7aa2f7",
	deleted: "#f7768e",
	heading: "#c0caf5",
	inserted: "#9ece6a",
	link: "#7dcfff",
	meta: "#565f89",
	property: "#7dcfff",
	selector: "#7aa2f7",
	tag: "#f7768e",
	type: "#2ac3de",
};

export function ChatInput({
	value,
	lisp,
	focused,
	placeholder,
	onInput,
	onSubmit,
}: {
	readonly value: string;
	readonly lisp: boolean;
	readonly focused: boolean;
	readonly placeholder: string;
	readonly onInput: (value: string) => void;
	readonly onSubmit: (value: string) => void;
}) {
	const renderer = useRenderer();
	const field = useRef<InputRenderable>(null);
	const style = useMemo(
		() =>
			SyntaxStyle.fromStyles(
				Object.fromEntries(
					Object.entries(TOKEN_COLORS).map(([kind, fg]) => [kind, { fg }]),
				),
				renderer.nativeScene,
			),
		[renderer],
	);

	useEffect(() => () => style.destroy(), [style]);

	useEffect(() => {
		const input = field.current;
		if (input === null) return;
		input.clearAllHighlights();
		if (!lisp) return;
		for (const { start, end, kind } of tokenRanges(value)) {
			const styleId = style.getStyleId(kind);
			if (styleId !== null)
				input.addHighlightByCharRange({ start, end, styleId });
		}
	}, [value, lisp, style]);

	return (
		<input
			ref={field}
			value={value}
			syntaxStyle={style}
			onInput={onInput}
			onSubmit={(submitted: unknown) =>
				onSubmit(typeof submitted === "string" ? submitted : value)
			}
			focused={focused}
			placeholder={placeholder}
		/>
	);
}

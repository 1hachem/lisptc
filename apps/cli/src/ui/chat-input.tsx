import type { KeyBinding, TextareaRenderable } from "@opentui/core";
import { useKeyboard } from "@opentui/react";
import type { SymbolTable } from "@repo/language-service";
import { useEffect, useMemo, useRef, useState } from "react";
import {
	type Completion,
	completed,
	completionAt,
	problemIn,
} from "../view/completion.ts";
import { tokenRanges } from "../view/lisp-input.ts";
import { usePalette, useSyntax } from "./palette.tsx";

const MAX_ROWS = 8;
const MENU_ROWS = 8;

const BINDINGS: KeyBinding[] = [
	{ name: "return", action: "submit" },
	{ name: "kpenter", action: "submit" },
	{ name: "return", shift: true, action: "newline" },
	{ name: "return", meta: true, action: "newline" },
	{ name: "kpenter", shift: true, action: "newline" },
];

function CompletionMenu({
	completion,
	selected,
}: {
	readonly completion: Completion;
	readonly selected: number;
}) {
	const palette = usePalette();
	const items = completion.items;
	const first = Math.max(
		0,
		Math.min(selected - MENU_ROWS + 1, items.length - MENU_ROWS),
	);
	const visible = items.slice(first, first + MENU_ROWS);
	const width = Math.min(
		28,
		Math.max(12, ...visible.map((item) => item.label.length + 2)),
	);
	return (
		<box
			border
			borderStyle="rounded"
			borderColor={palette.faint}
			style={{
				flexDirection: "column",
				flexShrink: 0,
				paddingLeft: 1,
				paddingRight: 1,
			}}
		>
			{visible.map((item, offset) => {
				const at = first + offset;
				return (
					<text
						key={item.label}
						fg={at === selected ? palette.accent : palette.fg}
					>
						{`${at === selected ? "›" : " "} ${item.label.padEnd(width)}`}
						{item.detail === undefined ? null : (
							<span fg={palette.dim}>{item.detail}</span>
						)}
					</text>
				);
			})}
			<text fg={palette.faint}>↑/↓ move · tab accept · esc close</text>
		</box>
	);
}

interface InputKeyState {
	readonly key: {
		readonly name: string;
		readonly shift?: boolean;
		readonly ctrl?: boolean;
		preventDefault(): void;
	};
	readonly text: string;
	readonly offset: number;
	readonly suggestion?: Completion;
	readonly selected: number;
	readonly recalledAt: number;
	readonly accept: () => void;
	readonly moveMenu: (step: number) => void;
	readonly dismissMenu: () => void;
	readonly recall: (step: number) => void;
}

function handleInputKey(state: InputKeyState): void {
	const { key, suggestion } = state;
	if (suggestion !== undefined) {
		if (key.name === "tab" && !key.shift) {
			key.preventDefault();
			state.accept();
			return;
		}
		if (key.name === "down" || (key.ctrl && key.name === "n")) {
			key.preventDefault();
			state.moveMenu(1);
			return;
		}
		if (key.name === "up" || (key.ctrl && key.name === "p")) {
			key.preventDefault();
			state.moveMenu(-1);
			return;
		}
		if (key.name === "escape") {
			key.preventDefault();
			state.dismissMenu();
			return;
		}
		return;
	}
	if (key.name === "up" && !state.text.slice(0, state.offset).includes("\n")) {
		key.preventDefault();
		state.recall(1);
	} else if (
		key.name === "down" &&
		!state.text.slice(state.offset).includes("\n") &&
		state.recalledAt !== -1
	) {
		key.preventDefault();
		state.recall(-1);
	}
}

function syncHighlights(
	input: TextareaRenderable | null,
	value: string,
	lisp: boolean,
	commanding: boolean,
	syntax: ReturnType<typeof useSyntax>,
): void {
	if (input === null) return;
	input.clearAllHighlights();
	if (!lisp || commanding) return;
	for (const { start, end, kind } of tokenRanges(value)) {
		const styleId = syntax.getStyleId(kind);
		if (styleId !== null)
			input.addHighlightByCharRange({ start, end, styleId });
	}
}

function useChatInputState({
	value,
	lisp,
	focused,
	commanding,
	history,
	symbols,
	onInput,
}: {
	readonly value: string;
	readonly lisp: boolean;
	readonly focused: boolean;
	readonly commanding: boolean;
	readonly history: readonly string[];
	readonly symbols: SymbolTable;
	readonly onInput: (value: string) => void;
}) {
	const field = useRef<TextareaRenderable>(null);
	const [recalled, setRecalled] = useState<{ at: number; stash: string }>({
		at: -1,
		stash: "",
	});
	const [cursor, setCursor] = useState(value.length);
	const [menuAt, setMenuAt] = useState(0);
	const [dismissedAt, setDismissedAt] = useState<string | undefined>();
	const menuKey = `${value}:${cursor}`;

	useEffect(() => {
		const input = field.current;
		if (input === null || input.plainText === value) return;
		input.setText(value);
		input.cursorOffset = value.length;
		setCursor(value.length);
	}, [value]);

	useEffect(() => {
		if (value === "") setRecalled({ at: -1, stash: "" });
	}, [value]);

	const suggestion = useMemo(
		() =>
			focused && lisp && !commanding && dismissedAt !== menuKey
				? completionAt(value, cursor, symbols)
				: undefined,
		[focused, lisp, commanding, dismissedAt, menuKey, value, cursor, symbols],
	);

	const selected =
		suggestion === undefined
			? 0
			: Math.min(menuAt, Math.max(0, suggestion.items.length - 1));

	const put = (text: string, offset = text.length) => {
		const input = field.current;
		if (input === null) return;
		input.setText(text);
		input.cursorOffset = offset;
		setCursor(offset);
		setMenuAt(0);
		setDismissedAt(`${text}:${offset}`);
		onInput(text);
	};

	const recall = (step: number) => {
		const at = Math.max(-1, Math.min(history.length - 1, recalled.at + step));
		if (at === recalled.at) return;
		const stash = recalled.at === -1 ? value : recalled.stash;
		setRecalled({ at, stash });
		put(at === -1 ? stash : (history[at] ?? ""));
	};

	const accept = () => {
		const input = field.current;
		const label = suggestion?.items[selected]?.label;
		if (input === null || suggestion === undefined || label === undefined)
			return;
		const next = completed(input.plainText, suggestion, label);
		put(next.text, next.offset);
	};

	const onContentChange = () => {
		const input = field.current;
		if (input === null) return;
		setCursor(input.cursorOffset);
		setMenuAt(0);
		setDismissedAt(undefined);
		if (input.plainText !== value) onInput(input.plainText);
	};

	useKeyboard((key) => {
		const input = field.current;
		if (!focused || input === null || commanding) return;
		if (input.cursorOffset !== cursor) setCursor(input.cursorOffset);
		handleInputKey({
			key,
			text: input.plainText,
			offset: input.cursorOffset,
			selected,
			recalledAt: recalled.at,
			accept,
			moveMenu: (step) => {
				const count = suggestion?.items.length ?? 0;
				if (count > 0) setMenuAt((selected + step + count) % count);
			},
			dismissMenu: () => setDismissedAt(menuKey),
			recall,
			suggestion,
		});
	});

	return { field, suggestion, selected, onContentChange };
}

export function ChatInput({
	value,
	lisp,
	focused,
	title,
	placeholder,
	history,
	symbols,
	onInput,
	onSubmit,
}: {
	readonly value: string;
	readonly lisp: boolean;
	readonly focused: boolean;
	readonly title: string;
	readonly placeholder: string;
	readonly history: readonly string[];
	readonly symbols: SymbolTable;
	readonly onInput: (value: string) => void;
	readonly onSubmit: (value: string) => void;
}) {
	const palette = usePalette();
	const syntax = useSyntax();
	const commanding = value.startsWith("/");
	const { field, suggestion, selected, onContentChange } = useChatInputState({
		value,
		lisp,
		focused,
		commanding,
		history,
		symbols,
		onInput,
	});

	useEffect(() => {
		syncHighlights(field.current, value, lisp, commanding, syntax);
	}, [field, value, lisp, commanding, syntax]);

	const problem = useMemo(
		() => (lisp && !commanding ? problemIn(value, symbols) : undefined),
		[value, lisp, commanding, symbols],
	);

	const rows = Math.min(MAX_ROWS, Math.max(1, value.split("\n").length));
	return (
		<box style={{ flexDirection: "column", flexShrink: 0 }}>
			{suggestion === undefined ? null : (
				<CompletionMenu completion={suggestion} selected={selected} />
			)}
			<box
				border
				borderStyle="rounded"
				borderColor={focused ? palette.accent : palette.faint}
				title={title}
				style={{
					height: rows + 2,
					flexShrink: 0,
					paddingLeft: 1,
					paddingRight: 1,
				}}
			>
				<textarea
					ref={field}
					keyBindings={BINDINGS}
					syntaxStyle={syntax}
					textColor={palette.fg}
					focusedTextColor={palette.fg}
					placeholder={placeholder}
					placeholderColor={palette.dim}
					onContentChange={onContentChange}
					onSubmit={() => onSubmit(field.current?.plainText ?? value)}
					focused={focused}
				/>
			</box>
			{problem === undefined ? null : <text fg={palette.bad}>{problem}</text>}
		</box>
	);
}

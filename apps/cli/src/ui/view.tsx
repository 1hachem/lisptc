import type { RGBA } from "@opentui/core";
import { useKeyboard } from "@opentui/react";
import type { WireMessage } from "@repo/ai";
import type { ChatClient, WidgetRenderers } from "@repo/chat-client";
import type { StoreFolder } from "@repo/shared/files";
import {
	type HeldView,
	type PropsOf,
	type Tag,
	type ViewNode,
	widgetOf,
} from "@repo/ui-catalog";
import type { ReactNode } from "react";
import { useEffect, useMemo, useState } from "react";
import {
	type Control,
	controlsOf,
	cycled,
	type Fields,
	type FieldValue,
	initialFields,
	submitPath,
	submitted,
} from "../view/controls.ts";
import type { Palette } from "../view/terminal-colors.ts";
import { openOutside } from "./outside.ts";
import { useCodeRenderer, usePalette, useSyntax } from "./palette.tsx";

const CELL_WIDTH = 30;

function toneOf(palette: Palette, tone: string | undefined): RGBA {
	switch (tone) {
		case "ok":
			return palette.ok;
		case "warn":
			return palette.warn;
		case "bad":
			return palette.bad;
		case "info":
			return palette.info;
		default:
			return palette.dim;
	}
}

function cell(value: unknown): string {
	const text = typeof value === "string" ? value : JSON.stringify(value);
	return text.length > CELL_WIDTH ? `${text.slice(0, CELL_WIDTH - 1)}…` : text;
}

function tableRows(columns: readonly string[], rows: readonly unknown[]) {
	const cells = rows.map((row) =>
		Array.isArray(row)
			? row.map(cell)
			: typeof row === "object" && row !== null
				? columns.map((column) =>
						cell((row as Record<string, unknown>)[column]),
					)
				: [cell(row)],
	);
	const widths = columns.map((column, at) =>
		Math.max(column.length, ...cells.map((line) => (line[at] ?? "").length)),
	);
	const line = (parts: readonly string[]) =>
		widths.map((width, at) => (parts[at] ?? "").padEnd(width)).join("  ");
	return {
		header: line(columns),
		lines: cells.map((parts, at) => ({ id: `row${at}`, text: line(parts) })),
	};
}

interface Drawing {
	readonly fields: Fields;
	readonly focused?: string;
	readonly onField: (name: string, value: FieldValue) => void;
	readonly onEnter: (path: string) => void;
}

interface WidgetCtx {
	readonly palette: Palette;
	readonly syntax: ReturnType<typeof useSyntax>;
	readonly codeRenderer: ReturnType<typeof useCodeRenderer>;
	readonly drawing: Drawing;
	readonly path: string;
	readonly here: boolean;
	readonly mark: string;
}

const TUI_WIDGETS: WidgetRenderers<ReactNode, WidgetCtx> = {
	text: (props, _kids, { palette }) => (
		<text fg={palette.fg}>{props.text}</text>
	),
	markdown: (props, _kids, { palette, syntax, codeRenderer }) => (
		<markdown
			content={props.text}
			syntaxStyle={syntax}
			renderNode={codeRenderer}
			fg={palette.fg}
		/>
	),
	heading: (props, _kids, { palette }) => (
		<text fg={palette.fg}>
			<strong>{props.text}</strong>
		</text>
	),
	link: (props, _kids, { palette, mark }) => (
		<text fg={palette.accent}>
			{mark}
			<u>{props.text}</u>
			<span fg={palette.dim}>{` ${props.href}`}</span>
		</text>
	),
	"file-link": (props, _kids, { palette, mark }) => (
		<text fg={palette.accent}>
			{mark}
			<u>{props.text}</u>
			<span fg={palette.dim}>{` ${props.folder}/${props.name}`}</span>
		</text>
	),
	badge: (props, _kids, { palette }) => (
		<text fg={toneOf(palette, props.tone)}>{`[${props.text}]`}</text>
	),
	kpi: (props, _kids, { palette }) => (
		<box style={{ flexDirection: "column", flexShrink: 0, marginRight: 2 }}>
			<text fg={palette.dim}>{props.label}</text>
			<text fg={palette.fg}>
				<strong>{props.value}</strong>
			</text>
			{props.hint === undefined ? null : (
				<text fg={palette.dim}>{props.hint}</text>
			)}
		</box>
	),
	stack: (_props, kids) => (
		<box style={{ flexDirection: "column", flexShrink: 0 }}>{kids}</box>
	),
	row: (_props, kids) => (
		<box style={{ flexDirection: "row", flexShrink: 0, gap: 2 }}>{kids}</box>
	),
	card: (props, kids, { palette }) => (
		<box
			title={props.title}
			border
			borderStyle="rounded"
			borderColor={palette.dim}
			style={{
				flexDirection: "column",
				flexShrink: 0,
				paddingLeft: 1,
				paddingRight: 1,
			}}
		>
			{kids}
		</box>
	),
	button: (props, _kids, { palette, here, mark }) => (
		<text fg={here ? palette.accent : palette.fg}>
			{`${mark}[ ${props.label} ]`}
		</text>
	),
	input: (props, _kids, { palette, drawing, path, here, mark }) => {
		const value = String(drawing.fields[props.name] ?? "");
		const label = props.label ?? props.name;
		return (
			<box style={{ flexDirection: "row", flexShrink: 0 }}>
				<text fg={here ? palette.accent : palette.dim}>
					{`${mark}${label}: `}
				</text>
				{here ? (
					<input
						value={value}
						onInput={(next: string) => drawing.onField(props.name, next)}
						onSubmit={() => drawing.onEnter(path)}
						focused
						placeholder={props.placeholder ?? ""}
						style={{ width: CELL_WIDTH }}
					/>
				) : (
					<text fg={value === "" ? palette.dim : palette.fg}>
						{value === "" ? (props.placeholder ?? "…") : value}
					</text>
				)}
			</box>
		);
	},
	select: (props, _kids, { palette, drawing, here, mark }) => (
		<text fg={here ? palette.accent : palette.fg}>
			{`${mark}${props.label ?? props.name}: ‹ ${String(drawing.fields[props.name] ?? "")} ›`}
		</text>
	),
	checkbox: (props, _kids, { palette, drawing, here, mark }) => (
		<text fg={here ? palette.accent : palette.fg}>
			{`${mark}[${drawing.fields[props.name] === true ? "x" : " "}] ${props.label ?? props.name}`}
		</text>
	),
	form: (props, kids, { palette, drawing, path }) => {
		const submitHere = drawing.focused === submitPath(path);
		return (
			<box style={{ flexDirection: "column", flexShrink: 0 }}>
				{kids}
				<text fg={submitHere ? palette.accent : palette.fg}>
					{`${submitHere ? "›" : " "}[ ${props.submit ?? "submit"} ]`}
				</text>
			</box>
		);
	},
	table: (props, _kids, { palette }) => {
		const { header, lines } = tableRows(props.columns, props.rows);
		return (
			<box style={{ flexDirection: "column", flexShrink: 0 }}>
				<text fg={palette.dim}>{header}</text>
				{lines.map((line) => (
					<text key={line.id} fg={palette.fg}>
						{line.text}
					</text>
				))}
			</box>
		);
	},
};

function Node({
	node,
	path,
	drawing,
}: {
	readonly node: ViewNode;
	readonly path: string;
	readonly drawing: Drawing;
}): ReactNode {
	const palette = usePalette();
	const syntax = useSyntax();
	const codeRenderer = useCodeRenderer();
	const widget = widgetOf(node);
	if (widget === undefined)
		return <text fg={palette.warn}>{`unknown widget: ${node.tag}`}</text>;
	const kids = node.children.map((child, at) => {
		const childPath = path === "" ? String(at) : `${path}.${at}`;
		return (
			<Node key={childPath} node={child} path={childPath} drawing={drawing} />
		);
	});
	const here = drawing.focused === path;
	const draw = TUI_WIDGETS[widget.tag] as (
		props: PropsOf<Tag>,
		children: readonly ReactNode[],
		ctx: WidgetCtx,
	) => ReactNode;
	return draw(widget.props, kids, {
		palette,
		syntax,
		codeRenderer,
		drawing,
		path,
		here,
		mark: here ? "›" : " ",
	});
}

function viewHint(
	expired: boolean,
	busy: boolean,
	live: boolean,
): string | undefined {
	if (expired)
		return "this view expired, ask the agent to redraw it · /dismiss view";
	if (busy) return "running…";
	if (live)
		return "↑/↓ move · enter use · ←/→ change · ctrl+x dismiss · esc leave";
	return undefined;
}

function activateControl(
	focused: Control,
	keyName: string,
	fields: Fields,
	actions: {
		readonly fire: (action: string, values: Fields) => void;
		readonly change: (
			control: Extract<Control, { kind: "select" | "checkbox" }>,
			value: FieldValue,
		) => void;
		readonly onOpenFile: (folder: StoreFolder, name: string) => void;
	},
): void {
	const enter = keyName === "return" || keyName === "linefeed";
	if (focused.kind === "button" && enter) actions.fire(focused.action, {});
	else if (focused.kind === "link" && enter) openOutside(focused.href);
	else if (focused.kind === "file" && enter)
		actions.onOpenFile(focused.folder, focused.name);
	else if (focused.kind === "submit" && enter)
		actions.fire(focused.action, submitted(focused, fields));
	else if (focused.kind === "checkbox" && (enter || keyName === "space"))
		actions.change(focused, fields[focused.name] !== true);
	else if (focused.kind === "select") {
		if (keyName === "left")
			actions.change(focused, cycled(focused, fields[focused.name], -1));
		else if (keyName === "right" || enter)
			actions.change(focused, cycled(focused, fields[focused.name], 1));
	}
}

export function ViewCard({
	client,
	chatId,
	viewId,
	active,
	onOpenFile,
}: {
	readonly client: ChatClient<WireMessage>;
	readonly chatId: string;
	readonly viewId: string;
	readonly active: boolean;
	readonly onOpenFile: (folder: StoreFolder, name: string) => void;
}) {
	const palette = usePalette();
	const [held, setHeld] = useState<HeldView | undefined>();
	const [fields, setFields] = useState<Record<string, FieldValue>>({});
	const [at, setAt] = useState(0);
	const [busy, setBusy] = useState(false);
	const [output, setOutput] = useState<
		{ readonly text: string; readonly failed: boolean } | undefined
	>();

	useEffect(
		() =>
			client.watchView(chatId, viewId, (view) => {
				setHeld(view);
				if (view !== undefined) setFields(initialFields(view.node));
			}),
		[client, chatId, viewId],
	);

	const controls = useMemo(
		() => (held === undefined ? [] : controlsOf(held.node)),
		[held],
	);
	const live = active && held !== undefined && !held.expired;
	const focused = live
		? controls[Math.min(at, controls.length - 1)]
		: undefined;

	const fire = (action: string, values: Fields) => {
		if (busy) return;
		setBusy(true);
		client
			.dispatch(chatId, { kind: "view-action", viewId, action, values })
			.then(
				(result) =>
					setOutput(
						result === undefined || result.output === ""
							? undefined
							: { text: result.output, failed: result.error },
					),
				(error: unknown) =>
					setOutput({
						text: error instanceof Error ? error.message : String(error),
						failed: true,
					}),
			)
			.finally(() => setBusy(false));
	};

	const setField = (name: string, value: FieldValue) =>
		setFields((current) => ({ ...current, [name]: value }));

	const change = (
		control: Extract<Control, { kind: "select" | "checkbox" }>,
		value: FieldValue,
	) => {
		setField(control.name, value);
		if (control.action !== undefined)
			fire(control.action, { [control.name]: value });
	};

	const submitFrom = (path: string) => {
		const control = controls.find((item) => item.path === path);
		if (control?.kind !== "input" || control.form === undefined) {
			setAt((current) => Math.min(current + 1, controls.length - 1));
			return;
		}
		const form = controls.find((item) => item.path === control.form);
		if (form?.kind === "submit") fire(form.action, submitted(form, fields));
	};

	useKeyboard((key) => {
		if (focused === undefined || controls.length === 0) return;
		const count = controls.length;
		const index = controls.indexOf(focused);
		if (key.name === "down" || (key.name === "tab" && !key.shift)) {
			setAt((index + 1) % count);
			return;
		}
		if (key.name === "up" || (key.name === "tab" && key.shift)) {
			setAt((index - 1 + count) % count);
			return;
		}
		activateControl(focused, key.name, fields, { fire, change, onOpenFile });
	});

	if (held === undefined) return null;
	const hint = viewHint(held.expired, busy, live);
	return (
		<box
			border
			borderStyle="rounded"
			borderColor={live ? palette.accent : palette.dim}
			style={{
				flexDirection: "column",
				flexShrink: 0,
				paddingLeft: 1,
				paddingRight: 1,
				marginBottom: 1,
			}}
		>
			<Node
				node={held.node}
				path=""
				drawing={{
					fields,
					...(focused === undefined ? {} : { focused: focused.path }),
					onField: setField,
					onEnter: submitFrom,
				}}
			/>
			{output === undefined ? null : (
				<text fg={output.failed ? palette.bad : palette.dim}>
					{output.text}
				</text>
			)}
			{hint === undefined ? null : <text fg={palette.dim}>{hint}</text>}
		</box>
	);
}

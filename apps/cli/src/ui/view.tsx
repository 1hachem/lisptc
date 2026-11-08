import { useKeyboard } from "@opentui/react";
import { widgetOf } from "@repo/ui-catalog";
import type { ReactNode } from "react";
import { useEffect, useMemo, useState } from "react";
import type { HeldView, ViewNode } from "../stores/view-store.ts";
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
import type { Session } from "../view/session.ts";

const FG = "#c0caf5";
const DIM = "#565f89";
const ACCENT = "#7aa2f7";
const TONE: Record<string, string> = {
	ok: "#9ece6a",
	warn: "#e0af68",
	bad: "#f7768e",
	info: "#7dcfff",
	muted: DIM,
};
const CELL_WIDTH = 30;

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

function Node({
	node,
	path,
	drawing,
}: {
	readonly node: ViewNode;
	readonly path: string;
	readonly drawing: Drawing;
}): ReactNode {
	const kids = node.children.map((child, at) => {
		const childPath = path === "" ? String(at) : `${path}.${at}`;
		return (
			<Node key={childPath} node={child} path={childPath} drawing={drawing} />
		);
	});
	const widget = widgetOf(node);
	const here = drawing.focused === path;
	const mark = here ? "›" : " ";
	switch (widget?.tag) {
		case "text":
		case "markdown":
			return <text fg={FG}>{widget.props.text}</text>;
		case "heading":
			return (
				<text fg={FG}>
					<strong>{widget.props.text}</strong>
				</text>
			);
		case "link":
			return (
				<text fg={ACCENT}>{`${widget.props.text} <${widget.props.href}>`}</text>
			);
		case "file-link":
			return (
				<text fg={ACCENT}>
					{`${widget.props.text} (${widget.props.folder}/${widget.props.name})`}
				</text>
			);
		case "badge":
			return (
				<text fg={TONE[widget.props.tone ?? "muted"] ?? DIM}>
					{`[${widget.props.text}]`}
				</text>
			);
		case "kpi":
			return (
				<box style={{ flexDirection: "column", flexShrink: 0, marginRight: 2 }}>
					<text fg={DIM}>{widget.props.label}</text>
					<text fg={FG}>
						<strong>{widget.props.value}</strong>
					</text>
					{widget.props.hint === undefined ? null : (
						<text fg={DIM}>{widget.props.hint}</text>
					)}
				</box>
			);
		case "stack":
			return (
				<box style={{ flexDirection: "column", flexShrink: 0 }}>{kids}</box>
			);
		case "row":
			return (
				<box style={{ flexDirection: "row", flexShrink: 0, gap: 2 }}>
					{kids}
				</box>
			);
		case "card":
			return (
				<box
					title={widget.props.title}
					border
					borderStyle="rounded"
					borderColor={DIM}
					style={{
						flexDirection: "column",
						flexShrink: 0,
						paddingLeft: 1,
						paddingRight: 1,
					}}
				>
					{kids}
				</box>
			);
		case "button":
			return (
				<text
					fg={here ? ACCENT : FG}
				>{`${mark}[ ${widget.props.label} ]`}</text>
			);
		case "input": {
			const value = String(drawing.fields[widget.props.name] ?? "");
			const label = widget.props.label ?? widget.props.name;
			return (
				<box style={{ flexDirection: "row", flexShrink: 0 }}>
					<text fg={here ? ACCENT : DIM}>{`${mark}${label}: `}</text>
					{here ? (
						<input
							value={value}
							onInput={(next: string) =>
								drawing.onField(widget.props.name, next)
							}
							onSubmit={() => drawing.onEnter(path)}
							focused
							placeholder={widget.props.placeholder ?? ""}
							style={{ width: CELL_WIDTH }}
						/>
					) : (
						<text fg={value === "" ? DIM : FG}>
							{value === "" ? (widget.props.placeholder ?? "…") : value}
						</text>
					)}
				</box>
			);
		}
		case "select":
			return (
				<text fg={here ? ACCENT : FG}>
					{`${mark}${widget.props.label ?? widget.props.name}: ‹ ${String(drawing.fields[widget.props.name] ?? "")} ›`}
				</text>
			);
		case "checkbox":
			return (
				<text fg={here ? ACCENT : FG}>
					{`${mark}[${drawing.fields[widget.props.name] === true ? "x" : " "}] ${widget.props.label ?? widget.props.name}`}
				</text>
			);
		case "form": {
			const submitHere = drawing.focused === submitPath(path);
			return (
				<box style={{ flexDirection: "column", flexShrink: 0 }}>
					{kids}
					<text fg={submitHere ? ACCENT : FG}>
						{`${submitHere ? "›" : " "}[ ${widget.props.submit ?? "submit"} ]`}
					</text>
				</box>
			);
		}
		case "table": {
			const { header, lines } = tableRows(
				widget.props.columns,
				widget.props.rows,
			);
			return (
				<box style={{ flexDirection: "column", flexShrink: 0 }}>
					<text fg={DIM}>{header}</text>
					{lines.map((line) => (
						<text key={line.id} fg={FG}>
							{line.text}
						</text>
					))}
				</box>
			);
		}
		default:
			return <text fg={TONE.warn}>{`unknown widget: ${node.tag}`}</text>;
	}
}

export function ViewCard({
	session,
	chatId,
	viewId,
	active,
}: {
	readonly session: Session;
	readonly chatId: string;
	readonly viewId: string;
	readonly active: boolean;
}) {
	const [held, setHeld] = useState<HeldView | undefined>();
	const [fields, setFields] = useState<Record<string, FieldValue>>({});
	const [at, setAt] = useState(0);
	const [busy, setBusy] = useState(false);
	const [output, setOutput] = useState<
		{ readonly text: string; readonly failed: boolean } | undefined
	>();

	useEffect(() => {
		let current = true;
		const load = () => {
			session.view(chatId, viewId).then(
				(view) => {
					if (!current) return;
					setHeld(view);
					if (view !== undefined) setFields(initialFields(view.node));
				},
				() => undefined,
			);
		};
		load();
		const stop = session.watchViews((changedChat, changedView) => {
			if (changedChat === chatId && changedView === viewId) load();
		});
		return () => {
			current = false;
			stop();
		};
	}, [session, chatId, viewId]);

	const controls = useMemo(
		() => (held === undefined ? [] : controlsOf(held.node)),
		[held],
	);
	const live = active && held !== undefined && !held.expired;
	const focused: Control | undefined = live
		? controls[Math.min(at, controls.length - 1)]
		: undefined;

	const fire = (action: string, values: Fields) => {
		if (busy) return;
		setBusy(true);
		session
			.act(chatId, action, values)
			.then(
				(result) =>
					setOutput(
						result.output === ""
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
		const control = controls.find((held) => held.path === path);
		if (control?.kind !== "input" || control.form === undefined) {
			setAt((current) => Math.min(current + 1, controls.length - 1));
			return;
		}
		const form = controls.find((held) => held.path === control.form);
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
		const enter = key.name === "return" || key.name === "linefeed";
		switch (focused.kind) {
			case "button":
				if (enter) fire(focused.action, {});
				return;
			case "submit":
				if (enter) fire(focused.action, submitted(focused, fields));
				return;
			case "checkbox":
				if (enter || key.name === "space")
					change(focused, fields[focused.name] !== true);
				return;
			case "select":
				if (key.name === "left")
					change(focused, cycled(focused, fields[focused.name], -1));
				else if (key.name === "right" || enter)
					change(focused, cycled(focused, fields[focused.name], 1));
				return;
			case "input":
				return;
		}
	});

	if (held === undefined) return null;
	const hint = held.expired
		? "this view expired, ask the agent to redraw it"
		: busy
			? "running…"
			: live
				? "↑/↓ move · enter use · ←/→ change · esc leave"
				: undefined;
	return (
		<box
			border
			borderStyle="rounded"
			borderColor={live ? ACCENT : DIM}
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
				<text fg={output.failed ? TONE.bad : DIM}>{output.text}</text>
			)}
			{hint === undefined ? null : <text fg={DIM}>{hint}</text>}
		</box>
	);
}

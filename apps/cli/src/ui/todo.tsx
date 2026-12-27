import type { TodoSurface } from "@repo/chat-client";
import { ProgressBar } from "./intent.tsx";
import { usePalette } from "./palette.tsx";

export function TodoPanel({
	todos,
	collapsed,
}: {
	readonly todos: TodoSurface;
	readonly collapsed: boolean;
}) {
	const palette = usePalette();
	const count = `${todos.done}/${todos.total}`;
	if (collapsed) {
		const next = todos.todos.find((todo) => !todo.done);
		const summary =
			todos.progress !== undefined
				? `${todos.progress.done}/${todos.progress.total}${todos.progress.label === undefined ? "" : ` ${todos.progress.label}`}`
				: next?.label;
		return (
			<box
				style={{
					flexDirection: "row",
					flexShrink: 0,
					paddingLeft: 1,
					paddingRight: 1,
				}}
			>
				<text fg={palette.dim}>
					<span fg={todos.done === todos.total ? palette.ok : palette.accent}>
						{"▸ "}
					</span>
					{`todo ${count}${summary === undefined ? "" : ` · ${summary}`}`}
					<span fg={palette.faint}>{" · esc dismiss"}</span>
				</text>
			</box>
		);
	}
	return (
		<box
			title={`todo · ${count}`}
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
			{todos.progress === undefined ? null : (
				<ProgressBar progress={todos.progress} />
			)}
			{todos.todos.map((todo) => (
				<text key={todo.label} fg={todo.done ? palette.dim : palette.fg}>
					<span fg={todo.done ? palette.ok : palette.dim}>
						{todo.done ? "☑ " : "☐ "}
					</span>
					{todo.label}
				</text>
			))}
			<text fg={palette.faint}>esc dismiss · /todo fold</text>
		</box>
	);
}

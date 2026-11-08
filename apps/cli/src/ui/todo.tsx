import type { Intent } from "@repo/journal-catalog/intent";

const BAR_WIDTH = 20;

export function TodoPanel({ intent }: { readonly intent: Intent }) {
	const todos = (intent.todos ?? []).map((todo, at) => ({
		...todo,
		id: `todo${at}`,
	}));
	const { progress } = intent;
	if (todos.length === 0 && progress === undefined) return null;
	const filled =
		progress === undefined
			? 0
			: Math.round((progress.done / progress.total) * BAR_WIDTH);
	return (
		<box
			title="todo"
			border
			borderStyle="rounded"
			borderColor="#3b4261"
			style={{
				flexDirection: "column",
				flexShrink: 0,
				paddingLeft: 1,
				paddingRight: 1,
			}}
		>
			{progress === undefined ? null : (
				<text fg="#7aa2f7">
					{`${"█".repeat(filled)}${"░".repeat(BAR_WIDTH - filled)} ${progress.done}/${progress.total}${progress.label === undefined ? "" : ` ${progress.label}`}`}
				</text>
			)}
			{todos.map((todo) => (
				<text key={todo.id} fg={todo.done ? "#565f89" : "#c0caf5"}>
					{`${todo.done ? "☑" : "☐"} ${todo.label}`}
				</text>
			))}
		</box>
	);
}

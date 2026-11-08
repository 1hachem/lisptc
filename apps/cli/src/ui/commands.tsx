import type { Command } from "@repo/shared/commands";
import type { ChatRecord } from "../stores/chats.ts";
import { since } from "../view/commands.ts";

const PICKER_ROWS = 10;

export function CommandMenu({
	commands,
	selected,
}: {
	readonly commands: readonly Command[];
	readonly selected: number;
}) {
	return (
		<box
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
			{commands.map((command, at) => (
				<text key={command.name} fg={at === selected ? "#7aa2f7" : "#c0caf5"}>
					{`${at === selected ? "›" : " "} ${command.name.padEnd(9)} ${command.desc}${(command.aliases ?? []).length === 0 ? "" : `  (${(command.aliases ?? []).join(", ")})`}`}
				</text>
			))}
		</box>
	);
}

export function ChatPicker({
	query,
	onQuery,
	onPick,
	chats,
	selected,
	current,
	now,
}: {
	readonly query: string;
	readonly onQuery: (query: string) => void;
	readonly onPick: () => void;
	readonly chats: readonly ChatRecord[];
	readonly selected: number;
	readonly current: string;
	readonly now: number;
}) {
	const first = Math.max(
		0,
		Math.min(selected - PICKER_ROWS + 1, chats.length - PICKER_ROWS),
	);
	return (
		<box
			title="resume a chat"
			border
			borderStyle="rounded"
			borderColor="#7aa2f7"
			style={{
				flexDirection: "column",
				flexShrink: 0,
				paddingLeft: 1,
				paddingRight: 1,
			}}
		>
			<input
				value={query}
				onInput={onQuery}
				onSubmit={onPick}
				focused
				placeholder="search titles and messages"
			/>
			{chats.length === 0 ? (
				<text fg="#565f89">no chat matches</text>
			) : (
				chats.slice(first, first + PICKER_ROWS).map((chat, offset) => {
					const at = first + offset;
					return (
						<text key={chat.id} fg={at === selected ? "#7aa2f7" : "#c0caf5"}>
							{`${at === selected ? "›" : " "} ${chat.title}${chat.id === current ? " (open)" : ""}  ${since(chat.active, now)}`}
						</text>
					);
				})
			)}
			<text fg="#565f89">↑/↓ move · enter open · esc close</text>
		</box>
	);
}

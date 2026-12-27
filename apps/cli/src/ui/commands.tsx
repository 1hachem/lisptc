import type { Command } from "@repo/shared/commands";
import { usePalette } from "./palette.tsx";

const PICKER_ROWS = 10;

export function CommandMenu({
	commands,
	selected,
}: {
	readonly commands: readonly Command[];
	readonly selected: number;
}) {
	const palette = usePalette();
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
			{commands.map((command, at) => (
				<text
					key={command.name}
					fg={at === selected ? palette.accent : palette.fg}
				>
					{`${at === selected ? "›" : " "} ${command.name.padEnd(13)} ${command.desc}${(command.aliases ?? []).length === 0 ? "" : `  (${(command.aliases ?? []).join(", ")})`}`}
				</text>
			))}
		</box>
	);
}

export interface PickerItem {
	readonly id: string;
	readonly label: string;
	readonly detail?: string;
}

export function Picker({
	title,
	query,
	onQuery,
	onPick,
	items,
	selected,
	hint,
	placeholder,
}: {
	readonly title: string;
	readonly query: string;
	readonly onQuery: (query: string) => void;
	readonly onPick: () => void;
	readonly items: readonly PickerItem[];
	readonly selected: number;
	readonly hint: string;
	readonly placeholder: string;
}) {
	const palette = usePalette();
	const first = Math.max(
		0,
		Math.min(selected - PICKER_ROWS + 1, items.length - PICKER_ROWS),
	);
	return (
		<box
			title={title}
			border
			borderStyle="rounded"
			borderColor={palette.accent}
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
				placeholder={placeholder}
			/>
			{items.length === 0 ? (
				<text fg={palette.dim}>nothing matches</text>
			) : (
				items.slice(first, first + PICKER_ROWS).map((item, offset) => {
					const at = first + offset;
					return (
						<text
							key={item.id}
							fg={at === selected ? palette.accent : palette.fg}
						>
							{`${at === selected ? "›" : " "} ${item.label}`}
							{item.detail === undefined ? null : (
								<span fg={palette.dim}>{`  ${item.detail}`}</span>
							)}
						</text>
					);
				})
			)}
			<text fg={palette.dim}>{hint}</text>
		</box>
	);
}

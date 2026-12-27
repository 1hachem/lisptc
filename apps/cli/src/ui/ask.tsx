import type { Ask } from "@repo/journal-catalog/asks";
import { usePalette } from "./palette.tsx";

export function AskPanel({
	ask,
	selected,
}: {
	readonly ask: Ask;
	readonly selected: number;
}) {
	const palette = usePalette();
	return (
		<box
			title={ask.title}
			border
			borderStyle="rounded"
			borderColor={palette.warn}
			style={{
				flexDirection: "column",
				flexShrink: 0,
				paddingLeft: 1,
				paddingRight: 1,
			}}
		>
			<text fg={palette.warn}>{ask.prompt}</text>
			{ask.detail === undefined ? null : (
				<text fg={palette.dim}>{ask.detail}</text>
			)}
			{ask.choices.map((choice, at) => (
				<text
					key={choice.label}
					fg={
						at === selected
							? palette.accent
							: choice.primary
								? palette.ok
								: palette.fg
					}
				>
					{`${at === selected ? "›" : " "} ${at + 1}  ${choice.label}`}
				</text>
			))}
			<text fg={palette.dim}>
				↑/↓ move · enter choose · 1-9 pick · esc hide
			</text>
		</box>
	);
}

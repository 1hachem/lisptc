import type { Ask } from "@repo/journal-catalog/asks";

export function AskPanel({
	ask,
	selected,
}: {
	readonly ask: Ask;
	readonly selected: number;
}) {
	return (
		<box
			title={ask.title}
			border
			borderStyle="rounded"
			borderColor="#e0af68"
			style={{
				flexDirection: "column",
				flexShrink: 0,
				paddingLeft: 1,
				paddingRight: 1,
			}}
		>
			<text fg="#e0af68">{ask.prompt}</text>
			{ask.detail === undefined ? null : <text fg="#565f89">{ask.detail}</text>}
			{ask.choices.map((choice, at) => (
				<text
					key={choice.label}
					fg={
						at === selected ? "#7aa2f7" : choice.primary ? "#9ece6a" : "#c0caf5"
					}
				>
					{`${at === selected ? "›" : " "} ${at + 1}  ${choice.label}`}
				</text>
			))}
			<text fg="#565f89">↑/↓ move · enter choose · 1-9 pick</text>
		</box>
	);
}

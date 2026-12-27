import type { Question } from "@repo/journal-catalog/intent";
import { usePalette } from "./palette.tsx";

export function QuestionPanel({
	question,
	selected,
	checked,
}: {
	readonly question: Question;
	readonly selected: number;
	readonly checked: ReadonlySet<number>;
}) {
	const palette = usePalette();
	return (
		<box
			title="the agent asks"
			border
			borderStyle="rounded"
			borderColor={palette.info}
			style={{
				flexDirection: "column",
				flexShrink: 0,
				paddingLeft: 1,
				paddingRight: 1,
			}}
		>
			<text fg={palette.info}>{question.prompt}</text>
			{question.choices.map((choice, at) => (
				<text key={choice} fg={at === selected ? palette.accent : palette.fg}>
					{`${at === selected ? "›" : " "} ${question.multi ? `[${checked.has(at) ? "x" : " "}] ` : ""}${at + 1}  ${choice}`}
				</text>
			))}
			<text fg={palette.dim}>
				{question.multi
					? "↑/↓ move · space tick · enter send · esc type instead"
					: "↑/↓ move · enter choose · 1-9 pick · esc type instead"}
			</text>
		</box>
	);
}

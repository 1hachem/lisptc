import type { Question } from "@repo/journal-catalog/intent";

export function QuestionPanel({
	question,
	selected,
	checked,
}: {
	readonly question: Question;
	readonly selected: number;
	readonly checked: ReadonlySet<number>;
}) {
	return (
		<box
			title="the agent asks"
			border
			borderStyle="rounded"
			borderColor="#7dcfff"
			style={{
				flexDirection: "column",
				flexShrink: 0,
				paddingLeft: 1,
				paddingRight: 1,
			}}
		>
			<text fg="#7dcfff">{question.prompt}</text>
			{question.choices.map((choice, at) => (
				<text key={choice} fg={at === selected ? "#7aa2f7" : "#c0caf5"}>
					{`${at === selected ? "›" : " "} ${question.multi ? `[${checked.has(at) ? "x" : " "}] ` : ""}${at + 1}  ${choice}`}
				</text>
			))}
			<text fg="#565f89">
				{question.multi
					? "↑/↓ move · space tick · enter send · esc type instead"
					: "↑/↓ move · enter choose · 1-9 pick · esc type instead"}
			</text>
		</box>
	);
}

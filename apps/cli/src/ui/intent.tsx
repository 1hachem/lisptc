import type { RGBA } from "@opentui/core";
import {
	formatElapsed,
	type IntentBlock,
	type TimelineEntry,
} from "@repo/chat-client";
import type { Progress } from "@repo/journal-catalog/intent";
import type { Palette } from "../view/terminal-colors.ts";
import { usePalette } from "./palette.tsx";

const BAR_WIDTH = 20;

export function ProgressBar({ progress }: { readonly progress: Progress }) {
	const palette = usePalette();
	const ratio =
		progress.total > 0
			? Math.min(1, Math.max(0, progress.done / progress.total))
			: 0;
	const filled = Math.round(ratio * BAR_WIDTH);
	return (
		<text fg={palette.dim}>
			<span fg={palette.ok}>{"█".repeat(filled)}</span>
			{"░".repeat(BAR_WIDTH - filled)}
			{` ${progress.done}/${progress.total}${progress.label === undefined ? "" : ` ${progress.label}`}`}
		</text>
	);
}

function activityMark(
	entry: TimelineEntry,
	live: boolean,
	palette: Palette,
): { readonly glyph: string; readonly color: RGBA } {
	if (entry.state === "running")
		return { glyph: live ? "⋯" : "□", color: palette.dim };
	if (entry.state === "done") return { glyph: "✓", color: palette.ok };
	if (entry.state === "failed") return { glyph: "✗", color: palette.bad };
	return { glyph: "◇", color: palette.warn };
}

function intentMark(
	entry: TimelineEntry,
	live: boolean,
	palette: Palette,
): { readonly glyph: string; readonly color: RGBA } | undefined {
	if (entry.state === "failed") return { glyph: "✗", color: palette.bad };
	if (entry.state === "running" && live)
		return { glyph: "⋯", color: palette.accent };
	return undefined;
}

function TimelineRow({
	entry,
	live,
	depth,
}: {
	readonly entry: TimelineEntry;
	readonly live: boolean;
	readonly depth: number;
}) {
	const palette = usePalette();
	const indent = "  ".repeat(depth);
	const mark =
		entry.kind === "intent"
			? intentMark(entry, live, palette)
			: activityMark(entry, live, palette);
	const labelColor =
		entry.state === "failed"
			? palette.bad
			: entry.state === "held"
				? palette.dim
				: palette.fg;
	return (
		<box style={{ flexDirection: "column", flexShrink: 0 }}>
			<text fg={labelColor}>
				{indent}
				{mark === undefined ? null : (
					<span fg={mark.color}>{`${mark.glyph} `}</span>
				)}
				{entry.label}
				{entry.detail === undefined ? null : (
					<span fg={palette.dim}>{` ${entry.detail}`}</span>
				)}
				{entry.ms === undefined ? null : (
					<span fg={palette.dim}>{` ${formatElapsed(entry.ms)}`}</span>
				)}
			</text>
			{entry.error === undefined ? null : (
				<text fg={palette.bad}>{`${indent}  ${entry.error}`}</text>
			)}
			{entry.children.map((child) => (
				<TimelineRow
					key={child.id}
					entry={child}
					live={live}
					depth={depth + 1}
				/>
			))}
		</box>
	);
}

export function IntentView({ block }: { readonly block: IntentBlock }) {
	const palette = usePalette();
	return (
		<box style={{ flexDirection: "column", flexShrink: 0, marginBottom: 1 }}>
			{block.doing === undefined ? null : (
				<text fg={palette.dim}>{block.doing}</text>
			)}
			{block.entries.map((entry) => (
				<TimelineRow key={entry.id} entry={entry} live={block.live} depth={0} />
			))}
			{block.progress === undefined ? null : (
				<ProgressBar progress={block.progress} />
			)}
		</box>
	);
}

import {
	type QueuedMessage,
	type StatusSurface,
	statusLabel,
} from "@repo/chat-client";
import { useEffect, useState } from "react";
import { usePalette } from "./palette.tsx";

const SPINNER = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"] as const;
const TICK_MS = 80;
const BAR_WIDTH = 10;

export function SteerQueue({
	queued,
}: {
	readonly queued: readonly QueuedMessage[];
}) {
	const palette = usePalette();
	if (queued.length === 0) return null;
	return (
		<box
			style={{
				flexDirection: "column",
				flexShrink: 0,
				paddingLeft: 1,
				paddingRight: 1,
			}}
		>
			{queued.map((item, at) => (
				<text key={item.id} fg={palette.dim}>
					<span fg={palette.user}>{"↳ queued "}</span>
					{item.text.replace(/\s+/g, " ")}
					{at === queued.length - 1 ? (
						<span fg={palette.faint}>{" · esc cancel"}</span>
					) : null}
				</text>
			))}
		</box>
	);
}

export function StatusBar({ status }: { readonly status: StatusSurface }) {
	const palette = usePalette();
	const [frame, setFrame] = useState(0);

	useEffect(() => {
		if (!status.loading) {
			setFrame(0);
			return;
		}
		const timer = setInterval(() => {
			setFrame((current) => (current + 1) % SPINNER.length);
		}, TICK_MS);
		return () => clearInterval(timer);
	}, [status.loading]);

	if (!status.loading && status.phase !== "waiting") return null;

	const phaseText =
		status.phase === undefined ? undefined : statusLabel(status.phase);
	const primary = status.doing ?? phaseText ?? "working";
	const secondary =
		status.doing !== undefined &&
		phaseText !== undefined &&
		phaseText !== status.doing
			? phaseText
			: undefined;

	const progress = status.progress;
	const filled =
		progress !== undefined && progress.total > 0
			? Math.round(
					Math.min(1, Math.max(0, progress.done / progress.total)) * BAR_WIDTH,
				)
			: 0;

	return (
		<box
			style={{
				flexDirection: "row",
				flexShrink: 0,
				paddingLeft: 1,
				paddingRight: 1,
			}}
		>
			<text fg={status.loading ? palette.fg : palette.dim}>
				<span fg={status.loading ? palette.accent : palette.warn}>
					{status.loading ? `${SPINNER[frame] ?? "⠋"} ` : "◇ "}
				</span>
				{primary}
				{secondary === undefined ? null : (
					<span fg={palette.dim}>{` · ${secondary}`}</span>
				)}
				{progress === undefined ? null : (
					<>
						<span fg={palette.dim}>{" · "}</span>
						<span fg={palette.ok}>{"█".repeat(filled)}</span>
						<span fg={palette.dim}>
							{`${"░".repeat(BAR_WIDTH - filled)} ${progress.done}/${progress.total}${progress.label === undefined ? "" : ` ${progress.label}`}`}
						</span>
					</>
				)}
			</text>
		</box>
	);
}

import type {
	ActivityEntry,
	ActivityIcon,
	ActivityImage,
} from "@repo/journal-catalog/activity";
import type { Intent, IntentStep } from "@repo/journal-catalog/intent";

export type TimelineState = "running" | "done" | "failed" | "held";

export interface TimelineEntry {
	readonly id: string;
	readonly kind: "intent" | "activity";
	readonly icon?: ActivityIcon | ActivityImage[];
	readonly label: string;
	readonly detail?: string;
	readonly state: TimelineState;
	readonly error?: string;
	readonly ms?: number;
	readonly children: readonly TimelineEntry[];
}

const ACTIVITY_STATE: Record<ActivityEntry["state"], TimelineState> = {
	started: "running",
	done: "done",
	failed: "failed",
	held: "held",
};

export function mergeIntent(
	held: Intent | undefined,
	next: Intent | undefined,
): Intent | undefined {
	if (next === undefined) return held;
	const defined = Object.fromEntries(
		Object.entries(next).filter(([, value]) => value !== undefined),
	);
	return { ...held, ...defined };
}

function activityEntry(entry: ActivityEntry): TimelineEntry {
	return {
		id: `activity:${entry.id}`,
		kind: "activity",
		...(entry.icon === undefined ? {} : { icon: entry.icon }),
		label: entry.label,
		...(entry.detail === undefined ? {} : { detail: entry.detail }),
		state: ACTIVITY_STATE[entry.state],
		...(entry.error === undefined ? {} : { error: entry.error }),
		...(entry.ms === undefined ? {} : { ms: entry.ms }),
		children: [],
	};
}

function runningAt(
	log: readonly IntentStep[],
	startedAt: number | undefined,
): number {
	if (startedAt === undefined) return -1;
	let found = -1;
	for (const [at, line] of log.entries())
		if (line.startedAt <= startedAt) found = at;
	return found;
}

function settledLine(
	line: IntentStep,
	last: boolean,
	live: boolean,
): Pick<TimelineEntry, "state" | "ms"> {
	if (!live && last && line.state === "running" && line.ms === undefined)
		return { state: "done" };
	return {
		state: line.state,
		...(line.ms === undefined ? {} : { ms: line.ms }),
	};
}

export function turnTimeline(
	intent: Intent | undefined,
	activity: readonly ActivityEntry[],
	live = false,
): TimelineEntry[] {
	const log = intent?.log ?? [];
	if (log.length === 0) return activity.map(activityEntry);
	const lines: Array<{
		entry: TimelineEntry & { children: TimelineEntry[] };
		startedAt?: number;
	}> = log.map((line, at) => ({
		entry: {
			id: `intent:${at}`,
			kind: "intent",
			label: line.text,
			...(line.error === undefined ? {} : { error: line.error }),
			...settledLine(line, at === log.length - 1, live),
			children: [],
		},
		startedAt: line.startedAt,
	}));
	const loose: Array<{ entry: TimelineEntry; startedAt?: number }> = [];
	for (const item of activity) {
		const owner = runningAt(log, item.startedAt);
		if (owner === -1)
			loose.push({ entry: activityEntry(item), startedAt: item.startedAt });
		else lines[owner]?.entry.children.push(activityEntry(item));
	}
	return [...loose, ...lines]
		.map((item, at) => ({ item, at }))
		.sort(
			(a, b) =>
				(a.item.startedAt ?? Number.POSITIVE_INFINITY) -
					(b.item.startedAt ?? Number.POSITIVE_INFINITY) || a.at - b.at,
		)
		.map(({ item }) => item.entry);
}

export function formatElapsed(ms: number): string {
	if (ms < 1000) return `${Math.round(ms)}ms`;
	if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
	const minutes = Math.floor(ms / 60_000);
	const seconds = Math.floor((ms % 60_000) / 1000);
	return `${minutes}m ${String(seconds).padStart(2, "0")}s`;
}

import { type TimelineEntry, turnTimeline } from "@repo/chat-client";
import type { TurnShape } from "./turn-groups.ts";

export function placeTimeline(
	shape: TurnShape,
	live: boolean,
): Map<number, TimelineEntry[]> {
	const owner = new Map<string, number>();
	for (const [at, link] of shape.chain.entries()) {
		if (link.kind === "text") continue;
		for (const id of link.introduces) if (!owner.has(id)) owner.set(id, at);
	}
	const placed = new Map<number, TimelineEntry[]>();
	for (const entry of turnTimeline(shape.intent, shape.activity, live)) {
		const at = owner.get(entry.id);
		if (at === undefined) continue;
		placed.set(at, [...(placed.get(at) ?? []), entry]);
	}
	return placed;
}

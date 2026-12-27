import type { WireMessage } from "@repo/ai";
import type { Toggles } from "@repo/preferences-extension/ports";
import { envelopeOf, type MessageMeta } from "@repo/shared/messages";

const THOUSAND = 1000;
const MINUTE_MS = 60_000;

function duration(ms: number): string {
	if (ms < MINUTE_MS) return `${(ms / THOUSAND).toFixed(1)}s`;
	const minutes = Math.floor(ms / MINUTE_MS);
	return `${minutes}m ${Math.round((ms % MINUTE_MS) / THOUSAND)}s`;
}

function tokens(count: number): string {
	return count >= THOUSAND
		? `${(count / THOUSAND).toFixed(1)}k`
		: String(count);
}

function clock(at: string): string {
	const date = new Date(at);
	if (Number.isNaN(date.getTime())) return "";
	return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

function shown(value: string | undefined): value is string {
	return value !== undefined && value !== "";
}

const SEGMENTS: readonly {
	readonly field: string;
	readonly text: (meta: MessageMeta) => string | undefined;
}[] = [
	{
		field: "time",
		text: (meta) => (meta.at === undefined ? undefined : clock(meta.at)),
	},
	{
		field: "duration",
		text: (meta) =>
			meta.durationMs === undefined
				? undefined
				: `took ${duration(meta.durationMs)}`,
	},
	{
		field: "steps",
		text: (meta) =>
			meta.steps === undefined
				? undefined
				: `${meta.steps} step${meta.steps === 1 ? "" : "s"}`,
	},
	{
		field: "input",
		text: (meta) =>
			meta.inputTokens === undefined
				? undefined
				: `${tokens(meta.inputTokens)} in`,
	},
	{
		field: "cached",
		text: (meta) =>
			meta.cachedInputTokens === undefined
				? undefined
				: `${tokens(meta.cachedInputTokens)} cached`,
	},
	{
		field: "output",
		text: (meta) =>
			meta.outputTokens === undefined
				? undefined
				: `${tokens(meta.outputTokens)} out`,
	},
	{ field: "model", text: (meta) => meta.model?.split("/").pop() },
	{ field: "provider", text: (meta) => meta.provider },
];

export function metaLine(
	message: WireMessage,
	fields: Toggles | undefined,
): string | undefined {
	const { meta } = envelopeOf(message.additional_kwargs);
	if (meta?.durationMs === undefined) return undefined;
	const parts = SEGMENTS.filter((segment) => fields?.[segment.field] === true)
		.map((segment) => segment.text(meta))
		.filter(shown);
	return parts.length === 0 ? undefined : parts.join(" · ");
}

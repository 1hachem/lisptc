import type { Command } from "@repo/shared/commands";

export const COMMANDS = [
	{
		name: "/resume",
		desc: "search earlier chats and open one",
		takesArgument: true,
		aliases: ["/chats", "/continue"],
	},
	{ name: "/new", desc: "start a new chat", aliases: ["/clear"] },
	{
		name: "/view",
		desc: "use the controls of the latest view",
		aliases: ["/ui"],
	},
	{ name: "/log", desc: "show or hide the log", aliases: ["/logs"] },
	{ name: "/quit", desc: "leave", aliases: ["/exit"] },
] as const satisfies readonly Command[];

export type TuiCommand = (typeof COMMANDS)[number];

const UNITS = [
	{ label: "d", ms: 86_400_000 },
	{ label: "h", ms: 3_600_000 },
	{ label: "m", ms: 60_000 },
] as const;

export function since(then: number, now: number): string {
	const elapsed = Math.max(0, now - then);
	const unit = UNITS.find((held) => elapsed >= held.ms);
	return unit === undefined
		? "just now"
		: `${Math.floor(elapsed / unit.ms)}${unit.label} ago`;
}

export function matchesQuery(query: string, texts: readonly string[]): boolean {
	const haystack = texts.join("\n").toLowerCase();
	return query
		.toLowerCase()
		.split(/\s+/)
		.filter((word) => word !== "")
		.every((word) => haystack.includes(word));
}

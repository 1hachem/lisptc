import { formsIn } from "@repo/syntax";
import {
	messageContent,
	type ProtocolMessage,
	type TurnState,
} from "./message.ts";

export type AgentStatus =
	| "thinking"
	| "writing"
	| "running"
	| "learning"
	| "preparing"
	| "steering"
	| "waiting";

const LEARNING_HEADS = ["memory/", "knowledge/", "attachments/", "bin/"];

function learns(head: string): boolean {
	return head === "memories" || LEARNING_HEADS.some((p) => head.startsWith(p));
}

function prepares(head: string): boolean {
	return head.startsWith("ui/");
}

const LINES: Record<AgentStatus, readonly string[]> = {
	thinking: [
		"thinking",
		"mulling it over",
		"working it out",
		"chewing on it",
		"weighing the options",
		"balancing parentheses",
	],
	writing: [
		"writing",
		"putting it into words",
		"typing away",
		"drafting",
		"spelling it out",
	],
	running: ["running", "evaluating forms", "working through it"],
	learning: [
		"learning",
		"looking through what I know",
		"checking my notes",
		"reading up",
		"jogging my memory",
	],
	preparing: [
		"preparing",
		"setting things up",
		"laying it out",
		"putting the pieces in place",
		"getting the view ready",
	],
	steering: [
		"reading your note",
		"taking that on board",
		"adjusting course",
		"noted, folding it in",
	],
	waiting: [
		"waiting on you",
		"your turn",
		"over to you",
		"standing by for your answer",
	],
};

export function agentStatus({
	loading,
	writing,
	queued = 0,
	asking = false,
	runningTool = false,
}: {
	readonly loading: boolean;
	readonly writing: string | undefined;
	readonly queued?: number;
	readonly asking?: boolean;
	readonly runningTool?: boolean;
}): AgentStatus | undefined {
	if (!loading) return asking ? "waiting" : undefined;
	if (queued > 0) return "steering";
	if (runningTool) return "running";
	if (writing === undefined || writing.trim() === "") return "thinking";
	const { heads } = formsIn(writing, [], false);
	if (heads.some(prepares)) return "preparing";
	if (heads.some(learns)) return "learning";
	return "writing";
}

export function statusFromMessages(
	state: TurnState,
	messages: readonly ProtocolMessage[],
	asking: boolean,
	queued = 0,
): AgentStatus | undefined {
	const loading = state === "running";
	if (!loading) return asking || state === "waiting" ? "waiting" : undefined;
	const last = messages.at(-1);
	if (last === undefined || last.type === "human" || last.type === "user")
		return agentStatus({ loading: true, writing: undefined, queued });
	if (last.type === "tool")
		return agentStatus({
			loading: true,
			writing: undefined,
			queued,
			runningTool: true,
		});
	if (last.type !== "ai")
		return agentStatus({ loading: true, writing: undefined, queued });
	return agentStatus({
		loading: true,
		writing: messageContent(last),
		queued,
	});
}

export function statusLabel(status: AgentStatus): string {
	return status === "waiting" ? "waiting on you" : status;
}

export function pickStatusLine(
	status: AgentStatus,
	roll: number = Math.random(),
): string {
	const lines = LINES[status];
	return lines[Math.floor(roll * lines.length) % lines.length] ?? status;
}

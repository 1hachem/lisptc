import type { WireMessage } from "@repo/ai";
import { ranOutput } from "../view/chat-feed.ts";

const LOOK: Record<string, { readonly mark: string; readonly fg: string }> = {
	human: { mark: "you", fg: "#7dcfff" },
	ai: { mark: "agent", fg: "#c0caf5" },
	tool: { mark: "ran", fg: "#9ece6a" },
	system: { mark: "event", fg: "#e0af68" },
};

const DIM = "#565f89";
const OUTPUT = "#a9b1d6";
const FAILED = "#f7768e";

function Ran({ message }: { readonly message: WireMessage }) {
	const { output, failure, failed } = ranOutput(message);
	return (
		<>
			{output === "" ? null : (
				<text fg={failed && failure === "" ? FAILED : OUTPUT}>{output}</text>
			)}
			{failure === "" ? null : <text fg={FAILED}>{failure}</text>}
		</>
	);
}

export function Message({ message }: { readonly message: WireMessage }) {
	const look = LOOK[message.type] ?? { mark: message.type, fg: DIM };
	const reasoning = message.additional_kwargs?.reasoning_content;
	return (
		<box style={{ flexDirection: "column", flexShrink: 0, marginBottom: 1 }}>
			<text fg={look.fg}>
				<strong>{look.mark}</strong>
			</text>
			{typeof reasoning === "string" && reasoning !== "" ? (
				<text fg={DIM}>{reasoning}</text>
			) : null}
			{message.type === "tool" ? (
				<Ran message={message} />
			) : message.content === "" ? null : (
				<text fg={look.fg}>{message.content}</text>
			)}
		</box>
	);
}

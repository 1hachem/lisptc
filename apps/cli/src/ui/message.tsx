import type { WireMessage } from "@repo/ai";
import { ranOutput } from "@repo/chat-client";
import type { Toggles } from "@repo/preferences-extension/ports";
import { envelopeOf } from "@repo/shared/messages";
import { metaLine } from "../view/meta.ts";
import { LispText } from "./lisp-text.tsx";
import { useCodeRenderer, usePalette, useSyntax } from "./palette.tsx";

const AGENT_SOURCE = "agent:";
const PARENT_SOURCE = "agent:parent";

function Ran({ message }: { readonly message: WireMessage }) {
	const palette = usePalette();
	const { output, failure, failed } = ranOutput(message);
	return (
		<>
			{output === "" ? null : (
				<text fg={failed && failure === "" ? palette.bad : palette.fg}>
					{output}
				</text>
			)}
			{failure === "" ? null : <text fg={palette.bad}>{failure}</text>}
		</>
	);
}

function Reasoning({
	text,
	expanded,
}: {
	readonly text: string;
	readonly expanded: boolean;
}) {
	const palette = usePalette();
	const first = text.trim().split("\n")[0] ?? "";
	return (
		<text fg={palette.dim}>
			{expanded ? text : `▸ ${first}${text.trim().includes("\n") ? " …" : ""}`}
		</text>
	);
}

function speaker(message: WireMessage): {
	readonly mark: string;
	readonly agent: boolean;
} {
	const { source, failed } = envelopeOf(message.additional_kwargs);
	if (message.type === "system" && source?.startsWith(AGENT_SOURCE)) {
		if (source === PARENT_SOURCE) return { mark: "parent agent", agent: true };
		const name = source.slice(AGENT_SOURCE.length);
		return {
			mark: `agent ${name} ${failed === true ? "failed" : "responded"}`,
			agent: true,
		};
	}
	switch (message.type) {
		case "human":
			return { mark: "you", agent: false };
		case "ai":
			return { mark: "agent", agent: false };
		case "tool":
			return { mark: "ran", agent: false };
		case "system":
			return { mark: "event", agent: false };
		default:
			return { mark: message.type, agent: false };
	}
}

function markColorOf(
	palette: ReturnType<typeof usePalette>,
	type: string,
	agent: boolean,
) {
	if (type === "human") return palette.user;
	if (type === "tool") return palette.ok;
	if (type === "system") return agent ? palette.info : palette.warn;
	return palette.accent;
}

function MessageBody({
	message,
	streaming,
}: {
	readonly message: WireMessage;
	readonly streaming: boolean;
}) {
	const palette = usePalette();
	const syntax = useSyntax();
	const codeRenderer = useCodeRenderer();
	if (message.type === "tool") return <Ran message={message} />;
	if (message.content === "") return null;
	if (message.type === "ai")
		return (
			<markdown
				content={message.content}
				syntaxStyle={syntax}
				renderNode={codeRenderer}
				streaming={streaming}
				fg={palette.fg}
			/>
		);
	if (message.type === "human") return <LispText text={message.content} />;
	return <text fg={palette.fg}>{message.content}</text>;
}

export function Message({
	message,
	streaming,
	expanded,
	metadata,
}: {
	readonly message: WireMessage;
	readonly streaming: boolean;
	readonly expanded: boolean;
	readonly metadata: Toggles | undefined;
}) {
	const palette = usePalette();
	const { mark, agent } = speaker(message);
	const markColor = markColorOf(palette, message.type, agent);
	const reasoning = envelopeOf(message.additional_kwargs).reasoning_content;
	const meta = message.type === "ai" ? metaLine(message, metadata) : undefined;
	return (
		<box style={{ flexDirection: "column", flexShrink: 0, marginBottom: 1 }}>
			<text fg={markColor}>
				<strong>{mark}</strong>
			</text>
			{reasoning === undefined || reasoning.trim() === "" ? null : (
				<Reasoning text={reasoning} expanded={expanded} />
			)}
			<MessageBody message={message} streaming={streaming} />
			{meta === undefined ? null : <text fg={palette.dim}>{meta}</text>}
		</box>
	);
}

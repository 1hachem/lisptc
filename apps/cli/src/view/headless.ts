import type { TurnOutcome, WireMessage } from "@repo/ai";
import { envelopeOf } from "@repo/shared/messages";
import { openAsks, openQuestion, ranOutput } from "./chat-feed.ts";

export interface Printed {
	readonly out: string;
	readonly err: string;
	readonly failed: boolean;
}

function line(text: string): string {
	return text.endsWith("\n") ? text : `${text}\n`;
}

export function printedTurn(
	added: readonly WireMessage[],
	outcome: TurnOutcome,
): Printed {
	let out = "";
	let err = "";
	let failed = false;
	for (const message of added) {
		if (message.type === "tool") {
			const ran = ranOutput(message);
			if (ran.output !== "") out += line(ran.output);
			if (ran.failure !== "") err += line(ran.failure);
			failed ||= ran.failed;
		} else if (message.type === "ai" && message.content.trim() !== "")
			out += line(message.content);
	}
	const question = openQuestion(added);
	if (question !== undefined)
		out += line(
			`${question.prompt}\n${question.choices.map((choice) => `  - ${choice}`).join("\n")}`,
		);
	for (const ask of openAsks(added)) {
		err += line(
			`${ask.title}: ${ask.prompt} Allow it in permissions.ptc, or answer it in the TUI.`,
		);
		failed = true;
	}
	const quiet = added.some(
		(message) => envelopeOf(message.additional_kwargs).quiet === true,
	);
	if ("stopped" in outcome && !quiet) {
		err += line(`stopped: ${outcome.stopped}`);
		failed = true;
	}
	return { out, err, failed };
}

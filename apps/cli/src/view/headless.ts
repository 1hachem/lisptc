import type { TurnOutcome, WireMessage } from "@repo/ai";
import {
	openAsks,
	openQuestion,
	ranOutput,
	type SseEvent,
} from "@repo/chat-client";
import { envelopeOf } from "@repo/shared/messages";

export interface Printed {
	readonly out: string;
	readonly err: string;
	readonly failed: boolean;
}

export interface HeadlessSink {
	stdout(chunk: string): void;
	stderr(chunk: string): void;
}

function line(text: string): string {
	return text.endsWith("\n") ? text : `${text}\n`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}

function isWire(value: unknown): value is WireMessage {
	return (
		isRecord(value) &&
		typeof value.id === "string" &&
		typeof value.type === "string"
	);
}

export class HeadlessStream {
	private readonly done = new Set<string>();
	private readonly streamed = new Map<string, string>();
	private activeId: string | undefined;
	private needsNewline = false;
	private failed = false;

	constructor(
		private readonly sink: HeadlessSink,
		private readonly before: ReadonlySet<string> = new Set(),
	) {}

	private applyDelta(data: unknown): void {
		if (!Array.isArray(data) || !isRecord(data[0])) return;
		const { id, type, content } = data[0];
		if (
			typeof id !== "string" ||
			type !== "ai" ||
			typeof content !== "string" ||
			content === ""
		)
			return;
		if (this.before.has(id) || this.done.has(id)) return;
		this.writeDelta(id, content);
	}

	private applyValues(data: unknown): void {
		if (!isRecord(data) || !Array.isArray(data.messages)) return;
		for (const item of data.messages) {
			if (isWire(item) && !this.before.has(item.id)) this.emitComplete(item);
		}
	}

	apply({ event, data }: SseEvent): void {
		if (event === "messages") this.applyDelta(data);
		else if (event === "values") this.applyValues(data);
		else if (event === "relayed" && isWire(data) && !this.before.has(data.id))
			this.emitComplete(data);
	}

	private flushLine(): void {
		if (!this.needsNewline) return;
		this.sink.stdout("\n");
		this.needsNewline = false;
	}

	private writeDelta(id: string, chunk: string): void {
		if (this.activeId !== undefined && this.activeId !== id) this.flushLine();
		this.activeId = id;
		this.streamed.set(id, (this.streamed.get(id) ?? "") + chunk);
		this.sink.stdout(chunk);
		this.needsNewline = !chunk.endsWith("\n");
	}

	private emitComplete(message: WireMessage): void {
		if (this.done.has(message.id)) return;
		if (message.type === "tool") {
			this.done.add(message.id);
			const ran = ranOutput(message);
			if (ran.output !== "") {
				this.flushLine();
				this.activeId = undefined;
				this.sink.stdout(line(ran.output));
			}
			if (ran.failure !== "") this.sink.stderr(line(ran.failure));
			this.failed ||= ran.failed;
			return;
		}
		if (message.type !== "ai") return;
		this.done.add(message.id);
		const already = this.streamed.get(message.id) ?? "";
		if (already === "") {
			if (message.content.trim() === "") return;
			this.flushLine();
			this.activeId = undefined;
			this.sink.stdout(line(message.content));
			return;
		}
		if (message.content.startsWith(already)) {
			const tail = message.content.slice(already.length);
			if (tail !== "") {
				this.sink.stdout(tail);
				this.needsNewline = !tail.endsWith("\n");
			}
		}
		this.flushLine();
		this.activeId = undefined;
	}

	finish(
		added: readonly WireMessage[],
		outcome: TurnOutcome,
	): { readonly failed: boolean } {
		for (const message of added) this.emitComplete(message);
		this.flushLine();
		const question = openQuestion(added);
		if (question !== undefined)
			this.sink.stdout(
				line(
					`${question.prompt}\n${question.choices.map((choice) => `  - ${choice}`).join("\n")}`,
				),
			);
		for (const ask of openAsks(added)) {
			this.sink.stderr(
				line(
					`${ask.title}: ${ask.prompt} Allow it in permissions.ptc, or answer it in the TUI.`,
				),
			);
			this.failed = true;
		}
		const quiet = added.some(
			(message) => envelopeOf(message.additional_kwargs).quiet === true,
		);
		if ("stopped" in outcome && !quiet) {
			this.sink.stderr(line(`stopped: ${outcome.stopped}`));
			this.failed = true;
		}
		return { failed: this.failed };
	}
}

export function printedTurn(
	added: readonly WireMessage[],
	outcome: TurnOutcome,
): Printed {
	let out = "";
	let err = "";
	const stream = new HeadlessStream({
		stdout: (chunk) => {
			out += chunk;
		},
		stderr: (chunk) => {
			err += chunk;
		},
	});
	const { failed } = stream.finish(added, outcome);
	return { out, err, failed };
}

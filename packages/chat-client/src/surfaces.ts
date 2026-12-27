import {
	type ActivityEntry,
	activityKind,
} from "@repo/journal-catalog/activity";
import { type Ask, asksKind, unansweredAsks } from "@repo/journal-catalog/asks";
import {
	type Intent,
	type IntentStep,
	intentKind,
	type Progress,
	type Question,
	questionKind,
	type Todo,
} from "@repo/journal-catalog/intent";
import { viewKind } from "@repo/journal-catalog/view";
import { ENTRY_TYPE, view } from "@repo/shared/journal";
import {
	entriesInMessages,
	messageContent,
	messageEntries,
	type ProtocolMessage,
	ranOutput,
	type StreamMessage,
	splitTurns,
	type TurnState,
} from "./message.ts";
import { type AgentStatus, statusFromMessages } from "./status.ts";
import { mergeIntent, type TimelineEntry, turnTimeline } from "./timeline.ts";

export interface QueuedMessage {
	readonly id: string;
	readonly text: string;
}

export interface DismissedSurfaces {
	readonly questionId?: string;
	readonly askIds?: ReadonlySet<string>;
	readonly viewIds?: ReadonlySet<string>;
	readonly todoKey?: string;
}

export interface StatusSurface {
	readonly loading: boolean;
	readonly phase?: AgentStatus;
	readonly doing?: string;
	readonly progress?: Progress;
	readonly step?: IntentStep;
	readonly queued: number;
}

export interface TodoSurface {
	readonly todos: readonly Todo[];
	readonly progress?: Progress;
	readonly done: number;
	readonly total: number;
	readonly turnIndex: number;
}

export type InterruptSurface =
	| { readonly kind: "ask"; readonly ask: Ask }
	| { readonly kind: "question"; readonly question: Question };

export interface IntentBlock {
	readonly id: string;
	readonly doing?: string;
	readonly entries: readonly TimelineEntry[];
	readonly progress?: Progress;
	readonly live: boolean;
}

export type FeedItem<M extends ProtocolMessage = StreamMessage> =
	| { readonly kind: "message"; readonly message: M }
	| { readonly kind: "intent"; readonly block: IntentBlock }
	| { readonly kind: "view"; readonly id: string; readonly viewId: string };

export interface SessionSurfaces<M extends ProtocolMessage = StreamMessage> {
	readonly feed: readonly FeedItem<M>[];
	readonly queued: readonly QueuedMessage[];
	readonly status: StatusSurface;
	readonly todo?: TodoSurface;
	readonly interrupt?: InterruptSurface;
	readonly asks: readonly Ask[];
	readonly question?: Question;
	readonly failure?: string;
}

export function openAsks(
	messages: readonly ProtocolMessage[],
	answered?: ReadonlySet<string>,
): readonly Ask[] {
	const open = unansweredAsks(view(entriesInMessages(messages), asksKind));
	if (answered === undefined || answered.size === 0) return open;
	return open.filter((ask) => !answered.has(ask.id));
}

export function openQuestion(
	messages: readonly ProtocolMessage[],
): Question | undefined {
	for (let at = messages.length - 1; at >= 0; at--) {
		const message = messages[at];
		if (
			message === undefined ||
			message.type === "human" ||
			message.type === "user"
		)
			return undefined;
		const question = view(messageEntries(message), questionKind);
		if (question !== undefined) return question;
	}
	return undefined;
}

export function answerOf(
	question: Question,
	chosen: readonly number[],
): string {
	return chosen
		.map((at) => question.choices[at])
		.filter((choice): choice is string => choice !== undefined)
		.join(", ");
}

export function questionText(question: Question): string {
	const pick = question.multi ? "pick several" : "pick one";
	return `${question.prompt}\n${pick}: ${question.choices.join(" · ")}`;
}

function turnIntentOf(turn: readonly ProtocolMessage[]): Intent | undefined {
	let held: Intent | undefined;
	for (const message of turn) {
		const entries = messageEntries(message);
		if (entries.length === 0) continue;
		held = mergeIntent(held, view(entries, intentKind));
	}
	return held;
}

export function todoKeyOf(todo: TodoSurface): string {
	return JSON.stringify({
		todos: todo.todos,
		progress: todo.progress,
	});
}

export function latestTodos(
	messages: readonly ProtocolMessage[],
): TodoSurface | undefined {
	const turns = splitTurns(messages);
	for (let at = turns.length - 1; at >= 0; at--) {
		const turn = turns[at];
		if (turn === undefined) continue;
		const intent = turnIntentOf(turn);
		if (intent?.todos === undefined) continue;
		if (intent.todos.length === 0) return undefined;
		const done = intent.todos.filter((todo) => todo.done).length;
		return {
			todos: intent.todos,
			...(intent.progress === undefined ? {} : { progress: intent.progress }),
			done,
			total: intent.todos.length,
			turnIndex: at,
		};
	}
	return undefined;
}

export function currentIntent(
	messages: readonly ProtocolMessage[],
	running: boolean,
): {
	readonly doing?: string;
	readonly progress?: Progress;
	readonly step?: IntentStep;
} {
	if (!running) return {};
	const last = splitTurns(messages).at(-1);
	if (last === undefined) return {};
	const intent = turnIntentOf(last);
	if (intent === undefined) return {};
	const step = [...(intent.log ?? [])]
		.reverse()
		.find((entry) => entry.state === "running");
	const doing =
		intent.doing !== undefined && intent.doing !== ""
			? intent.doing
			: step?.text;
	return {
		...(doing === undefined ? {} : { doing }),
		...(intent.progress === undefined ? {} : { progress: intent.progress }),
		...(step === undefined ? {} : { step }),
	};
}

export function currentDoing(
	messages: readonly ProtocolMessage[],
	running: boolean,
): string | undefined {
	return currentIntent(messages, running).doing;
}

interface Slot {
	readonly anchorId: string;
	readonly introduces: readonly string[];
	readonly doing?: string;
	readonly progress: boolean;
}

interface TurnAccum {
	turnIntent: Intent | undefined;
	readonly turnActivity: Map<string, ActivityEntry>;
	readonly seenActivity: Set<string>;
	readonly slots: Slot[];
	logged: number;
	doing: string | undefined;
	progressed: boolean;
}

function entryRunsOf(
	turn: readonly ProtocolMessage[],
): readonly (readonly ProtocolMessage[])[] {
	const runs: ProtocolMessage[][] = [];
	let current: ProtocolMessage[] = [];
	for (const message of turn) {
		if (message.type === ENTRY_TYPE) {
			current.push(message);
		} else if (current.length > 0) {
			runs.push(current);
			current = [];
		}
	}
	if (current.length > 0) runs.push(current);
	return runs;
}

function mergedIntentOf(run: readonly ProtocolMessage[]): Intent | undefined {
	let next: Intent | undefined;
	for (const message of run)
		next = mergeIntent(next, view(messageEntries(message), intentKind));
	return next;
}

function recordActivities(
	run: readonly ProtocolMessage[],
	acc: TurnAccum,
	introduces: string[],
): void {
	for (const entry of view(entriesInMessages(run), activityKind) ?? []) {
		if (!acc.seenActivity.has(entry.id)) {
			acc.seenActivity.add(entry.id);
			introduces.push(`activity:${entry.id}`);
		}
		acc.turnActivity.set(entry.id, {
			...acc.turnActivity.get(entry.id),
			...entry,
		});
	}
}

function recordRun(run: readonly ProtocolMessage[], acc: TurnAccum): void {
	const first = run[0];
	if (first?.id === undefined) return;
	const nextIntent = mergedIntentOf(run);
	const log = nextIntent?.log ?? [];
	const introduces: string[] = [];
	for (let at = acc.logged; at < log.length; at++)
		introduces.push(`intent:${at}`);
	acc.logged = Math.max(acc.logged, log.length);
	recordActivities(run, acc, introduces);
	const stepDoing =
		nextIntent?.doing !== undefined && nextIntent.doing !== acc.doing
			? nextIntent.doing
			: undefined;
	acc.doing = nextIntent?.doing ?? acc.doing;
	const progress = !acc.progressed && nextIntent?.progress !== undefined;
	acc.progressed ||= progress;
	acc.turnIntent = mergeIntent(acc.turnIntent, nextIntent);
	if (introduces.length > 0 || stepDoing !== undefined || progress)
		acc.slots.push({
			anchorId: first.id,
			introduces,
			...(stepDoing === undefined ? {} : { doing: stepDoing }),
			progress,
		});
}

function placedTimelineEntries(
	slots: readonly Slot[],
	timeline: readonly TimelineEntry[],
): Map<number, TimelineEntry[]> {
	const owner = new Map<string, number>();
	for (const [at, slot] of slots.entries())
		for (const id of slot.introduces) if (!owner.has(id)) owner.set(id, at);
	const placed = new Map<number, TimelineEntry[]>();
	for (const entry of timeline) {
		const at = owner.get(entry.id);
		if (at !== undefined) placed.set(at, [...(placed.get(at) ?? []), entry]);
	}
	return placed;
}

function shapeTurnBlocks(
	turn: readonly ProtocolMessage[],
	live: boolean,
	out: Map<string, IntentBlock>,
): void {
	const acc: TurnAccum = {
		turnIntent: undefined,
		turnActivity: new Map(),
		seenActivity: new Set(),
		slots: [],
		logged: 0,
		doing: undefined,
		progressed: false,
	};
	for (const run of entryRunsOf(turn)) recordRun(run, acc);
	if (acc.slots.length === 0) return;

	const placed = placedTimelineEntries(
		acc.slots,
		turnTimeline(acc.turnIntent, [...acc.turnActivity.values()], live),
	);
	for (const [at, slot] of acc.slots.entries()) {
		const entries = placed.get(at) ?? [];
		const blockDoing = entries.some((entry) => entry.kind === "intent")
			? undefined
			: slot.doing;
		const blockProgress = slot.progress ? acc.turnIntent?.progress : undefined;
		if (
			entries.length === 0 &&
			blockDoing === undefined &&
			blockProgress === undefined
		)
			continue;
		out.set(slot.anchorId, {
			id: `${slot.anchorId}:intent`,
			...(blockDoing === undefined ? {} : { doing: blockDoing }),
			entries,
			...(blockProgress === undefined ? {} : { progress: blockProgress }),
			live,
		});
	}
}

export function turnIntentBlocks(
	messages: readonly ProtocolMessage[],
	live = false,
): ReadonlyMap<string, IntentBlock> {
	const turns = splitTurns(messages);
	const blocks = new Map<string, IntentBlock>();
	for (const [at, turn] of turns.entries())
		shapeTurnBlocks(turn, live && at === turns.length - 1, blocks);
	return blocks;
}

function shownMessage(message: ProtocolMessage): boolean {
	if (message.type === "ai") return true;
	if (message.type !== "tool") return messageContent(message).trim() !== "";
	const { output, failure } = ranOutput(message);
	return output !== "" || failure !== "";
}

export function feedItems<M extends ProtocolMessage = StreamMessage>(
	messages: readonly M[],
	live = false,
): readonly FeedItem<M>[] {
	const seen = new Set<string>();
	const blocks = turnIntentBlocks(messages, live);
	return messages.flatMap((message, at): FeedItem<M>[] => {
		if (message.type !== ENTRY_TYPE)
			return shownMessage(message) ? [{ kind: "message", message }] : [];
		const out: FeedItem<M>[] = [];
		const id = message.id ?? `entry:${at}`;
		const block = message.id === undefined ? undefined : blocks.get(message.id);
		if (block !== undefined) out.push({ kind: "intent", block });
		const ref = view(messageEntries(message), viewKind);
		if (ref !== undefined && !seen.has(ref.viewId)) {
			seen.add(ref.viewId);
			out.push({ kind: "view", id, viewId: ref.viewId });
		}
		return out;
	});
}

export function projectSession<M extends ProtocolMessage = StreamMessage>({
	messages,
	state,
	failure,
	answered,
	queued = [],
	dismissed,
}: {
	readonly messages: readonly M[];
	readonly state: TurnState;
	readonly failure?: string;
	readonly answered?: ReadonlySet<string>;
	readonly queued?: readonly QueuedMessage[];
	readonly dismissed?: DismissedSurfaces;
}): SessionSurfaces<M> {
	const loading = state === "running";
	const asks = openAsks(messages, answered);
	const visibleAsks =
		dismissed?.askIds === undefined || dismissed.askIds.size === 0
			? asks
			: asks.filter((ask) => !dismissed.askIds?.has(ask.id));
	const question = openQuestion(messages);
	const asking = asks.length > 0 || question !== undefined;
	const phase = statusFromMessages(state, messages, asking, queued.length);
	const active = currentIntent(messages, loading);
	const status: StatusSurface = {
		loading,
		...(phase === undefined ? {} : { phase }),
		...active,
		queued: queued.length,
	};
	const latestTodo = latestTodos(messages);
	const todo =
		latestTodo !== undefined && dismissed?.todoKey === todoKeyOf(latestTodo)
			? undefined
			: latestTodo;
	const firstAsk = visibleAsks[0];
	const interrupt: InterruptSurface | undefined =
		firstAsk !== undefined
			? { kind: "ask", ask: firstAsk }
			: question !== undefined &&
					!loading &&
					dismissed?.questionId !== question.id
				? { kind: "question", question }
				: undefined;
	const rawFeed = feedItems(messages, loading);
	const feed =
		dismissed?.viewIds === undefined || dismissed.viewIds.size === 0
			? rawFeed
			: rawFeed.filter(
					(item) =>
						item.kind !== "view" || !dismissed.viewIds?.has(item.viewId),
				);
	return {
		feed,
		queued,
		status,
		...(todo === undefined ? {} : { todo }),
		...(interrupt === undefined ? {} : { interrupt }),
		asks: visibleAsks,
		...(question === undefined ? {} : { question }),
		...(failure === undefined ? {} : { failure }),
	};
}

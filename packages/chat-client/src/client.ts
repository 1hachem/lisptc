import type { HeldView } from "@repo/ui-catalog";
import type { ProtocolMessage, StreamMessage } from "./message.ts";
import type { ActionOutcome, ChatTransport, ClientAction } from "./protocol.ts";
import type { ChatSnapshot } from "./sse.ts";
import {
	type DismissedSurfaces,
	latestTodos,
	projectSession,
	type QueuedMessage,
	type SessionSurfaces,
	todoKeyOf,
} from "./surfaces.ts";

export type DismissibleSurface = "todo" | "view" | "ask" | "question";

export interface ChatSessionState<M extends ProtocolMessage = StreamMessage> {
	readonly snapshot: ChatSnapshot<M>;
	readonly surfaces: SessionSurfaces<M>;
	readonly dismissedQuestionId?: string;
	readonly dismissed: readonly DismissibleSurface[];
	readonly hasDismissed: boolean;
}

const EMPTY_SNAPSHOT: ChatSnapshot<never> = { messages: [], state: "idle" };

interface ActiveSubscription<M extends ProtocolMessage> {
	snapshot: ChatSnapshot<M>;
	readonly answered: Set<string>;
	dismissedQuestionId?: string;
	readonly dismissedAsks: Set<string>;
	readonly dismissedViews: Set<string>;
	dismissedTodoKey?: string;
	queued: QueuedMessage[];
	readonly listeners: Set<(state: ChatSessionState<M>) => void>;
	stop?: () => void;
}

export class ChatClient<M extends ProtocolMessage = StreamMessage> {
	private readonly sessions = new Map<string, ActiveSubscription<M>>();

	constructor(private readonly transport: ChatTransport<M>) {}

	private open(chatId: string): ActiveSubscription<M> {
		let entry = this.sessions.get(chatId);
		if (entry !== undefined) return entry;
		entry = {
			snapshot: EMPTY_SNAPSHOT as ChatSnapshot<M>,
			answered: new Set(),
			dismissedAsks: new Set(),
			dismissedViews: new Set(),
			queued: [],
			listeners: new Set(),
		};
		this.sessions.set(chatId, entry);
		return entry;
	}

	private reconcileQueued(entry: ActiveSubscription<M>): void {
		if (entry.queued.length === 0) return;
		if (entry.snapshot.state !== "running") {
			entry.queued = [];
			return;
		}
		const seen = new Set(entry.snapshot.messages.map((message) => message.id));
		entry.queued = entry.queued.filter((item) => !seen.has(item.id));
	}

	private dismissedOf(entry: ActiveSubscription<M>): DismissedSurfaces {
		return {
			...(entry.dismissedQuestionId === undefined
				? {}
				: { questionId: entry.dismissedQuestionId }),
			...(entry.dismissedAsks.size === 0
				? {}
				: { askIds: new Set(entry.dismissedAsks) }),
			...(entry.dismissedViews.size === 0
				? {}
				: { viewIds: new Set(entry.dismissedViews) }),
			...(entry.dismissedTodoKey === undefined
				? {}
				: { todoKey: entry.dismissedTodoKey }),
		};
	}

	private stateOf(entry: ActiveSubscription<M>): ChatSessionState<M> {
		const dismissedMap = this.dismissedOf(entry);
		const raw = projectSession({
			messages: entry.snapshot.messages,
			state: entry.snapshot.state,
			...(entry.snapshot.failure === undefined
				? {}
				: { failure: entry.snapshot.failure }),
			answered: entry.answered,
			queued: [...entry.queued],
		});
		const surfaces = projectSession({
			messages: entry.snapshot.messages,
			state: entry.snapshot.state,
			...(entry.snapshot.failure === undefined
				? {}
				: { failure: entry.snapshot.failure }),
			answered: entry.answered,
			queued: [...entry.queued],
			dismissed: dismissedMap,
		});
		const dismissed: DismissibleSurface[] = [];
		if (raw.todo !== undefined && surfaces.todo === undefined)
			dismissed.push("todo");
		if (
			raw.feed.some(
				(item) => item.kind === "view" && entry.dismissedViews.has(item.viewId),
			)
		)
			dismissed.push("view");
		if (raw.asks.some((ask) => entry.dismissedAsks.has(ask.id)))
			dismissed.push("ask");
		if (
			raw.question !== undefined &&
			entry.dismissedQuestionId === raw.question.id
		)
			dismissed.push("question");
		return {
			snapshot: entry.snapshot,
			surfaces,
			...(entry.dismissedQuestionId === undefined
				? {}
				: { dismissedQuestionId: entry.dismissedQuestionId }),
			dismissed,
			hasDismissed: dismissed.length > 0,
		};
	}

	private emit(entry: ActiveSubscription<M>): void {
		const next = this.stateOf(entry);
		for (const listener of entry.listeners) listener(next);
	}

	subscribe(
		chatId: string,
		onChange: (state: ChatSessionState<M>) => void,
	): () => void {
		const entry = this.open(chatId);
		entry.listeners.add(onChange);
		if (entry.stop === undefined) {
			entry.stop = this.transport.watch(chatId, (snapshot) => {
				entry.snapshot = snapshot;
				this.reconcileQueued(entry);
				this.emit(entry);
			});
		} else {
			onChange(this.stateOf(entry));
		}
		return () => {
			entry.listeners.delete(onChange);
			if (entry.listeners.size === 0) {
				entry.stop?.();
				this.sessions.delete(chatId);
			}
		};
	}

	watchView(
		chatId: string,
		viewId: string,
		onChange: (view: HeldView | undefined) => void,
	): () => void {
		return this.transport.watchView(chatId, viewId, onChange);
	}

	dismissQuestion(chatId: string, questionId: string): void {
		const entry = this.sessions.get(chatId);
		if (entry === undefined) return;
		entry.dismissedQuestionId = questionId;
		this.emit(entry);
	}

	dismissAsk(chatId: string, askId: string): void {
		const entry = this.sessions.get(chatId);
		if (entry === undefined) return;
		entry.dismissedAsks.add(askId);
		this.emit(entry);
	}

	dismissTodo(chatId: string): boolean {
		const entry = this.sessions.get(chatId);
		if (entry === undefined) return false;
		const todo = latestTodos(entry.snapshot.messages);
		if (todo === undefined) return false;
		entry.dismissedTodoKey = todoKeyOf(todo);
		this.emit(entry);
		return true;
	}

	dismissView(chatId: string, viewId: string): void {
		const entry = this.sessions.get(chatId);
		if (entry === undefined) return;
		entry.dismissedViews.add(viewId);
		this.emit(entry);
	}

	dismissAll(chatId: string): void {
		const entry = this.sessions.get(chatId);
		if (entry === undefined) return;
		const current = this.stateOf(entry).surfaces;
		if (current.todo !== undefined)
			entry.dismissedTodoKey = todoKeyOf(current.todo);
		for (const item of current.feed) {
			if (item.kind === "view") entry.dismissedViews.add(item.viewId);
		}
		for (const ask of current.asks) entry.dismissedAsks.add(ask.id);
		if (current.question !== undefined)
			entry.dismissedQuestionId = current.question.id;
		this.emit(entry);
	}

	restoreDismissed(chatId: string, target?: DismissibleSurface): void {
		const entry = this.sessions.get(chatId);
		if (entry === undefined) return;
		if (target === undefined || target === "todo")
			entry.dismissedTodoKey = undefined;
		if (target === undefined || target === "view") entry.dismissedViews.clear();
		if (target === undefined || target === "ask") entry.dismissedAsks.clear();
		if (target === undefined || target === "question")
			entry.dismissedQuestionId = undefined;
		this.emit(entry);
	}

	private async enqueueSteer(
		chatId: string,
		entry: ActiveSubscription<M>,
		text: string,
		providedId?: string,
	): Promise<ActionOutcome | undefined> {
		const id = providedId ?? crypto.randomUUID();
		entry.queued = [...entry.queued, { id, text }];
		this.emit(entry);
		try {
			return await this.transport.dispatch(chatId, {
				kind: "steer",
				id,
				text,
			});
		} catch (error) {
			entry.queued = entry.queued.filter((item) => item.id !== id);
			this.emit(entry);
			throw error;
		}
	}

	async dispatch(
		chatId: string,
		action: ClientAction,
	): Promise<ActionOutcome | undefined> {
		const entry = this.sessions.get(chatId);
		if (action.kind === "send" && entry?.snapshot.state === "running") {
			return this.enqueueSteer(chatId, entry, action.text);
		}
		if (action.kind === "steer" && entry !== undefined) {
			return this.enqueueSteer(chatId, entry, action.text, action.id);
		}
		if (action.kind === "withdraw-steer" && entry !== undefined) {
			entry.queued = entry.queued.filter((item) => item.id !== action.id);
			this.emit(entry);
			return this.transport.dispatch(chatId, action);
		}
		if (action.kind === "stop" && entry !== undefined) {
			if (entry.queued.length > 0) {
				entry.queued = [];
				this.emit(entry);
			}
			return this.transport.dispatch(chatId, action);
		}
		if (action.kind === "answer-ask" && entry !== undefined) {
			entry.answered.add(action.askId);
			entry.dismissedAsks.delete(action.askId);
			this.emit(entry);
			try {
				const outcome = await this.transport.dispatch(chatId, action);
				if (outcome?.error === true) {
					entry.answered.delete(action.askId);
					this.emit(entry);
				}
				return outcome;
			} catch (error) {
				entry.answered.delete(action.askId);
				this.emit(entry);
				throw error;
			}
		}
		if (action.kind === "reply-question" && entry !== undefined) {
			entry.dismissedQuestionId = action.questionId;
			this.emit(entry);
		}
		return this.transport.dispatch(chatId, action);
	}
}

import { asksKind } from "@repo/journal-catalog/asks";
import { intentKind, questionKind } from "@repo/journal-catalog/intent";
import { viewKind } from "@repo/journal-catalog/view";
import { ENTRY_TYPE } from "@repo/shared/journal";
import type { HeldView } from "@repo/ui-catalog";
import { describe, expect, it } from "vitest";
import { ChatClient, type ChatSessionState } from "../src/client.ts";
import type { StreamMessage } from "../src/message.ts";
import type {
	ActionOutcome,
	ChatTransport,
	ClientAction,
} from "../src/protocol.ts";
import type { ChatSnapshot } from "../src/sse.ts";

function fakeTransport(
	onDispatch?: (
		chatId: string,
		action: ClientAction,
	) => Promise<ActionOutcome | undefined>,
) {
	const listeners = new Map<
		string,
		(snapshot: ChatSnapshot<StreamMessage>) => void
	>();
	const viewListeners = new Map<string, (view: HeldView | undefined) => void>();
	const dispatched: Array<{ chatId: string; action: ClientAction }> = [];
	const transport: ChatTransport<StreamMessage> = {
		watch(chatId, onChange) {
			listeners.set(chatId, onChange);
			return () => {
				listeners.delete(chatId);
			};
		},
		watchView(chatId, viewId, onChange) {
			const key = `${chatId}:${viewId}`;
			viewListeners.set(key, onChange);
			return () => {
				viewListeners.delete(key);
			};
		},
		async dispatch(chatId, action) {
			dispatched.push({ chatId, action });
			return onDispatch?.(chatId, action);
		},
	};
	return {
		transport,
		dispatched,
		push(chatId: string, snapshot: ChatSnapshot<StreamMessage>) {
			listeners.get(chatId)?.(snapshot);
		},
		pushView(chatId: string, viewId: string, view: HeldView | undefined) {
			viewListeners.get(`${chatId}:${viewId}`)?.(view);
		},
	};
}

describe("ChatClient", () => {
	it("optimistically dismisses an answered ask and rolls back if dispatch fails", async () => {
		let fail = true;
		const harness = fakeTransport(async () =>
			fail ? { output: "denied", error: true } : { output: "", error: false },
		);
		const client = new ChatClient(harness.transport);
		const states: ChatSessionState<StreamMessage>[] = [];
		const stop = client.subscribe("c1", (state) => states.push(state));

		const choice = {
			label: "Allow",
			done: "Allowed",
			accepts: true,
			answer: { action: "decide", values: { id: "a1" } },
		};
		harness.push("c1", {
			state: "waiting",
			messages: [
				{
					id: "e1",
					type: ENTRY_TYPE,
					content: "",
					additional_kwargs: {
						kind: asksKind.name,
						value: {
							open: [
								{
									id: "a1",
									title: "fetch",
									prompt: "Allow?",
									choices: [choice],
								},
							],
						},
					},
				},
			],
		});
		expect(states.at(-1)?.surfaces.interrupt?.kind).toBe("ask");

		const failed = await client.dispatch("c1", {
			kind: "answer-ask",
			askId: "a1",
			choice,
		});
		expect(failed?.error).toBe(true);
		expect(states.at(-1)?.surfaces.interrupt?.kind).toBe("ask");

		fail = false;
		const ok = await client.dispatch("c1", {
			kind: "answer-ask",
			askId: "a1",
			choice,
		});
		expect(ok?.error).toBe(false);
		expect(states.at(-1)?.surfaces.interrupt).toBeUndefined();
		stop();
	});

	it("dismisses a question on type-instead or reply and forwards view watches", async () => {
		const harness = fakeTransport(async () => undefined);
		const client = new ChatClient(harness.transport);
		const states: ChatSessionState<StreamMessage>[] = [];
		const stop = client.subscribe("c1", (state) => states.push(state));

		harness.push("c1", {
			state: "idle",
			messages: [
				{
					id: "e1",
					type: ENTRY_TYPE,
					content: "",
					additional_kwargs: {
						kind: questionKind.name,
						value: {
							id: "q1",
							prompt: "Which?",
							choices: ["A", "B"],
							multi: false,
						},
					},
				},
			],
		});
		expect(states.at(-1)?.surfaces.interrupt?.kind).toBe("question");

		client.dismissQuestion("c1", "q1");
		expect(states.at(-1)?.surfaces.interrupt).toBeUndefined();
		expect(states.at(-1)?.dismissedQuestionId).toBe("q1");

		let latestView: HeldView | undefined;
		const stopView = client.watchView("c1", "v1", (view) => {
			latestView = view;
		});
		harness.pushView("c1", "v1", {
			node: { tag: "text", props: { text: "ok" }, children: [] },
			expired: false,
		});
		expect(latestView?.node.tag).toBe("text");

		stopView();
		stop();
	});

	it("queues steering messages sent while running and clears them once landed", async () => {
		const harness = fakeTransport(async () => undefined);
		const client = new ChatClient(harness.transport);
		const states: ChatSessionState<StreamMessage>[] = [];
		const stop = client.subscribe("c1", (state) => states.push(state));

		harness.push("c1", {
			state: "running",
			messages: [{ id: "h1", type: "human", content: "start" }],
		});

		await client.dispatch("c1", {
			kind: "send",
			text: "wait, check tests too",
		});
		const queued = states.at(-1)?.surfaces.queued ?? [];
		expect(queued).toHaveLength(1);
		expect(queued[0]?.text).toBe("wait, check tests too");
		expect(states.at(-1)?.surfaces.status.phase).toBe("steering");
		expect(harness.dispatched.at(-1)?.action).toEqual({
			kind: "steer",
			id: queued[0]?.id,
			text: "wait, check tests too",
		});

		const steerId = queued[0]?.id ?? "";
		harness.push("c1", {
			state: "running",
			messages: [
				{ id: "h1", type: "human", content: "start" },
				{ id: steerId, type: "human", content: "wait, check tests too" },
			],
		});
		expect(states.at(-1)?.surfaces.queued).toEqual([]);
		expect(states.at(-1)?.surfaces.status.phase).toBe("thinking");

		stop();
	});

	it("dismisses todos, views, asks, and restores them on demand or when todos change", () => {
		const harness = fakeTransport(async () => undefined);
		const client = new ChatClient(harness.transport);
		const states: ChatSessionState<StreamMessage>[] = [];
		const stop = client.subscribe("c1", (state) => states.push(state));

		harness.push("c1", {
			state: "idle",
			messages: [
				{ id: "h1", type: "human", content: "plan" },
				{
					id: "e1",
					type: ENTRY_TYPE,
					content: "",
					additional_kwargs: {
						kind: intentKind.name,
						value: { todos: [{ label: "step 1", done: false }] },
					},
				},
				{
					id: "e2",
					type: ENTRY_TYPE,
					content: "",
					additional_kwargs: {
						kind: viewKind.name,
						value: { viewId: "v1" },
					},
				},
			],
		});
		expect(states.at(-1)?.surfaces.todo?.total).toBe(1);
		expect(states.at(-1)?.surfaces.feed.some((i) => i.kind === "view")).toBe(
			true,
		);

		expect(client.dismissTodo("c1")).toBe(true);
		expect(states.at(-1)?.surfaces.todo).toBeUndefined();
		expect(states.at(-1)?.dismissed).toEqual(["todo"]);
		expect(states.at(-1)?.hasDismissed).toBe(true);

		client.dismissView("c1", "v1");
		expect(states.at(-1)?.surfaces.feed.some((i) => i.kind === "view")).toBe(
			false,
		);
		expect(states.at(-1)?.dismissed).toEqual(["todo", "view"]);

		harness.push("c1", {
			state: "idle",
			messages: [
				{ id: "h1", type: "human", content: "plan" },
				{
					id: "e1",
					type: ENTRY_TYPE,
					content: "",
					additional_kwargs: {
						kind: intentKind.name,
						value: { todos: [{ label: "step 1", done: true }] },
					},
				},
				{
					id: "e2",
					type: ENTRY_TYPE,
					content: "",
					additional_kwargs: {
						kind: viewKind.name,
						value: { viewId: "v1" },
					},
				},
			],
		});
		expect(states.at(-1)?.surfaces.todo?.done).toBe(1);
		expect(states.at(-1)?.surfaces.feed.some((i) => i.kind === "view")).toBe(
			false,
		);
		expect(states.at(-1)?.dismissed).toEqual(["view"]);

		client.restoreDismissed("c1", "view");
		expect(states.at(-1)?.surfaces.feed.some((i) => i.kind === "view")).toBe(
			true,
		);
		expect(states.at(-1)?.dismissed).toEqual([]);
		expect(states.at(-1)?.hasDismissed).toBe(false);

		stop();
	});
});

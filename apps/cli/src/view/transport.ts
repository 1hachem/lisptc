import type { WireMessage } from "@repo/ai";
import {
	type ActionOutcome,
	ChatClient,
	type ChatTransport,
	type ClientAction,
} from "@repo/chat-client";
import type { HeldView } from "@repo/ui-catalog";
import type { Session } from "./session.ts";

function sessionTransport(session: Session): ChatTransport<WireMessage> {
	return {
		watch: (chatId, onChange) => session.watch(chatId, onChange),
		watchView(
			chatId: string,
			viewId: string,
			onChange: (view: HeldView | undefined) => void,
		): () => void {
			let active = true;
			const load = () => {
				session.view(chatId, viewId).then(
					(view) => {
						if (active) onChange(view);
					},
					() => undefined,
				);
			};
			load();
			const stop = session.watchViews((changedChat, changedView) => {
				if (changedChat === chatId && changedView === viewId) load();
			});
			return () => {
				active = false;
				stop();
			};
		},
		async dispatch(
			chatId: string,
			action: ClientAction,
		): Promise<ActionOutcome | undefined> {
			switch (action.kind) {
				case "send":
					await session.send(chatId, action.text);
					return undefined;
				case "steer":
					await session.send(chatId, action.text, action.id);
					return undefined;
				case "withdraw-steer":
					await session.withdraw(chatId, action.id);
					return undefined;
				case "reply-question":
					await session.send(chatId, action.answer);
					return undefined;
				case "answer-ask": {
					const result = await session.answer(chatId, action.choice);
					return { output: result.output, error: result.error };
				}
				case "view-action": {
					const result = await session.act(
						chatId,
						action.action,
						action.values,
					);
					return { output: result.output, error: result.error };
				}
				case "stop":
					await session.stop(chatId);
					return undefined;
			}
		},
	};
}

export function createCliChatClient(session: Session): ChatClient<WireMessage> {
	return new ChatClient(sessionTransport(session));
}

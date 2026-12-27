import type { Ask, AskChoice } from "@repo/journal-catalog/asks";
import type { Question } from "@repo/journal-catalog/intent";
import type { HeldView, PropsOf, Tag } from "@repo/ui-catalog";
import type { ProtocolMessage, StreamMessage } from "./message.ts";
import type { ChatSnapshot } from "./sse.ts";
import type { IntentBlock, StatusSurface, TodoSurface } from "./surfaces.ts";

export type ActionValues = Readonly<Record<string, string | boolean>>;

export type ClientAction =
	| {
			readonly kind: "send";
			readonly text: string;
			readonly forms?: boolean;
	  }
	| {
			readonly kind: "reply-question";
			readonly questionId: string;
			readonly answer: string;
	  }
	| {
			readonly kind: "answer-ask";
			readonly askId: string;
			readonly choice: AskChoice;
	  }
	| {
			readonly kind: "view-action";
			readonly viewId: string;
			readonly action: string;
			readonly values: ActionValues;
	  }
	| {
			readonly kind: "steer";
			readonly id?: string;
			readonly text: string;
	  }
	| {
			readonly kind: "withdraw-steer";
			readonly id: string;
	  }
	| {
			readonly kind: "stop";
			readonly scope?: "turn" | "all";
	  };

export interface ActionOutcome {
	readonly output: string;
	readonly error: boolean;
}

export interface ChatTransport<M extends ProtocolMessage = StreamMessage> {
	watch(
		chatId: string,
		onChange: (snapshot: ChatSnapshot<M>) => void,
	): () => void;
	watchView(
		chatId: string,
		viewId: string,
		onChange: (view: HeldView | undefined) => void,
	): () => void;
	dispatch(
		chatId: string,
		action: ClientAction,
	): Promise<ActionOutcome | undefined>;
}

export interface SurfaceCapabilities {
	readonly panels?: boolean;
	readonly interactive?: boolean;
	readonly widgets?: readonly Tag[];
}

export type WidgetRenderers<Node, Ctx = undefined> = {
	readonly [T in Tag]: (
		props: PropsOf<T>,
		children: readonly Node[],
		ctx: Ctx,
	) => Node;
};

export interface SurfaceRenderers<
	Node,
	M extends ProtocolMessage = StreamMessage,
> {
	readonly status: (status: StatusSurface) => Node;
	readonly todo: (todo: TodoSurface) => Node;
	readonly ask: (ask: Ask) => Node;
	readonly question: (question: Question) => Node;
	readonly intent: (block: IntentBlock) => Node;
	readonly view: (viewId: string) => Node;
	readonly message: (message: M) => Node;
}

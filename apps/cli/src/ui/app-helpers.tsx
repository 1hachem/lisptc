import type { WireMessage } from "@repo/ai";
import type {
	ChatClient,
	DismissibleSurface,
	FeedItem,
	QueuedMessage,
	StatusSurface,
	TodoSurface,
} from "@repo/chat-client";
import type { Ask } from "@repo/journal-catalog/asks";
import type { Question } from "@repo/journal-catalog/intent";
import type { Toggles } from "@repo/preferences-extension/ports";
import type { ChatRecord } from "../stores/chats.ts";
import { matchesQuery, since, type TuiCommand } from "../view/commands.ts";
import type { Session } from "../view/session.ts";
import { forkChoices } from "../view/transcript.ts";
import { AskPanel } from "./ask.tsx";
import { CommandMenu, Picker, type PickerItem } from "./commands.tsx";
import { IntentView } from "./intent.tsx";
import { Message } from "./message.tsx";
import { openOutside } from "./outside.ts";
import { usePalette } from "./palette.tsx";
import { QuestionPanel } from "./question.tsx";
import { StatusBar, SteerQueue } from "./status-bar.tsx";
import { TodoPanel } from "./todo.tsx";
import { ViewCard } from "./view.tsx";

export type PickKind =
	| "chats"
	| "archived"
	| "model"
	| "prompt"
	| "fork"
	| "delete";

export interface Pick {
	readonly kind: PickKind;
	readonly query: string;
	readonly at: number;
}

const PICK_TITLES: Record<PickKind, string> = {
	chats: "resume a chat",
	archived: "archived chats",
	model: "choose the model",
	prompt: "insert a prompt you sent",
	fork: "fork the chat after",
	delete: "delete this chat?",
};

const PICK_HINTS: Record<PickKind, string> = {
	chats: "↑/↓ move · enter open · tab archived · esc close",
	archived: "↑/↓ move · enter open · tab open chats · esc close",
	model: "↑/↓ move · enter choose · esc close",
	prompt: "↑/↓ move · enter insert · esc close",
	fork: "↑/↓ move · enter fork here · esc close",
	delete: "↑/↓ move · enter confirm · esc keep it",
};

export const SHOW_TARGETS: Readonly<Record<string, DismissibleSurface>> = {
	todo: "todo",
	todos: "todo",
	view: "view",
	views: "view",
	ui: "view",
	ask: "ask",
	asks: "ask",
	question: "question",
	questions: "question",
};

function chatItem(chat: ChatRecord, current: string, now: number): PickerItem {
	const glyph = chat.failure === undefined ? " " : "✗";
	return {
		id: chat.id,
		label: `${glyph} ${chat.title}${chat.id === current ? " (open)" : ""}`,
		detail: since(chat.active, now),
	};
}

export function loadPickItems({
	kind,
	query,
	session,
	chatId,
	chatTitle,
	model,
	prompts,
	messages,
	show,
	report,
}: {
	readonly kind: PickKind;
	readonly query: string;
	readonly session: Session;
	readonly chatId: string;
	readonly chatTitle: string;
	readonly model: string;
	readonly prompts: readonly string[];
	readonly messages: readonly WireMessage[];
	readonly show: (items: readonly PickerItem[]) => void;
	readonly report: (error: unknown) => void;
}): void {
	const matching = (items: readonly PickerItem[]) =>
		items.filter((item) => matchesQuery(query, [item.label]));
	if (kind === "chats" || kind === "archived") {
		session.searchChats(query, kind === "archived").then((chats) => {
			const now = Date.now();
			show(chats.map((one) => chatItem(one, chatId, now)));
		}, report);
		return;
	}
	if (kind === "model") {
		show(
			matching(
				session.models().map((offered) => ({
					id: offered,
					label: offered,
					...(offered === model ? { detail: "(current)" } : {}),
				})),
			),
		);
		return;
	}
	if (kind === "prompt") {
		show(
			matching(
				prompts.map((prompt, at) => ({
					id: `prompt${at}`,
					label: prompt.replace(/\s+/g, " "),
				})),
			),
		);
		return;
	}
	if (kind === "fork") {
		show(matching(forkChoices(messages)).reverse());
		return;
	}
	show([
		{ id: "keep", label: "keep it" },
		{ id: "delete", label: `delete "${chatTitle}" for good` },
	]);
}

export function inputTitleOf({
	typing,
	typingAnswer,
	question,
	viewing,
}: {
	readonly typing: boolean;
	readonly typingAnswer: boolean;
	readonly question?: Question;
	readonly viewing: boolean;
}): string {
	if (!typing) return viewing ? "using the view, esc to leave" : "choose above";
	if (typingAnswer && question !== undefined)
		return `answer: ${question.prompt}`;
	return "message, (form) or /command";
}

export function statusLineOf({
	chat,
	model,
	dismissed,
	failure,
	notice,
}: {
	readonly chat: ChatRecord;
	readonly model: string;
	readonly dismissed: readonly DismissibleSurface[];
	readonly failure?: string;
	readonly notice?: string;
}): string {
	return [
		chat.title,
		chat.archived === true ? "archived" : undefined,
		model,
		dismissed.length > 0
			? `hidden: ${dismissed.join(", ")} (/show)`
			: undefined,
		failure ?? notice,
	]
		.filter((part): part is string => part !== undefined && part !== "")
		.join(" · ");
}

export function FeedScroll({
	items,
	settled,
	lastId,
	expanded,
	metadata,
	client,
	session,
	chatId,
	viewing,
	latestViewId,
	failure,
}: {
	readonly items: readonly FeedItem<WireMessage>[];
	readonly settled: boolean;
	readonly lastId?: string;
	readonly expanded: boolean;
	readonly metadata?: Toggles;
	readonly client: ChatClient<WireMessage>;
	readonly session: Session;
	readonly chatId: string;
	readonly viewing: boolean;
	readonly latestViewId?: string;
	readonly failure?: string;
}) {
	const palette = usePalette();
	return (
		<scrollbox
			stickyScroll
			stickyStart="bottom"
			style={{
				flexGrow: 1,
				flexShrink: 1,
				minHeight: 0,
				paddingLeft: 1,
				paddingRight: 1,
			}}
		>
			{items.map((item) =>
				item.kind === "message" ? (
					<Message
						key={item.message.id}
						message={item.message}
						streaming={!settled && item.message.id === lastId}
						expanded={expanded}
						metadata={metadata}
					/>
				) : item.kind === "intent" ? (
					<IntentView key={item.block.id} block={item.block} />
				) : (
					<ViewCard
						key={item.id}
						client={client}
						chatId={chatId}
						viewId={item.viewId}
						active={viewing && item.id === latestViewId}
						onOpenFile={(folder, name) =>
							openOutside(session.storedFile(folder, name))
						}
					/>
				),
			)}
			{failure === undefined || !settled ? null : (
				<text fg={palette.bad}>{`the turn failed: ${failure}`}</text>
			)}
		</scrollbox>
	);
}

export function BottomDock({
	pick,
	pickItems,
	onPickQuery,
	onPickChosen,
	todos,
	todoCollapsed,
	asking,
	selected,
	questioning,
	questionAt,
	questionChecked,
	menu,
	menuSelected,
	queued,
	status,
}: {
	readonly pick?: Pick;
	readonly pickItems: readonly PickerItem[];
	readonly onPickQuery: (query: string) => void;
	readonly onPickChosen: () => void;
	readonly todos?: TodoSurface;
	readonly todoCollapsed: boolean;
	readonly asking?: Ask;
	readonly selected: number;
	readonly questioning?: Question;
	readonly questionAt: number;
	readonly questionChecked: ReadonlySet<number>;
	readonly menu: readonly TuiCommand[];
	readonly menuSelected: number;
	readonly queued: readonly QueuedMessage[];
	readonly status: StatusSurface;
}) {
	if (pick !== undefined) {
		return (
			<Picker
				title={PICK_TITLES[pick.kind]}
				query={pick.query}
				onQuery={onPickQuery}
				onPick={onPickChosen}
				items={pickItems}
				selected={pick.at}
				hint={PICK_HINTS[pick.kind]}
				placeholder="type to filter"
			/>
		);
	}
	return (
		<>
			{todos === undefined ? null : (
				<TodoPanel todos={todos} collapsed={todoCollapsed} />
			)}
			{asking === undefined ? null : (
				<AskPanel ask={asking} selected={selected} />
			)}
			{questioning === undefined ? null : (
				<QuestionPanel
					question={questioning}
					selected={questionAt}
					checked={questionChecked}
				/>
			)}
			{menu.length === 0 ? null : (
				<CommandMenu commands={menu} selected={menuSelected} />
			)}
			<SteerQueue queued={queued} />
			<StatusBar status={status} />
		</>
	);
}

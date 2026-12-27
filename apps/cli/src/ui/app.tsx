import { useKeyboard, useRenderer } from "@opentui/react";
import type { WireMessage } from "@repo/ai";
import {
	type ChatClient,
	type ChatSessionState,
	projectSession,
} from "@repo/chat-client";
import type { SymbolTable } from "@repo/language-service";
import type { Toggles } from "@repo/preferences-extension/ports";
import { commandsTyped } from "@repo/shared/commands";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { lispInput } from "../project/preferences.ts";
import type { ChatRecord } from "../stores/chats.ts";
import { COMMANDS, type TuiCommand } from "../view/commands.ts";
import type { Session } from "../view/session.ts";
import { createCliChatClient } from "../view/transport.ts";
import {
	type AppActionCtx,
	type AskedState,
	applyPickedItem,
	dismissLatestSurface,
	dismissQueuedSteer,
	focusLatestView,
	handleAskKey,
	handlePickKey,
	handleQuestionKey,
	submitDraft,
} from "./app-controller.ts";
import {
	BottomDock,
	FeedScroll,
	inputTitleOf,
	loadPickItems,
	type Pick,
	type PickKind,
	statusLineOf,
} from "./app-helpers.tsx";
import { ChatInput } from "./chat-input.tsx";
import type { PickerItem } from "./commands.tsx";
import { usePalette } from "./palette.tsx";

const EMPTY_STATE: ChatSessionState<WireMessage> = {
	snapshot: { messages: [], state: "idle" },
	surfaces: projectSession<WireMessage>({ messages: [], state: "idle" }),
	dismissed: [],
	hasDismissed: false,
};
const NO_SYMBOLS: SymbolTable = new Map();

const KEYS =
	"enter send · alt+enter new line · ctrl+enter quiet · tab complete · ↑ recall · / commands · ctrl+t reasoning · ctrl+o view · ctrl+x dismiss · ctrl+c stop";

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

interface KeyInput {
	readonly ctrl?: boolean;
	readonly name: string;
	preventDefault(): void;
}

interface KeyRouter {
	readonly viewing: boolean;
	readonly typing: boolean;
	readonly draft: string;
	readonly hasPick: boolean;
	readonly menu: readonly TuiCommand[];
	readonly menuSelected: number;
	readonly hasQuestion: boolean;
	readonly hasAsk: boolean;
	readonly stopOrQuit: () => void;
	readonly toggleView: () => void;
	readonly toggleReasoning: () => void;
	readonly dismissLatest: () => void;
	readonly leaveView: () => void;
	readonly submitQuiet: () => void;
	readonly onPickKey: (name: string) => void;
	readonly onMenuMove: (at: number) => void;
	readonly onMenuFill: (text: string) => void;
	readonly onQuestionKey: (name: string) => void;
	readonly onAskKey: (name: string) => void;
	readonly onEscapeIdle: () => void;
}

function handleMenuKey(name: string, router: KeyRouter): void {
	const count = router.menu.length;
	if (name === "up")
		router.onMenuMove((router.menuSelected - 1 + count) % count);
	else if (name === "down")
		router.onMenuMove((router.menuSelected + 1) % count);
	else if (name === "tab") {
		const completed = router.menu[router.menuSelected];
		if (completed !== undefined) router.onMenuFill(`${completed.name} `);
	} else if (name === "escape") router.onMenuFill("");
}

function handleGlobalShortcut(key: KeyInput, router: KeyRouter): boolean {
	if (!key.ctrl) return false;
	if (key.name === "c") {
		router.stopOrQuit();
		return true;
	}
	if (key.name === "o") {
		router.toggleView();
		return true;
	}
	if (key.name === "t") {
		router.toggleReasoning();
		return true;
	}
	if (key.name === "x") {
		router.dismissLatest();
		return true;
	}
	return false;
}

function routeKey(key: KeyInput, router: KeyRouter): void {
	if (handleGlobalShortcut(key, router)) return;
	if (router.viewing) {
		if (key.name === "escape") router.leaveView();
		return;
	}
	if (
		router.typing &&
		((key.ctrl && key.name === "return") || key.name === "linefeed")
	) {
		key.preventDefault();
		router.submitQuiet();
		return;
	}
	if (router.hasPick) {
		router.onPickKey(key.name);
		return;
	}
	if (router.menu.length > 0) {
		handleMenuKey(key.name, router);
		return;
	}
	if (router.hasQuestion) {
		router.onQuestionKey(key.name);
		return;
	}
	if (router.hasAsk) {
		router.onAskKey(key.name);
		return;
	}
	if (key.name === "escape" && router.typing && router.draft === "") {
		router.onEscapeIdle();
	}
}

function deriveInteraction({
	sessionState,
	pick,
	viewFocus,
	asked,
	selection,
	draft,
	menuAt,
}: {
	readonly sessionState: ChatSessionState<WireMessage>;
	readonly pick?: Pick;
	readonly viewFocus: boolean;
	readonly asked: AskedState;
	readonly selection: { readonly ask?: string; readonly at: number };
	readonly draft: string;
	readonly menuAt: number;
}) {
	const { snapshot, surfaces } = sessionState;
	const settled = !surfaces.status.loading;
	const items = surfaces.feed;
	const latestView = [...items].reverse().find((item) => item.kind === "view");
	const viewing = viewFocus && latestView !== undefined && pick === undefined;
	const question = surfaces.question;
	const asking =
		surfaces.interrupt?.kind === "ask" ? surfaces.interrupt.ask : undefined;
	const questionState =
		question !== undefined && asked.question === question.id
			? asked
			: { at: 0, checked: new Set<number>() };
	const questioning =
		surfaces.interrupt?.kind === "question" && pick === undefined && !viewing
			? surfaces.interrupt.question
			: undefined;
	const typingAnswer =
		question !== undefined && sessionState.dismissedQuestionId === question.id;
	const typing =
		pick === undefined &&
		asking === undefined &&
		questioning === undefined &&
		!viewing;
	const menu = typing ? commandsTyped(COMMANDS, draft) : [];
	const menuSelected = Math.min(menuAt, Math.max(0, menu.length - 1));
	const selected =
		asking !== undefined && selection.ask === asking.id ? selection.at : 0;
	return {
		snapshot,
		surfaces,
		settled,
		todos: surfaces.todo,
		items,
		latestView,
		viewing,
		question,
		asking,
		questionState,
		questioning,
		typingAnswer,
		typing,
		menu,
		menuSelected,
		lastId: snapshot.messages.at(-1)?.id,
		selected,
	};
}

function useSessionEffects({
	session,
	client,
	chatId,
	initialPrompt,
	settled,
	lisp,
	report,
	setChat,
	setModel,
	setNotice,
	setLisp,
	setMetadata,
	setSessionState,
	setSymbols,
	setPrompts,
}: {
	readonly session: Session;
	readonly client: ChatClient<WireMessage>;
	readonly chatId: string;
	readonly initialPrompt?: string;
	readonly settled: boolean;
	readonly lisp: boolean;
	readonly report: (error: unknown) => void;
	readonly setChat: (chat: ChatRecord) => void;
	readonly setModel: (model: string) => void;
	readonly setNotice: (notice: string | undefined) => void;
	readonly setLisp: (lisp: boolean) => void;
	readonly setMetadata: (metadata: Toggles | undefined) => void;
	readonly setSessionState: (state: ChatSessionState<WireMessage>) => void;
	readonly setSymbols: (symbols: SymbolTable) => void;
	readonly setPrompts: (prompts: readonly string[]) => void;
}) {
	const sentInitial = useRef(false);
	const refresh = useCallback(async () => {
		const held = (await session.chats()).find((one) => one.id === chatId);
		if (held !== undefined) setChat(held);
	}, [session, chatId, setChat]);

	useEffect(() => {
		void refresh();
	}, [refresh]);

	useEffect(
		() =>
			session.watchModel((next) => {
				setModel(next);
				setNotice(undefined);
			}, report),
		[session, report, setModel, setNotice],
	);

	useEffect(
		() =>
			session.watchPreferences((preferences) => {
				setLisp(lispInput(preferences));
				setMetadata(preferences.metadata);
			}, report),
		[session, report, setLisp, setMetadata],
	);

	useEffect(() => {
		setSessionState(EMPTY_STATE);
		setSymbols(NO_SYMBOLS);
		return client.subscribe(chatId, setSessionState);
	}, [client, chatId, setSessionState, setSymbols]);

	useEffect(() => {
		if (
			initialPrompt === undefined ||
			initialPrompt.trim() === "" ||
			sentInitial.current
		)
			return;
		sentInitial.current = true;
		client
			.dispatch(chatId, { kind: "send", text: initialPrompt })
			.catch(report);
	}, [client, chatId, initialPrompt, report]);

	useEffect(() => {
		if (!settled) return;
		void refresh();
		session.prompts().then(setPrompts, report);
	}, [settled, refresh, session, report, setPrompts]);

	useEffect(() => {
		if (!settled || !lisp) return;
		let current = true;
		session.symbols(chatId).then(
			(table) => {
				if (current) setSymbols(table);
			},
			() => undefined,
		);
		return () => {
			current = false;
		};
	}, [settled, lisp, session, chatId, setSymbols]);
}

function usePickerItems({
	pick,
	session,
	chatId,
	chatTitle,
	model,
	prompts,
	messages,
	report,
	setPick,
}: {
	readonly pick?: Pick;
	readonly session: Session;
	readonly chatId: string;
	readonly chatTitle: string;
	readonly model: string;
	readonly prompts: readonly string[];
	readonly messages: readonly WireMessage[];
	readonly report: (error: unknown) => void;
	readonly setPick: (
		updater: (held: Pick | undefined) => Pick | undefined,
	) => void;
}) {
	const [pickItems, setPickItems] = useState<readonly PickerItem[]>([]);
	const pickKind = pick?.kind;
	const pickQuery = pick?.query ?? "";

	useEffect(() => {
		if (pickKind === undefined) return;
		let current = true;
		loadPickItems({
			kind: pickKind,
			query: pickQuery,
			session,
			chatId,
			chatTitle,
			model,
			prompts,
			messages,
			show: (items) => {
				if (!current) return;
				setPickItems(items);
				setPick((held) => (held === undefined ? held : { ...held, at: 0 }));
			},
			report,
		});
		return () => {
			current = false;
		};
	}, [
		pickKind,
		pickQuery,
		session,
		chatId,
		chatTitle,
		model,
		prompts,
		messages,
		report,
		setPick,
	]);

	return { pickItems, setPickItems };
}

export interface AppProps {
	readonly session: Session;
	readonly first: ChatRecord;
	readonly model: string;
	readonly quit: () => void;
	readonly initialPrompt?: string;
	readonly openResume?: string;
}

function buildKeyRouter(
	ctx: AppActionCtx,
	ui: ReturnType<typeof deriveInteraction>,
	draft: string,
): KeyRouter {
	return {
		viewing: ui.viewing,
		typing: ui.typing,
		draft,
		hasPick: ctx.pick !== undefined,
		menu: ui.menu,
		menuSelected: ui.menuSelected,
		hasQuestion: ui.questioning !== undefined,
		hasAsk: ui.asking !== undefined,
		stopOrQuit: () => {
			if (!ui.settled)
				ctx.client.dispatch(ctx.chat.id, { kind: "stop" }).catch(ctx.report);
			else ctx.quit();
		},
		toggleView: () => {
			if (ui.viewing) ctx.setViewFocus(false);
			else focusLatestView(ctx);
		},
		toggleReasoning: () => ctx.setExpanded((held) => !held),
		dismissLatest: () => {
			dismissLatestSurface(ctx);
		},
		leaveView: () => ctx.setViewFocus(false),
		submitQuiet: () => submitDraft(ctx, draft, true),
		onPickKey: (name) => handlePickKey(ctx, name),
		onMenuMove: ctx.setMenuAt,
		onMenuFill: ctx.setDraft,
		onQuestionKey: (name) => handleQuestionKey(ctx, name),
		onAskKey: (name) => handleAskKey(ctx, name),
		onEscapeIdle: () => {
			if (dismissQueuedSteer(ctx)) return;
			if (ui.todos !== undefined) ctx.client.dismissTodo(ctx.chat.id);
			else if (ctx.notice !== undefined) ctx.setNotice(undefined);
		},
	};
}

function useAppState(
	first: ChatRecord,
	initialModel: string,
	openResume?: string,
) {
	const [chat, setChat] = useState<ChatRecord>(first);
	const [sessionState, setSessionState] =
		useState<ChatSessionState<WireMessage>>(EMPTY_STATE);
	const [draft, setDraft] = useState("");
	const [notice, setNotice] = useState<string | undefined>();
	const [model, setModel] = useState(initialModel);
	const [selection, setSelection] = useState<{ ask?: string; at: number }>({
		at: 0,
	});
	const [linked, setLinked] = useState<string | undefined>();
	const [menuAt, setMenuAt] = useState(0);
	const [pick, setPick] = useState<Pick | undefined>(() =>
		openResume === undefined
			? undefined
			: { kind: "chats", query: openResume, at: 0 },
	);
	const [prompts, setPrompts] = useState<readonly string[]>([]);
	const [viewFocus, setViewFocus] = useState(false);
	const [lisp, setLisp] = useState(true);
	const [metadata, setMetadata] = useState<Toggles | undefined>();
	const [expanded, setExpanded] = useState(false);
	const [todoCollapsed, setTodoCollapsed] = useState(false);
	const [symbols, setSymbols] = useState<SymbolTable>(NO_SYMBOLS);
	const [asked, setAsked] = useState<AskedState>({ at: 0, checked: new Set() });
	return {
		chat,
		setChat,
		sessionState,
		setSessionState,
		draft,
		setDraft,
		notice,
		setNotice,
		model,
		setModel,
		selection,
		setSelection,
		linked,
		setLinked,
		menuAt,
		setMenuAt,
		pick,
		setPick,
		prompts,
		setPrompts,
		viewFocus,
		setViewFocus,
		lisp,
		setLisp,
		metadata,
		setMetadata,
		expanded,
		setExpanded,
		todoCollapsed,
		setTodoCollapsed,
		symbols,
		setSymbols,
		asked,
		setAsked,
	};
}

export function App({
	session,
	first,
	model: initialModel,
	quit,
	initialPrompt,
	openResume,
}: AppProps) {
	const renderer = useRenderer();
	const palette = usePalette();
	const client = useMemo(() => createCliChatClient(session), [session]);
	const state = useAppState(first, initialModel, openResume);
	const chatId = state.chat.id;

	const report = useCallback(
		(error: unknown) => state.setNotice(errorMessage(error)),
		[state.setNotice],
	);

	const ui = deriveInteraction({
		sessionState: state.sessionState,
		viewFocus: state.viewFocus,
		asked: state.asked,
		selection: state.selection,
		draft: state.draft,
		menuAt: state.menuAt,
		pick: state.pick,
	});

	useSessionEffects({
		session,
		client,
		chatId,
		settled: ui.settled,
		lisp: state.lisp,
		report,
		setChat: state.setChat,
		setModel: state.setModel,
		setNotice: state.setNotice,
		setLisp: state.setLisp,
		setMetadata: state.setMetadata,
		setSessionState: state.setSessionState,
		setSymbols: state.setSymbols,
		setPrompts: state.setPrompts,
		initialPrompt,
	});

	const { pickItems, setPickItems } = usePickerItems({
		session,
		chatId,
		chatTitle: state.chat.title,
		model: state.model,
		prompts: state.prompts,
		messages: ui.snapshot.messages,
		report,
		setPick: state.setPick,
		pick: state.pick,
	});

	const ctx: AppActionCtx = {
		renderer,
		session,
		client,
		chat: state.chat,
		sessionState: state.sessionState,
		messages: ui.snapshot.messages,
		viewing: ui.viewing,
		selectedAsk: ui.selected,
		questionState: ui.questionState,
		hasTodos: ui.todos !== undefined,
		lisp: state.lisp,
		pickItems,
		prompts: state.prompts,
		menu: ui.menu,
		menuSelected: ui.menuSelected,
		open: (next) => {
			state.setChat(next);
			state.setSessionState(EMPTY_STATE);
			state.setViewFocus(false);
		},
		openPick: (kind: PickKind, query = "") => {
			setPickItems([]);
			state.setPick({ kind, query, at: 0 });
		},
		setChat: state.setChat,
		setDraft: state.setDraft,
		setMenuAt: state.setMenuAt,
		setNotice: state.setNotice,
		setLinked: state.setLinked,
		setViewFocus: state.setViewFocus,
		setExpanded: state.setExpanded,
		setTodoCollapsed: state.setTodoCollapsed,
		setPick: state.setPick,
		setSelection: state.setSelection,
		setAsked: state.setAsked,
		report,
		quit,
		latestViewId: ui.latestView?.viewId,
		asking: ui.asking,
		questioning: ui.questioning,
		lastQueuedId: ui.surfaces.queued.at(-1)?.id,
		notice: state.notice,
		linked: state.linked,
		pick: state.pick,
	};

	const router = buildKeyRouter(ctx, ui, state.draft);
	useKeyboard((key) => routeKey(key, router));

	const status = statusLineOf({
		chat: state.chat,
		model: state.model,
		dismissed: state.sessionState.dismissed,
		failure: ui.surfaces.failure,
		notice: state.notice,
	});

	const updatePickQuery = (query: string) =>
		state.setPick((held) => (held === undefined ? held : { ...held, query }));

	const handleDraftInput = (value: string) => {
		state.setDraft(value);
		state.setMenuAt(0);
	};

	const placeholder = state.lisp
		? "ask the agent, (lisp) runs inline, / for commands"
		: "ask the agent, or / for commands";

	return (
		<box style={{ flexDirection: "column", flexGrow: 1 }}>
			<FeedScroll
				items={ui.items}
				settled={ui.settled}
				expanded={state.expanded}
				client={client}
				session={session}
				chatId={chatId}
				viewing={ui.viewing}
				lastId={ui.lastId}
				metadata={state.metadata}
				latestViewId={ui.latestView?.id}
				failure={ui.surfaces.failure}
			/>
			<BottomDock
				pickItems={pickItems}
				onPickQuery={updatePickQuery}
				onPickChosen={() => applyPickedItem(ctx)}
				todoCollapsed={state.todoCollapsed}
				selected={ui.selected}
				questionAt={ui.questionState.at}
				questionChecked={ui.questionState.checked}
				menu={ui.menu}
				menuSelected={ui.menuSelected}
				queued={ui.surfaces.queued}
				status={ui.surfaces.status}
				pick={state.pick}
				todos={ui.todos}
				asking={ui.asking}
				questioning={ui.questioning}
			/>
			<ChatInput
				value={state.draft}
				lisp={state.lisp}
				history={state.prompts}
				symbols={state.symbols}
				title={inputTitleOf({
					typing: ui.typing,
					typingAnswer: ui.typingAnswer,
					viewing: ui.viewing,
					question: ui.question,
				})}
				onInput={handleDraftInput}
				onSubmit={(value) => submitDraft(ctx, value)}
				focused={ui.typing}
				placeholder={placeholder}
			/>
			<box style={{ flexDirection: "column", flexShrink: 0 }}>
				<text fg={palette.dim}>{status}</text>
				<text fg={palette.faint}>{KEYS}</text>
			</box>
		</box>
	);
}

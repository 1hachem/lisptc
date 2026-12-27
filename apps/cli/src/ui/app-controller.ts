import type { CliRenderer } from "@opentui/core";
import type { WireMessage } from "@repo/ai";
import {
	answerOf,
	type ChatClient,
	type ChatSessionState,
} from "@repo/chat-client";
import type { Ask, AskChoice } from "@repo/journal-catalog/asks";
import type { Question } from "@repo/journal-catalog/intent";
import { type Invocation, parseCommand } from "@repo/shared/commands";
import { quietly } from "@repo/shared/lisp-quietly";
import type { ChatRecord } from "../stores/chats.ts";
import { COMMANDS, type TuiCommand } from "../view/commands.ts";
import type { Session } from "../view/session.ts";
import { transcriptText } from "../view/transcript.ts";
import { type Pick, type PickKind, SHOW_TARGETS } from "./app-helpers.tsx";
import type { PickerItem } from "./commands.tsx";
import { editOutside, openOutside } from "./outside.ts";

export interface AskedState {
	readonly question?: string;
	readonly at: number;
	readonly checked: ReadonlySet<number>;
}

export interface AppActionCtx {
	readonly renderer: CliRenderer;
	readonly session: Session;
	readonly client: ChatClient<WireMessage>;
	readonly chat: ChatRecord;
	readonly sessionState: ChatSessionState<WireMessage>;
	readonly messages: readonly WireMessage[];
	readonly viewing: boolean;
	readonly latestViewId?: string;
	readonly asking?: Ask;
	readonly selectedAsk: number;
	readonly questioning?: Question;
	readonly questionState: AskedState;
	readonly hasTodos: boolean;
	readonly lastQueuedId?: string;
	readonly notice?: string;
	readonly linked?: string;
	readonly lisp: boolean;
	readonly pick?: Pick;
	readonly pickItems: readonly PickerItem[];
	readonly prompts: readonly string[];
	readonly menu: readonly TuiCommand[];
	readonly menuSelected: number;
	readonly open: (next: ChatRecord) => void;
	readonly openPick: (kind: PickKind, query?: string) => void;
	readonly setChat: (chat: ChatRecord) => void;
	readonly setDraft: (draft: string) => void;
	readonly setMenuAt: (at: number) => void;
	readonly setNotice: (notice: string | undefined) => void;
	readonly setLinked: (linked: string | undefined) => void;
	readonly setViewFocus: (focus: boolean) => void;
	readonly setExpanded: (updater: (held: boolean) => boolean) => void;
	readonly setTodoCollapsed: (
		next: boolean | ((held: boolean) => boolean),
	) => void;
	readonly setPick: (pick: Pick | undefined) => void;
	readonly setSelection: (selection: {
		readonly ask?: string;
		readonly at: number;
	}) => void;
	readonly setAsked: (asked: AskedState) => void;
	readonly report: (error: unknown) => void;
	readonly quit: () => void;
}

export function focusLatestView(ctx: AppActionCtx): void {
	if (ctx.latestViewId !== undefined) {
		ctx.setViewFocus(true);
		return;
	}
	if (ctx.sessionState.dismissed.includes("view")) {
		ctx.client.restoreDismissed(ctx.chat.id, "view");
		ctx.setViewFocus(true);
		ctx.setNotice(undefined);
		return;
	}
	ctx.setNotice("no view in this chat to use");
}

export function dismissQueuedSteer(ctx: AppActionCtx): boolean {
	if (ctx.lastQueuedId === undefined) return false;
	ctx.client
		.dispatch(ctx.chat.id, { kind: "withdraw-steer", id: ctx.lastQueuedId })
		.catch(ctx.report);
	return true;
}

export function dismissLatestSurface(ctx: AppActionCtx): boolean {
	if (ctx.viewing && ctx.latestViewId !== undefined) {
		ctx.client.dismissView(ctx.chat.id, ctx.latestViewId);
		ctx.setViewFocus(false);
		ctx.setNotice("view dismissed · /show to bring it back");
		return true;
	}
	if (ctx.asking !== undefined) {
		ctx.client.dismissAsk(ctx.chat.id, ctx.asking.id);
		ctx.setNotice("ask hidden · /show to bring it back");
		return true;
	}
	if (ctx.questioning !== undefined) {
		ctx.client.dismissQuestion(ctx.chat.id, ctx.questioning.id);
		return true;
	}
	if (dismissQueuedSteer(ctx)) return true;
	if (ctx.hasTodos) {
		ctx.client.dismissTodo(ctx.chat.id);
		return true;
	}
	if (ctx.latestViewId !== undefined) {
		ctx.client.dismissView(ctx.chat.id, ctx.latestViewId);
		ctx.setNotice("view dismissed · /show to bring it back");
		return true;
	}
	if (ctx.notice !== undefined) {
		ctx.setNotice(undefined);
		return true;
	}
	return false;
}

function runDismissCommand(ctx: AppActionCtx, argument: string): void {
	const target = argument.trim().toLowerCase();
	if (target === "" || target === "current") {
		if (!dismissLatestSurface(ctx)) ctx.setNotice("nothing to dismiss");
		return;
	}
	if (target === "todo" || target === "todos") {
		if (!ctx.client.dismissTodo(ctx.chat.id))
			ctx.setNotice("no todo list to dismiss");
		return;
	}
	if (target === "view" || target === "ui") {
		if (ctx.latestViewId === undefined) ctx.setNotice("no view to dismiss");
		else {
			ctx.client.dismissView(ctx.chat.id, ctx.latestViewId);
			ctx.setViewFocus(false);
			ctx.setNotice("view dismissed · /show to bring it back");
		}
		return;
	}
	if (target === "all") {
		ctx.client.dismissAll(ctx.chat.id);
		ctx.setViewFocus(false);
		ctx.setNotice(undefined);
		return;
	}
	ctx.setNotice(`cannot dismiss "${argument}" · try todo, view, or all`);
}

function runShowCommand(ctx: AppActionCtx, argument: string): void {
	const target = argument.trim().toLowerCase();
	if (target === "" || target === "all") {
		if (!ctx.sessionState.hasDismissed) ctx.setNotice("nothing dismissed");
		else {
			ctx.client.restoreDismissed(ctx.chat.id);
			ctx.setNotice(undefined);
		}
		return;
	}
	const mapped = SHOW_TARGETS[target];
	if (mapped === undefined) {
		ctx.setNotice(
			`cannot show "${argument}" · try todo, view, ask, question, or all`,
		);
		return;
	}
	ctx.client.restoreDismissed(ctx.chat.id, mapped);
	if (mapped === "todo") ctx.setTodoCollapsed(false);
	ctx.setNotice(undefined);
}

const COMMAND_HANDLERS: Record<
	TuiCommand["name"],
	(ctx: AppActionCtx, arg: string) => void
> = {
	"/resume": (ctx, arg) => ctx.openPick("chats", arg),
	"/new": (ctx) => {
		ctx.session.newChat().then(ctx.open, ctx.report);
	},
	"/model": (ctx) => ctx.openPick("model"),
	"/copy": (ctx) => {
		const text = transcriptText(ctx.messages);
		if (text === "") ctx.setNotice("nothing to copy");
		else if (ctx.renderer.copyToClipboardOSC52(text))
			ctx.setNotice("conversation copied");
		else ctx.setNotice("this terminal does not take the clipboard");
	},
	"/prompt": (ctx, arg) => ctx.openPick("prompt", arg),
	"/revert": (ctx) => {
		if (ctx.messages.length === 0) ctx.setNotice("nothing to revert yet");
		else ctx.openPick("fork");
	},
	"/rename": (ctx, arg) => {
		if (arg === "") ctx.setNotice("name it: /rename <title>");
		else ctx.session.rename(ctx.chat.id, arg).then(ctx.setChat, ctx.report);
	},
	"/archive": (ctx) => {
		ctx.session
			.archive(ctx.chat.id, ctx.chat.archived !== true)
			.then((next) => {
				ctx.setChat(next);
				ctx.setNotice(
					next.archived === true ? "chat archived" : "chat brought back",
				);
			}, ctx.report);
	},
	"/delete": (ctx) => ctx.openPick("delete"),
	"/preferences": (ctx) => {
		editOutside(ctx.renderer, ctx.session.editable().preferences).catch(
			ctx.report,
		);
	},
	"/settings": (ctx) => {
		editOutside(ctx.renderer, ctx.session.editable().settings).catch(
			ctx.report,
		);
	},
	"/view": focusLatestView,
	"/reasoning": (ctx) => ctx.setExpanded((held) => !held),
	"/todo": (ctx) => {
		if (!ctx.hasTodos) {
			ctx.client.restoreDismissed(ctx.chat.id, "todo");
			ctx.setTodoCollapsed(false);
		} else {
			ctx.setTodoCollapsed((held) => !held);
		}
	},
	"/dismiss": runDismissCommand,
	"/show": runShowCommand,
	"/log": (ctx) => ctx.renderer.console.toggle(),
	"/quit": (ctx) => ctx.quit(),
};

export function submitDraft(
	ctx: AppActionCtx,
	text: string,
	quiet = false,
): void {
	if (text.trim() === "") return;
	ctx.setDraft("");
	ctx.setMenuAt(0);
	ctx.setNotice(undefined);
	if (text.startsWith("/")) {
		const highlighted = ctx.menu[ctx.menuSelected];
		const invocation: Invocation<TuiCommand> | undefined =
			highlighted === undefined
				? parseCommand(COMMANDS, text)
				: { command: highlighted, argument: "" };
		if (invocation === undefined)
			ctx.setNotice(`unknown command ${text.trim().split(/\s/)[0]}`);
		else COMMAND_HANDLERS[invocation.command.name](ctx, invocation.argument);
		return;
	}
	ctx.client
		.dispatch(ctx.chat.id, {
			kind: "send",
			text: quiet && ctx.lisp ? quietly(text) : text,
		})
		.catch((error: unknown) => {
			ctx.report(error);
			ctx.setDraft(text);
		});
}

export function applyPickedItem(ctx: AppActionCtx): void {
	if (ctx.pick === undefined) return;
	const item = ctx.pickItems[ctx.pick.at];
	ctx.setPick(undefined);
	if (item === undefined) return;
	if (ctx.pick.kind === "chats" || ctx.pick.kind === "archived") {
		if (item.id !== ctx.chat.id)
			ctx.session.chats().then((chats) => {
				const next = chats.find((one) => one.id === item.id);
				if (next !== undefined) ctx.open(next);
			}, ctx.report);
		return;
	}
	if (ctx.pick.kind === "model") {
		ctx.session.chooseModel(item.id).catch(ctx.report);
		return;
	}
	if (ctx.pick.kind === "prompt") {
		ctx.setDraft(ctx.prompts[Number(item.id.slice("prompt".length))] ?? "");
		return;
	}
	if (ctx.pick.kind === "fork") {
		ctx.session.fork(ctx.chat.id, item.id).then((forked) => {
			ctx.open(forked);
			ctx.setNotice("forked the chat");
		}, ctx.report);
		return;
	}
	if (item.id !== "delete") return;
	ctx.session
		.remove(ctx.chat.id)
		.then(() => ctx.session.latestOrNew())
		.then((next) => {
			ctx.open(next);
			ctx.setNotice("chat deleted");
		}, ctx.report);
}

function chooseAsk(ctx: AppActionCtx, at: number): void {
	if (ctx.asking === undefined) return;
	const choice: AskChoice | undefined = ctx.asking.choices[at];
	if (choice === undefined) return;
	const key = `${ctx.asking.id}:${choice.label}`;
	if (choice.opens !== undefined && ctx.linked !== key) {
		openOutside(choice.opens);
		ctx.setLinked(key);
		ctx.setNotice("finish in the browser, then press enter again");
		return;
	}
	ctx.setLinked(undefined);
	ctx.client
		.dispatch(ctx.chat.id, {
			kind: "answer-ask",
			askId: ctx.asking.id,
			choice,
		})
		.then((result) => {
			if (result?.error === true) ctx.setNotice(result.output);
		}, ctx.report);
}

export function handleAskKey(ctx: AppActionCtx, name: string): void {
	if (ctx.asking === undefined || ctx.asking.choices.length === 0) return;
	const count = ctx.asking.choices.length;
	if (name === "up")
		ctx.setSelection({
			ask: ctx.asking.id,
			at: (ctx.selectedAsk - 1 + count) % count,
		});
	else if (name === "down")
		ctx.setSelection({
			ask: ctx.asking.id,
			at: (ctx.selectedAsk + 1) % count,
		});
	else if (name === "return" || name === "linefeed")
		chooseAsk(ctx, ctx.selectedAsk);
	else if (/^[1-9]$/.test(name)) chooseAsk(ctx, Number(name) - 1);
	else if (name === "escape") {
		ctx.client.dismissAsk(ctx.chat.id, ctx.asking.id);
		ctx.setNotice("ask hidden · /show to bring it back");
	}
}

export function handleQuestionKey(ctx: AppActionCtx, name: string): void {
	if (ctx.questioning === undefined) return;
	const q = ctx.questioning;
	const count = q.choices.length;
	const at = ctx.questionState.at;
	const keep = { ...ctx.questionState, question: q.id };
	const sendChoice = (picked: number) => {
		const ticked = q.multi
			? [...ctx.questionState.checked].sort((a, b) => a - b)
			: [];
		const answer = answerOf(q, ticked.length > 0 ? ticked : [picked]);
		if (answer !== "")
			ctx.client
				.dispatch(ctx.chat.id, {
					kind: "reply-question",
					questionId: q.id,
					answer,
				})
				.catch(ctx.report);
	};
	if (name === "up") ctx.setAsked({ ...keep, at: (at - 1 + count) % count });
	else if (name === "down") ctx.setAsked({ ...keep, at: (at + 1) % count });
	else if (name === "space" && q.multi) {
		const checked = new Set(ctx.questionState.checked);
		if (checked.has(at)) checked.delete(at);
		else checked.add(at);
		ctx.setAsked({ ...keep, checked });
	} else if (name === "return" || name === "linefeed") sendChoice(at);
	else if (name === "escape") ctx.client.dismissQuestion(ctx.chat.id, q.id);
	else if (/^[1-9]$/.test(name) && !q.multi) sendChoice(Number(name) - 1);
}

export function handlePickKey(ctx: AppActionCtx, name: string): void {
	if (ctx.pick === undefined) return;
	const count = ctx.pickItems.length;
	if (name === "escape") ctx.setPick(undefined);
	else if (name === "up" && count > 0)
		ctx.setPick({ ...ctx.pick, at: (ctx.pick.at - 1 + count) % count });
	else if (name === "down" && count > 0)
		ctx.setPick({ ...ctx.pick, at: (ctx.pick.at + 1) % count });
	else if (
		name === "tab" &&
		(ctx.pick.kind === "chats" || ctx.pick.kind === "archived")
	)
		ctx.openPick(
			ctx.pick.kind === "chats" ? "archived" : "chats",
			ctx.pick.query,
		);
}

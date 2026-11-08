import { useKeyboard, useRenderer } from "@opentui/react";
import {
	commandsTyped,
	type Invocation,
	parseCommand,
} from "@repo/shared/commands";
import { quietly } from "@repo/shared/lisp-quietly";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { ChatRecord } from "../stores/chats.ts";
import {
	type ChatSnapshot,
	currentIntent,
	feedItems,
	openAsks,
	openQuestion,
} from "../view/chat-feed.ts";
import { COMMANDS, type TuiCommand } from "../view/commands.ts";
import type { Session } from "../view/session.ts";
import { AskPanel } from "./ask.tsx";
import { ChatInput } from "./chat-input.tsx";
import { ChatPicker, CommandMenu } from "./commands.tsx";
import { Message } from "./message.tsx";
import { QuestionPanel } from "./question.tsx";
import { TodoPanel } from "./todo.tsx";
import { ViewCard } from "./view.tsx";

const EMPTY: ChatSnapshot = { messages: [], state: "idle" };

const KEYS =
	"enter send · ctrl+enter run quietly · / commands · ctrl+o use the view · ctrl+c stop/quit";

export interface AppProps {
	readonly session: Session;
	readonly first: ChatRecord;
	readonly model: string;
	readonly quit: () => void;
}

export function App({ session, first, model: initialModel, quit }: AppProps) {
	const renderer = useRenderer();
	const [chat, setChat] = useState<ChatRecord>(first);
	const chatId = chat.id;
	const [snapshot, setSnapshot] = useState<ChatSnapshot>(EMPTY);
	const [draft, setDraft] = useState("");
	const [notice, setNotice] = useState<string | undefined>();
	const [model, setModel] = useState(initialModel);
	const [answered, setAnswered] = useState<ReadonlySet<string>>(new Set());
	const [selection, setSelection] = useState<{ ask?: string; at: number }>({
		at: 0,
	});
	const [menuAt, setMenuAt] = useState(0);
	const [picker, setPicker] = useState<string | undefined>();
	const [found, setFound] = useState<ChatRecord[]>([]);
	const [pickAt, setPickAt] = useState(0);
	const [viewFocus, setViewFocus] = useState(false);
	const [lisp, setLisp] = useState(true);
	const [asked, setAsked] = useState<{
		question?: string;
		at: number;
		checked: ReadonlySet<number>;
		typing?: boolean;
	}>({ at: 0, checked: new Set() });

	const refresh = useCallback(async () => {
		const held = (await session.chats()).find((one) => one.id === chatId);
		if (held !== undefined) setChat(held);
	}, [session, chatId]);

	useEffect(() => {
		void refresh();
	}, [refresh]);

	useEffect(
		() =>
			session.watchModel(
				(next) => {
					setModel(next);
					setNotice(undefined);
				},
				(error) =>
					setNotice(error instanceof Error ? error.message : String(error)),
			),
		[session],
	);

	useEffect(
		() =>
			session.watchLispInput(setLisp, (error) =>
				setNotice(error instanceof Error ? error.message : String(error)),
			),
		[session],
	);

	useEffect(() => {
		setSnapshot(EMPTY);
		return session.watch(chatId, setSnapshot);
	}, [session, chatId]);

	useEffect(() => {
		if (snapshot.state !== "running") void refresh();
	}, [snapshot.state, refresh]);

	useEffect(() => {
		if (picker === undefined) return;
		let current = true;
		session.searchChats(picker).then(
			(chats) => {
				if (!current) return;
				setFound(chats);
				setPickAt(0);
			},
			setNotice.bind(null, "could not search the chats"),
		);
		return () => {
			current = false;
		};
	}, [session, picker]);

	const asks = useMemo(
		() => openAsks(snapshot.messages).filter((ask) => !answered.has(ask.id)),
		[snapshot.messages, answered],
	);
	const intent = useMemo(
		() => currentIntent(snapshot.messages),
		[snapshot.messages],
	);
	const items = useMemo(
		() => feedItems(snapshot.messages),
		[snapshot.messages],
	);
	const latestView = [...items].reverse().find((item) => item.kind === "view");
	const viewing = viewFocus && latestView !== undefined && picker === undefined;
	const question = useMemo(
		() => openQuestion(snapshot.messages),
		[snapshot.messages],
	);
	const asking = asks[0];
	const questionState =
		question !== undefined && asked.question === question.id
			? asked
			: { at: 0, checked: new Set<number>() };
	const questioning =
		question !== undefined &&
		snapshot.state !== "running" &&
		asking === undefined &&
		picker === undefined &&
		!viewing &&
		questionState.typing !== true
			? question
			: undefined;
	const commands = useMemo(() => commandsTyped(COMMANDS, draft), [draft]);
	const typing =
		picker === undefined &&
		asking === undefined &&
		questioning === undefined &&
		!viewing;
	const menu = typing ? commands : [];
	const menuSelected = Math.min(menuAt, Math.max(0, menu.length - 1));

	const selected =
		asking !== undefined && selection.ask === asking.id ? selection.at : 0;
	const move = (step: number) => {
		if (asking === undefined || asking.choices.length === 0) return;
		const count = asking.choices.length;
		setSelection({ ask: asking.id, at: (selected + step + count) % count });
	};

	function report(error: unknown) {
		setNotice(error instanceof Error ? error.message : String(error));
	}

	const open = (next: ChatRecord) => {
		setChat(next);
		setSnapshot(EMPTY);
		setViewFocus(false);
	};

	const focusView = () => {
		if (latestView === undefined) setNotice("no view in this chat to use");
		else setViewFocus(true);
	};

	const run = ({ command, argument }: Invocation<TuiCommand>) => {
		switch (command.name) {
			case "/resume":
				setPicker(argument);
				return;
			case "/new":
				session.newChat().then(open, report);
				return;
			case "/view":
				focusView();
				return;
			case "/log":
				renderer.console.toggle();
				return;
			case "/quit":
				quit();
				return;
		}
	};

	const submit = (text: string, quiet = false) => {
		if (text.trim() === "") return;
		setDraft("");
		setMenuAt(0);
		setNotice(undefined);
		if (text.startsWith("/")) {
			const highlighted = menu[menuSelected];
			const invocation =
				highlighted === undefined
					? parseCommand(COMMANDS, text)
					: { command: highlighted, argument: "" };
			if (invocation === undefined)
				setNotice(`unknown command ${text.trim().split(/\s/)[0]}`);
			else run(invocation);
			return;
		}
		session.send(chatId, quiet && lisp ? quietly(text) : text).catch(report);
	};

	const pick = () => {
		const next = found[pickAt];
		setPicker(undefined);
		if (next !== undefined && next.id !== chatId) open(next);
	};

	const choose = (at: number) => {
		if (asking === undefined) return;
		const choice = asking.choices[at];
		if (choice === undefined) return;
		const id = asking.id;
		const forget = () =>
			setAnswered((held) => {
				const next = new Set(held);
				next.delete(id);
				return next;
			});
		setAnswered((held) => new Set(held).add(id));
		session.answer(chatId, choice).then(
			(result) => {
				if (!result.error) return;
				forget();
				setNotice(result.output);
			},
			(error: unknown) => {
				forget();
				report(error);
			},
		);
	};

	const reply = (text: string) => {
		setAsked({ ...questionState, question: question?.id, typing: true });
		session.send(chatId, text).catch(report);
	};

	const answerQuestion = (picked: number) => {
		if (questioning === undefined) return;
		const ticked = questioning.multi
			? [...questionState.checked].sort((a, b) => a - b)
			: [];
		const chosen = (ticked.length > 0 ? ticked : [picked])
			.map((at) => questioning.choices[at])
			.filter((choice): choice is string => choice !== undefined);
		if (chosen.length > 0) reply(chosen.join(", "));
	};

	const questionKeys = (name: string) => {
		if (questioning === undefined) return;
		const count = questioning.choices.length;
		const at = questionState.at;
		const keep = { ...questionState, question: questioning.id };
		if (name === "up") setAsked({ ...keep, at: (at - 1 + count) % count });
		else if (name === "down") setAsked({ ...keep, at: (at + 1) % count });
		else if (name === "space" && questioning.multi) {
			const checked = new Set(questionState.checked);
			if (checked.has(at)) checked.delete(at);
			else checked.add(at);
			setAsked({ ...keep, checked });
		} else if (name === "return" || name === "linefeed") answerQuestion(at);
		else if (name === "escape") setAsked({ ...keep, typing: true });
		else if (/^[1-9]$/.test(name) && !questioning.multi)
			answerQuestion(Number(name) - 1);
	};

	useKeyboard((key) => {
		if (key.ctrl && key.name === "c") {
			if (snapshot.state === "running") session.stop(chatId).catch(report);
			else quit();
			return;
		}
		if (key.ctrl && key.name === "o") {
			if (viewing) setViewFocus(false);
			else focusView();
			return;
		}
		if (viewing) {
			if (key.name === "escape") setViewFocus(false);
			return;
		}
		if (
			typing &&
			((key.ctrl && key.name === "return") || key.name === "linefeed")
		) {
			key.preventDefault();
			submit(draft, true);
			return;
		}
		if (picker !== undefined) {
			const count = found.length;
			if (key.name === "escape") setPicker(undefined);
			else if (key.name === "up" && count > 0)
				setPickAt((at) => (at - 1 + count) % count);
			else if (key.name === "down" && count > 0)
				setPickAt((at) => (at + 1) % count);
			return;
		}
		if (menu.length > 0) {
			const count = menu.length;
			if (key.name === "up") setMenuAt((menuSelected - 1 + count) % count);
			else if (key.name === "down") setMenuAt((menuSelected + 1) % count);
			else if (key.name === "tab") {
				const completed = menu[menuSelected];
				if (completed !== undefined) setDraft(`${completed.name} `);
			} else if (key.name === "escape") setDraft("");
			return;
		}
		if (questioning !== undefined) {
			questionKeys(key.name);
			return;
		}
		if (asking === undefined) return;
		if (key.name === "up") move(-1);
		else if (key.name === "down") move(1);
		else if (key.name === "return" || key.name === "linefeed") choose(selected);
		else if (/^[1-9]$/.test(key.name)) choose(Number(key.name) - 1);
	});

	const status = [
		chat.title,
		model,
		snapshot.state,
		intent?.doing,
		snapshot.failure ?? notice,
	]
		.filter((part): part is string => part !== undefined && part !== "")
		.join(" · ");

	return (
		<box style={{ flexDirection: "column", flexGrow: 1 }}>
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
						<Message key={item.message.id} message={item.message} />
					) : (
						<ViewCard
							key={item.id}
							session={session}
							chatId={chatId}
							viewId={item.viewId}
							active={viewing && item.id === latestView?.id}
						/>
					),
				)}
			</scrollbox>
			{picker === undefined ? null : (
				<ChatPicker
					query={picker}
					onQuery={setPicker}
					onPick={pick}
					chats={found}
					selected={pickAt}
					current={chatId}
					now={Date.now()}
				/>
			)}
			{intent === undefined || picker !== undefined ? null : (
				<TodoPanel intent={intent} />
			)}
			{asking === undefined || picker !== undefined ? null : (
				<AskPanel ask={asking} selected={selected} />
			)}
			{questioning === undefined ? null : (
				<QuestionPanel
					question={questioning}
					selected={questionState.at}
					checked={questionState.checked}
				/>
			)}
			{menu.length === 0 ? null : (
				<CommandMenu commands={menu} selected={menuSelected} />
			)}
			<box
				border
				borderStyle="rounded"
				title={
					typing
						? question !== undefined && questionState.typing === true
							? `answer: ${question.prompt}`
							: "message, (form) or /command"
						: viewing
							? "using the view, esc to leave"
							: "answer above"
				}
				style={{ height: 3, flexShrink: 0 }}
			>
				<ChatInput
					value={draft}
					lisp={lisp}
					onInput={(value) => {
						setDraft(value);
						setMenuAt(0);
					}}
					onSubmit={(value) => submit(value)}
					focused={typing}
					placeholder={
						lisp
							? "ask the agent, (lisp) runs inline, / for commands"
							: "ask the agent, or / for commands"
					}
				/>
			</box>
			<box style={{ flexDirection: "column", flexShrink: 0 }}>
				<text fg="#565f89">{status}</text>
				<text fg="#3b4261">{KEYS}</text>
			</box>
		</box>
	);
}

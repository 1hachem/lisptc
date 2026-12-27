import {
	applyStreamEvent,
	INITIAL_STREAM,
	readSse,
	type StreamState,
} from "@repo/chat-client";
import type { ChatMessage } from "@repo/components";
import { useEffect, useState } from "react";
import { reportIssue } from "./analytics.tsx";
import { apiHeaders } from "./api.ts";

const RETRY_MS = 1000;

async function follow(
	chatId: string,
	signal: AbortSignal,
	update: (
		apply: (watched: StreamState<ChatMessage>) => StreamState<ChatMessage>,
	) => void,
): Promise<void> {
	const response = await fetch(
		`/api/chat/watch?chatId=${encodeURIComponent(chatId)}`,
		{ headers: await apiHeaders(), signal },
	);
	if (!response.ok || response.body === null)
		throw new Error(`the chat could not be watched: ${response.status}`);
	const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
	let buffer = "";
	for (;;) {
		const { done, value } = await reader.read();
		if (done) return;
		const { events, rest } = readSse(buffer + value);
		buffer = rest;
		update((watched) => events.reduce(applyStreamEvent, watched));
	}
}

export function useWatch(chatId: string | null): StreamState<ChatMessage> {
	const [watched, setWatched] =
		useState<StreamState<ChatMessage>>(INITIAL_STREAM);
	useEffect(() => {
		setWatched(INITIAL_STREAM);
		if (chatId === null) return;
		const watching = new AbortController();
		const update = (
			apply: (watched: StreamState<ChatMessage>) => StreamState<ChatMessage>,
		) => {
			if (!watching.signal.aborted) setWatched(apply);
		};
		void (async () => {
			while (!watching.signal.aborted) {
				try {
					await follow(chatId, watching.signal, update);
				} catch (error) {
					if (watching.signal.aborted) return;
					reportIssue(error, {
						$exception_source: "chat watch",
						thread_id: chatId,
					});
				}
				await new Promise((done) => setTimeout(done, RETRY_MS));
			}
		})();
		return () => watching.abort();
	}, [chatId]);
	return watched;
}

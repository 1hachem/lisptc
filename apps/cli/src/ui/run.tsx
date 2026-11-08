import { createCliRenderer } from "@opentui/core";
import { createRoot } from "@opentui/react";
import type { ChatRecord } from "../stores/chats.ts";
import type { Session } from "../view/session.ts";
import { App } from "./app.tsx";

export async function runTui(
	session: Session,
	first: ChatRecord,
	model: string,
): Promise<void> {
	const renderer = await createCliRenderer({ exitOnCtrlC: false });
	const quit = () => {
		renderer.destroy();
		process.exit(0);
	};
	createRoot(renderer).render(
		<App session={session} first={first} model={model} quit={quit} />,
	);
}

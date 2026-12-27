import { createCliRenderer } from "@opentui/core";
import { createRoot } from "@opentui/react";
import type { ChatRecord } from "../stores/chats.ts";
import type { Session } from "../view/session.ts";
import { App } from "./app.tsx";
import { ColorsProvider } from "./palette.tsx";

export interface TuiOptions {
	readonly initialPrompt?: string;
	readonly openResume?: string;
}

export async function runTui(
	session: Session,
	first: ChatRecord,
	model: string,
	options: TuiOptions = {},
): Promise<void> {
	const renderer = await createCliRenderer({ exitOnCtrlC: false });
	const quit = () => {
		renderer.destroy();
		process.exit(0);
	};
	createRoot(renderer).render(
		<ColorsProvider>
			<App
				session={session}
				first={first}
				model={model}
				quit={quit}
				{...(options.initialPrompt === undefined
					? {}
					: { initialPrompt: options.initialPrompt })}
				{...(options.openResume === undefined
					? {}
					: { openResume: options.openResume })}
			/>
		</ColorsProvider>,
	);
}

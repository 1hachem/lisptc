export interface Command {
	readonly name: string;
	readonly desc: string;
	readonly hint?: string;
	readonly desktopOnly?: boolean;
	readonly takesArgument?: boolean;
	readonly aliases?: readonly string[];
}

export interface Invocation<C extends Command = Command> {
	readonly command: C;
	readonly argument: string;
}

function namesOf(command: Command): readonly string[] {
	return [command.name, ...(command.aliases ?? [])];
}

export function matchesCommand(command: Command, typed: string): boolean {
	const query = typed.toLowerCase();
	return namesOf(command).some((name) => name.slice(1).startsWith(query));
}

export function canonicalCommand(
	commands: readonly Command[],
	typed: string,
): string {
	const name = typed.toLowerCase();
	return (
		commands.find((command) => namesOf(command).includes(name))?.name ?? name
	);
}

export function commandsTyped<C extends Command>(
	commands: readonly C[],
	draft: string,
): C[] {
	if (!draft.startsWith("/") || /\s/.test(draft)) return [];
	return commands.filter((command) => matchesCommand(command, draft.slice(1)));
}

export function parseCommand<C extends Command>(
	commands: readonly C[],
	text: string,
): Invocation<C> | undefined {
	const parts = /^(\/\S*)\s*([\s\S]*)$/.exec(text.trim());
	if (parts === null) return undefined;
	const typed = parts[1].toLowerCase();
	const prefixed = commands.filter((command) =>
		matchesCommand(command, typed.slice(1)),
	);
	const command =
		commands.find((held) => namesOf(held).includes(typed)) ??
		(prefixed.length === 1 ? prefixed[0] : undefined);
	return command === undefined
		? undefined
		: { command, argument: parts[2].trim() };
}

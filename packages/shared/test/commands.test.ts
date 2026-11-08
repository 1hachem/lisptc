import { describe, expect, it } from "vitest";
import {
	canonicalCommand,
	commandsTyped,
	matchesCommand,
	parseCommand,
} from "../src/commands.ts";

const COMMANDS = [
	{ name: "/resume", desc: "open an earlier chat", aliases: ["/chats"] },
	{ name: "/new", desc: "start a new chat", aliases: ["/clear"] },
	{ name: "/notes", desc: "open the notes" },
];

describe("commands", () => {
	it("matches a prefix of the name or of an alias, in any case", () => {
		expect(matchesCommand(COMMANDS[1], "CL")).toBe(true);
		expect(matchesCommand(COMMANDS[1], "ne")).toBe(true);
		expect(matchesCommand(COMMANDS[1], "re")).toBe(false);
	});

	it("names the command an alias stands for", () => {
		expect(canonicalCommand(COMMANDS, "/Clear")).toBe("/new");
		expect(canonicalCommand(COMMANDS, "/bogus")).toBe("/bogus");
	});

	it("offers commands only while the command word is typed", () => {
		expect(commandsTyped(COMMANDS, "/n").map((c) => c.name)).toEqual([
			"/new",
			"/notes",
		]);
		expect(commandsTyped(COMMANDS, "/new now")).toEqual([]);
		expect(commandsTyped(COMMANDS, "new")).toEqual([]);
	});

	it("runs an exact name or alias, or a prefix only one command has", () => {
		expect(parseCommand(COMMANDS, "/chats deploy")?.command.name).toBe(
			"/resume",
		);
		expect(parseCommand(COMMANDS, "/res")?.argument).toBe("");
		expect(parseCommand(COMMANDS, "/n")).toBeUndefined();
		expect(parseCommand(COMMANDS, "/bogus")).toBeUndefined();
	});
});

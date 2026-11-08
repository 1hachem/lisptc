import { commandsTyped, parseCommand } from "@repo/shared/commands";
import { describe, expect, it } from "vitest";
import { COMMANDS, matchesQuery, since } from "../src/view/commands.ts";

const offered = (draft: string) =>
	commandsTyped(COMMANDS, draft).map((command) => command.name);

describe("slash commands", () => {
	it("offers a command for what was typed of its alias", () => {
		expect(offered("/cle")).toEqual(["/new"]);
		expect(offered("/exi")).toEqual(["/quit"]);
	});

	it("runs a command typed by its alias, with its argument", () => {
		expect(parseCommand(COMMANDS, "/chats deploy notes")).toEqual({
			command: expect.objectContaining({ name: "/resume" }),
			argument: "deploy notes",
		});
	});

	it("lists an alias only under its command", () => {
		expect(COMMANDS.map((command) => command.name)).not.toContain("/clear");
	});
});

describe("searching chats", () => {
	it("matches when every word appears somewhere", () => {
		expect(
			matchesQuery("Deploy cluster", ["fix the deploy", "on the cluster"]),
		).toBe(true);
		expect(matchesQuery("deploy cluster", ["fix the deploy"])).toBe(false);
	});

	it("says how long ago a chat was active", () => {
		expect(since(0, 30_000)).toBe("just now");
		expect(since(0, 3 * 3_600_000)).toBe("3h ago");
	});
});

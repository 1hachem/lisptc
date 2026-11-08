import { describe, expect, it, vi } from "vitest";

vi.mock("../src/lib/appearance.tsx", () => ({}));
vi.mock("../src/lib/chat.tsx", () => ({}));
vi.mock("../src/lib/chats.ts", () => ({}));
vi.mock("../src/lib/fork-picker.tsx", () => ({}));
vi.mock("../src/lib/model-picker.tsx", () => ({}));
vi.mock("../src/lib/transcript.ts", () => ({}));
vi.mock("../src/lib/ui.tsx", () => ({}));

const { commands } = await import("../src/lib/commands.ts");
const { canonicalCommand, matchesCommand } = await import(
	"@repo/shared/commands"
);

const typing = (query: string) =>
	commands.filter((c) => matchesCommand(c, query)).map((c) => c.name);

describe("the command list", () => {
	it("offers /new for what was typed of /clear", () => {
		expect(typing("clear")).toEqual(["/new"]);
		expect(typing("cl")).toEqual(["/new"]);
	});

	it("offers /new for its own name", () => {
		expect(typing("ne")).toEqual(["/new"]);
	});

	it("lists /clear only as an alias", () => {
		expect(commands.map((c) => c.name)).not.toContain("/clear");
	});

	it("offers /right for /panel, and /sidebar for /left", () => {
		expect(typing("panel")).toEqual(["/right"]);
		expect(typing("right")).toEqual(["/right"]);
		expect(typing("left")).toEqual(["/sidebar"]);
		expect(commands.map((c) => c.name)).not.toContain("/panel");
	});
});

describe("canonicalCommand", () => {
	it("runs an alias as the command it stands for", () => {
		expect(canonicalCommand(commands, "/panel")).toBe("/right");
		expect(canonicalCommand(commands, "/RIGHT")).toBe("/right");
		expect(canonicalCommand(commands, "/left")).toBe("/sidebar");
		expect(canonicalCommand(commands, "/clear")).toBe("/new");
	});

	it("leaves a command's own name and an unknown one alone", () => {
		expect(canonicalCommand(commands, "/sidebar")).toBe("/sidebar");
		expect(canonicalCommand(commands, "/bogus")).toBe("/bogus");
	});
});

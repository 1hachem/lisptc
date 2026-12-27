import type { ViewNode } from "@repo/ui-catalog";
import { describe, expect, it } from "vitest";
import {
	type Control,
	controlsOf,
	cycled,
	initialFields,
	submitted,
} from "../src/view/controls.ts";

const node = (
	tag: string,
	props: ViewNode["props"],
	children: ViewNode[] = [],
): ViewNode => ({ tag, props, children });

const view = node("stack", {}, [
	node("input", { name: "outside", value: "x" }),
	node("form", { action: "a2" }, [
		node("input", { name: "title", value: "draft" }),
		node("select", { name: "size", options: ["s", "m", "l"] }),
		node("checkbox", { name: "urgent", "on-change": "a3" }),
	]),
	node("button", { label: "go", action: "a1" }),
]);

describe("a view's controls", () => {
	it("lists every control in reading order, the form's submit after its fields", () => {
		expect(controlsOf(view).map((control) => control.kind)).toEqual([
			"input",
			"input",
			"select",
			"checkbox",
			"submit",
			"button",
		]);
	});

	it("starts each field at the value the view gave it", () => {
		expect(initialFields(view)).toEqual({
			outside: "x",
			title: "draft",
			size: "s",
			urgent: false,
		});
	});

	it("submits only the fields inside the form", () => {
		const submit = controlsOf(view).find(
			(control): control is Extract<Control, { kind: "submit" }> =>
				control.kind === "submit",
		);
		expect(submit?.action).toBe("a2");
		expect(
			submit === undefined
				? undefined
				: submitted(submit, { ...initialFields(view), title: "done" }),
		).toEqual({ title: "done", size: "s", urgent: false });
	});

	it("cycles a select through its options both ways", () => {
		const select = controlsOf(view).find(
			(control): control is Extract<Control, { kind: "select" }> =>
				control.kind === "select",
		);
		if (select === undefined) throw new Error("no select");
		expect(cycled(select, "l", 1)).toBe("s");
		expect(cycled(select, "s", -1)).toBe("l");
	});

	it("ignores a widget the catalog does not know", () => {
		expect(controlsOf(node("blink", { action: "a9" }))).toEqual([]);
	});
});

describe("links in a view", () => {
	it("makes a link and a stored file link usable in reading order", () => {
		expect(
			controlsOf(
				node("stack", {}, [
					node("link", { text: "docs", href: "https://example.com" }),
					node("file-link", {
						text: "notes",
						folder: "knowledge",
						name: "notes.md",
					}),
				]),
			),
		).toEqual([
			{ kind: "link", path: "0", href: "https://example.com" },
			{ kind: "file", path: "1", folder: "knowledge", name: "notes.md" },
		]);
	});
});

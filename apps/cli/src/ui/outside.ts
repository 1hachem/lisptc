import { spawn, spawnSync } from "node:child_process";
import type { CliRenderer } from "@opentui/core";
import { replEnv } from "@repo/env/repl";

const OPENER = process.platform === "darwin" ? "open" : "xdg-open";

export function openOutside(target: string): void {
	const child = spawn(OPENER, [target], { detached: true, stdio: "ignore" });
	child.on("error", () => undefined);
	child.unref();
}

export async function editOutside(
	renderer: CliRenderer,
	path: string,
): Promise<void> {
	const [command = "vi", ...flags] = (
		replEnv.VISUAL ??
		replEnv.EDITOR ??
		"vi"
	).split(/\s+/);
	await renderer.suspend();
	try {
		const ran = spawnSync(command, [...flags, path], { stdio: "inherit" });
		if (ran.error !== undefined) throw ran.error;
	} finally {
		await renderer.resume();
	}
}

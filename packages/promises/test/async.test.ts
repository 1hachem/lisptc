import type { Eval } from "@repo/interpreter/drive";
import { EvalException } from "@repo/interpreter/errors";
import { boot, Interp, runAsync, runSync } from "@repo/interpreter/lisp";
import { str } from "@repo/interpreter/print";
import { LispPromise } from "@repo/interpreter/promise";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { promisesExtension } from "../src/promises.ts";
import { promisesHost } from "../src/promises-host.ts";

function interpWithSlow(): Interp {
	const interp = new Interp({ extensions: [promisesExtension(promisesHost)] });
	boot(interp);
	interp.def(
		"slow",
		1,
		"(slow x)",
		"Return x after a turn of the event loop.",
		z.tuple([z.any()]),
		([x]) => new Promise((resolve) => setTimeout(() => resolve(x), 1)),
	);
	interp.defPromise(
		"boom-later",
		0,
		"(boom-later)",
		"Return a promise that rejects on the next turn of the loop.",
		z.tuple([]),
		() =>
			new Promise((_, reject) =>
				setTimeout(() => reject(new Error("nope")), 1),
			),
	);
	interp.def(
		"boom",
		0,
		"(boom)",
		"Reject after a turn of the event loop.",
		z.tuple([]),
		() => Promise.reject(new Error("no")),
	);
	return interp;
}

async function evAsync(
	code: string,
	interp = interpWithSlow(),
): Promise<string> {
	return str((await runAsync(interp, code)).value);
}

describe("a promise from a builtin suspends the evaluator", () => {
	it("resolves in an argument position", async () => {
		expect(await evAsync("(+ 1 (slow 2))")).toBe("3");
	});

	it("resolves inside a closure body", async () => {
		expect(
			await evAsync("(defun twice (x) (+ (slow x) (slow x))) (twice 21)"),
		).toBe("42");
	});

	it("resolves inside a loop that runs many times", async () => {
		expect(
			await evAsync("(let ((s 0)) (dotimes (i 5) (setq s (+ s (slow 2)))) s)"),
		).toBe("10");
	});

	it("keeps tail calls from growing the stack while suspending", async () => {
		expect(
			await evAsync(
				"(defun down (n) (if (= n 0) 'done (down (- (slow n) 1)))) (down 200)",
			),
		).toBe("done");
	});
});

describe("a rejected promise is an ordinary Lisp error", () => {
	it("is catchable with try", async () => {
		expect(await evAsync('(try (boom) (catch (e) "caught"))')).toBe('"caught"');
	});

	it("names the builtin that failed", async () => {
		await expect(evAsync("(boom)")).rejects.toThrow(/boom/);
	});
});

describe("a suspending built-in written with defGen", () => {
	it("may yield from its own body", async () => {
		const interp = interpWithSlow();
		interp.defGen(
			"twice-slow",
			1,
			"(twice-slow x)",
			"Evaluate (slow x) twice and add the results.",
			z.tuple([z.any()]),
			function* ([x]): Eval {
				const a = (yield Promise.resolve(x)) as number;
				const b = (yield Promise.resolve(x)) as number;
				return a + b;
			},
		);
		expect(await evAsync("(twice-slow 4)", interp)).toBe("8");
	});
});

describe("runSync refuses to suspend", () => {
	it("raises rather than half-running the program", () => {
		expect(() => runSync(interpWithSlow(), "(+ 1 (slow 2))")).toThrow(
			/cannot suspend/,
		);
	});

	it("still runs everything that does not suspend", () => {
		const interp = interpWithSlow();
		expect(str(runSync(interp, "(+ 1 2)"))).toBe("3");
	});

	it("reports as a catchable EvalException", () => {
		try {
			runSync(interpWithSlow(), "(slow 1)");
			expect.unreachable();
		} catch (ex) {
			expect(ex).toBeInstanceOf(EvalException);
		}
	});
});

describe("a promise is the host's own promise", () => {
	function later<T>(value: T, fail = false): Promise<T> {
		return new Promise((resolve, reject) =>
			setTimeout(() => (fail ? reject(new Error("nope")) : resolve(value)), 1),
		);
	}

	function starter(): { interp: Interp; runs: () => number } {
		const interp = interpWithSlow();
		let runs = 0;
		interp.def(
			"start",
			1,
			"(start x)",
			"Return a promise for x.",
			z.tuple([z.any()]),
			([x]) =>
				interp.async.start(() =>
					later(x).then((raw) => {
						runs += 1;
						return raw;
					}),
				),
		);
		interp.def(
			"start-failing",
			0,
			"(start-failing)",
			"Return a promise that rejects.",
			z.tuple([]),
			() => interp.async.start(() => later(null, true)),
		);
		return { interp, runs: () => runs };
	}

	it("hands the host the settled value once it awaits", async () => {
		const interp = interpWithSlow();
		const { value } = await runAsync(interp, "(list (slow 1))");
		expect(str(value)).toBe("(1)");
	});

	it("does not suspend when the promise is the value", () => {
		const { interp } = starter();
		expect(str(runSync(interp, "(start 7)"))).toBe("#<promise>");
	});

	it("applies its result once, however many times it is awaited", async () => {
		const { interp, runs } = starter();
		expect(
			await evAsync("(setq p (start 7)) (await p) (await p)", interp),
		).toBe("7");
		expect(runs()).toBe(1);
	});

	it("keeps its value with no cache of ours", async () => {
		const { interp } = starter();
		await evAsync("(setq p (start 7))", interp);
		expect(await evAsync("(promise-state p)", interp)).toBe(":pending");
		expect(await evAsync("(await p)", interp)).toBe("7");
		expect(await evAsync("(promise-state p)", interp)).toBe(":fulfilled");
		expect(await evAsync("(await p)", interp)).toBe("7");
	});

	it("settles with no await at all", async () => {
		const { interp } = starter();
		await evAsync("(setq p (start 7))", interp);
		await evAsync("(slow 1)", interp);
		expect(await evAsync("(promise-state p)", interp)).toBe(":fulfilled");
	});

	it("drops a settled promise from (promises)", async () => {
		const { interp } = starter();
		await evAsync("(setq p (start 7))", interp);
		expect(await evAsync("(length (promises))", interp)).toBe("1");
		await evAsync("(await p)", interp);
		expect(await evAsync("(length (promises))", interp)).toBe("0");
	});

	it("combines the way the host combines", async () => {
		const { interp } = starter();
		expect(
			await evAsync("(await (promise-all (list (start 1) (start 2))))", interp),
		).toBe("(1 2)");
		expect(
			await evAsync("(await (promise-race (list (start 1))))", interp),
		).toBe("1");
		expect(
			await evAsync(
				"(await (promise-any (list (start-failing) (start 9))))",
				interp,
			),
		).toBe("9");
		expect(
			await evAsync(
				"(await (promise-all-settled (list (start 1) (start-failing))))",
				interp,
			),
		).toContain(":rejected");
	});

	it("times out an await when the promise does not settle within its limit", async () => {
		const interp = interpWithSlow();
		interp.def(
			"hang",
			0,
			"(hang)",
			"Return a promise that never settles.",
			z.tuple([]),
			() => interp.async.start(() => new Promise(() => {})),
		);
		await expect(evAsync("(await (hang) 10)", interp)).rejects.toThrow(
			/await timed out: 10/,
		);
	});

	it("aborts a started promise on cancel, and refuses to cancel a derived one", async () => {
		const interp = interpWithSlow();
		let aborted = false;
		interp.def(
			"cancellable",
			0,
			"(cancellable)",
			"Return a promise backed by an abort signal.",
			z.tuple([]),
			() =>
				interp.async.start(
					(signal) =>
						new Promise((resolve) => {
							signal.addEventListener("abort", () => {
								aborted = true;
								resolve("stopped");
							});
						}),
				),
		);
		expect(await evAsync("(setq p (cancellable)) (cancel p)", interp)).toBe(
			"t",
		);
		expect(aborted).toBe(true);
		expect(await evAsync("(length (promises))", interp)).toBe("0");
		expect(
			await evAsync(
				"(setq derived (promise-all (list (cancellable)))) (cancel derived)",
				interp,
			),
		).toBe("nil");
	});
});

describe("a promise built-in stands on its own", () => {
	function bare(): Interp {
		const interp = new Interp();
		boot(interp);
		interp.def(
			"start-doomed",
			0,
			"(start-doomed)",
			"Return a promise nobody will await.",
			z.tuple([]),
			() =>
				interp.async.start(
					() =>
						new Promise((_, reject) =>
							setTimeout(() => reject(new Error("nope")), 1),
						),
				),
		);
		return interp;
	}

	it("starts work with no promise built-ins installed", () => {
		expect(runSync(bare(), "(start-doomed)")).toBeInstanceOf(LispPromise);
	});

	it("absorbs a rejection nobody awaited", async () => {
		const interp = interpWithSlow();
		runSync(interp, "(setq p (boom-later))");
		await new Promise((resolve) => setTimeout(resolve, 10));
		expect(str(runSync(interp, "(promise-state p)"))).toBe(":rejected");
	});

	it("is cancellable by the host that dropped the interp", () => {
		const interp = interpWithSlow();
		runSync(interp, "(boom-later)");
		expect(str(runSync(interp, "(length (promises))"))).toBe("1");
		interp.dispose();
		expect(str(runSync(interp, "(length (promises))"))).toBe("0");
	});
});

import { formSpans } from "./lisp-forms.ts";
import { looksLikeParenthesizedProse } from "./lisp-prose.ts";

export function quietly(text: string): string {
	let out = text;
	for (const [start, end] of formSpans(text).reverse()) {
		const form = text.slice(start, end);
		if (looksLikeParenthesizedProse(form)) continue;
		out = `${out.slice(0, start)}(quietly ${form})${out.slice(end)}`;
	}
	return out;
}

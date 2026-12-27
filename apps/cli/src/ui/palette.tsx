import {
	createMarkdownCodeBlockRenderer,
	fg,
	type MarkdownOptions,
	type RenderContext,
	StyledText,
	SyntaxStyle,
	TextRenderable,
} from "@opentui/core";
import { useRenderer } from "@opentui/react";
import {
	createContext,
	type ReactNode,
	useContext,
	useEffect,
	useMemo,
} from "react";
import { lispSourceTokens } from "../view/lisp-input.ts";
import {
	type Palette,
	syntaxColors,
	TERMINAL,
} from "../view/terminal-colors.ts";

const EMPHASIS: Record<string, { bold?: boolean; italic?: boolean }> = {
	"markup.strong": { bold: true },
	"markup.italic": { italic: true },
	"markup.heading": { bold: true },
	heading: { bold: true },
};

interface Look {
	readonly palette: Palette;
	readonly syntax: SyntaxStyle;
	readonly codeRenderer: MarkdownOptions["renderNode"];
}

function lispCodeRenderer(
	ctx: RenderContext,
	palette: Palette,
): MarkdownOptions["renderNode"] {
	const colors = syntaxColors(palette);
	const render = (token: { readonly text: string }) => {
		const chunks = lispSourceTokens(token.text).map((part) => {
			const color = part.kind === undefined ? undefined : colors[part.kind];
			return fg(color ?? palette.fg)(part.value);
		});
		return new TextRenderable(ctx, {
			content: new StyledText(chunks),
			fg: palette.fg,
		});
	};
	return createMarkdownCodeBlockRenderer({
		lisptc: render,
		ptc: render,
		lisp: render,
	});
}

const LookContext = createContext<Look | undefined>(undefined);

export function ColorsProvider({ children }: { readonly children: ReactNode }) {
	const renderer = useRenderer();
	const palette = TERMINAL;
	const syntax = useMemo(
		() =>
			SyntaxStyle.fromStyles(
				Object.fromEntries(
					Object.entries(syntaxColors(palette)).map(([name, fg]) => [
						name,
						{
							fg,
							...(EMPHASIS[name] ??
								(name.startsWith("markup.heading.") ? { bold: true } : {})),
						},
					]),
				),
				renderer.nativeScene,
			),
		[renderer],
	);
	useEffect(() => () => syntax.destroy(), [syntax]);
	const codeRenderer = useMemo(
		() => lispCodeRenderer(renderer, palette),
		[renderer],
	);
	const look = useMemo(
		() => ({ palette, syntax, codeRenderer }),
		[syntax, codeRenderer],
	);
	return <LookContext.Provider value={look}>{children}</LookContext.Provider>;
}

function useLook(): Look {
	const look = useContext(LookContext);
	if (look === undefined) throw new Error("no ColorsProvider above");
	return look;
}

export function usePalette(): Palette {
	return useLook().palette;
}

export function useSyntax(): SyntaxStyle {
	return useLook().syntax;
}

export function useCodeRenderer(): MarkdownOptions["renderNode"] {
	return useLook().codeRenderer;
}

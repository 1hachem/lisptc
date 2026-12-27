import { type ViewNode, widgetOf } from "@repo/ui-catalog";

export type FieldValue = string | boolean;

export type Fields = Readonly<Record<string, FieldValue>>;

export type Control =
	| {
			readonly kind: "button";
			readonly path: string;
			readonly action: string;
	  }
	| {
			readonly kind: "submit";
			readonly path: string;
			readonly action: string;
			readonly fields: readonly string[];
	  }
	| {
			readonly kind: "input";
			readonly path: string;
			readonly name: string;
			readonly form?: string;
	  }
	| {
			readonly kind: "select";
			readonly path: string;
			readonly name: string;
			readonly options: readonly string[];
			readonly action?: string;
	  }
	| {
			readonly kind: "link";
			readonly path: string;
			readonly href: string;
	  }
	| {
			readonly kind: "file";
			readonly path: string;
			readonly folder: "attachments" | "knowledge";
			readonly name: string;
	  }
	| {
			readonly kind: "checkbox";
			readonly path: string;
			readonly name: string;
			readonly action?: string;
	  };

const SUBMIT = "submit";

function childPath(path: string, at: number): string {
	return path === "" ? String(at) : `${path}.${at}`;
}

export function submitPath(formPath: string): string {
	return `${formPath}/${SUBMIT}`;
}

function walk(
	node: ViewNode,
	path: string,
	visit: (node: ViewNode, path: string) => void,
): void {
	visit(node, path);
	node.children.forEach((child, at) => {
		walk(child, childPath(path, at), visit);
	});
}

export function initialFields(node: ViewNode): Record<string, FieldValue> {
	const fields: Record<string, FieldValue> = {};
	walk(node, "", (held) => {
		const widget = widgetOf(held);
		if (widget?.tag === "input")
			fields[widget.props.name] = widget.props.value ?? "";
		else if (widget?.tag === "select")
			fields[widget.props.name] =
				widget.props.value ?? widget.props.options[0] ?? "";
		else if (widget?.tag === "checkbox")
			fields[widget.props.name] = widget.props.checked ?? false;
	});
	return fields;
}

function fieldNames(node: ViewNode): string[] {
	return Object.keys(initialFields(node));
}

export function controlsOf(node: ViewNode): Control[] {
	const controls: Control[] = [];
	const visit = (held: ViewNode, path: string, form?: string): void => {
		const widget = widgetOf(held);
		const children = () =>
			held.children.forEach((child, at) => {
				visit(child, childPath(path, at), form);
			});
		switch (widget?.tag) {
			case "button":
				controls.push({ kind: "button", path, action: widget.props.action });
				return;
			case "link":
				controls.push({ kind: "link", path, href: widget.props.href });
				return;
			case "file-link":
				controls.push({
					kind: "file",
					path,
					folder: widget.props.folder,
					name: widget.props.name,
				});
				return;
			case "input":
				controls.push({
					kind: "input",
					path,
					name: widget.props.name,
					...(form === undefined ? {} : { form }),
				});
				return;
			case "select":
				controls.push({
					kind: "select",
					path,
					name: widget.props.name,
					options: widget.props.options,
					...(widget.props["on-change"] === undefined
						? {}
						: { action: widget.props["on-change"] }),
				});
				return;
			case "checkbox":
				controls.push({
					kind: "checkbox",
					path,
					name: widget.props.name,
					...(widget.props["on-change"] === undefined
						? {}
						: { action: widget.props["on-change"] }),
				});
				return;
			case "form":
				held.children.forEach((child, at) => {
					visit(child, childPath(path, at), submitPath(path));
				});
				controls.push({
					kind: "submit",
					path: submitPath(path),
					action: widget.props.action,
					fields: fieldNames(held),
				});
				return;
			default:
				children();
		}
	};
	visit(node, "");
	return controls;
}

export function submitted(
	control: Extract<Control, { kind: "submit" }>,
	fields: Fields,
): Fields {
	return Object.fromEntries(
		control.fields.flatMap((name) => {
			const value = fields[name];
			return value === undefined ? [] : [[name, value]];
		}),
	);
}

export function cycled(
	control: Extract<Control, { kind: "select" }>,
	current: FieldValue | undefined,
	step: number,
): string {
	const count = control.options.length;
	if (count === 0) return "";
	const at = control.options.indexOf(String(current));
	return control.options[(Math.max(at, 0) + step + count) % count] ?? "";
}

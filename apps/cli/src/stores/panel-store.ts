import type { PanelOp, PanelStore, PanelTab } from "@repo/ui-extension";

export class MemoryPanel implements PanelStore {
	private held: PanelTab[] = [];

	apply(ops: readonly PanelOp[]): void {
		for (const op of ops) {
			if (op.op === "close") {
				this.held = this.held.filter((tab) => tab.id !== op.tab);
				continue;
			}
			const known = this.held.some((tab) => tab.id === op.tab);
			if (op.op === "focus" && !known) continue;
			const opened: PanelTab[] =
				op.op === "open" && !known
					? [
							...this.held,
							{
								id: op.tab,
								kind: op.content.kind,
								title:
									op.content.kind === "view"
										? op.content.title
										: op.content.name,
								shown: true,
								focused: false,
							},
						]
					: this.held;
			this.held = opened.map((tab) => ({ ...tab, focused: tab.id === op.tab }));
		}
	}

	tabs(): PanelTab[] {
		return this.held.map((tab) => ({ ...tab }));
	}
}

import type {
	Preferences,
	PreferencesStore,
} from "@repo/preferences-extension/ports";
import { readPreferences, writePreferences } from "../project/preferences.ts";

export class FilePreferencesStore implements PreferencesStore {
	constructor(private readonly path: string) {}

	read(): Promise<Preferences> {
		return readPreferences(this.path);
	}

	async write(change: Preferences): Promise<void> {
		await writePreferences(this.path, { ...(await this.read()), ...change });
	}
}

import { existsSync } from "node:fs";
import { join } from "node:path";
import { agentsExtension } from "@repo/agents-extension";
import { agentsHostFor } from "@repo/agents-extension/host";
import { LOOP_MEMORIES, memorySystem } from "@repo/ai";
import { Compactor, compactionExtension } from "@repo/compaction-extension";
import { compactionHost } from "@repo/compaction-extension/host";
import { diagnosticsExtension } from "@repo/diagnostics-extension";
import { diagnosticsHost } from "@repo/diagnostics-extension/host";
import { intentExtension } from "@repo/intent-extension";
import { intentHost } from "@repo/intent-extension/host";
import type { InterpExtension } from "@repo/interpreter/session";
import { introspectionExtension } from "@repo/introspection-extension";
import { introspectionHost } from "@repo/introspection-extension/host";
import { knowledgeExtension } from "@repo/knowledge-extension";
import { knowledgeHostFor } from "@repo/knowledge-extension/host";
import { llmExtension } from "@repo/llm-extension/llm-extension";
import { llmHost } from "@repo/llm-extension/llm-host";
import { LOCAL_ASKS, mcpExtension } from "@repo/mcp-extension";
import { DockerHost } from "@repo/mcp-extension/docker-host";
import { LocalProcessHost } from "@repo/mcp-extension/local-host";
import { mcpHostFor } from "@repo/mcp-extension/mcp-host";
import { FileOAuthStore } from "@repo/mcp-extension/oauth-host";
import { memoryExtension } from "@repo/memory-extension";
import {
	FileMemoryStore,
	memoryHost,
	memoryHostFor,
} from "@repo/memory-extension/host";
import { jev } from "@repo/models/providers";
import { permissionsExtension } from "@repo/permissions-extension";
import {
	FilePermissionsStore,
	permissionsHostFor,
} from "@repo/permissions-extension/host";
import { preferencesExtension } from "@repo/preferences-extension";
import {
	preferencesHost,
	preferencesHostFor,
} from "@repo/preferences-extension/host";
import { promisesExtension } from "@repo/promises-extension";
import { promisesHost } from "@repo/promises-extension/host";
import { proseExtension } from "@repo/prose-extension";
import { proseHost } from "@repo/prose-extension/host";
import { secretsExtension } from "@repo/secrets-extension";
import { secretsHost, secretsHostFor } from "@repo/secrets-extension/host";
import { semanticExtension } from "@repo/semantic-extension";
import { semanticHost } from "@repo/semantic-extension/host";
import type { SystemOneModel } from "@repo/shared/system-one";
import { uiExtension } from "@repo/ui-extension";
import { uiHostFor } from "@repo/ui-extension/host";
import { workspaceExtension } from "@repo/workspace-extension";
import { workspaceHostFor } from "@repo/workspace-extension/host";
import { MemoryWorkspaceStore } from "@repo/workspace-extension/ports";
import type { Layout } from "./project/layout.ts";
import { FileKnowledgeStore } from "./stores/knowledge-store.ts";
import { FilePreferencesStore } from "./stores/preferences-store.ts";
import { FileSourceFolder } from "./stores/source-folder.ts";
import {
	FileWorkspaceStore,
	OFFERED_MODELS,
} from "./stores/workspace-store.ts";
import type { RosterScope } from "./threads.ts";

const MAX_KNOWLEDGE_BYTES = 20 * 1024 * 1024;
const DAY_MS = 86_400_000;
const ATTACHMENT_TTL_MS = 7 * DAY_MS;
const BIN_TTL_MS = 30 * DAY_MS;

const LOCAL_WORKSPACE = "local";

function projectEnvFile(layout: Layout): string | false {
	const file = join(layout.root, ".env");
	return existsSync(file) ? file : false;
}

function loopMemories(): InterpExtension {
	return Object.assign(() => undefined, { postlude: LOOP_MEMORIES });
}

export function projectExtensions(
	{ layout, chats, transcripts, views, panel, chatId }: RosterScope,
	systemOne: SystemOneModel = jev,
): InterpExtension[] {
	const memory = memoryExtension({
		...memoryHostFor(),
		store: new FileMemoryStore(layout.memory),
		recognize: memorySystem(systemOne),
	});
	const workspace = workspaceExtension(
		workspaceHostFor({
			store: new FileWorkspaceStore(layout, chats, transcripts),
			models: OFFERED_MODELS,
			icons: [],
			themes: [],
			chatId,
		}),
	);
	const knowledge = knowledgeExtension(
		knowledgeHostFor({
			store: new FileKnowledgeStore(layout),
			maxDownloadBytes: MAX_KNOWLEDGE_BYTES,
			attachmentTtlMs: ATTACHMENT_TTL_MS,
			binTtlMs: BIN_TTL_MS,
		}),
	);
	const agents = agentsExtension(
		agentsHostFor({
			folder: new FileSourceFolder(layout.root),
			workspace: LOCAL_WORKSPACE,
		}),
	);
	const permissions = permissionsExtension(
		permissionsHostFor({
			store: new FilePermissionsStore(layout.permissions),
			asks: [
				...memory.asks,
				...workspace.asks,
				...knowledge.asks,
				...agents.asks,
				...LOCAL_ASKS,
			],
		}),
	);
	return [
		loopMemories(),
		permissions,
		secretsExtension(secretsHostFor({ envFile: projectEnvFile(layout) })),
		promisesExtension(promisesHost),
		introspectionExtension(introspectionHost),
		agents,
		mcpExtension({
			...mcpHostFor({
				scope: LOCAL_WORKSPACE,
				oauth: new FileOAuthStore(layout.oauth),
				host: new LocalProcessHost(),
			}),
			policy: permissions.rules,
		}),
		llmExtension(llmHost),
		semanticExtension(semanticHost),
		compactionExtension(compactionHost),
		memory,
		workspace,
		preferencesExtension(
			preferencesHostFor({
				store: new FilePreferencesStore(layout.preferences),
			}),
		),
		knowledge,
		proseExtension(proseHost),
		intentExtension(intentHost),
		uiExtension(uiHostFor({ panel, views: views.forChat(chatId) })),
		diagnosticsExtension(diagnosticsHost),
	];
}

export function cliExtensions(): InterpExtension[] {
	const memory = memoryExtension(memoryHost);
	const permissions = permissionsExtension(
		permissionsHostFor({ asks: memory.asks }),
	);
	return [
		loopMemories(),
		permissions,
		secretsExtension(secretsHostFor({ envFile: true })),
		promisesExtension(promisesHost),
		introspectionExtension(introspectionHost),
		agentsExtension(agentsHostFor()),
		intentExtension(intentHost),
		mcpExtension({
			...mcpHostFor({ host: new DockerHost(), oauth: new FileOAuthStore() }),
			policy: permissions.rules,
		}),
		llmExtension(llmHost),
		semanticExtension(semanticHost),
		compactionExtension(compactionHost, { compactor: new Compactor() }),
		memory,
		proseExtension(proseHost),
		diagnosticsExtension(diagnosticsHost),
	];
}

export function sessionExtensions(): InterpExtension[] {
	const memory = memoryExtension(memoryHost);
	const settings = workspaceExtension(
		workspaceHostFor({
			store: new MemoryWorkspaceStore({
				name: "",
				model: "",
				icon: "",
				theme: "",
			}),
			models: [],
			icons: [],
			themes: [],
		}),
	);
	const permissions = permissionsExtension(
		permissionsHostFor({ asks: [...memory.asks, ...settings.asks] }),
	);
	return [
		loopMemories(),
		permissions,
		secretsExtension(secretsHost),
		promisesExtension(promisesHost),
		introspectionExtension(introspectionHost),
		agentsExtension(agentsHostFor()),
		intentExtension(intentHost),
		mcpExtension({
			...mcpHostFor({
				host: new LocalProcessHost(),
				oauth: new FileOAuthStore(),
			}),
			policy: permissions.rules,
		}),
		llmExtension(llmHost),
		semanticExtension(semanticHost),
		compactionExtension(compactionHost),
		memory,
		settings,
		preferencesExtension(preferencesHost),
		proseExtension(proseHost),
		diagnosticsExtension(diagnosticsHost),
	];
}

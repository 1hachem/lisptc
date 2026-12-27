import { agentsExtension } from "@repo/agents-extension";
import { agentsHostFor } from "@repo/agents-extension/host";
import { compactionExtension } from "@repo/compaction-extension";
import { compactionHost } from "@repo/compaction-extension/host";
import { diagnosticsExtension } from "@repo/diagnostics-extension";
import { diagnosticsHost } from "@repo/diagnostics-extension/host";
import { intentExtension } from "@repo/intent-extension";
import { intentHost } from "@repo/intent-extension/host";
import type { InterpExtension } from "@repo/interpreter/session";
import { introspectionExtension } from "@repo/introspection-extension";
import { introspectionHost } from "@repo/introspection-extension/host";
import { llmExtension } from "@repo/llm-extension/llm-extension";
import { llmHost } from "@repo/llm-extension/llm-host";
import { mcpExtension } from "@repo/mcp-extension";
import { LocalProcessHost } from "@repo/mcp-extension/local-host";
import { mcpHostFor } from "@repo/mcp-extension/mcp-host";
import { FileOAuthStore } from "@repo/mcp-extension/oauth-host";
import { memoryExtension } from "@repo/memory-extension";
import { memoryHost } from "@repo/memory-extension/host";
import { permissionsExtension } from "@repo/permissions-extension";
import { permissionsHostFor } from "@repo/permissions-extension/host";
import { preferencesExtension } from "@repo/preferences-extension";
import { preferencesHost } from "@repo/preferences-extension/host";
import { promisesExtension } from "@repo/promises-extension";
import { promisesHost } from "@repo/promises-extension/host";
import { proseExtension } from "@repo/prose-extension";
import { proseHost } from "@repo/prose-extension/host";
import { secretsExtension } from "@repo/secrets-extension";
import { secretsHost } from "@repo/secrets-extension/host";
import { semanticExtension } from "@repo/semantic-extension";
import { semanticHost } from "@repo/semantic-extension/host";
import { workspaceExtension } from "@repo/workspace-extension";
import { workspaceHostFor } from "@repo/workspace-extension/host";
import { MemoryWorkspaceStore } from "@repo/workspace-extension/ports";

function workspace() {
	return workspaceExtension(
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
}

function shared(
	mcp: InterpExtension,
	memory: InterpExtension,
	settings: InterpExtension,
): InterpExtension[] {
	return [
		promisesExtension(promisesHost),
		introspectionExtension(introspectionHost),
		agentsExtension(agentsHostFor()),
		intentExtension(intentHost),
		mcp,
		llmExtension(llmHost),
		semanticExtension(semanticHost),
		compactionExtension(compactionHost),
		memory,
		settings,
		preferencesExtension(preferencesHost),
	];
}

export function docExtensions(): InterpExtension[] {
	const memory = memoryExtension(memoryHost);
	const settings = workspace();
	return [
		permissionsExtension(
			permissionsHostFor({ asks: [...memory.asks, ...settings.asks] }),
		),
		...shared(
			mcpExtension(mcpHostFor({ oauth: new FileOAuthStore() })),
			memory,
			settings,
		),
	];
}

export function sessionExtensions(): InterpExtension[] {
	const memory = memoryExtension(memoryHost);
	const settings = workspace();
	const permissions = permissionsExtension(
		permissionsHostFor({ asks: [...memory.asks, ...settings.asks] }),
	);
	const mcp = mcpExtension({
		...mcpHostFor({
			host: new LocalProcessHost(),
			oauth: new FileOAuthStore(),
		}),
		policy: permissions.rules,
	});
	return [
		permissions,
		secretsExtension(secretsHost),
		...shared(mcp, memory, settings),
		proseExtension(proseHost),
		diagnosticsExtension(diagnosticsHost),
	];
}

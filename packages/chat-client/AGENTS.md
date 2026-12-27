# @repo/chat-client

Headless chat protocol client shared by every frontend: SSE stream reduction,
journal-to-surface projection (status, intent timeline, todos, asks, questions,
and views), and the transport/renderer contracts frontends implement.

Turbo tag: `ui`.

## Shape

- `src/message.ts` — message carrier types, turn splitting, and REPL output extraction.
- `src/sse.ts` — SSE frame parsing and stream state accumulation.
- `src/timeline.ts` — intent and activity timeline reduction.
- `src/status.ts` — live agent status phase and status lines.
- `src/surfaces.ts` — projection of a transcript and turn state into frontend surfaces.
- `src/protocol.ts` — client actions, transport interface, and exhaustive renderer contracts.
- `src/client.ts` — stateful headless `ChatClient` over a `ChatTransport`.
- `src/index.ts` — root entrypoint gathering this package's own exports.

## Rules

This package stays headless and runtime-neutral: no React, no DOM, no OpenTUI,
no `node:` builtins, and no extension imports. It reads journal entries through
`@repo/journal-catalog` and widget definitions through `@repo/ui-catalog`.

## Tests

`test/`.

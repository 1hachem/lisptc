# @lisptc/cli

The `salsal` binary. Inside a project it opens the agent in a terminal, or with
`-p` sends one message headless; `salsal init` lays a project out; `salsal repl`
is the plain REPL, and is what `pnpm repl`, `pnpm repl:attach` and
`pnpm repl:kill` run. The binary runs under Bun, because opentui's renderer
does; the REPL scripts run under Node, and its tests run under vitest like
every other package.

Turbo tag: `product`.

## Shape

`src/main.ts` is the binary: the one argument parser and the one `USAGE`, which
dispatches to the screen, the headless run, `init` or the REPL.

`src/repl.ts` is the REPL: the readline loop, the prompt, the .ptc files a
command line names, and its two modes, local and attached to the shared session
server. `src/session.ts` is the file the spawned session server runs, so the
roster belongs to this app rather than to `@repo/repl`. `isComplete` decides
when a buffer holds a whole form; both modes need it.

`src/project/` is the project on disk: where each file lands, the config and
preferences files, `init` with the layout upgrade, and the atomic writes every
store goes through. `src/stores/` holds one file store per port the served
agent reaches through Convex. `src/threads.ts` opens the project's `Threads` on
those stores. `src/view/` is what the screen and the headless run read off a
thread, and `src/ui/` draws it with opentui.

`src/extensions.ts` holds every roster: the project's, the local REPL's, and
the shared session's.

## Rules

This app names extensions because it is a composition root. Only
`src/extensions.ts` does. `src/threads.ts` takes the project roster as an
argument, and `src/view/` and `src/ui/` read the journal through
`@repo/journal-catalog` and never import an extension. `@repo/repl` names none,
so adding an extension means adding it to the roster that should have it.

`@lisptc/lsp` keeps a session roster of its own. The two are one surface, so an
extension added to the session roster here is added there.

**The REPL never reads a project.** `salsal repl` runs on the local roster
wherever it starts. Everything else needs a project, and outside one it stops
and points at `salsal init`.

**Who writes a file decides where it lands.** What a person edits is `.ptc` at
the project root and is committed. What the machine writes is JSON under
.salsal/, which `init` ignores in git. Deleting .salsal/ loses chat history
and REPL state, never config, preferences or knowledge. `src/project/layout.ts`
is the only module that builds a path; a store is handed its directory.

**Config is the project's alone.** salsal.ptc holds one `(project …)` form and
preferences.ptc one `(preferences …)` form, each validated at the boundary,
and CLI flags override the config for one run.

**Every `.ptc` a project holds is lisptc.** Its head is a form an extension in
the language server's rosters defines and documents, with the same keys the
file is read with, so the editor completes and explains it. A new key in a
file is a new key on its form, in the same change. Nothing is read from the user's
home. A secret never lands in the project: it reaches the process through the
environment or the project's ignored env file.

**Every write is atomic**, through `src/project/files.ts`. A layout change bumps
`LAYOUT_VERSION` and ships the migration with it.

**Only the thread runs a turn.** The screen and the headless run post to a
thread, watch it, and answer its asks through `Threads.answer`, the same way
`apps/app` does.

**Every REPL input runs as a step, a file included.** A file has no human to
ask, so it never waits on one.

`src/ui/` imports opentui, so nothing a test imports may reach it, and nothing
but the screen loads it. `src/main.ts` imports it only to open the screen.

`USAGE` is the only documentation a user of the binary gets. An argument or an
option that changes belongs in it, in the same change.

## Tests

`test/stores.test.ts` holds each store to its port, read back through a new
instance. `test/repl.test.ts` builds a chat's REPL from the real project roster,
and is where a case that needs the stores and the extensions together belongs.
`test/discovery.test.ts` runs a REPL on the local roster. `test/headless.test.ts`
runs one message through a real thread. `test/cli-is-complete.test.ts` covers
the REPL's buffering; the rest of the REPL is readline and process wiring.

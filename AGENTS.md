# Development Rules

## Conversational Style

- Keep answers short and concise
- No emojis in commits, issues, PR comments, or code
- No fluff or cheerful filler text (e.g., "Thanks @user" not "Thanks so much @user!")
- Technical prose only, be direct
- Use concise, clear, simple language. Define unavoidable jargon before using it.
- Explain non-trivial designs and problems as: problem, concrete example or short trace, then solution. State why the solution is necessary and distinguish it from optional complexity.
- Prefer concrete behavior and small illustrations over abstract summaries, dense terminology, or unexplained lists of changes.
- When the user asks a question, answer it first before making edits or running implementation commands.
- When responding to user feedback or an analysis, explicitly say whether you agree or disagree before saying what you changed.

## Code Quality

- Read files in full before wide-ranging changes, before editing files you have not fully inspected, and when asked to investigate or audit. Do not rely on search snippets for broad changes.
- Before recommending a fix design, check how sibling implementations (other adapters, providers, commands) handle the same concern, and follow that pattern. If you deviate, say why.
- No `any` unless absolutely necessary.
- Never tell the members of a typed union apart with `in` (`"report" in entry`): make it a tagged union (a `kind` field) and switch on the tag. `in` is only for values of unknown type at a trust boundary (wire input, files, Node errors), for feature detection, and for stored or frozen wire formats that a version bump would have to change (say so in a comment).
- No runtime checks of values whose types TypeScript already guarantees (no `typeof`/`instanceof`/`Array.isArray`/shape guards on typed parameters, typed callback results or typed declarations). Validate only at decided trust boundaries (wire input, schema-checked arguments and params).
- Never compare values by serializing them (`JSON.stringify`, canonical JSON, a joined text key): it allocates on every comparison, also when nothing changed. Compare by identity where the value is shared, else field by field (a set of names: same size and each name in the other). Where a text key is unavoidable (a `Map` key), build it once and keep it.
- Inline single-line helpers that have only one call site.
- Check node_modules for external API types; don't guess.
- **No inline imports** (`await import()`, `import("pkg").Type`, dynamic type imports). Top-level imports only.
- In `packages/coding-agent`, resolve package assets through helpers in `src/config.ts`. Do not use `__dirname` directly; the helpers account for source checkouts, npm installations, and standalone binaries.
- Never remove or downgrade code to fix type errors from outdated deps; upgrade the dep instead.
- Use only erasable TypeScript syntax (Node strip-only mode) in code checked by the root config (`packages/*/src`, `packages/*/test`, `packages/coding-agent/examples`): no parameter properties, `enum`, `namespace`/`module`, `import =`, `export =`, or other constructs needing JS emit. Use explicit fields with constructor assignments.
- Always ask before removing functionality or code that appears intentional.
- Do not preserve backward compatibility unless the user asks for it.
- Never hardcode key checks (e.g. `matchesKey(keyData, "ctrl+x")`). Add defaults to `TUI_KEYBINDINGS` (`packages/tui`) or `APP_KEYBINDINGS` (`packages/coding-agent`) so they stay configurable.
- Never modify `packages/ai/src/models.generated.ts` directly; update the catalog definitions in `packages/ai/catalog/` instead (see its README), then regenerate. Including the resulting `models.generated.ts` diff is always OK, even if regeneration includes unrelated upstream model metadata changes. The generated model data in `packages/ai/src/providers/data/` is gitignored: never stage it, and don't look for it in git history.

## Chord v2 Code Style

Binding for Chord v2 (`packages/chord/src/`) and its tests, when writing and when reviewing. The model is pi-durable's source.

- Files: one concept per file, named after it; no one-helper files, no grab-bag files. First line: a comment saying what the file is for. Order: imports, exported types, then the public entry point first and its helpers below it in the order they are used; constants right above their first user. A blank line between top-level declarations. Split files by concept, never by size: one concept may take a long file (up to about 1,000 lines is fine); a second concept in a file is the reason to split.
- Functions: every export has a one-line doc comment saying what it does or guarantees. Inline comments explain a non-obvious why (cost, race, decided rule), never what the next line does. Short functions with one job (about 40 lines needs a reason; one `switch` over a tagged union is fine). No boolean flag parameters that switch behaviour: two functions or a tagged value. Never write the same lines twice. Context last: required args, then `context`/`ctx` (always required, as in Durable; optional only on error-reporting paths), then optional args.
- Types and checks: tagged unions for every state and result. Casts only where TypeScript cannot express a decided invariant, each with a short why. Every remaining runtime check names the trust boundary it serves (wire input, schema-checked params and arguments, declaration policy the types cannot express). Same-host values are plain data, immutable by convention: never copied, frozen or walked to enforce it; freeze only Chord-owned metadata when a decision says so. No defensive code against broken adapters, callers or our own modules.
- Cost and memory: no hot-path work a decision did not ask for (walks, copies, compilations, per-call allocations). The function doing counted work counts it through its context; call sites never count for others. Caches are `WeakMap`s keyed by their owner, each with a GC test; no module-level strong caches.
- Names and API: the design's vocabulary (`params`, `binding`, `principal key`), no invented synonyms; decided `ChordError` codes and reasons. Export only what a later layer or app needs. No dev or test modes, no unrequested options.
- Tests: one test file per source file, one `describe` per mechanism, the layer spec's test list case by case (except when one file would be its suite's slowest, holding up the whole run: then its `describe` blocks, or the slow cases of one under the same describe title, may be split into sibling `<source>-<topic>.test.ts` files, the same cases and names, shared helpers in the existing support files); cost guards through the in-memory telemetry adapter; GC tests for every cache and binding. Every slice also adds one or more runnable examples in `packages/chord/test/examples/NN-topic.ts`, one topic each, numbered across slices, written as references for Chord's users (Durable's `test/examples/` format: header with what it shows and how to run it, commented steps, printed results).
- Slices: Chord v2 is built in vertical slices (`packages/chord/docs/slices.md`). Implementers and reviewers read the slice spec, the feature map in `slices.md` and the whole of `packages/chord/docs/design.md` in full, and check the work against all three; slice specs cite design sections for orientation, not as a reading limit.
- Deferred work: anything left to a later slice goes into the section "Carry-over" of `packages/chord/docs/slices.md` under that slice, in the same change; a slice's spec and build include every entry of its section.
- Before reporting: re-read every changed file top to bottom as a stranger would; each file must be understandable without jumping around. Then `npm run check` and the layer's tests.

## Reviews

- When reviewers (subagents or other sessions) report while others are still reviewing, do not summarize or relay their findings piecemeal. Wait until every report is in, then give one report that covers all of them.

## Commands

- After code changes (not docs), and before every commit: `npm run check` at the repository root (full output, no tail). It covers `packages/*` and `apps/roam`, its checks side by side: Biome over the files changed against `origin/main` (`npm run check:all` lints every file, as CI does), TypeScript incremental (its build info in `node_modules/.cache/check`), the repository's own checks. Warm it takes a few seconds; the first run in a fresh worktree about 6 s. The pre-commit hook runs it too. Fix all errors, warnings, and infos before committing. Does not run tests.
- Shared test workers (coding-agent, Chord, Durable): their test files share worker processes (`isolate: false`), so a module is loaded once per worker, not once per file. A test file leaves nothing behind for the files after it: use `vi.stubEnv`, `vi.stubGlobal` and `vi.spyOn` (undone after each test), never assign `process.env` directly; don't count calls on a module object other files also use (`vi.spyOn(lockfile, "lock")` then `toHaveBeenCalledTimes`): filter the calls by your own arguments. `vitest.shared-setup.ts` puts back the environment, working directory and real timers after each file. A support module (a module test files import) is evaluated once per worker, so a top-level `afterEach`/`afterAll` in it attaches to the first file that imports it only: register its hooks with `vitest.support-hooks.ts` (`afterEachTest`, `afterEachFile`, `beforeEachFile`) instead. A patch of a shared class's method must end with its test or suite (Chord: `patchMethod` and `instancesOf` in `test/support.ts`). Chord closes the hosts a file left open after it (`test/file-hosts-setup.ts`); a call a test leaves pending gets a handler (`.catch(() => {})`), else its rejection at that close fails the run.
- Isolated test files: a file runs in a fresh module graph (the package's `*-isolated` project) when it calls `vi.mock`/`vi.doMock` (found automatically, `vitest.base.ts` `isolatedTestFiles`) or needs module state no other file touched (a module-level cache, counter or registry seeded on first use): mark it with a line `// vitest: isolated (<why>)` after its head comment. Prefer making the test independent of module state; mark it only when that isn't possible. A test that passes alone but fails in the full run is almost always a leak from an earlier file in the same worker, or a dependency on fresh module state.
- A source checkout has no pi-env daemon binary: build it with `npm --prefix packages/env run build:daemon` (Cargo) before running Pi Roam from the checkout, and again after changes to `packages/env/daemon`. Without it local sessions have no `@` file completion.
- Run `npm run build` whenever something needs built output (`dist/`): tests or benchmarks that import built packages, Durable's workerd suite. The full suites of Chord and Durable need it: Chord's tests that start Node processes or bundle with esbuild load workspace packages from `dist/` (the rest run from source by its vitest config), and Durable imports pi-ai's `utils/*`, which have no source export. Never use it to type check or lint: that is `npm run check`, the preferred check.
- Never run `npm test` unless requested by the user.
- Never wait with `sleep N` (`Start-Sleep`) for a command to finish: start it in the background, keep its pid and a log, and wait on the effect, always under a timeout, then read the log. A fixed sleep either wastes the time or wakes too early.
  - POSIX shells: `nohup … > log 2>&1 & pid=$!`; its end `timeout 900 tail --pid=$pid -f /dev/null`; a line in its log `timeout 900 grep -q -m1 '<pattern>' <(tail -F log)`.
  - PowerShell: `$p = Start-Process <exe> -ArgumentList … -RedirectStandardOutput log.txt -RedirectStandardError err.txt -NoNewWindow -PassThru`; its end `Wait-Process -Id $p.Id -Timeout 900`; a line in its log `Start-Job { Get-Content <full path>\log.txt -Wait | Select-String '<pattern>' | Select-Object -First 1 } | Wait-Job -Timeout 900`.
- `./test.sh` needs `rg` (ripgrep) and `fd` on `PATH`. Its isolated home has no tools and coding-agent tests run offline. If Pi already installed both, run `PATH="$PATH:$HOME/.pi/agent/bin" ./test.sh`.
- Never run the full vitest suite directly: it includes e2e tests that activate when endpoint/auth env vars are present. For all non-e2e tests, run `./test.sh` from the repo root. It runs `packages/*` only. Otherwise run specific tests from the package root:
    - Vitest: `node "$(git rev-parse --show-toplevel)/node_modules/vitest/dist/cli.js" --run test/specific.test.ts`
    - `packages/tui` (`node:test`): `node --test test/specific.test.ts`
- If you create or modify a test file, run it and iterate on test or implementation until it passes.
- Pi Roam's test files (`apps/roam`) run only through its runner: `cd apps/roam && npm test -- <files>` (`--name <pattern>` for some cases, `--slow-pages 6` to find a page test that holds only on a fast machine), never `node --test <file>` and never with your own `TMPDIR`: the runner's own temporary folder keeps every plugin build fast. Component tests (`*.test.tsx`) run in a real Chromium, found on the machine or named by `CHROMIUM_BIN`; full-page tests also need `PI_ROAM_BROWSER_TESTS=1`. Before writing a test read the first page of `apps/roam/docs/testing.md`: which kind, and what makes it good and fast. Run only the tests of what you change; the whole suite runs on GitHub after a push to main: wait for "CI" on your commit and fix or revert what is red (`apps/roam/docs/process.md`, "Check").
- For `packages/coding-agent/test/suite/`, use `test/suite/harness.ts` + the faux provider. No real provider APIs, keys, or paid tokens.
- When regressions tests for fixing a github issue, add a comment with the github issue number next to the test.
- For ad-hoc scripts, `write` them to a temp file (e.g. `/tmp`), run, edit if needed, remove when done. Don't embed multi-line scripts in `bash` commands.
- Never commit unless the user asks.

## Dependency and Install Security

- Treat npm dep and lockfile changes as reviewed code. Direct registry deps, including internal workspace deps, stay pinned to exact versions.
- When updating `undici`, you MUST read its changelog/release notes for the target version and evaluate whether any changes may affect functionality before applying the update.
- Hydrate/update locally with `npm install --ignore-scripts`; clean/CI-style with `npm ci --ignore-scripts`. Don't run lifecycle scripts unless the user asks.
- If dep metadata changes, refresh `package-lock.json` with `npm install --package-lock-only --ignore-scripts`.
- If `packages/coding-agent/install-lock/` needs regen, run `node scripts/generate-coding-agent-install-lock.mjs` (verify with `--check` or `npm run check`). New deps with lifecycle scripts require review and an explicit allowlist entry in that script; never add one silently.
- Git hooks live in `.husky/` (tracked). In the main checkout, `npm install` (`prepare`) and `npm run build` set `core.hooksPath` to `.husky` if unset (`scripts/git-hooks.mjs`). Linked worktrees share this setting and never change it during setup. To enable the hooks for one commit without changing shared config, use `git -c core.hooksPath=.husky commit`.
- Pre-commit blocks lockfile commits unless `PI_ALLOW_LOCKFILE_CHANGE=1`. Don't bypass unless the user wants the lockfile change committed.

## Git

Multiple pi sessions may be running in this cwd at the same time, each modifying different files. Git operations that touch unstaged, staged, or untracked files outside your own changes will stomp on other sessions' work. Follow these rules:

Committing:

- Only commit files YOU changed in THIS session.
- Stage explicit paths (`git add <path1> <path2>`); never `git add -A` / `git add .`.
- Before committing, run `git status` and verify you are only staging your files.
- `packages/ai/src/models.generated.ts` may always be included alongside your files.
- Message format: `{feat,fix,docs}[(ai,tui,agent,coding-agent)]: <commit message> (optionally multiple lines)`. Message is informative and concise.

Never run (destroys other agents' work or bypasses checks):

- `git reset --hard`, `git checkout .`, `git clean -fd`, `git stash`, `git add -A`, `git add .`, `git commit --no-verify`.

If rebase conflicts occur:

- Resolve conflicts only in files you modified.
- If a conflict is in a file you did not modify, abort and ask the user.
- Never force push.

## Issues and PRs

See `CONTRIBUTING.md` for the contributor gate (auto-close workflows, `lgtm`/`lgtmi`, quality bar).

When reviewing PRs:

- Do not run `gh pr checkout`, `git switch`, or otherwise move the worktree to the PR branch unless the user explicitly asks.
- Use `gh pr view`, `gh pr diff`, `gh api`, and local `git show`/`git diff` against fetched refs to inspect PR metadata, commits, and patches without changing branches.
- If you need PR file contents, fetch/read them into temporary files or use `git show <ref>:<path>` without switching branches.

When creating issues:

- Add `pkg:*` labels for affected packages (`pkg:agent`, `pkg:ai`, `pkg:coding-agent`, `pkg:tui`); use all that apply.

When posting issue/PR comments:

- Write the comment to a temp file and post with `gh issue/pr comment --body-file` (never multi-line markdown via `--body`).
- Keep comments concise, technical, in the user's tone.
- End every AI-posted comment with the AI-generated disclaimer line specified by the originating prompt (e.g. `This comment is AI-generated by `/wr``).

When closing issues via commit:

- Include `fixes #<number>` or `closes #<number>` in the message so merging auto-closes the issue. For multiple issues, repeat the keyword per issue (`closes #1, closes #2`); a shared keyword (`closes #1, #2`) only closes the first.

## Working on Pi Roam

Work on Pi Roam (`apps/roam`: its base, its plugins, its docs) starts by reading [apps/roam/docs/README.md](apps/roam/docs/README.md), then the reading path it gives for your role, in order, in full. Follow them.

## Testing pi Interactive Mode with tmux

For testing pi's interactive mode, load and follow [.pi/skills/interactive-testing.md](.pi/skills/interactive-testing.md).

## Changelog

Location: `packages/*/CHANGELOG.md` (one per package).

Sections under `## [Unreleased]`: `### Breaking Changes` (API changes requiring migration), `### Added`, `### Changed`, `### Fixed`, `### Removed`.

Rules:

- All new entries go under `## [Unreleased]`. Read the full section first and append to existing subsections; never duplicate them.
- Released version sections (e.g. `## [0.12.2]`) are immutable; never modify them.
- Do not create changelog entries when the work targets a branch other than `main`

Attribution:

- Internal (from issues): `Fixed foo bar ([#123](https://github.com/earendil-works/pi/issues/123))`
- External contributions: `Added feature X ([#456](https://github.com/earendil-works/pi/pull/456) by [@username](https://github.com/username))`

## Releasing

For release preparation, publishing, verification, or recovery, load and follow [.pi/skills/release.md](.pi/skills/release.md).

## User Override

If the user's instructions conflict with any rule in this document, ask for explicit confirmation before overriding. Only then execute their instructions.

## Fork Maintenance

This checkout is `github.com/mahendrakalkura/pi`, branch `mahendra`, with upstream `github.com/earendil-works/pi` as `origin`. Every local patch lives on `mahendra`; the binary that runs on the machine is `packages/coding-agent/dist/pi`, linked from `~/.local/bin/pi`. Pi configuration and the custom extension sources live in the dotfiles repository at `~/Repositories/gitlab.kalkura.com/mahendra-kalkura/dotfiles/.pi`.

### What the fork carries

- `scripts/build-pi-binary.mjs`: `Bun.build({ compile })` wrapper used by `build:binary`. Compiles every `*.ts` under `PI_BUNDLE_EXTENSIONS` and every package pinned in `packages/coding-agent/bundle/package.json` into the binary as inline extensions. It emits JavaScriptCore bytecode (`bytecode: true` with `format: "esm"`), so a start skips parsing the bundle; `pi --version` takes about 50 ms instead of 250 ms. `--test <dir>` bundles a directory of `*.test.ts` files the same way and runs `bun test` on the result.
- `packages/coding-agent/src/bun/cli.ts` and `src/bun/bundled-extensions.ts`: the Bun entry passes the compiled-in extensions to `main()`; the module is empty in source and replaced at build time.
- `packages/coding-agent/bundle/`: pinned extension packages and their `node_modules`. `node_modules` must stay on disk after the build because `pi-browser-use` spawns `chrome-devtools-mcp` from it as a Node process.
- `pi-browser-use` sits in `devDependencies`, not `dependencies`, and that placement is load-bearing. `packagedExtensions()` bundles every `dependencies` entry whose `package.json` declares `pi.extensions`, and the package's own entry connects to Chrome from `session_start`, which spawns the MCP broker and fails loudly whenever no browser is listening. `devDependencies` keeps it installed for import while leaving it unbundled; `dotfiles/.pi/agent/extensions/browser-use.ts` replaces the entry and passes `lazyBrowser: true`, so the connect is deferred to the first `browser_*` call. `dotfiles/.pi/agent/extensions/browser.ts` registers `browser_pic_open` and `browser_pic_close`, which open and close each session's own window in the daily Chromium on port 9222 through `scripts pic`. The wrapper reaches `dist/runtime.js`, `dist/settings.js`, and `dist/vision.js` by relative path because the package `exports` map publishes only its entry; a version bump that moves those files breaks the build loudly.
- `packages/coding-agent/bundle/package.json` pins `chrome-devtools-mcp` to 1.12.0 through `overrides`, replacing the 1.8.0 that `pi-browser-use` 0.11.6 pins. Before 1.11.0 (upstream PR #2812), chrome-devtools-mcp turned on network, console, and page events for every tab in the daily Chromium, so each connected Pi session, idle or not, cost the browser main thread work for every tab and made the user's browsing sluggish (upstream issue #1921). From 1.11.0 it initializes a page, and from 1.12.0 emulates focus on it, only when a tool works with that page. Drop the override once `pi-browser-use` pins 1.12.0 or later.
- `packages/coding-agent/bundle/patches/chrome-devtools-mcp.patch`: the bundle's `postinstall` runs `patches/apply.sh`, which applies this patch to `node_modules/chrome-devtools-mcp` after every `npm install`. The patch makes `formatPage` in `build/src/McpResponse.js` append ` [target <targetId>]` to every page line. `dotfiles/.pi/agent/extensions/browser.ts` keeps a page only when that target is a tab in the session's own window, as `scripts pic --pages` reports, and removes the suffix before the model sees the list. Pages are matched by target because two windows can show the same URL. A chrome-devtools-mcp version that moves the patched line fails `npm install` with a message naming the patch; regenerate it with `diff -ruN` against the new release.
- `packages/coding-agent/src/main.ts` publishes `extensionFactories` (the built-in extensions plus every extension compiled into the binary) on `globalThis[Symbol.for("pi:inline-extensions")]`. A child session that pi-subagents creates builds its own `DefaultResourceLoader`, which discovers extensions only on disk, so without this no compiled-in extension loads in a subagent.
- `packages/coding-agent/bundle/patches/pi-subagents.patch`: `patches/apply.sh` applies it to `node_modules/@gotgenes/pi-subagents` the same way. The binary bundles pi-subagents from `src/` (its `pi.extensions` entry is `./src/index.ts`), so the patch edits `src/`. It passes every published inline extension except `@gotgenes/pi-subagents` to the child's `DefaultResourceLoader`, so a child loads the same extensions as its parent; the user asked on 2026-11-20 for the main session and every subagent to be identical, and the `childInlineExtensions` list that `subagents.json` once held is gone. Since 22.0.0 pi-subagents itself hands a child the Pi built-ins (`codemode`, `tool-search`, `mcp`) whose tools its `tools:` names, and the patch appends the published extensions after those and skips a name already there, so no extension loads twice. Narrow children that name no MCP tools skip the published MCP built-in to avoid opening unused connections. For an agent whose `tools:` holds `*`, the patch snapshots the parent's active and callable tool names at spawn. The child uses their union as its allowlist, uses the active set for declarations, adds its protocol tools, and keeps the recursion denylist. Callable-only tools stay out of model declarations. A deferred MCP tool that was active in the parent becomes active when it registers in the child. This preserves explicit CLI selections and exclusions. `dotfiles/.pi/agent/agents/general-purpose.md` sets `tools: "*"`. `buildParentSnapshot` also records the parent's live thinking level (`ctx.thinkingLevel`) at spawn, and a child's level resolves to the caller's value, else the agent file's, else the parent's. Upstream starts a child that names neither at the configured default level. `@gotgenes/pi-subagents` never loads in a child, because its copy would replace and then delete the parent's service on `globalThis`, and the recursion guard (`subagent`, `get_subagent_result`, `steer_subagent`) keeps every child from spawning agents. `browser.ts` runs `scripts pic --close` at a run's end or at shutdown only for a session that ran `browser_pic_open`, so a child that never touches the browser costs the daily Chromium nothing. pi-subagents releases a finished child only after its retention window (10 minutes after its result is read, 720 if never), so `browser.ts` closes a child's window and `browser-use.ts` stops its chrome-devtools-mcp on the child's `agent_settled`, which ends every run, completed, failed, aborted, or cut at its turn limit. Both tell a child from its parent by a header `parentSession` that names a session open in this process. Since 21.9.3 pi-subagents runs a resume with `run_in_background: true` in the background. The call returns the agent ID at once, or reports the resume as queued while `maxConcurrent` agents run, and the parent wakes with a `subagent-notification` when the run ends. The patch keeps background resumes to the TUI: a TUI `subagent` call with `resume` and `run_in_background: true` returns the agent ID at once, while a TUI resume without the flag waits in the foreground. New launches honor the agent's resolved settings in every mode, and outside the TUI a resume waits for the result regardless of `run_in_background`. Since 21.9.1 pi-subagents strips the parent's `<tools>` and `<rules>` sections from a `prompt_mode: append` child's prompt (`withoutToolSurface` in `src/session/prompts.ts`). The patch keeps both for an agent whose `tools:` holds `*`, filters the `<tools>` lines against the inherited selection and recursion denylist, and strips both sections for a narrow agent. This works even when the parent's prompt lacks a `<cwd>` section. Every append child keeps the parent's `<project_context>` with both AGENTS.md files. Since 23.0.0 `max_turns` is a hard stop, the child gets a wrap-up warning two turns before it, and a resume starts with a fresh turn budget. The agents widget tags each agent with its model as `provider/id`, never the catalog display name; the user asked on 2026-11-21 for `[jg-anthropic/claude-opus-5-5]` instead of `[Claude Opus 5.5]`, and `test/model-tag.test.ts` pins it. The navigation patch adds subagent view shortcuts: `alt+a` opens the transcript picker, `alt+1` to `alt+9` open numbered rows ordered running, queued, then the rest so active numbers match `/stop`, `alt+r` reopens the last viewed transcript, and the pane cycles with `[` and `]`, jumps with `g g` and `G`, searches with `/` and `n`/`N`, follows with `f`, toggles tool output with `t`, stops with `s`, and steers with `i`; `test/session-navigator-keys.test.ts` covers it. The patch carries `test/background-resume.test.ts`, `test/child-inline-extensions.test.ts`, `test/main-session-tools.test.ts` (which also covers the kept prompt sections), `test/model-tag.test.ts`, `test/session-navigator-keys.test.ts`, and `test/thinking-default.test.ts`, which run under Bun because the bundle installs no vitest (step 5). A pi-subagents version that moves the patched lines fails `npm install` with a message naming the patch; regenerate it with `diff -ruN` against the new release. After changing the patch itself, reverse the old one first (`patch --reverse -p1 -d node_modules/@gotgenes/pi-subagents -i <old patch>`, then delete the empty files it leaves), because `apply.sh` refuses a tree that holds neither version.
- `packages/coding-agent/bundle/patches/pi-lsp-child-tools.patch` uses `pi.isToolAllowed()` before initializing LSP. A child with no LSP tools skips initialization, warmup, and LSP prompt guidance.
- `packages/coding-agent/bundle/patches/pi-lsp-adapter.patch` protects the language servers of live owners in the same process. Registry cleanup skips live owners and removes matching stale registrations from fresh per-owner data instead of rewriting every owner file from a snapshot. `test/process-registry.test.ts` covers concurrent registration and cleanup.
- `packages/coding-agent/bundle/patches/pi-lsp-errors.patch` sets `isError: true` on `failure()` and on errors from `lsp_more`. Pi keeps structured error details. `test/tool-errors.test.ts` covers both paths.
- `packages/coding-agent/bundle/patches/pi-browser-use.patch`: `patches/apply.sh` applies it to `node_modules/pi-browser-use` the same way. In `existing` mode `DevToolsClient.callTool` (`dist/client.js`) turned every failed call into the "Allow remote debugging?" prompt text, which can never appear with `browserUrl` set, so a long `browser_evaluate_script` that outlived the 60 s MCP timeout read as a connection problem. A timeout (MCP error -32001) now reports `Browser tool call timed out after 60 s; the page script may still be running.`, and every other failure keeps the upstream message. The patch removes the upstream `upstream tool call failed` stderr line, because the thrown error already reaches the model and the TUI line looked like a breakage; requested by the user on 2026-12-18. `dotfiles/.pi/agent/extensions/browser-use.ts` imports the package's `dist/` files, so the patched client is compiled into the binary. It carries `test/tool-call-timeout.test.ts`, run under Bun (step 5).
- `packages/coding-agent/src/modes/interactive/components/model-selector.ts`: the `/model` picker shows only `settings.enabledModels`, disables the all/scoped Tab toggle, renders a box-drawn `cli-table3` table (`Client | Provider | Model | Name | Default`) sorted by client, provider, then model, windowed to the rows the terminal can show with the selection kept in view, and hides the row counter, selected model name, and successful refresh notice. Refresh failures remain visible.
- `packages/coding-agent/package.json` carries `cli-table3`, shared by the selector and the custom `accounts` extension.
- `packages/coding-agent/src/core/tools/grep.ts` and `src/core/tools/find.ts` pass `--one-file-system` to `rg` and `fd`. Both machines mount extra drives under `/home/mahendra`, and on 2026-10-27 a grep rooted at `/home/mahendra` read every mounted drive for 5h44m and kept a failing USB disk in a UAS reset loop. To search a mounted drive, pass its mount path as the search path.
- `packages/ai/src/providers/model-schema.ts` adds an optional `cost.schedule` to the model cost, so `models.json` can carry time-based rates. Each entry is a full rate set with optional `from` and `until` RFC 3339 date-times and optional `windows` (`timeZone`, `days`, `hours`, and `excludeDates` as `YYYY-MM-DD` dates on which the hours do not apply) read through `Intl.DateTimeFormat` in that IANA time zone. `calculateCost` in `packages/ai/src/models.ts` takes the request start (`output.timestamp`, which every streaming API passes; other callers price at the current time) and uses the first entry that holds then in place of the base rates, and a matching tier still wins. The user asked on 2026-12-14 for DeepSeek and Tencent TokenHub peak hours (weekdays 01:00-04:00 and 06:00-10:00 UTC, and 09:00-12:00 and 14:00-18:00 `Asia/Shanghai`) and the Hy4 discount until 2026-12-31 Beijing time. DeepSeek bills Chinese public holidays and weekends in full at off-peak rates, so `models.json` lists the weekdays of each holiday period from the State Council notice in `excludeDates`, a list to extend each year once the notice for the next year is out. Adjusted working days fall on weekends, which DeepSeek bills off-peak, so no field adds peak hours on a weekend. Tencent TokenHub names no holiday exception. `packages/coding-agent/src/core/provider-composer.ts` merges `schedule` from a model override. `test/model-cost-schedule.test.ts` covers it.
- `packages/ai/src/utils/new-api-cost.ts` reads the billed cost of a request from a new-api gateway, such as OpenLux (`nr-openlux` in `dotfiles/.pi/agent/models.json`), whose responses carry no cost. With the openai-completions compat flag `billedCost: "new-api"`, `openai-completions.ts` takes the `x-api-request-id` response header and, after the stream ends and before `done`, finds the item of `GET {origin}/api/log/token?key={apiKey}` whose `other.request_id` matches. It sets `usage.cost.total` to `quota / quota_per_unit` with `totalFromProvider: true`, as `applyOpenRouterReportedCost` does for OpenRouter. `quota_per_unit` comes from `GET {origin}/api/status` once per origin. The lookup retries for about 3.5 s while the log entry lags, stops on the request's abort signal or after 8 s, and keeps the catalog cost on any failure. OpenLux bills list price times the `group_ratio` of the group it routes each request to, so no static rate in `models.json` can match it. `test/new-api-cost.test.ts` and `test/openai-completions-billed-cost.test.ts` cover it.
- `packages/ai/src/utils/openrouter-cost.ts` `isOpenRouterModel` also matches `router.huggingface.co`. Since 2026-11-16 Hugging Face serves language models through OpenRouter, and its router passes `usage.cost`, `is_byok: false`, `cost_details` and `native_finish_reason` through unchanged, so `nr-huggingface` records the billed cost. A 2026-12-14 probe of 17 requests matched the summed `usage.cost` with the account's `usage-v2` spend to the nano-dollar. `test/openrouter-cost.test.ts` covers it.
- `packages/tui/src/tui.ts` carries change reporting from the fork's `perf(tui): render only the transcript entries that changed`. A class that calls `reportRenderChange()` on every change to its lines declares `markReportsChanges()`. A `Container` then renders again only the children that reported a change, the children that do not report theirs (`reportsChanges()`), and the children from where the `children` array changed, and keeps the other children's `ChildLines` entries without rendering or comparing them. `Text`, `Markdown`, `Image`, `Spacer`, `Box`, `MouseRegion`, plain containers, and the assistant, user, tool, `ThemedText` and `VisualLinePreview` rows of the transcript report their changes. A composite records whether everything inside it reports with `setSubtreeReportsChanges()`, and `renderChildFor()` renders a child for an owner that wants its reports. `setChangeReportsForTest(false)` renders every child on every frame. `test/frame-reports.test.ts` and coding-agent's `test/transcript-change-reports.test.ts` compare every frame with one rendered in full.
- `TuiMainScreen.prepareFrame()` compares the root's `ChildLines` with those of the frame before (`firstChangedRow()`, through `renderPlainChildLines()`) and copies the leading `unchanged` rows from the frame before without reading them, up to the first changed row and the rows upstream may reuse. It sets `unchanged` to 0 while an overlay is shown or the size changed. Rendering and diffing skip the unchanged entries and rows, while `joinLines()`, the copy of the unchanged rows, and the `children` and `entries` arrays of a new `ChildLines` still take time in proportion to the transcript. The diff in `doRender()` starts at `frame.unchanged`, and `commitFrame()` keeps the frame's `ChildLines`. The 2026-12-11 sync ported this onto upstream `c4c99adbc`, and the 2026-12-22 sync moved it from the root's live lines to `ChildLines`.
- Upstream `f42e28a06` (#12982) added `lexReusingInline()`, which lexes the inline text only of top-level blocks that changed since a component's last lex. The fork's `lexMarkdown()` already lexes a growing source from its last blocks on, and `InlineMemoLexer` reuses the inline tokens of every text lexed the time before from the same lexer state. The 2026-12-11 sync kept the fork's lexing and dropped `lexReusingInline()`, `collectTokenArrays()`, and the `lexedBlocks` field. Upstream's LaTeX `start()` change and its `Streaming lex` tests stay. Those tests showed that `lexAddedMarkdown()` lexed the added text from a clear lexer state after an unclosed `<a>` or `<pre>` in a kept block, so `www.example.com` after `<a href=x>` became a link. `LexedMarkdown.inlineHtmlFrom` now records the first top-level token holding an inline HTML tag, and `lexAddedMarkdown()` lexes in full when that token sits among the kept blocks.
- `de24567367` (Pi-Bolt `36be68f4e0`, upstream #11950) makes the built-in `bash`, `powershell`, `write` and `edit` tools declare `executionMode: "sequential"`, so `bash`, `write` and `edit` calls in one message now run in order, and a `read` in the same message waits for the command before it. Several `bash` calls in one message no longer run in parallel. Commands that models often send together, such as `git status`, `git log` and `ls`, wait for each other, and a long command, such as a test run or one that ends only at its timeout, delays every later call of the message. No setting restores parallel `bash`. In the agent package, `executionMode: "sequential"` on a tool now makes each call to it a barrier (`splitAtSequentialToolCalls()` in `packages/agent/src/agent-loop.ts`). Earlier calls finish first, the call runs alone, and the calls between barriers still run in parallel. Upstream instead runs the entire batch one call at a time when any call in it targets such a tool. Upstream #11950 was still open on 2026-12-22, so upstream has chosen neither behavior, and the user chose that day to keep the port.

### Weekly sync and rebuild

Run from the checkout root. Stop at the first failing step; nothing after it is safe to skip.

```bash
cd ~/Repositories/github.com/earendil-works/pi
DOTFILES=~/Repositories/gitlab.kalkura.com/mahendra-kalkura/dotfiles

# 1. Fetch upstream and rebase the patch series onto it. rerere replays earlier conflict resolutions.
#    Upstream owns the rest of this AGENTS.md; when upstream edits it, the rebase conflicts at the
#    appended "Fork Maintenance" section. Resolve by keeping both sides; rerere replays that thereafter.
#    `--multiple` is required: `git fetch origin fork` reads `fork` as a refspec on `origin`, fails with
#    "couldn't find remote ref fork", and fetches nothing, so the rebase below silently becomes a no-op.
git fetch --multiple origin fork
git switch mahendra
git rebase origin/main
# On a conflict: fix, `git add`, `git rebase --continue`. To abandon: `git rebase --abort`.

# 2. Dependencies and generated model data (both change with upstream).
#    `package-lock.json` conflicts are resolved by taking upstream and regenerating afterwards with
#    `npm install --package-lock-only --ignore-scripts`; never hand-merge lockfile hunks.
#    `hydrate:model-data` fails with "Cannot hydrate missing providers: <id>" when models.dev stops
#    serving a catalog the committed shards still import. Do not delete the provider: `src/providers/data/`
#    is gitignored, so the tree cannot be repaired locally, and upstream restores it within a release.
#    Rebase onto a newer origin/main first, which is what actually clears it.
mise exec node@24 -- npm install --ignore-scripts
mise exec node@24 -- npm run hydrate:model-data

# 3. Upstream gate. Any failure here is either an upstream regression or a patch that needs updating.
#    `check:ts-imports` walks every directory except `.git`, `coverage`, `dist`, and `node_modules`, so the
#    previous build's `.local-extensions/` copy of `browser-use.ts` trips it on its deliberate relative
#    `../node_modules/pi-browser-use/dist/*.js` imports. Step 4 recreates the directory, so remove it first.
gio trash packages/coding-agent/bundle/.local-extensions 2>/dev/null || true
mise exec node@24 -- npm exec -- biome check --error-on-warnings .
mise exec node@24 -- npm run check:pinned-deps
mise exec node@24 -- npm run check:runtime-deps
mise exec node@24 -- npm run check:ts-imports
mise exec node@24 -- npm run check:entry-graphs
mise exec node@24 -- npm run check:install-lock:coding-agent
mise exec node@24 -- npm exec -- tsc --noEmit
mise exec node@24 -- npm run check:browser-smoke
# Child-process tests such as 2791-fswatch-error-crash import `@earendil-works/pi-tui` through its
# `dist/`, so a stale build fails them with a missing-export SyntaxError. Rebuild it first.
# The experimental durable tests import `@earendil-works/pi-durable/tools` the same way and fail with
# "Cannot find package" on a stale `packages/durable/dist`.
mise exec node@24 -- npm --prefix packages/tui run build
# pi-durable imports `@earendil-works/pi-codemode/portable` and `@earendil-works/pi-ai` through their `dist/`,
# so its build fails with TS2307 "Cannot find module" or TS2353 on a stale `packages/codemode/dist` or
# `packages/ai/dist`. Chord imports `@earendil-works/pi-telemetry` and `@earendil-works/pi-schema` the same way
# and fails with TS2305 or TS2307 on a stale `packages/telemetry/dist` or `packages/schema/dist`. Build
# telemetry, schema, chord, codemode, and ai first, in the root `build` script order.
mise exec node@24 -- npm --prefix packages/telemetry run build
mise exec node@24 -- npm --prefix packages/schema run build
mise exec node@24 -- npm --prefix packages/chord run build
mise exec node@24 -- npm --prefix packages/codemode run build
mise exec node@24 -- npm --prefix packages/ai run build:offline
mise exec node@24 -- npm --prefix packages/durable run build
# The pi-env tests spawn the Rust daemon and fail with "Build the daemon first" when
# `packages/env/daemon/target/debug/pi-env` is missing. CI builds it the same way before `npm test`.
mise exec node@24 -- npm run build:daemon --workspace packages/env
# coding-agent's `test/subagent-extension.test.ts` imports `@earendil-works/pi-coding-agent` through its
# `dist/index.js`, which no build above produces, so a fresh checkout fails it with "Failed to resolve entry
# for package". CI runs the full build before `npm test`; `build:offline` is the same build without the
# model-catalog download.
mise exec node@24 -- npm run build:offline
env -i PATH="$PATH" HOME="$HOME" mise exec node@24 -- bash ./test.sh
# test.sh must not see the provider API keys the Fish shell exports: with keys present, Pi's
# test harness sees hundreds of available models and the selector tests assert on a short list.
# test.sh passes in full under fish, the account shell on both machines. A failure in any step is accepted only once it
# is proven upstream: reproduce it in a clean `origin/main` worktree in the same environment (`git worktree add` under
# the session folder, install and build what the failing test needs there, then `git worktree remove`). Record a
# proven upstream failure here beside these notes and continue. A failure that does not reproduce on `origin/main`
# comes from the fork and is fixed before the sync continues.
# Chord's `test/host/route-admission.test.ts` fails on Node 24.21.0 and passes on 24.22.3 (2026-11-27 sync).
# `mise exec node@24` runs the newest installed 24.x, so run `mise install node@24` before the gate.
# The seven upstream "compiles nothing once prepared (D83)" tests from 28e57fcbe (chord `named-query`, `list-cost`,
# `export`, and `engine`, durable `sqlite-storage` and `store-storage`) fail on SQLite 3.54.1, which Node 24.22.3 and
# later ship. They pass on Node 24.21.0 (SQLite 3.53.4) and skip on Node 22, which upstream CI uses. The fork does not
# touch chord or durable, and the binary runs on Bun's SQLite, so the 2026-12-11 sync accepted these seven failures
# and continued. The 2026-12-11 sync reproduced all seven in a clean `origin/main` worktree on Node 24.24.0.
# Since upstream 3e4531419 `npm test` runs every package's suite in one vitest run, and its `durable-evicting` project
# runs durable's suite again with `PI_DURABLE_DOCUMENT_RETENTION_MS=0`, so the two durable tests fail twice and the run
# reports nine failed tests in eight files (2026-12-12 sync). The 2026-12-26 sync reproduced the same nine failures in a clean
# `origin/main` worktree at `746c6e14f4` on Node 24.24.0.
# pi-env's `test/kept-terminal.test.ts` "drops a terminal whose holder was killed" fails now and then with `kill ESRCH`
# at `process.kill(terminal.pid, "SIGKILL")`: the orphaned `sleep` exits between the test's `alive()` check and the
# kill. On the laptop on 2026-12-11 it failed in 2 of 40 runs of a clean `origin/main` worktree and 1 of 40 on
# `mahendra`, so the sync accepts it as an upstream flake.
# On 2026-12-22, after `hydrate:model-data`, `tsc --noEmit` failed with TS2345 in `packages/ai/test/providers.test.ts`
# (`"anthropic.claude-haiku-4-5-20251001-v1:0"` is not a generated Bedrock model ID any more). A clean `origin/main`
# worktree at `44c44ee21` failed the same way on Node 24, so the sync ran the rest of step 3 after `tsc`. test.sh then
# failed the nine D83 tests above and `test/providers.test.ts` "records known direct-provider image request limits"
# (TypeError reading `inputLimits` of the same missing model), which the clean worktree failed too. The generated data
# lists only the regional IDs (`us.`, `eu.`, `global.`), so the user chose on 2026-12-22 to fix it in the fork:
# `fix(ai): check the Bedrock image limit on a listed Haiku 4.5 ID` points the test at
# `global.anthropic.claude-haiku-4-5-20251001-v1:0`. The 2026-12-26 sync dropped that commit and its format follow-up
# `style(ai): format the Bedrock image limit test`, because upstream `d03c89a0bb` now tests image limits across every
# Bedrock model and `tsc --noEmit` passes without them.

# 4. Extension packages, then the binary with the dotfiles extensions compiled in.
(cd packages/coding-agent/bundle && mise exec node@24 -- npm install --no-audit --no-fund)
#    `build:binary` does not build `pi-codemode` or `pi-mcp`, and `tsc` in coding-agent fails on their
#    missing `dist/` without these lines. Chord needs a fresh `packages/telemetry/dist` and
#    `packages/schema/dist` first.
mise exec node@24 -- npm --prefix packages/telemetry run build
mise exec node@24 -- npm --prefix packages/schema run build
mise exec node@24 -- npm --prefix packages/chord run build
mise exec node@24 -- npm --prefix packages/codemode run build
mise exec node@24 -- npm --prefix packages/mcp run build
PI_BUNDLE_EXTENSIONS="$DOTFILES/.pi/agent/extensions" mise exec node@24 -- npm --prefix packages/coding-agent run build:binary
packages/coding-agent/dist/pi --version

# 5. Extension tests against the modules the binary contains, then a smoke run.
(cd packages/coding-agent && bun ../../scripts/build-pi-binary.mjs --test "$DOTFILES/.pi/tests")
(cd packages/coding-agent/bundle/node_modules/@gotgenes/pi-subagents && bun test ./test)
(cd packages/coding-agent/bundle/node_modules/pi-lsp-adapter && bun test ./test)
(cd packages/coding-agent/bundle/node_modules/pi-browser-use && bun test ./test)
(cd /tmp && PI_TIMING=1 pi -p "reply ok" --model nr-deepseek/deepseek-flash --thinking off)

# 6. Publish the rebased branch. The rebase rewrote history, so a lease-protected force push is required.
git push --force-with-lease fork mahendra
#    The fetch above brings upstream's release tags but nothing pushes them to fork, and fork's Publish Model Catalog
#    workflow fails with "not a valid object name: v<version>" when the latest release tag is missing there.
#    `fetch.pruneTags` is on in this checkout, so the `fork` half of step 1's fetch deletes every upstream tag fork
#    lacks, a new release tag included (v1.10.0 on 2026-12-12). Fetch `origin` alone again to restore it.
git fetch origin
git push fork --tags
```

`~/.local/bin/pi` already points at `packages/coding-agent/dist/pi`, so the new binary is live as soon as step 4 finishes; there is nothing to relink.

- `packages/coding-agent/bundle/patches/pi-lsp-project-roots.patch` resolves external files to canonical projects identified by a server root marker or `.git`, including the `.git` file of a linked worktree. External roots use user-level server definitions and require an installed server. The adapter checks that the open descriptor still refers to the selected regular file before reading. Scripts with no recognized suffix use the content-based detector and reuse the same checked text. Shutdown waits for in-flight starts and prevents them from publishing a server.

### Pi-Bolt performance port

`mahendra` carries the performance commits of github.com/opensec-git/Pi-Bolt (MIT, credited in `LICENSE`), cherry-picked with `-x`, so `git log --grep "cherry picked from commit" mahendra` lists each one with its Pi-Bolt digest and OpenSec as author. The selection is Pi-Bolt's `perf` commits for the TUI, tools, sessions, and streaming, plus the fixes and tests that follow them, and Pi-Bolt's fixes of bugs that `origin/main` has too. Pi-Bolt's AOT compiler, installer, update channel, themes, and branding stay out, and so do Windows-only, macOS-only and fullscreen-only work (`tuiMode` is `regular`) and engine, WebKit and Bun runtime work that needs Pi-Bolt's own runtime. A commit that conflicts with upstream code solving the same problem is left out, and a bundled commit is left out unless its in-scope part separates cleanly, which its commit body then says.

Reviews so far went through Pi-Bolt `fb23d2b44` (2026-12-20), its `perf` commits and, since the 2026-12-22 fix review, its `fix` commits too. A fix is ported only when the same bug exists on `origin/main`, and each ported commit body names what was adapted or left out. The 2026-12-22 fix review made these exceptions:

- `b4d3d802c3` fixes `textsWithoutTabs` in `packages/tui/src/components/markdown.ts`, fork-only code from an earlier Pi-Bolt `perf` port that `origin/main` does not have.
- `767e28b9a8` fixes the fork-only `forwardTo()` fast path in `packages/ai/src/api/lazy.ts`.
- `be4276ba9f` and `149d2df9e0` fix `isRuntimeFetch()` in `packages/ai/src/utils/request-body.ts`, which is fork-only. The bug comes from the fork's own `66520d0d92` fetch wrapper.
- `23cfae5a1b` fixes upstream #12293 and #12482, and its guard against a missing `Message.timestamp` in `packages/ai/src/utils/estimate.ts` fixes #12626. Upstream declined that guard when a maintainer closed #12626 and wrote that `Message.timestamp` is required and that the fix belongs in the extension.

The newest Pi-Bolt commits a review starts after are those not in `origin/main` that `git log --grep "cherry picked from commit" origin/main..mahendra` and the list below do not name; `git log --grep` over all of `mahendra` also matches upstream's own cherry picks.

To take later Pi-Bolt commits, fetch with `git fetch --no-tags https://github.com/opensec-git/Pi-Bolt pi-bolt:refs/pi-bolt/main`, cherry-pick with `-x`, then delete the ref with `git update-ref -d refs/pi-bolt/main`. Without `--no-tags`, the fetch adds Pi-Bolt's 36 `bolt-v*` tags.

Upstream `b7bb7ca90` (#11968) made `render()` output read-only and gave `Container` and `Box` a child-line cache of their own (`renderChildLines()`). The 2026-11-19 sync ported Pi-Bolt `79406d9a2` (containers keep their lines) onto it as `renderChildren()` and `renderShared()`. Upstream then built the same cache its own way: `cd45ff1aa` (#13060) reuses unchanged children by identity and keeps one array per `Spacer`, `8016c2298` (#13064) keeps a nested plain container's output as a `ChildLines` entry joined once at the outermost container, `a8dce15a0` (#13061) stops sampling a `Box` background on every frame, and `07404b38e` (#13299) reads kept `ChildLines` to anchor the fullscreen scroll position over a width change. The user chose on 2026-12-22 to port onto upstream's design. Of `79406d9a2` only the `Box` repaint of changed child lines stays, and the change reporting moved onto `ChildLines`. Tests read `render()` output and never modify it.

Fork commits the 2026-12-22 sync dropped with that port:

- `perf(tui): a streaming chunk costs the same whatever the length of the reply` (`9bf5e1f50`) kept `LiveLines` that a `Container`, a `Markdown` and a `MouseRegion` changed in place. A `ChildLines` entry must stay unchanged after it is returned, because `ScrollView` reads a kept `ChildLines` after later renders, and `8016c2298` already joins nested containers once.
- `perf(tui): no per-frame copy of a container's children while their lines are unchanged` (`abb20aa14`) changed only `renderChildren()`.
- The `renderChildren()` half of `perf(tui): a streaming frame no longer compares a stable child's lines` (`7ff9e29d1`) took a stable child's new array as changed without comparing it. `ChildLines` compares a new array once and then by identity. Its `lexAddedMarkdown()` change and its streaming test stay.
- `markStableRender()`, `isStableRender()`, `renderSharedLines()`, `renderShared()` and `Box.setBackgroundReported()` went with them. Upstream skips a component that returns the same array it changed in place, so the tests of such components are gone too.

Pi-Bolt performance commits left out, and why:

- `5053b8724` and `42c2eab76` change fullscreen mode only, and `tuiMode` is `regular`.
- `5886ff86b` and `48a88f629` target the models.json validation of an older upstream `model-config.ts`. On the current code, with the 65 KB `models.json`, the compiled validator (about 7 ms) costs no more than `Value.Check` (6 to 10 ms).
- `d6eb4f61b` needs Pi-Bolt's switch from substring to host matching of provider base URLs, which upstream does not have.
- `b8183a712` needs Pi-Bolt's rewrite of `AgentSession._emitExtensionEvent`.
- `587afc211` reused the JSON of long strings in openai-completions requests; Pi-Bolt reverted it in `d23d4c3b4` for the memory it held. Its successors `08d3c1c8f`, `16483320b`, `75c3920c4`, `ff235b1b1`, and `0c66e6831` are ported; on 2026-10-24 every request of a 20-tool-call session on nine providers, Anthropic OAuth through `accounts.ts` included, matched `JSON.stringify` byte for byte.
- `bd6fd0605`, `8dea8b749`, and `d9b8a371d` build each provider's model catalog on first use, which rewrites the generated model data that upstream regenerates every release.
- `0d04707ee`, `1d46e7784`, `68a250c85`, `e831e1439`, `557aa0276`, and `f6236cc0d` change Windows only.
- `bf3253409` diffed only the changed window of an edit. Upstream `d448c51e2` (#11751) diffs only around changes on its own, so the 2026-11-10 sync dropped it.
- `9f740448f` read large files in chunks. Upstream `3a7bb6f48` (#11750) streams the read tool, so the 2026-11-10 sync dropped it. The grep, read and MCP stdio parts of `1f13ad060` gave way the same day to upstream `8da141c2a` (#11705), `3a7bb6f48` and `c158fa2ee`, and the `truncateMiddle` parts of `1f13ad060` and `1962235e0` moved with that function to `packages/mcp/src/output-limit.ts`.
- The `packages/ai/src/models.ts` half of `3cb9dfd36` gave way on 2026-11-25 to upstream `073b0bae8` (#12366), which merges a provider's catalog once per publish. Its `remote-catalog-provider.ts` half stays.
- The bracketed-paste, RPC JSONL reader and Anthropic SSE parts of `1f13ad060` gave way on 2026-11-25 to upstream `da7e26cc8` (#12451), which reads those streams in linear time.
- Upstream `da7e26cc8` added `SseDecoder` in `packages/ai/src/utils/sse.ts`, so the 2026-11-25 sync ported `e374ed16d` onto it instead of keeping Pi-Bolt's `createSseDecoder` and `decodeSseText`. `SseDecoder` takes a `stripLineBom` option that `iterateOpenAIStream` in `packages/ai/src/api/openai-sse.ts` sets, because the OpenAI SDK drops a byte order mark at the start of every line. Pi-Bolt's `test/sse.test.ts` gave way to upstream's, and `test/openai-sse-differential.test.ts` still compares against the SDK's `Stream`.
- Upstream `9e9609216` (#12355) keeps the end of an over-long line followed only by blank lines in `truncateTail`, and the 2026-11-25 sync carried that rule into the single-cut `truncateTail` of `1962235e0`. `referenceTruncateTail` in `test/truncate-fast-path.test.ts` follows upstream's version.
- `94559b68f` and `c9a8e4472` parsed streamed tool-call arguments only when they had grown by an eighth, then without partial-json. Upstream `f715a15c1` (#9265) replaced every provider's streaming parse with `ToolCallArgumentsStream`, so the 2026-10-27 sync dropped both. The streaming parts of `1f13ad060` and `f67707c4c` now build on `ToolCallArgumentsStream`, and the Pi Messages, Mistral, agent proxy and session search changes of `1f13ad060` gave way to upstream's own.
- `3e5e95f92` kept each editor line's wrapped chunks by line index. Upstream `771646c50` (#13054) keeps them in the editor's visual layout, so the 2026-12-22 sync dropped it and kept its test. The standalone-character wrap and trigger check of `804a74ca1` and the line width of `6c51fd9be` run in upstream's `getVisualLayout()` and `isInTriggerContext()`.
- `9aacafaa3`, `1f8f70544` and `d35149cb0` spaced slow frames by three times their duration and drew input frames at once. Upstream `daedfce41` (#13053) spaces content frames by twice the median of their recent cost and keeps input and view frames at once or at 16 ms, so the 2026-12-22 sync dropped all three.
- The session name of `e7c324f10` gave way on 2026-12-22 to upstream `8577533cf` (#13078), which keeps the name between frames. Its session projection stays.
- The `renderShared()` overrides and assistant and user zone copies of `58ad8c568` gave way on 2026-12-22 to upstream's `zoneLines`, `markdownSlots` and self-rendered row cache (`cd45ff1aa`). Its image parts in that cache, the edit row and the collapsed shell preview stay.
- The 2026-12-22 review left these out:
    - `ecc433ccf0`, `cdda041f65`, `a4ca828767`, `367ad6847e`, `b4a35d1920`, `1e3c419c1a`, `5a23ac2edb`, `02601bbaaa`, `1c695680f9`, `f84b3827fc`, `79f4673fa8`, `dbb7cd20e7`, `94dd80ddc9`, `c54ead2005`, `2ca13d75c3`, `0d6062535f`, `431aa6d5a6`, `7a39a0c287`, `fbb95b43d7`, `9c6c3750d0`, `f1f7ae47bc`, `4cf8c740a8`, `d62bc7c58b`, `8b70a64a85`, `4ab5e30562`, `3b89aa80e4`, `b49e0153e9`, `aaa571104f`, `92c346a8ab`, `d7af71861f`, `fe2c89a5cb`, `bbaf23f808`, `a648b3f3db`, `bcdbd73b45`, `d9b3a1068f`, and `b0ecfaf2d9` change Pi-Bolt's runtime, engine, WebKit, Bun, native search, launcher or build, or Windows, macOS and Linux ARM64 only.
    - `2efe96f7f4`, `3662b9116b`, `0429c0e31a`, `b397eff72a`, `50d2b08174`, and `1c062cea01` build on Pi-Bolt's AOT compiler, compiled extension modules, generated validators, lazy module wrappers or Bun patch. `7ba47b547f` changes Windows only.
    - `0e1e14b0a9` and `0c28c2d0ff` build on Pi-Bolt's model catalog built on first use, which the fork left out.
    - `2743cd6361` and `6f1ac18f37` comment on Pi-Bolt's `renderLiveChildren()`, gone with the live lines. `0d82dbd94a` is the fork's dropped `abb20aa14`, and `aeb801f8f3` is the change reporting the fork carries on `ChildLines`.
    - `59a498547e`, `efbe949a4f`, `e355067b10`, and `0ee9059755` build on Pi-Bolt's main-screen frame code (`finishLines()`, written frames, live revisions) that upstream `c4c99adbc` replaced.
    - `5c8a7ae915` builds on the frame spacing of `9aacafaa3`. `fe4064ef7a` bundles that spacing with a footer watcher change whose test needs Pi-Bolt's remote-control interactive mode.
    - `13d1fc749b`, `53f09ead84`, `8a745e05d5`, and `19570168fc` change fullscreen mode, the last bundled with its layout.
    - `e17775b852` rewrites the message conversion of seven provider APIs into Pi-Bolt's request cache, which upstream's own rework of those APIs (`encodeThinkingSignature()`, `transcript.ts`) no longer matches. `f73d7e4a78`, `c901839a2a`, `7b114b50d0`, `748f1a6bef`, `b621b3fb78`, `0309575e69`, `0956306332`, `207cc30f23`, and `65d25c16bf` build on it.
    - `428cbec6f6` skips parsing JSON thinking signatures, which upstream replaced with `encodeThinkingSignature()`. `a16ecfe7f4` keeps each editor line's layout, which upstream `771646c50` (#13054) does.
    - `ea1433d087`, `6c717c9a5a`, `f93711570c`, `9eec90edb3`, `dcdbc7cf9c`, and `5b64feffab` build Pi-Bolt's in-process grep and find with search workers in place of `rg` and `fd`.
    - `512046dc8a` and `c379dd7a5b` change Pi-Bolt's Markdown and `utils.ts`, which diverged from upstream (terminal-text sanitizing, background handling, lazy segmenters). `90d065cb0a`, `bd8b8084c3`, and `c141a70904` build on `512046dc8a`'s tokenizer widths.
    - `d1cf92a786` builds on Pi-Bolt's `applyBackgroundAround()` and Markdown sanitizing, so the `internLine()` part of `e485239dfc` stays out with it. `1ad0463191` builds on Pi-Bolt's `withoutHtmlCommentBlocks()`, `642be389f4` on its prompt-template argument scanner, `89ee57095b` on its Mermaid check over grok-mermaid (upstream renders with lovely-mermaid), `cd2dd0c455` on its lazy interactive mode, `28b8538dbf` on its live lines and Markdown blocks, `75b81658fb` on its write renderer and Markdown fence state, `83d76af9ae` on its shared pool of session append files, and `f61ed1cc49` on its `getDeclaredTools()` in the agent loop. `7f72ad4095` and `1d2a4f49b7` build on Pi-Bolt's growing highlighter, and the fix `dfd82cc44e` follows `7f72ad4095`.
    - `aba4221071`, `39ba75fc7a`, `b88631582f`, `9bf119ca9e`, `34d78d2b07`, `214b375343`, `f54b7dddb4`, `8c2a9c6a22`, `cf682e683c`, and `ad64aa03a8` bundle many areas with AOT shapes, Pi-Bolt-only extensions, fullscreen rows or engine work, and no in-scope part separates cleanly.
    - The fix `fb3ae99a07` builds on Pi-Bolt's terminal-text sanitizing. The 2026-12-22 fix review ported Pi-Bolt's session line repair (`f6003aa9f8` and the fixes after it), `dc6b3d85b4` included.
- The 2026-12-22 fix review went through the 292 Pi-Bolt `fix` commits for coding-agent, tui, ai, agent, mcp, schema and extensions, or with no scope, and left these out:
    - `406f6907ab` (`66c2fa3d7a`), `eca7d8bc00` (`e3bc05e871`), `5cfa02fcb2` (`8a2ebd3854`), `ec64ce1842` (`c60de42e98`), `65478778e8` (`7314819f0f`), `e334a3e55d` (`984cf6643d`), `fa92a51100` (`8ddc44ec8b`), `75fca97687` (`9359adf0c6`), `6127368ecb` (`1c720d2850`), `4bfca79e42` (`1de2d7adea`), `eb7d2b8f83` (`476a303c12`), `68782378e2` (`36be9c612e`), `dfa0080d83` (`27cc6bfc0c`), `d5df0c4165` (`6dfb546785`), `811789be41` (`a7b94a03f0`), `ef5ca8798e` (`9ffd27cfaa`), `751d9ce2de` (`5f960a0e2b`), `1ef2a6b04b` (`cae8d69e57`), `5394a99cb6` (`c8ec752cf9`), `409c25592f` (`f3fa8bd924`), `5f798678f4` (`ed76cca69b`), `773b886c83` (`ae823bc0bb`), `c7d3509933` (`89c921d8b5`), `43456c5e69` (`6c384aa30f`), `5c4614a1c4` (`55a5c69145`), `5429f76e18` (`41da1a524a`), `a3dd1a851f` (`e4ed3d610b`), `b9306bbfba` (`84975815b4`), `f8faa0a068` (`12a7ca7ee5`), and `acd28fb380` (`b9aae35961`) are upstream fixes that upstream already has, each followed by the upstream digest.
    - `3ecd6fdb00` restores fixed summary output caps that upstream removed on purpose (#11036). Upstream `0a4fad5489` (#11712) fits the full output limit into the window with an input-scaled margin instead.
    - `1c67c2e70d`, `7ffd99c4ff`, `a3d4ed486b`, `62be7dafd8`, `562becf935`, `d5f9ca7c2c`, `5f4b53906e`, `20ea410491`, `88415eef5b`, `48e944806a`, `44aee1217f`, `36ffac564f`, `5e92a54545`, `c8b4302793`, `513af5f141`, `75cb450ef1`, `e9ea865909`, `a2836af112`, `2269a9fce2`, `e849471926`, `b33a9420cd`, `2e9033d756`, `f28d3c2132`, and `93e68bc96d` change Pi-Bolt's palette themes, its `/theme` command, its order of custom themes over built-ins, or its `shadedCodeBlocks` setting.
    - `230a54bac7`, `ae3fec56ac`, `23b84e98aa`, `f527ede77d`, `fa1f04df65`, `7407cf116c`, `4686e0095d`, `1c5c69db65`, `17c1d23ad2`, `ecc50fe22b`, `297a4b4bbe`, `89581548db`, `1455e5bced`, `0b5ff09cd3`, `8a70a2ed2c`, `7c7238cf69`, `fcf87de2c3`, `793ab71383`, `74f12893ab`, `560bb1efde`, `14b0e433f5`, `48419901a2`, `47a5662348`, and `41101b9287` change `pi-bolt compile`, its compiled extension modules, its generated validators and schema generator, or its extension bytecode cache.
    - `38bce40cc8`, `73215124d8`, `5c097ac1fd`, `fab609dc1f`, `0cc54a5b96`, `ff88c500b6`, `c86c7113e3`, `3feeddc502`, `6f5d37d612`, `16438e0d69`, `b1a1854f83`, and `547899ceb4` change Pi-Bolt's installer, update channel, releases, rollback, automatic updates, `PIBOLT` mode or version line.
    - `8c4012ce7c`, `a689cadde9`, `1edd5ef687`, `a00d0b0913`, `8a1c48fa9f`, `615f17b71e`, `772a3cc48e`, `b432f97ba8`, `09f259a6bb`, `e1d9abe41b`, `84afa07206`, `598c417861`, `d6cbe370e6`, `f0fab49f21`, `f47fe44717`, `6f44b37120`, `bc6652271b`, `dbb21ed55e`, `0d38a7798b`, `261986c18e`, `51c632f05c`, `f863f5ec1c`, `9a8d6f7d76`, `b3502fc2f9`, `4c54c3784e`, `56e1eedc25`, `bb04367778`, `db257ba9f2`, `234e7dd304`, `fb9e92c628`, `0a75f3e84a`, `c1f11ad7b2`, `ee38392388`, `7facddef28`, `c03971bef6`, `5eb796961a`, `3ac85787b0`, `9984e49902`, `e51eb37c5c`, `b0229133ac`, `54a099f326`, `b8ad916ec9`, `46b46dce10`, `2c65953927`, `59784cacc3`, `a1b5f95ddc`, `6d6f64787e`, `0e4023b4ac`, `48ee74c0f0`, `7291e417ad`, `bf9d02d95b`, `3721e87d0e`, `6c45f28fe7`, and `2b1892a3eb` change Pi-Bolt's remote control, phone relay, mobile UI, extension pages and Herdr reporter.
    - `ec2c3fd1ef`, `ffea7c5d87`, `a532e92af2`, `23f550fd11`, `377df34605`, `5e622135fa`, `50b85ab039`, `29e02203de`, `1a3b7af9cb`, and `ca366c1f42` change Pi-Bolt's subagent event stream (`subagent-stream.ts`).
    - `c046e60601`, `028b4bafa2`, `1db1129b2d`, `e881dd4cec`, `7615a8278a`, and `b40df0bb43` change Pi-Bolt's ACP and MCP server modes.
    - `13c4340e0f`, `5fc3b62def`, `5bae913494`, `aba653ef1d`, `77dba7ede9`, `c9824955f4`, `c9746c819f`, `a19cd5484f`, `47f07a1b6b`, `f2182ff011`, `230b511652`, and `d3e02fc230` change Pi-Bolt's in-process grep and find, its search workers and its regular-expression work bounds.
    - `0596030e90`, `f17f5b3a46`, `9b139a395d`, and `152eb40ce3` build on Pi-Bolt's request cache, its kept SDK clients or its per-session json-body generations. The fork's json-body keeps global generations, which keep two alternating conversations' strings.
    - `820c46a141` and `ea4d3fe1e9` build on Pi-Bolt's Markdown sanitizing and link handling.
    - `1c7ff9c898`, `365fe8406e`, `30f01f7496`, `b0f57b6649`, `35fa52feb7`, `8aa3755cb5`, `25adf2b067`, and `1ffa1f0dfd` give back upstream members of the tool and message rows that Pi-Bolt's row rewrite had removed. The fork keeps upstream's members.
    - `57c5f84b9e`, `ff04b8d4ec`, `7881c9ddcd`, `1e11f79700`, `6ea2816603`, `47997366d6`, and `18f5bba9d6` adapt Pi-Bolt's own tests and generated files after its merges of upstream releases.
    - `27d6744e1e`, `a68a9ff64e`, and `6134b19253` change Windows only, and `387b336dce` and `7b88a48006` Pi-Bolt's macOS spawn helper.
    - `ed188ef91b` and `88f5496bd6` change fullscreen mode only.
    - `db36a9cf6b` builds on Pi-Bolt's lazy interactive mode, `edb3891af9`, `dfce93869a`, and `62b7d4860d` on its bundled skill, `cf52021518` on its benchmark, `6fc70b76fe` on its host matching of base URLs, `5a7d58100f` on its chunked read of large files, `1b57345b36` on its whole-file read of small files, `e80f8b0590` on its fork temporary files, `6e76ca58a0` on its edit normalization caches, `0e6cf6f0ef` (unmerged upstream PR #12325) on its lazy model catalog, `1e95b4c667` on its lazy highlighting, and `1f783e598b` on its standalone-run test.
    - `2922b449f8` and `1e5cf78a6e` build on Pi-Bolt's frame spacing and `requestRenderWithin()`, `4577227ca8`, and `7ad5ff2a5d` on its streaming-argument measuring, `ed7f8e6804`, `47c060f73c`, and `557e7e3cde` on its end-first transcript restore, and `bfc39f4e30` restores a single resend and uncached shell lookups that the fork already has.
    - `03338d9973` and `42a6333a71` change only how fast Pi-Bolt reads Kitty controls and starts.
    - `2829c1819f` and `853839e6f4` add a report of packages npm prunes from Pi's npm root (Pi-Bolt issue #223), which upstream Pi does not install unsaved.
    - `4f4ddf78cd`, `f5aab77ec8`, `5228c5f683`, and `892f403fe7` fix bugs whose Pi-Bolt tests pass on `mahendra`.
    - `b595df5b66`, `fd0c16d707`, and `5fa855741c` bundle several fixes each, either Pi-Bolt ACP mode with hardening of upstream defaults, or upstream issue fixes that share hunks with fixes upstream has. No in-scope part separates cleanly or comes with a failing test.
- `675ec23d4` reused the previous frame's finished line for every unchanged line in regular mode, and the regular-mode part of `804a74ca1` did the same for fake-cursor resolution. Upstream `c4c99adbc` (#12991) reuses every unchanged row above the screen in `prepareFrame()`, tracks Kitty image rows, and resets the reuse in `setShowHardwareCursor()`, so the 2026-12-11 sync dropped `finishLines()` and `resolveFrameFakeCursors()`. The early return of `deleteChangedKittyImages()` with no image shown and both commits' tests stay.

### Bumping an extension package

Edit the version in `packages/coding-agent/bundle/package.json`, then run steps 4 and 5 and commit `package.json` and `package-lock.json`. A package that stops working inside the binary (typically one that resolves files through `import.meta.url` at import time) is replaced by a custom extension under `dotfiles/.pi/agent/extensions/` rather than patched here.

### Changing a custom extension

Edit under `dotfiles/.pi/agent/extensions/`, run steps 4 (the `build:binary` line only) and 5, and commit in dotfiles. Third-party imports a custom extension needs are declared in `packages/coding-agent/bundle/package.json`.

### Bringing a patch back to upstream

Rebase interactively to isolate the commit, `git switch -c <topic> origin/main`, `git cherry-pick <sha>`, push the topic branch to `fork`, and open the pull request against `earendil-works/pi`. When it merges, the next weekly rebase drops the local copy automatically.

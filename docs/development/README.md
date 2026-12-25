# Development

Reference for working on Agentica's code. To run the app, see
[Running Agentica](../running.md); for the workflow, see
[CONTRIBUTING.md](../../CONTRIBUTING.md); for the big picture, see
[ARCHITECTURE.md](../../ARCHITECTURE.md).

## Checks

| Command                   | What it checks                                                                                                                           |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm check`              | Svelte and strict TypeScript                                                                                                             |
| `pnpm lint`               | Oxlint on JavaScript, TypeScript, and Svelte                                                                                             |
| `pnpm format:check`       | Oxfmt formatting of source and Markdown (`pnpm format` fixes it)                                                                         |
| `pnpm check:rust`         | `cargo fmt --check` and Clippy with `-D warnings`, all targets and features                                                              |
| `pnpm test:unit`          | JavaScript unit tests under `node --test` and Vitest (what CI runs)                                                                      |
| `pnpm test:unit:coverage` | Unit tests with lcov reports at `coverage/js.lcov` and `coverage/vitest/lcov.info` (uploaded by the coverage job)                        |
| `pnpm test:rust`          | Rust workspace tests                                                                                                                     |
| `pnpm test`               | Everything: builds protocol and frontend, Rust tests with the embedded UI, then all Node tests including the real HTTP and browser tests |
| `pnpm build`              | Protocol, frontend, and an RPC-only debug backend                                                                                        |
| `pnpm build:desktop`      | Release desktop binary (no installer)                                                                                                    |
| `pnpm package:desktop`    | Desktop installers; pass `--bundles` to pick formats ([details](../running.md#installers))                                               |
| `pnpm build:backend`      | Release backend with the embedded UI                                                                                                     |

Notes:

- On a fresh checkout, run `pnpm -r build` before `pnpm check:rust`; the
  all-features build embeds frontend assets.
- `tests/*.mjs` import `@agentica/protocol` from its built `dist/`. Rebuild
  it after changing the protocol package.
- `pnpm test:unit` runs every `tests/*.test.mjs` with `node --test`, then every
  `tests/*.vitest.mjs` with Vitest. Vitest loads app code through Vite and the
  Svelte plugin (`vitest.config.ts`), so tests that import `.svelte` or
  `.svelte.ts` files, or TypeScript that needs more than type stripping, use the
  `.vitest.mjs` suffix; the rest stay on `node --test`. Tests that need the real
  backend or a browser are named `*.browser.mjs` and run in `pnpm test` (or
  `pnpm test:preview:browser`), so a new unit test file needs no script change.
- `tests/http.browser.mjs` starts the real backend on port 1421 and drives Chrome
  (`CHROME_PATH` overrides the browser). Stop any dev backend first.
- Tests use temporary data directories and never call real agents or paid
  providers.

Run a single test:

```sh
cargo test --locked -p agentica-runtime <name_filter>
node --test --test-name-pattern "<regex>" tests/<file>.test.mjs
pnpm exec vitest run tests/<file>.vitest.mjs -t "<regex>"
```

### Git hooks

`pnpm install` sets `core.hooksPath` to `.githooks`. The pre-commit hook runs
`pnpm format:check`, `pnpm lint`, and `cargo fmt --all --check`.

### CI

[GitHub Actions](../../.github/workflows/ci.yml) runs the checks on pull requests
and on pushes to `main` and `develop`: formatting, lint, type checks, frontend
build, and Node unit tests on Linux, then Rust format, Clippy, unit tests, and a
desktop build. The native job runs only when Rust code, Cargo files, the shared
`tests/fixtures` (Rust tests embed them), `package.json`, the pnpm lockfile, or
the workflow change, and always on `main`. It runs on Linux, plus
Windows and macOS for `main` and pull requests into `main`. The desktop build is a debug
build except on `main`, which does a release build. A coverage job runs on pushes
to `main` and `develop` only: `cargo llvm-cov` covers the Rust runtime, Node's
built-in coverage and Vitest's V8 coverage cover the unit tests, and the lcov
reports are uploaded to Codecov, which serves the README badge. Uploads use GitHub OIDC, so no token is
stored; the Codecov GitHub App must be installed on the repository. A newer push
to a pull request cancels its running workflow; branch pushes are never
cancelled. Tag pushes run no checks, so tag only commits that passed CI on
`main`. On `vX.Y.Z` tags, the [release workflow](../../.github/workflows/release.yml)
builds installers and publishes a release
([how to cut one](../running.md#cutting-a-release)).

Both workflows pin Rust 1.101. They pick up its patch releases, but a newer version
cannot fail the checks by itself. To raise it, in one pull request:

1. Change `dtolnay/rust-toolchain@<version>` in `ci.yml` (twice) and `release.yml`
   (once), and the version named here and in
   [CONTRIBUTING.md](../../CONTRIBUTING.md#setup).
2. Run the CI workflow by hand on the branch (**Actions → CI → Run workflow**). Pull
   requests into `develop` check Rust on Linux only; a manual run adds Windows and
   macOS.
3. Fix any new Clippy warnings on all three.

The pin does not change the Rust on your machine. If `pnpm check:rust` disagrees
with CI, use the same version in this repository
(`rustup override unset` goes back):

```sh
rustup toolchain install 1.101 --component rustfmt,clippy
rustup override set 1.101
```

## Protocol

Every request is a JSON envelope. The schemas are in
[`packages/protocol/src/index.ts`](../../packages/protocol/src/index.ts) and
mirrored in [`contracts.rs`](../../packages/agent-runtime/src/contracts.rs);
[`tests/fixtures`](../../tests/fixtures) holds shared round-trip examples.

```json
{ "protocolVersion": 1, "id": "health-1", "method": "runtime.ping" }
```

```json
{ "protocolVersion": 1, "id": "health-1", "result": { "status": "ok" } }
```

Other methods take `params`:

```json
{
  "protocolVersion": 1,
  "id": "create-1",
  "method": "workspace.create",
  "params": { "name": "Research" }
}
```

- Requests are limited to 16 KiB.
- Mutations name an `expectedRevision` and fail with `CONFLICT` if state moved on.
- Errors for a valid envelope carry the request `id` and a stable code. Invalid
  JSON or an unknown envelope returns an error with a `null` id.

To call the browser-mode backend by hand, start `pnpm dev:backend` and `POST` to
`http://127.0.0.1:1421/rpc` with `Content-Type: application/json`,
`Origin: http://127.0.0.1:1420`, and `Authorization: Bearer <connection key>`.

## Storage

Each workspace is a directory under the data root holding `writer.lock` and
`workspace.sqlite3`. Only the Rust runtime writes them.

- Opening a workspace another process holds fails with `WORKSPACE_LOCKED`.
- A database from a newer or unknown schema fails with `UNSUPPORTED_STORAGE` and
  is left untouched.
- Migrations are `packages/agent-runtime/src/schema_vN.sql`. Bumping the schema
  makes older builds refuse the workspace, so note it in the changelog.

[ADR 0003](../architecture/0003-workspace-storage.md) explains the design.

## Validation records

Manual and end-to-end validation, with dates and evidence:

| Record                                              | Covers                                                                                     |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| [Verification index](verification.md)               | Summary of every validation run                                                            |
| [Canvas Markdown export](canvas-markdown-export.md) | Serializer, Chrome download, native writes; Linux manual checks; macOS and Windows pending |
| [M0-09 Linux](m0-09-linux.md)                       | Desktop and browser launch lifecycle on Linux                                              |
| [M0-11 Linux](m0-11-linux.md)                       | Detached delivery and an RPM package prototype                                             |
| [M1 validation](m1-validation.md)                   | Typed operations and the execution boundary                                                |
| [Windows handoff](windows-validation.md)            | Steps still to run on Windows                                                              |
| [macOS handoff](macos-validation.md)                | Steps still to run on an Apple Silicon Mac                                                 |

Changes review feedback persistence is validated on Linux (Fedora 44) in browser
mode by the `tests/http.browser.mjs` case "review feedback survives browser reload
and backend restart". Desktop restart and close-time flush are not yet validated.

CLI-agent output age was checked by hand on 2026-11-10 on Linux (WSL2) in browser
mode, with a debug `agentica-backend` built with `bundled-frontend`, headless
Chrome, and a real Codex tile that was started but never sent a prompt. The tile
and its assigned task showed `No output yet`, then `Output just now`, then
`Last output 1 min ago` and `2 min ago` once Codex went quiet. Stop removed both.
The age line has no live-region role. Attention replacing the task hint, restart
reset, and desktop mode were not checked in the app; unit and Rust tests cover
the first two.

Chat attachments (document `textStatus`, selected-image input, image budgets) are
covered by automated tests only: `tests/attachments.test.mjs`,
`tests/provider.test.mjs`, `tests/file-types.test.mjs`, and the runtime
`contracts` tests, all with mocked providers.

Browser mode was validated live on Linux (Fedora 44) on 2026-11-01. The test
drove the bundled `agentica-backend` with headless Chromium against Groq's
OpenAI-compatible API:

- Imports stored `complete` for a text PDF and `truncated` for a 15,000-character
  text file. The composer named the partial file and the GIF format limit.
- With "Model accepts images" off for the endpoint, a selected-image prompt was
  blocked with Settings guidance and saved no turn. OpenRouter's catalog
  blocked a text-only model (`recursive/flint-v1.0:free`) the same way, before
  any chat request.
- `qwen/qwen3.8-27b`, with image input declared and canvas tools off, read a
  generated PNG and answered "742 — blue".
- `openai/gpt-oss-120b`, with tools, turned the selected PDF into a reviewed
  note proposal. Applying it created the note and left the PDF's revision and
  text unchanged. Saved turns contained no image data URL.
- Groq's free tier allows 8,000 tokens per minute per model. A tool turn right
  after an image turn on the same model failed with 429, shown as a failed turn.

Not validated: the desktop (Tauri) launch path, a live OpenRouter vision model
(no OpenRouter key was available), the reader's status line in the rendered
app, and toggling the Settings checkbox (the declaration was set through
storage).

Not yet validated anywhere: Windows lifecycle, installers, and system-wide
package installation.

## Licenses

[rust-backend-notices.md](rust-backend-notices.md) lists the licenses of the
Rust dependencies compiled into the backend. Bundled frontend code is in
[THIRD_PARTY_NOTICES.md](../../THIRD_PARTY_NOTICES.md).

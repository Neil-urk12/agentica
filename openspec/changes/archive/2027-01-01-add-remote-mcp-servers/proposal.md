## Why

The canvas agent can use MCP tools only from programs on the user's own computer. Many services now
offer their tools as a remote MCP server instead, and the stdio change left those for later.

## What Changes

- Add remote MCP servers (Streamable HTTP) beside local ones in **Settings › Tools**: a name, an
  address, and optional headers for a token or key.
- Support the current protocol version, 2026-07-28, which has no handshake or sessions, and fall
  back to the handshake for older servers.
- Keep the existing rules: off until enabled, read-only tools only, one switch per tool, a check on
  every call, the same time and size limits, and a log without arguments or results.
- Keep a credential with the server it was entered for: HTTPS only (HTTP on this computer), no
  redirects, headers entered again when the address moves to another origin, and values removed from
  whatever the server sends back.
- Out of scope: browser sign-in (OAuth), the deprecated HTTP+SSE transport, tools that change data,
  per-project servers, and MCP resources, prompts, and input requests.

## Capabilities

### Modified Capabilities

- `mcp-tools`: remote servers and the rules for their credentials.
- `app-settings`: the Tools section adds, lists, and edits remote servers.

## Impact

- Runtime: new `mcp_http.rs`; `mcp.rs` talks to either kind of server; `mcp_store.rs` validates and
  stores both; migration `schema_v20.sql`.
- Protocol: `McpServerSchema` is a union on `transport`; create and update accept `url` and
  `headers`; new limits with their fixture.
- Frontend: `ToolsSettings.svelte`.
- Dependencies: `reqwest` (rustls) becomes a direct dependency of the runtime. The locked version is
  the one `tauri-plugin-http` already brings in.

## Context

`mcp.rs` already separates MCP I/O from the runtime lock and re-checks every call in storage. That
part does not care how a server is reached, so remote servers add a second kind of connection under
the same service.

## Decisions

### D1. The runtime makes the requests

Not the webview: browser mode would need every server to allow its origin, the desktop webview would
need an open HTTP permission, and the token would have to reach the page. It also keeps the
read-only check in one place.

### D2. `reqwest` instead of a hand-written client

TLS, proxies, and HTTP parsing are not worth writing. `reqwest` 0.12 with `rustls` is already locked
and compiled for the desktop app. It is asynchronous, while MCP calls run on blocking threads, so
each connection drives its own small Tokio runtime. That also gives the deadline and the off switch
one place to cut a request short; dropping the request closes its connection.

An MCP SDK crate was considered. It would bring its own transport, lifecycle, and limits beside the
ones the stdio client has.

### D3. Two protocol eras

2026-07-28 removed the handshake, sessions, and server-initiated requests, and most servers in use
are older. The client sends `server/discover` as 2026-07-28. An answer that lists versions, or the
version error with its list, settles it; anything else except a refusal (401, 403, or a redirect)
means an older server, which gets `initialize`. It offers 2025-06-18 there, like the stdio client:
2025-11-25 lets a server close a stream early and expect the client to resume it, which this client
does not do.

Requests that older servers send on a stream are ignored, since the client declares no capability
that allows them. A tool that answers `input_required` is reported as an error.

### D4. Tokens in headers, no browser sign-in yet

The MCP authorization flow needs metadata discovery on up to three hosts, client registration (a
public client document on a site we run, or the deprecated dynamic registration), a local callback,
and refresh tokens to store. That is a change of its own with its own risks. Headers cover services
that issue tokens or keys, and self-hosted servers. A 401 says plainly that sign-in is missing and
what might work instead.

### D5. Where a credential can go

- HTTPS only, because HTTP would show the token and results to the network. Loopback HTTP is
  allowed, without a proxy, for servers on the same computer.
- No redirects. `reqwest` would drop `Authorization` across hosts, but not a custom header such as
  `X-API-Key`, nor the request body.
- An address on another origin needs the headers again. Otherwise an edit would send a saved token
  to a new host without the user seeing it happen.
- The stored address is the parsed one, so an odd spelling shows where it really goes.
- Header names that frame or route a request, and `Mcp-*`, are refused.
- Values are stored in plain text in the workspace database, like variables. A system keychain would
  be better for both and is left as one later change.

Private and link-local addresses are not blocked: the user types the address, company servers live
there, and nothing a server returns can choose where the next request goes.

### D6. What comes back is untrusted

One message may be 1 MiB, the same as for a local server; a stream may carry many within the call's
time limit. Saved values of 8 characters or more are replaced in results, tool descriptions, and
errors, because the model provider never was given them. So are a Basic sign-in's password and cookie
values. Shorter ones are likely settings such as `true`, and replacing those would garble text. Tool
names, input schemas, and protocol versions are kept as sent: a header can hold a plain setting, such
as the name of a tool to offer, and replacing it there would make the tool unusable.

### D7. Header marks

2026-07-28 lets a tool's schema mark arguments to be repeated as `Mcp-Param-*` headers, and requires
clients to do it and to leave out tools whose marks are invalid. The stored schema of the called tool
is read together with the permission check, so a call after a restart needs no new listing.

### D8. Storage

SQLite cannot change the `transport` check in place, so `schema_v20.sql` rebuilds `mcp_server` with
`url` and `headers`. Local servers keep their rows, tools, and switches.

## Risks / Trade-offs

- [A server lies about `readOnlyHint`] Same answer as before: the user's switch is the gate. It
  matters more here, since a remote tool can act on the user's account at that service. The form and
  the guide say to add only trusted servers.
- [The model sends canvas text to a remote server] Inherent in remote tools. Said in the form.
- [Built-in certificate list] Company certificates are refused. Using the system's store would add
  new dependencies; left until someone needs it.

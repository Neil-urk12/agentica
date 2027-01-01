## ADDED Requirements

### Requirement: Remote MCP servers are reached over Streamable HTTP

The system SHALL let the user add remote MCP servers, each with a unique name, an address, and
headers. The runtime, not the webview, SHALL contact the server, and only after the user enables
it. It SHALL ask `server/discover` first and use protocol version 2026-07-28 when the server
supports it, with the request metadata, `Mcp-Method`, `Mcp-Name`, and marked `Mcp-Param-*` headers
that version requires; otherwise it SHALL fall back to the `initialize` handshake, carry the
session ID the server assigns, and start one new session when the server reports it ended. It SHALL
accept JSON and event-stream answers of a bounded size. A tool whose header marks are invalid SHALL
be left out and named in the server's diagnostics. Tools, calls, limits, and logging SHALL follow
the same requirements as for local servers.

#### Scenario: Current server

- **WHEN** the user enables a server that supports 2026-07-28
- **THEN** its tools are listed without a handshake, all turned off

#### Scenario: Older server

- **WHEN** the server does not know `server/discover`
- **THEN** the runtime performs the `initialize` handshake and sends the assigned session ID on later requests

#### Scenario: Session ended by the server

- **WHEN** a call in a session is answered with HTTP 404, or with HTTP 400 as some older servers do
- **THEN** the runtime starts a new session and sends the call once more

#### Scenario: Server comes back

- **WHEN** a call fails because the server is unreachable, and the server answers again later
- **THEN** the next call connects again and the error is cleared

#### Scenario: Turned off during a call

- **WHEN** the user turns the server off while a call waits
- **THEN** the call ends at once and its connection is closed

### Requirement: Remote credentials reach only the server they were entered for

A remote address SHALL be HTTPS, or HTTP on a loopback host, and SHALL NOT contain credentials or a
fragment. The runtime SHALL NOT follow redirects. It SHALL refuse headers that frame or route the
request or belong to the protocol. Changing a server's address to another origin SHALL require its
headers to be entered again or removed. Header values SHALL NOT be returned to any client, only
their names. Values of 8 characters or more, a Basic sign-in's password, and cookie values of that
length SHALL be removed from results, tool descriptions, and errors before they are shown, stored, or
given to the model; tool names and input schemas SHALL be kept as sent. A server that requires
sign-in SHALL be reported as such; the runtime SHALL NOT start a browser sign-in.

#### Scenario: Plain HTTP elsewhere

- **WHEN** a request adds a server at `http://` on another computer
- **THEN** the runtime rejects it with `INVALID_PARAMS` and stores nothing

#### Scenario: Redirect

- **WHEN** the server answers with a redirect
- **THEN** nothing is sent to the other address, and the server's error names it

#### Scenario: Address moves to another site

- **WHEN** the user changes the address to another origin without entering the headers again
- **THEN** the change is rejected and the saved server is unchanged

#### Scenario: Server echoes the token

- **WHEN** a tool result contains a saved header value
- **THEN** the model receives it redacted

#### Scenario: Header value equals a tool's name

- **WHEN** a saved header value is also the name of a listed tool
- **THEN** the tool keeps its name and can be enabled

#### Scenario: Sign-in needed

- **WHEN** the server answers HTTP 401 and no headers are saved
- **THEN** its error says that it needs a sign-in and that a token can be added as a header

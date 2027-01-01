## 1. Protocol and storage

- [x] 1.1 `McpServerSchema` union, `url` and `headers` on create and update, limits and fixture
- [x] 1.2 `schema_v20.sql`, with a test that local servers and their tools survive it
- [x] 1.3 Validate addresses and headers in the runtime; require headers again for another origin

## 2. Client

- [x] 2.1 `mcp_http.rs`: one POST per message, JSON and event-stream answers, size and time limits
- [x] 2.2 `server/discover`, fallback to `initialize`, sessions, one retry when a session ended
- [x] 2.3 Request metadata and mirrored headers; leave out tools with invalid marks
- [x] 2.4 Refuse redirects, explain failures, redact saved values
- [x] 2.5 Use either kind of connection from `mcp.rs`

## 3. Settings

- [x] 3.1 Add, list, edit, and remove remote servers in **Settings › Tools**

## 4. Tests and docs

- [x] 4.1 Runtime tests against servers in the test process: both eras, redirects, failures, stop
- [x] 4.2 Contract, backend HTTP, and rendered-app tests
- [x] 4.3 Changelog, user guide, README, and ARCHITECTURE

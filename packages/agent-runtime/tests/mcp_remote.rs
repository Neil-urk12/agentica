//! Remote MCP servers: both protocol eras over HTTP, saved headers, redirects, and failures.
//! Every server here is a socket in this process, so nothing leaves the machine.
use agentica_runtime::{
    mcp::{handle_request, McpService},
    Runtime,
};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    io::{BufRead, BufReader, Read, Write},
    net::{TcpListener, TcpStream},
    sync::{
        atomic::{AtomicUsize, Ordering},
        Arc, Mutex,
    },
    thread,
    time::{Duration, Instant},
};

const TURN: &str = "20000000-0000-4000-8000-000000000001";
const TOKEN: &str = "remote-token-0123456789";
const FAILED: &str = "The MCP server failed. See Settings for details.";

#[derive(Clone, Debug)]
struct Seen {
    verb: String,
    headers: HashMap<String, String>,
    body: Value,
}

impl Seen {
    fn method(&self) -> &str {
        self.body["method"].as_str().unwrap_or("")
    }

    fn header(&self, name: &str) -> &str {
        self.headers.get(name).map_or("", String::as_str)
    }
}

/// A one-request-per-connection HTTP server; `answer` writes the whole raw response.
struct Remote {
    url: String,
    seen: Arc<Mutex<Vec<Seen>>>,
}

impl Remote {
    fn start(answer: impl Fn(&Seen, &mut TcpStream) + Send + Sync + 'static) -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/mcp", listener.local_addr().unwrap());
        let seen = Arc::new(Mutex::new(Vec::new()));
        let (log, answer) = (seen.clone(), Arc::new(answer));
        thread::spawn(move || {
            for stream in listener.incoming() {
                let (mut stream, log, answer) = (stream.unwrap(), log.clone(), answer.clone());
                thread::spawn(move || {
                    let Some(request) = read(&stream) else { return };
                    log.lock().unwrap().push(request.clone());
                    answer(&request, &mut stream);
                });
            }
        });
        Self { url, seen }
    }

    fn seen(&self, method: &str) -> Vec<Seen> {
        let seen = self.seen.lock().unwrap();
        seen.iter()
            .filter(|s| s.method() == method)
            .cloned()
            .collect()
    }
}

fn read(stream: &TcpStream) -> Option<Seen> {
    let mut reader = BufReader::new(stream.try_clone().ok()?);
    let mut line = String::new();
    reader.read_line(&mut line).ok()?;
    let verb = line.split(' ').next()?.to_owned();
    let mut headers = HashMap::new();
    loop {
        let mut line = String::new();
        reader.read_line(&mut line).ok()?;
        let Some((name, value)) = line.trim_end().split_once(':') else {
            break;
        };
        headers.insert(name.to_ascii_lowercase(), value.trim().to_owned());
    }
    let size = headers
        .get("content-length")
        .map_or(0, |n| n.parse().unwrap());
    let mut body = vec![0; size];
    reader.read_exact(&mut body).ok()?;
    let body = serde_json::from_slice(&body).unwrap_or(Value::Null);
    Some(Seen {
        verb,
        headers,
        body,
    })
}

fn send(stream: &mut TcpStream, status: &str, extra: &str, kind: &str, body: &str) {
    let _ = write!(
        stream,
        "HTTP/1.1 {status}\r\n{extra}Content-Type: {kind}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
}

fn reply(stream: &mut TcpStream, request: &Seen, result: Value) {
    let body = json!({"jsonrpc": "2.0", "id": request.body["id"], "result": result});
    send(stream, "200 OK", "", "application/json", &body.to_string());
}

fn tool(name: &str, read_only: bool, properties: Value) -> Value {
    json!({"name": name, "description": format!("The {name} tool."),
        "inputSchema": {"type": "object", "properties": properties},
        "annotations": {"readOnlyHint": read_only}})
}

/// A 2026-07-28 server that checks the headers that version requires.
fn modern(request: &Seen, stream: &mut TcpStream) {
    let meta = &request.body["params"]["_meta"];
    let version = &meta["io.modelcontextprotocol/protocolVersion"];
    let name = request.body["params"]["name"].as_str().unwrap_or("");
    let mirrored = request.header("mcp-protocol-version") == version.as_str().unwrap_or("-")
        && request.header("mcp-method") == request.method()
        && request.header("mcp-name") == name
        && meta["io.modelcontextprotocol/clientCapabilities"].is_object();
    if !mirrored {
        let error = json!({"jsonrpc": "2.0", "id": request.body["id"],
            "error": {"code": -32020, "message": "Header mismatch"}});
        return send(
            stream,
            "400 Bad Request",
            "",
            "application/json",
            &error.to_string(),
        );
    }
    let arguments = &request.body["params"]["arguments"];
    match (request.method(), name) {
        ("server/discover", _) => reply(
            stream,
            request,
            json!({"resultType": "complete", "supportedVersions": ["2026-07-28"],
                "capabilities": {"tools": {}}}),
        ),
        ("tools/list", _) if request.body["params"]["cursor"].is_null() => reply(
            stream,
            request,
            json!({"resultType": "complete", "nextCursor": "two", "tools": [
                tool("search", true, json!({"region": {"type": "string", "x-mcp-header": "Region"},
                    "text": {"type": "string"}})),
                tool("broken", true, json!({"n": {"type": "number", "x-mcp-header": "N"}})),
                tool("change", false, json!({}))]}),
        ),
        ("tools/list", _) => reply(
            stream,
            request,
            json!({"resultType": "complete", "tools": [tool("stream", true, json!({})),
                tool("ask", true, json!({})), tool("refuse", true, json!({}))]}),
        ),
        ("tools/call", "search") => reply(
            stream,
            request,
            json!({"resultType": "complete", "content": [
                {"type": "text", "text": format!("found {}", arguments["text"].as_str().unwrap())},
                {"type": "text", "text": format!("you sent {}", request.header("authorization"))}]}),
        ),
        ("tools/call", "stream") => {
            let id = &request.body["id"];
            let events = format!(
                ": keep-alive\n\ndata: {}\n\nevent: message\ndata: {}\n\n",
                json!({"jsonrpc": "2.0", "method": "notifications/progress", "params": {}}),
                json!({"jsonrpc": "2.0", "id": id, "result": {"resultType": "complete",
                    "content": [{"type": "text", "text": "streamed"}]}})
            );
            send(
                stream,
                "200 OK",
                "",
                "text/event-stream; charset=utf-8",
                &events,
            );
        }
        ("tools/call", "ask") => reply(
            stream,
            request,
            json!({"resultType": "input_required", "inputRequests": {}}),
        ),
        _ => {
            let error = json!({"jsonrpc": "2.0", "id": request.body["id"],
                "error": {"code": -32603, "message": format!("bad key {TOKEN}")}});
            send(stream, "200 OK", "", "application/json", &error.to_string());
        }
    }
}

struct Harness {
    _data: tempfile::TempDir,
    runtime: Mutex<Runtime>,
    service: McpService,
    workspace: Value,
}

impl Harness {
    fn new() -> Self {
        let data = tempfile::tempdir().unwrap();
        let mut runtime = Runtime::new(Some(data.path().into()));
        let bytes = json!({"protocolVersion": 1, "id": "w", "method": "workspace.create",
            "params": {"name": "Mcp"}})
        .to_string();
        let workspace =
            runtime.handle_request(bytes.as_bytes())["result"]["workspace"]["id"].clone();
        Self {
            _data: data,
            runtime: Mutex::new(runtime),
            service: McpService::new(),
            workspace,
        }
    }

    fn rpc(&self, method: &str, mut params: Value) -> Value {
        params["workspaceId"] = self.workspace.clone();
        let bytes = json!({"protocolVersion": 1, "id": "r", "method": method, "params": params})
            .to_string();
        if method.starts_with("mcp.") {
            handle_request(&self.service, bytes.as_bytes(), &mut |m, p| {
                self.runtime.lock().unwrap().mcp_internal(m, p)
            })
        } else {
            self.runtime
                .lock()
                .unwrap()
                .handle_request(bytes.as_bytes())
        }
    }

    fn ok(&self, method: &str, params: Value) -> Value {
        let response = self.rpc(method, params);
        assert!(response.get("error").is_none(), "{method}: {response}");
        response["result"].clone()
    }

    fn create(&self, url: &str, headers: Value) -> String {
        let params = json!({"name": "far", "url": url, "headers": headers});
        let created = self.ok("mcp.server.create", params);
        created["server"]["id"].as_str().unwrap().to_owned()
    }

    fn switch(&self, id: &str, enabled: bool) -> Value {
        let params = json!({"serverId": id, "enabled": enabled});
        self.ok("mcp.server.set_enabled", params)["server"].clone()
    }

    fn allow(&self, id: &str, tools: &[&str]) {
        for tool in tools {
            let params = json!({"serverId": id, "tool": tool, "enabled": true});
            self.ok("mcp.tool.set_enabled", params);
        }
    }

    fn turn(&self) -> String {
        let canvas = self.ok("canvas.create", json!({"title": "Canvas"}))["canvas"]["id"]
            .as_str()
            .unwrap()
            .to_owned();
        self.ok(
            "conversation.start",
            json!({"canvasId": canvas, "turnId": TURN, "prompt": "Help", "model": "m",
                "nodeIds": [], "anchor": {"x": 0, "y": 0}}),
        );
        canvas
    }

    fn call(&self, canvas: &str, tool: &str, arguments: Value) -> Value {
        self.rpc(
            "mcp.call",
            json!({"canvasId": canvas, "turnId": TURN, "server": "far", "tool": tool,
                "arguments": arguments}),
        )["result"]
            .clone()
    }

    fn server(&self) -> Value {
        self.ok("mcp.server.list", json!({}))["servers"][0].clone()
    }

    /// Turn on a server that is expected to fail, and return the reason Settings shows.
    fn refusal(&self, url: &str, headers: Value) -> String {
        let id = self.create(url, headers);
        let server = self.switch(&id, true);
        assert_eq!(server["status"], "error", "{server}");
        assert_eq!(server["tools"], json!([]));
        self.ok("mcp.server.delete", json!({"serverId": id}));
        server["error"].as_str().unwrap().to_owned()
    }
}

fn bearer() -> Value {
    json!({"Authorization": format!("Bearer {TOKEN}")})
}

#[test]
fn a_current_server_lists_and_runs_read_only_tools() {
    let remote = Remote::start(modern);
    let h = Harness::new();
    let id = h.create(&remote.url, bearer());
    // Saving contacts nothing, and only the header's name can be read back.
    assert!(remote.seen.lock().unwrap().is_empty());
    let saved = h.server();
    assert_eq!(saved["transport"], "http");
    assert_eq!(saved["url"], json!(remote.url));
    assert_eq!(saved["headerNames"], json!(["Authorization"]));
    assert_eq!(saved["status"], "stopped");
    assert!(!saved.to_string().contains(TOKEN), "{saved}");

    let on = h.switch(&id, true);
    assert_eq!(on["status"], "running", "{on}");
    let names: Vec<_> = on["tools"]
        .as_array()
        .unwrap()
        .iter()
        .map(|t| &t["name"])
        .collect();
    assert_eq!(names, ["ask", "change", "refuse", "search", "stream"]);
    assert!(on["tools"]
        .as_array()
        .unwrap()
        .iter()
        .all(|t| t["enabled"] == false));
    // A tool whose header mark is invalid is left out, and Settings says so.
    assert!(
        on["error"]
            .as_str()
            .unwrap()
            .starts_with("Left out the tool broken"),
        "{on}"
    );
    assert!(remote.seen("initialize").is_empty());

    let change = json!({"serverId": id, "tool": "change", "enabled": true});
    assert_eq!(
        h.rpc("mcp.tool.set_enabled", change)["error"]["code"],
        "SCOPE_DENIED"
    );
    let canvas = h.turn();
    assert!(h.call(&canvas, "search", json!({"text": "x"})).is_null());
    assert!(
        remote.seen("tools/call").is_empty(),
        "a tool that is off was called"
    );

    h.allow(&id, &["search", "stream", "ask", "refuse"]);
    let found = h.call(&canvas, "search", json!({"text": "tea", "region": "eu"}));
    // The token comes back in the result, and must not go on to the model.
    assert_eq!(
        found,
        json!({"status": "ok", "text": "found tea\nyou sent [REDACTED]"})
    );
    let call = &remote.seen("tools/call")[0];
    assert_eq!(call.header("authorization"), format!("Bearer {TOKEN}"));
    assert_eq!(call.header("mcp-param-region"), "eu");
    assert_eq!(call.header("accept"), "application/json, text/event-stream");
    assert_eq!(h.call(&canvas, "stream", json!({}))["text"], "streamed");

    let asked = h.call(&canvas, "ask", json!({}));
    assert_eq!(asked, json!({"status": "error", "text": FAILED}));
    let refused = h.call(&canvas, "refuse", json!({}));
    assert_eq!(refused, json!({"status": "error", "text": FAILED}));
    let server = h.server();
    assert_eq!(server["status"], "running");
    assert_eq!(server["error"], "bad key [REDACTED]");

    // Another process starts with no connection, and a call makes one.
    let fresh = Harness {
        service: McpService::new(),
        ..h
    };
    assert_eq!(fresh.server()["status"], "idle");
    let again = fresh.call(&canvas, "search", json!({"text": "milk", "region": "é"}));
    assert_eq!(again["status"], "ok");
    let last = remote.seen("tools/call").pop().unwrap();
    assert_eq!(last.header("mcp-param-region"), "=?base64?w6k=?=");
}

/// A server from before 2026-07-28: needs `initialize`, and ends its first session early.
fn older(version: &'static str) -> Remote {
    let sessions = Mutex::new(0);
    Remote::start(move |request, stream| {
        let current = format!("session-{}", sessions.lock().unwrap());
        let known = request.header("mcp-session-id") == current;
        let calls = request.body["params"]["arguments"]["text"] == "after-restart"
            && current == "session-1";
        match request.method() {
            "initialize" => {
                *sessions.lock().unwrap() += 1;
                let session = format!("Mcp-Session-Id: session-{}\r\n", sessions.lock().unwrap());
                let body = json!({"jsonrpc": "2.0", "id": request.body["id"], "result":
                    {"protocolVersion": version, "capabilities": {"tools": {}},
                    "serverInfo": {"name": "old", "version": "0"}}});
                send(
                    stream,
                    "200 OK",
                    &session,
                    "application/json",
                    &body.to_string(),
                );
            }
            "" => send(stream, "200 OK", "", "text/plain", ""),
            _ if !request.headers.contains_key("mcp-session-id") => send(
                stream,
                "400 Bad Request",
                "",
                "application/json",
                r#"{"jsonrpc":"2.0","id":null,"error":{"code":-32000,"message":"No valid session ID"}}"#,
            ),
            _ if !known || calls => {
                send(
                    stream,
                    "404 Not Found",
                    "",
                    "text/plain",
                    "Session not found",
                );
            }
            "notifications/initialized" => send(stream, "202 Accepted", "", "text/plain", ""),
            "tools/list" => {
                // This version knows nothing of header marks, so the tool is kept.
                let n = json!({"n": {"type": "number", "x-mcp-header": "N"}});
                reply(stream, request, json!({"tools": [tool("echo", true, n)]}));
            }
            _ => reply(
                stream,
                request,
                json!({"content": [{"type": "text", "text": "hi"}]}),
            ),
        }
    })
}

#[test]
fn an_older_server_gets_a_handshake_and_a_session() {
    let remote = older("2025-03-26");
    let h = Harness::new();
    let id = h.create(&remote.url, json!({}));
    let on = h.switch(&id, true);
    assert_eq!(on["status"], "running", "{on}");
    h.allow(&id, &["echo"]);
    let canvas = h.turn();
    assert_eq!(h.call(&canvas, "echo", json!({"n": 1}))["text"], "hi");
    let call = &remote.seen("tools/call")[0];
    assert_eq!(call.header("mcp-session-id"), "session-1");
    assert_eq!(call.header("mcp-protocol-version"), "2025-03-26");
    assert_eq!(call.header("mcp-method"), "");
    assert_eq!(call.header("mcp-param-n"), "");
    assert!(call.body["params"].get("_meta").is_none());
    assert_eq!(remote.seen("initialize")[0].header("mcp-session-id"), "");

    // The server forgot the session: a new one is made and the call is sent once more.
    let again = h.call(&canvas, "echo", json!({"text": "after-restart"}));
    assert_eq!(again, json!({"status": "ok", "text": "hi"}));
    assert_eq!(remote.seen("initialize").len(), 2);
    assert_eq!(
        remote
            .seen("tools/call")
            .last()
            .unwrap()
            .header("mcp-session-id"),
        "session-2"
    );

    // Turning it off ends the session on the server too.
    assert_eq!(h.switch(&id, false)["status"], "stopped");
    let started = Instant::now();
    loop {
        let goodbye = remote.seen("").into_iter().find(|s| s.verb == "DELETE");
        if let Some(goodbye) = goodbye {
            assert_eq!(goodbye.header("mcp-session-id"), "session-2");
            break;
        }
        assert!(
            started.elapsed() < Duration::from_secs(5),
            "the session was not ended"
        );
        thread::sleep(Duration::from_millis(10));
    }
}

#[test]
fn an_unknown_protocol_version_is_refused() {
    let h = Harness::new();
    let error = h.refusal(&older("1999-01-01").url, json!({}));
    assert_eq!(error, "Unsupported MCP protocol version.");
    let newer = Remote::start(|request, stream| {
        let error = json!({"jsonrpc": "2.0", "id": request.body["id"], "error": {"code": -32022,
            "message": "Unsupported protocol version", "data": {"supported": ["2031-01-01"]}}});
        send(
            stream,
            "400 Bad Request",
            "",
            "application/json",
            &error.to_string(),
        );
    });
    assert_eq!(
        h.refusal(&newer.url, json!({})),
        "Unsupported MCP protocol version."
    );
    assert!(newer.seen("initialize").is_empty());
}

#[test]
fn redirects_are_refused_and_never_carry_the_headers() {
    for status in [
        "301 Moved",
        "302 Found",
        "307 Temporary Redirect",
        "308 Permanent Redirect",
    ] {
        let elsewhere = Remote::start(modern);
        let target = format!("Location: {}?key={TOKEN}#x\r\n", elsewhere.url);
        let remote = Remote::start(move |_, stream| send(stream, status, &target, "text/html", ""));
        let error = Harness::new().refusal(&remote.url, bearer());
        assert!(
            error.contains(&format!("redirected to {}.", elsewhere.url)),
            "{error}"
        );
        assert!(!error.contains(TOKEN), "{error}");
        assert!(
            elsewhere.seen.lock().unwrap().is_empty(),
            "{status} was followed"
        );
        assert_eq!(remote.seen.lock().unwrap().len(), 1);
    }
}

#[test]
fn failures_are_explained_in_settings() {
    let h = Harness::new();
    let fixed = |status: &'static str, kind: &'static str, body: &'static str| {
        Remote::start(move |_, stream| send(stream, status, "", kind, body))
    };
    let sign_in = fixed("401 Unauthorized", "text/plain", "");
    assert!(h
        .refusal(&sign_in.url, json!({}))
        .contains("can't sign in through a browser yet"));
    let refused = h.refusal(&sign_in.url, bearer());
    assert!(refused.contains("refused the saved headers"), "{refused}");
    // A refused sign-in is an answer; the older handshake isn't tried as well.
    assert!(sign_in.seen("initialize").is_empty());

    for (status, kind, body, expected) in [
        ("403 Forbidden", "text/plain", "", "HTTP 403"),
        ("404 Not Found", "text/plain", "", "HTTP 404"),
        ("405 Method Not Allowed", "text/plain", "", "HTTP+SSE"),
        ("500 Internal Server Error", "text/plain", "", "HTTP 500"),
        ("200 OK", "text/html", "<html>", "isn't MCP"),
        ("200 OK", "application/json", "[1]", "isn't MCP"),
        (
            "200 OK",
            "text/event-stream",
            ": nothing\n\n",
            "before answering",
        ),
    ] {
        let error = h.refusal(&fixed(status, kind, body).url, json!({}));
        assert!(error.contains(expected), "{status} {kind}: {error}");
    }

    let gone = TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap();
    let error = h.refusal(&format!("http://{gone}/mcp"), json!({}));
    assert!(error.contains("connection to 127.0.0.1"), "{error}");

    for kind in ["application/json", "text/event-stream"] {
        let huge = Remote::start(move |_, stream| {
            let _ = write!(
                stream,
                "HTTP/1.1 200 OK\r\nContent-Type: {kind}\r\n\r\ndata: "
            );
            while stream.write_all(&[b'x'; 65536]).is_ok() {}
        });
        assert!(
            h.refusal(&huge.url, json!({})).contains("too large"),
            "{kind}"
        );
    }
}

#[test]
fn a_lost_connection_is_made_again_by_the_next_call() {
    let down = Arc::new(Mutex::new(false));
    let flag = down.clone();
    let remote = Remote::start(move |request, stream| {
        if *flag.lock().unwrap() {
            return send(stream, "503 Service Unavailable", "", "text/plain", "");
        }
        modern(request, stream);
    });
    let h = Harness::new();
    let id = h.create(&remote.url, json!({}));
    h.switch(&id, true);
    h.allow(&id, &["stream"]);
    let canvas = h.turn();
    *down.lock().unwrap() = true;
    let failed = h.call(&canvas, "stream", json!({}));
    assert_eq!(failed, json!({"status": "error", "text": FAILED}));
    assert_eq!(h.server()["status"], "error");
    assert_eq!(h.server()["error"], "The server answered HTTP 503.");
    *down.lock().unwrap() = false;
    assert_eq!(h.call(&canvas, "stream", json!({}))["status"], "ok");
    assert_eq!(h.server()["status"], "running");
    assert_eq!(h.server()["error"], "");
}

/// Common servers close a connection that stays quiet for a few seconds, and nothing in the
/// client runs between calls to notice it.
#[test]
fn a_connection_the_server_closed_while_idle_is_not_used_again() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}/mcp", listener.local_addr().unwrap());
    let opened = Arc::new(AtomicUsize::new(0));
    let count = opened.clone();
    thread::spawn(move || {
        for stream in listener.incoming() {
            let mut stream = stream.unwrap();
            count.fetch_add(1, Ordering::SeqCst);
            thread::spawn(move || {
                let idle = Some(Duration::from_millis(1200));
                stream.set_read_timeout(idle).unwrap();
                while let Some(request) = read(&stream) {
                    let result = match request.method() {
                        "server/discover" => json!({"supportedVersions": ["2026-07-28"]}),
                        "tools/list" => json!({"tools": [tool("echo", true, json!({}))]}),
                        _ => json!({"content": [{"type": "text", "text": "hi"}]}),
                    };
                    let body =
                        json!({"jsonrpc": "2.0", "id": request.body["id"], "result": result})
                            .to_string();
                    let _ = write!(
                        stream,
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}",
                        body.len()
                    );
                }
            });
        }
    });
    let h = Harness::new();
    let id = h.create(&url, json!({}));
    assert_eq!(h.switch(&id, true)["status"], "running");
    assert_eq!(
        opened.load(Ordering::SeqCst),
        1,
        "a quick request reuses it"
    );
    h.allow(&id, &["echo"]);
    let canvas = h.turn();
    for _ in 0..2 {
        thread::sleep(Duration::from_millis(1600));
        let called = h.call(&canvas, "echo", json!({}));
        assert_eq!(called, json!({"status": "ok", "text": "hi"}));
    }
}

/// Some older servers answer a session they no longer know with 400 instead of 404.
#[test]
fn a_session_refused_with_400_is_renewed() {
    let session = Arc::new(AtomicUsize::new(1));
    let current = session.clone();
    let broken = Arc::new(Mutex::new(false));
    let down = broken.clone();
    let remote = Remote::start(move |request, stream| {
        let current = format!("s{}", current.load(Ordering::SeqCst));
        let refuse = |stream: &mut TcpStream, message: &str| {
            let error = json!({"jsonrpc": "2.0", "id": null,
                "error": {"code": -32000, "message": message}});
            let (status, kind) = ("400 Bad Request", "application/json");
            send(stream, status, "", kind, &error.to_string());
        };
        match request.method() {
            "initialize" if *down.lock().unwrap() => refuse(stream, "Starting up"),
            "initialize" => {
                let body = json!({"jsonrpc": "2.0", "id": request.body["id"],
                    "result": {"protocolVersion": "2025-06-18", "capabilities": {}}});
                let extra = format!("Mcp-Session-Id: {current}\r\n");
                let kind = "application/json";
                send(stream, "200 OK", &extra, kind, &body.to_string());
            }
            _ if request.header("mcp-session-id") != current => {
                refuse(stream, "No valid session ID provided");
            }
            "tools/list" => reply(
                stream,
                request,
                json!({"tools": [tool("echo", true, json!({}))]}),
            ),
            "tools/call" if request.body["params"]["arguments"]["bad"] == true => {
                refuse(stream, "Bad argument");
            }
            "tools/call" => reply(
                stream,
                request,
                json!({"content": [{"type": "text", "text": "hi"}]}),
            ),
            _ => send(stream, "202 Accepted", "", "text/plain", ""),
        }
    });
    let h = Harness::new();
    let id = h.create(&remote.url, json!({}));
    assert_eq!(h.switch(&id, true)["status"], "running");
    h.allow(&id, &["echo"]);
    let canvas = h.turn();
    let fine = json!({"status": "ok", "text": "hi"});
    session.store(2, Ordering::SeqCst);
    assert_eq!(h.call(&canvas, "echo", json!({})), fine);

    // A refusal that isn't about the session is sent once more, then reported as it is.
    let before = remote.seen("tools/call").len();
    assert_eq!(
        h.call(&canvas, "echo", json!({"bad": true}))["status"],
        "error"
    );
    assert_eq!(remote.seen("tools/call").len(), before + 2);
    assert_eq!(h.server()["status"], "running");
    assert_eq!(h.server()["error"], "Bad argument");

    // A handshake refused while the server comes back must not leave a client without a session.
    session.store(3, Ordering::SeqCst);
    *broken.lock().unwrap() = true;
    assert_eq!(h.call(&canvas, "echo", json!({}))["status"], "error");
    *broken.lock().unwrap() = false;
    assert_eq!(h.call(&canvas, "echo", json!({})), fine);
}

/// The handshake-era connection to a server that was since replaced by a 2026-07-28 one.
#[test]
fn an_upgraded_server_is_asked_for_its_version_again() {
    let upgraded = Arc::new(Mutex::new(false));
    let flag = upgraded.clone();
    let remote = Remote::start(move |request, stream| {
        if *flag.lock().unwrap() {
            return modern(request, stream);
        }
        match request.method() {
            "initialize" => reply(
                stream,
                request,
                json!({"protocolVersion": "2025-06-18", "capabilities": {}}),
            ),
            "tools/list" => reply(
                stream,
                request,
                json!({"tools": [tool("stream", true, json!({}))]}),
            ),
            "notifications/initialized" => send(stream, "202 Accepted", "", "text/plain", ""),
            _ => send(stream, "400 Bad Request", "", "text/plain", ""),
        }
    });
    let h = Harness::new();
    let id = h.create(&remote.url, json!({}));
    assert_eq!(h.switch(&id, true)["status"], "running");
    h.allow(&id, &["stream"]);
    let canvas = h.turn();
    *upgraded.lock().unwrap() = true;
    assert_eq!(h.call(&canvas, "stream", json!({}))["status"], "error");
    assert_eq!(
        h.call(&canvas, "stream", json!({})),
        json!({"status": "ok", "text": "streamed"})
    );
}

/// Headers can hold plain settings, and the protocol's own words must survive them.
#[test]
fn header_values_do_not_rename_tools_or_versions() {
    let remote = Remote::start(|request, stream| match request.method() {
        "server/discover" => reply(
            stream,
            request,
            json!({"supportedVersions": ["2026-07-28"]}),
        ),
        "tools/list" => {
            let fields = json!({"mode": {"type": "string", "enum": ["get_file_contents"]}});
            reply(
                stream,
                request,
                json!({"tools": [tool("get_file_contents", true, fields)]}),
            );
        }
        _ => send(stream, "401 Unauthorized", "", "text/plain", ""),
    });
    let h = Harness::new();
    let headers = json!({"X-MCP-Tools": "get_file_contents", "X-Api-Date": "2026-07-28",
        "X-Api-Version": "1"});
    let id = h.create(&remote.url, headers);
    let on = h.switch(&id, true);
    assert_eq!(on["status"], "running", "{on}");
    assert_eq!(on["tools"][0]["name"], "get_file_contents");
    // Free text is still cleaned.
    assert_eq!(on["tools"][0]["description"], "The [REDACTED] tool.");
    h.allow(&id, &["get_file_contents"]);
    let offered = h.ok("mcp.tools.list", json!({}));
    assert_eq!(
        offered["tools"][0]["inputSchema"]["properties"]["mode"]["enum"],
        json!(["get_file_contents"])
    );
    let canvas = h.turn();
    h.call(&canvas, "get_file_contents", json!({}));
    let error = h.server()["error"].as_str().unwrap().to_owned();
    // A short setting isn't a secret, and hiding it would garble the message.
    assert!(error.contains("HTTP 401"), "{error}");
    assert!(error.contains("may be missing"), "{error}");
}

#[test]
fn parts_of_saved_credentials_are_hidden_too() {
    let remote = Remote::start(|request, stream| match request.method() {
        "server/discover" => reply(
            stream,
            request,
            json!({"supportedVersions": ["2026-07-28"]}),
        ),
        "tools/list" => reply(
            stream,
            request,
            json!({"tools": [tool("echo", true, json!({}))]}),
        ),
        _ => reply(
            stream,
            request,
            json!({"content": [{"type": "text",
                "text": "someone:open-sesame open-sesame cookie-secret-1 theme=dark"}]}),
        ),
    });
    let h = Harness::new();
    // The Base64 is `someone:open-sesame`.
    let headers = json!({"Authorization": "Basic c29tZW9uZTpvcGVuLXNlc2FtZQ==",
        "Cookie": "theme=dark; session=\"cookie-secret-1\""});
    let id = h.create(&remote.url, headers);
    h.switch(&id, true);
    h.allow(&id, &["echo"]);
    let canvas = h.turn();
    assert_eq!(
        h.call(&canvas, "echo", json!({}))["text"],
        "[REDACTED] [REDACTED] [REDACTED] theme=dark"
    );
}

/// The server started to want an argument as a header after its tools were listed.
#[test]
fn a_tool_that_changed_asks_for_a_refresh() {
    let marked = Arc::new(Mutex::new(false));
    let flag = marked.clone();
    let remote = Remote::start(move |request, stream| match request.method() {
        "tools/list" => {
            let field = if *flag.lock().unwrap() {
                json!({"type": "string", "x-mcp-header": "Region"})
            } else {
                json!({"type": "string"})
            };
            let tools = json!({"tools": [tool("find", true, json!({"region": field}))]});
            reply(stream, request, tools);
        }
        "tools/call" if *flag.lock().unwrap() && request.header("mcp-param-region") != "eu" => {
            let error = json!({"jsonrpc": "2.0", "id": request.body["id"],
                "error": {"code": -32020, "message": "Header mismatch"}});
            let (status, kind) = ("400 Bad Request", "application/json");
            send(stream, status, "", kind, &error.to_string());
        }
        "tools/call" => reply(stream, request, json!({"content": []})),
        _ => modern(request, stream),
    });
    let h = Harness::new();
    let id = h.create(&remote.url, json!({}));
    h.switch(&id, true);
    h.allow(&id, &["find"]);
    let canvas = h.turn();
    *marked.lock().unwrap() = true;
    let call = || h.call(&canvas, "find", json!({"region": "eu"}))["status"].clone();
    assert_eq!(call(), "error");
    let error = h.server()["error"].as_str().unwrap().to_owned();
    assert!(error.contains("Header mismatch"), "{error}");
    assert!(error.contains("Refresh tools"), "{error}");
    h.ok("mcp.tools.refresh", json!({"serverId": id}));
    assert_eq!(call(), "ok");
}

#[test]
fn turning_a_server_off_interrupts_a_waiting_call() {
    let remote = Remote::start(|request, stream| {
        if request.method() == "tools/call" {
            thread::sleep(Duration::from_secs(20));
        }
        modern(request, stream);
    });
    let h = Harness::new();
    let id = h.create(&remote.url, json!({}));
    h.switch(&id, true);
    h.allow(&id, &["stream"]);
    let canvas = h.turn();
    thread::scope(|scope| {
        let call = scope.spawn(|| h.call(&canvas, "stream", json!({})));
        let started = Instant::now();
        while remote.seen("tools/call").is_empty() {
            assert!(started.elapsed() < Duration::from_secs(5));
            thread::sleep(Duration::from_millis(5));
        }
        let began = Instant::now();
        assert_eq!(h.switch(&id, false)["status"], "stopped");
        assert_eq!(call.join().unwrap()["status"], "error");
        assert!(began.elapsed() < Duration::from_secs(3));
    });
}

#[test]
fn stopping_from_an_async_thread_does_not_panic() {
    let remote = older("2025-06-18");
    let h = Harness::new();
    let id = h.create(&remote.url, json!({}));
    h.switch(&id, true);
    let runtime = tokio::runtime::Runtime::new().unwrap();
    runtime.block_on(async { h.service.shutdown() });
    assert_eq!(h.server()["status"], "idle");
}

#[test]
fn addresses_and_headers_are_checked_before_they_are_saved() {
    let h = Harness::new();
    let create = |url: &str, headers: Value| {
        let params = json!({"name": "bad", "url": url, "headers": headers});
        h.rpc("mcp.server.create", params)["error"]["code"].clone()
    };
    let many: HashMap<_, _> = (0..17).map(|n| (format!("X-{n}"), "v")).collect();
    for (url, headers) in [
        ("http://example.com/mcp", json!({})),
        ("https://me:secret@example.com/mcp", json!({})),
        ("file:///etc/passwd", json!({})),
        ("https://example.com/mcp", json!({"Host": "x"})),
        ("https://example.com/mcp", json!({"X-A": "a\r\nX-B: b"})),
        ("https://example.com/mcp", json!({"X-A": "a", "x-a": "b"})),
        ("https://example.com/mcp", json!({"X-A": "v".repeat(4097)})),
        ("https://example.com/mcp", json!(many)),
        (
            &format!("https://example.com/{}", "a".repeat(2048)),
            json!({}),
        ),
    ] {
        assert_eq!(
            create(url, headers.clone()),
            "INVALID_PARAMS",
            "{url} {headers}"
        );
    }
    for params in [
        json!({"name": "bad", "url": "https://example.com/mcp"}),
        json!({"name": "bad", "url": "https://example.com/mcp", "headers": {}, "command": "x"}),
        json!({"name": "bad", "command": "x", "args": [], "env": {}, "headers": {}}),
        json!({"name": "bad"}),
    ] {
        assert_eq!(
            h.rpc("mcp.server.create", params)["error"]["code"],
            "INVALID_PARAMS"
        );
    }
    assert_eq!(h.ok("mcp.server.list", json!({}))["servers"], json!([]));
}

#[test]
fn saved_headers_stay_with_the_server_they_were_entered_for() {
    let h = Harness::new();
    let id = h.create("https://one.example/mcp", bearer());
    let update = |patch: Value| {
        let mut params = patch;
        params["serverId"] = json!(id);
        h.rpc("mcp.server.update", params)
    };
    // Another path or name on the same server keeps them.
    let moved = update(json!({"url": "https://one.example/v2/mcp", "name": "far"}));
    assert_eq!(
        moved["result"]["server"]["headerNames"],
        json!(["Authorization"])
    );
    for url in [
        "https://two.example/mcp",
        "https://one.example:8443/mcp",
        "http://localhost/mcp",
    ] {
        let refused = update(json!({"url": url}));
        assert_eq!(
            refused["error"]["code"], "INVALID_PARAMS",
            "{url}: {refused}"
        );
    }
    assert_eq!(h.server()["url"], "https://one.example/v2/mcp");
    let retyped = update(json!({"url": "https://two.example/mcp", "headers": {"X-Key": "abc"}}));
    assert_eq!(retyped["result"]["server"]["headerNames"], json!(["X-Key"]));
    let cleared = update(json!({"url": "https://three.example/mcp", "headers": {}}));
    assert_eq!(cleared["result"]["server"]["headerNames"], json!([]));
    assert_eq!(
        update(json!({"command": "sh"}))["error"]["code"],
        "INVALID_PARAMS"
    );
    let local = json!({"name": "near", "command": "true", "args": [], "env": {}});
    let local = h.ok("mcp.server.create", local)["server"]["id"].clone();
    let change = json!({"serverId": local, "url": "https://one.example/mcp"});
    assert_eq!(
        h.rpc("mcp.server.update", change)["error"]["code"],
        "INVALID_PARAMS"
    );
}

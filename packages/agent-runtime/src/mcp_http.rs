//! Streamable HTTP side of the MCP client: one remote server, one POST per message.
//!
//! Two protocol eras share the transport. A modern server (2026-07-28) is stateless and gets
//! its version and mirrored headers on every request; an older one needs the `initialize`
//! handshake and may hand out a session ID. `connect` finds out which by asking
//! `server/discover` first, as the specification describes.
//!
//! The address is the user's, but everything that comes back is the server's: redirects are
//! refused so saved headers never follow one, bodies are bounded, and saved header values are
//! taken out of the text it sends.
use std::{
    collections::{BTreeMap, HashSet},
    error::Error,
    future::Future,
    net::IpAddr,
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc,
    },
    thread,
    time::{Duration, Instant},
};

use base64::{engine::general_purpose::STANDARD, Engine};
use reqwest::{
    header::{HeaderMap, HeaderName, HeaderValue, ACCEPT, CONTENT_TYPE, LOCATION},
    redirect::Policy,
    Client, Response, StatusCode,
};
use serde_json::{json, Value};
use url::{Host, Url};

use super::{Fail, HANDSHAKE_TIMEOUT, IO_POLL, KNOWN_PROTOCOLS, LINE_CAP, PROTOCOL};

const MODERN: &str = "2026-07-28";
const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
const GOODBYE_TIMEOUT: Duration = Duration::from_secs(3);
/// Nothing reads a pooled connection between calls, so a server that closed it goes unnoticed
/// and the next call is lost. Common servers close idle ones after 2 to 75 seconds.
const IDLE_TIMEOUT: Duration = Duration::from_secs(1);
/// Shorter header values ("1", "true") are settings, and replacing them would garble text.
const SECRET_MIN: usize = 8;
const REDACTED: &str = "[REDACTED]";
const MIRROR: &str = "x-mcp-header";
/// JSON-RPC codes only a 2026-07-28 server sends.
const HEADER_MISMATCH: i64 = -32020;
const MISSING_CAPABILITY: i64 = -32021;
const UNSUPPORTED_VERSION: i64 = -32022;
const MAX_SAFE_INTEGER: u64 = (1 << 53) - 1;

/// Headers the transport sets itself, or that would change how the request is framed or routed.
const RESERVED: &[&str] = &[
    "accept",
    "accept-encoding",
    "connection",
    "content-encoding",
    "content-length",
    "content-type",
    "expect",
    "host",
    "keep-alive",
    "proxy-authorization",
    "proxy-connection",
    "te",
    "trailer",
    "transfer-encoding",
    "upgrade",
];

/// The address of a remote server as it will be contacted, or why it is refused.
///
/// Plain HTTP is for this computer only: anywhere else it would show the saved headers and
/// every result to the network in between.
pub(crate) fn endpoint(text: &str) -> Result<Url, &'static str> {
    if text
        .chars()
        .any(|c| c.is_control() || c.is_whitespace() || c == '\\')
    {
        return Err("The address can't contain spaces, control characters, or backslashes.");
    }
    let url = Url::parse(text)
        .map_err(|_| "Enter the server's full address, such as https://example.com/mcp.")?;
    match url.scheme() {
        "https" => {}
        "http" if is_local(&url) => {}
        "http" => return Err("Use https://. Plain http:// works only for this computer."),
        _ => return Err("The address must start with https://."),
    }
    if url.host().is_none() {
        return Err("Enter the server's full address, such as https://example.com/mcp.");
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err("Put the sign-in in a header, not in the address.");
    }
    if url.fragment().is_some() {
        return Err("The address can't contain a # part.");
    }
    Ok(url)
}

fn is_local(url: &Url) -> bool {
    match url.host() {
        Some(Host::Domain(name)) => name == "localhost",
        Some(Host::Ipv4(ip)) => IpAddr::V4(ip).is_loopback(),
        Some(Host::Ipv6(ip)) => IpAddr::V6(ip).is_loopback(),
        None => false,
    }
}

/// Why a saved header is refused, if it is.
pub(crate) fn header_problem(name: &str, value: &str) -> Option<&'static str> {
    let Ok(parsed) = HeaderName::from_bytes(name.as_bytes()) else {
        return Some("Header names can only use letters, digits, and symbols such as - and _.");
    };
    if RESERVED.contains(&parsed.as_str()) || parsed.as_str().starts_with("mcp-") {
        return Some("Agentica sets that header itself, so it can't be changed.");
    }
    let printable = value.bytes().all(|b| (0x20..0x7f).contains(&b));
    if value.is_empty() || !printable || value.trim() != value {
        return Some(
            "Header values need at least one character, in plain ASCII with no line breaks.",
        );
    }
    None
}

/// Values to hide for these headers: each whole value, what follows its first word (a token
/// without its `Bearer`), what a Basic sign-in decodes to, and the values of cookies.
pub(crate) fn header_secrets(headers: &BTreeMap<String, String>) -> Vec<String> {
    let mut secrets = Vec::new();
    for (name, value) in headers {
        secrets.push(value.clone());
        if let Some((scheme, token)) = value.split_once(' ') {
            let token = token.trim();
            secrets.push(token.to_owned());
            if scheme.eq_ignore_ascii_case("basic") {
                let pair = STANDARD.decode(token).ok().map(String::from_utf8);
                if let Some(Ok(pair)) = pair {
                    if let Some((_, password)) = pair.split_once(':') {
                        secrets.push(password.to_owned());
                    }
                    secrets.push(pair);
                }
            }
        }
        if name.eq_ignore_ascii_case("cookie") {
            let values = value.split(';').filter_map(|pair| pair.split_once('='));
            secrets.extend(values.map(|(_, value)| value.trim().trim_matches('"').to_owned()));
        }
    }
    secrets.retain(|secret| secret.len() >= SECRET_MIN);
    secrets
}

enum Era {
    Modern,
    /// The version `initialize` settled on.
    Older(String),
}

struct Reply {
    status: StatusCode,
    headers: HeaderMap,
    /// The JSON-RPC answer, when the body held one.
    message: Option<Value>,
}

pub(super) struct HttpClient {
    /// Drives this client's I/O on the calling thread. `None` only while dropping.
    io: Option<tokio::runtime::Runtime>,
    http: Client,
    url: Url,
    headers: HeaderMap,
    secrets: Vec<String>,
    era: Era,
    session: Option<HeaderValue>,
    next_id: u64,
    stop: Arc<AtomicU64>,
    generation: u64,
}

impl Drop for HttpClient {
    fn drop(&mut self) {
        // Hosts may drop a client on an async thread, where waiting for a runtime panics.
        if let Some(io) = self.io.take() {
            io.shutdown_background();
        }
        // An older server keeps a session until it is told otherwise. Best effort, and never
        // waited for: turning a server off must not depend on that server answering.
        if let Some(session) = self.session.take() {
            let (url, mut headers) = (self.url.clone(), self.headers.clone());
            headers.insert("mcp-session-id", session);
            if let Era::Older(version) = &self.era {
                if let Ok(version) = HeaderValue::from_str(version) {
                    headers.insert("mcp-protocol-version", version);
                }
            }
            thread::spawn(move || {
                let (Ok(io), Ok(http)) = (runtime(), client(&url)) else {
                    return;
                };
                let request = http.delete(url).headers(headers).timeout(GOODBYE_TIMEOUT);
                // `send` arms its timer at once, so it has to be called inside the runtime.
                let _ = io.block_on(async { request.send().await });
                io.shutdown_background();
            });
        }
    }
}

fn runtime() -> std::io::Result<tokio::runtime::Runtime> {
    tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
}

fn client(url: &Url) -> reqwest::Result<Client> {
    let mut builder = Client::builder()
        .user_agent(concat!("agentica/", env!("CARGO_PKG_VERSION")))
        // A redirect could carry the saved headers, or the model's arguments, somewhere else.
        .redirect(Policy::none())
        .referer(false)
        .connect_timeout(CONNECT_TIMEOUT)
        .pool_idle_timeout(IDLE_TIMEOUT);
    if is_local(url) {
        // `HTTP_PROXY` must not send plain local traffic through another machine.
        builder = builder.no_proxy();
    }
    builder.build()
}

impl HttpClient {
    /// Reach the server and agree on a protocol version.
    pub(super) fn connect(
        url: &str,
        headers: &BTreeMap<String, String>,
        stop: Arc<AtomicU64>,
        generation: u64,
    ) -> Result<Self, Fail> {
        let url = endpoint(url).map_err(|problem| Fail::Remote(problem.into()))?;
        let mut saved = HeaderMap::new();
        for (name, value) in headers {
            let (Ok(name), Ok(mut value)) = (
                HeaderName::from_bytes(name.as_bytes()),
                HeaderValue::from_str(value),
            ) else {
                return Err(Fail::Remote("A saved header can't be sent.".into()));
            };
            value.set_sensitive(true);
            saved.insert(name, value);
        }
        let mut secrets = header_secrets(headers);
        secrets.sort_by_key(|secret| std::cmp::Reverse(secret.len()));
        let broken = |error: String| Fail::Remote(format!("Cannot start the connection: {error}"));
        let mut this = Self {
            io: Some(runtime().map_err(|error| broken(error.to_string()))?),
            http: client(&url).map_err(|error| broken(error.to_string()))?,
            url,
            headers: saved,
            secrets,
            era: Era::Modern,
            session: None,
            next_id: 0,
            stop,
            generation,
        };
        this.negotiate()?;
        Ok(this)
    }

    fn negotiate(&mut self) -> Result<(), Fail> {
        let deadline = Instant::now() + HANDSHAKE_TIMEOUT;
        let reply = self.exchange("server/discover", json!({}), HeaderMap::new(), deadline)?;
        if let Some(fail) = self.refusal(&reply) {
            return Err(fail);
        }
        let message = reply.message.unwrap_or(Value::Null);
        let code = message["error"]["code"].as_i64();
        let supported = match code {
            Some(UNSUPPORTED_VERSION) => &message["error"]["data"]["supported"],
            Some(HEADER_MISMATCH | MISSING_CAPABILITY) => {
                return Err(self.rpc_error(&message["error"]))
            }
            _ => &message["result"]["supportedVersions"],
        };
        let Some(supported) = supported.as_array() else {
            // Not an answer a modern server gives, whatever its status: an older server.
            return self.initialize(Instant::now() + HANDSHAKE_TIMEOUT);
        };
        let speaks = |version: &str| supported.iter().any(|v| v == version);
        if speaks(MODERN) && code.is_none() {
            return Ok(());
        }
        if KNOWN_PROTOCOLS.iter().any(|version| speaks(version)) {
            return self.initialize(Instant::now() + HANDSHAKE_TIMEOUT);
        }
        Err(Fail::Remote("Unsupported MCP protocol version.".into()))
    }

    /// The handshake of protocol versions before 2026-07-28.
    fn initialize(&mut self, deadline: Instant) -> Result<(), Fail> {
        self.session = None;
        self.era = Era::Older(PROTOCOL.into());
        let params = json!({"protocolVersion": PROTOCOL, "capabilities": {},
            "clientInfo": client_info()});
        let reply = self.exchange("initialize", params, HeaderMap::new(), deadline)?;
        let session = reply.headers.get("mcp-session-id").cloned();
        let result = self.result(reply)?;
        let version = result["protocolVersion"].as_str().unwrap_or("");
        if !KNOWN_PROTOCOLS.contains(&version) {
            return Err(Fail::Remote("Unsupported MCP protocol version.".into()));
        }
        self.era = Era::Older(version.into());
        self.session = session.map(|mut session| {
            session.set_sensitive(true);
            session
        });
        let body = json!({"jsonrpc": "2.0", "method": "notifications/initialized"});
        let reply = self.post(&body, None, HeaderMap::new(), deadline)?;
        if reply.status.is_success() {
            Ok(())
        } else {
            Err(self.failure(&reply))
        }
    }

    /// One request and its result. `schema` is the called tool's input schema, whose marked
    /// arguments a modern server also expects as headers.
    pub(super) fn request(
        &mut self,
        method: &str,
        params: Value,
        schema: Option<&Value>,
        timeout: Duration,
    ) -> Result<Value, Fail> {
        let deadline = Instant::now() + timeout;
        let mut extra = HeaderMap::new();
        if matches!(self.era, Era::Modern) {
            if let Some(name) = params["name"].as_str() {
                extra.insert("mcp-name", encoded(name)?);
            }
            if let Some(schema) = schema {
                mirror(schema, &params["arguments"], &mut extra)?;
            }
        }
        let mut reply = self.exchange(method, params.clone(), extra.clone(), deadline)?;
        // A 404 for a session means it ended; some older servers say 400 instead. Neither ran
        // the request. A 400 about something else is the answer again in the new session.
        let ended = matches!(
            reply.status,
            StatusCode::NOT_FOUND | StatusCode::BAD_REQUEST
        );
        if ended && self.session.is_some() {
            self.initialize(deadline).map_err(|fail| match fail {
                // Without a session this client is of no use, so the next call starts over.
                Fail::Rpc(text) => Fail::Remote(text),
                fail => fail,
            })?;
            reply = self.exchange(method, params, extra, deadline)?;
        }
        let mut result = self.result(reply)?;
        if method == "tools/list" {
            // Names and schemas are how a tool is called, so only its description is cleaned.
            for tool in result["tools"].as_array_mut().into_iter().flatten() {
                if let Some(text) = tool.get_mut("description") {
                    self.scrub(text);
                }
            }
        } else {
            self.scrub(&mut result);
        }
        // Older servers leave `resultType` out, which means the result is complete.
        if result["resultType"] == json!("input_required") {
            return Err(Fail::Rpc(
                "This tool asked for more input, which Agentica can't give it.".into(),
            ));
        }
        Ok(result)
    }

    pub(super) fn mirrors_arguments(&self) -> bool {
        matches!(self.era, Era::Modern)
    }

    fn exchange(
        &mut self,
        method: &str,
        mut params: Value,
        mut extra: HeaderMap,
        deadline: Instant,
    ) -> Result<Reply, Fail> {
        self.next_id += 1;
        if matches!(self.era, Era::Modern) {
            params["_meta"] = json!({
                "io.modelcontextprotocol/protocolVersion": MODERN,
                "io.modelcontextprotocol/clientInfo": client_info(),
                "io.modelcontextprotocol/clientCapabilities": {},
            });
            extra.insert("mcp-method", encoded(method)?);
        }
        let body =
            json!({"jsonrpc": "2.0", "id": self.next_id, "method": method, "params": params});
        self.post(&body, Some(self.next_id), extra, deadline)
    }

    /// Send one message. With an `id` the answer to it is read; otherwise only the status is.
    fn post(
        &self,
        body: &Value,
        id: Option<u64>,
        extra: HeaderMap,
        deadline: Instant,
    ) -> Result<Reply, Fail> {
        let mut headers = self.headers.clone();
        headers.extend(extra);
        headers.insert(
            ACCEPT,
            HeaderValue::from_static("application/json, text/event-stream"),
        );
        headers.insert(CONTENT_TYPE, HeaderValue::from_static("application/json"));
        let version = match &self.era {
            Era::Modern => Some(MODERN),
            // Nothing is settled yet while `initialize` itself is sent.
            Era::Older(_) if body["method"] == "initialize" => None,
            Era::Older(version) => Some(version.as_str()),
        };
        if let Some(version) = version {
            headers.insert("mcp-protocol-version", encoded(version)?);
        }
        if let Some(session) = &self.session {
            headers.insert("mcp-session-id", session.clone());
        }
        let request = self
            .http
            .post(self.url.clone())
            .headers(headers)
            .body(body.to_string());
        self.wait(deadline, async {
            let response = request.send().await.map_err(|error| self.lost(error))?;
            let (status, headers) = (response.status(), response.headers().clone());
            let message = match id {
                Some(id) => self.answer(response, id).await?,
                None => None,
            };
            Ok(Reply {
                status,
                headers,
                message,
            })
        })
    }

    /// Run `work` until it ends, the deadline passes, or the server is turned off. Dropping
    /// the work closes its connection, which is how a modern server learns of a cancellation.
    fn wait<T>(
        &self,
        deadline: Instant,
        work: impl Future<Output = Result<T, Fail>>,
    ) -> Result<T, Fail> {
        let io = self.io.as_ref().expect("present until drop");
        io.block_on(async {
            let stopped = async {
                while self.stop.load(Ordering::Acquire) == self.generation {
                    tokio::time::sleep(IO_POLL).await;
                }
            };
            tokio::select! {
                biased;
                _ = stopped => Err(Fail::Exited),
                result = tokio::time::timeout_at(deadline.into(), work) => {
                    result.unwrap_or(Err(Fail::Timeout))
                }
            }
        })
    }

    async fn answer(&self, mut response: Response, id: u64) -> Result<Option<Value>, Fail> {
        let too_large = || Fail::Remote("The server's answer was too large.".into());
        let streamed = response
            .headers()
            .get(CONTENT_TYPE)
            .and_then(|kind| kind.to_str().ok())
            .is_some_and(|kind| {
                let kind = kind.split(';').next().unwrap_or("").trim();
                kind.eq_ignore_ascii_case("text/event-stream")
            });
        if streamed && response.status().is_success() {
            let mut events = Events::default();
            loop {
                let chunk = response.chunk().await.map_err(|error| self.lost(error))?;
                let messages = match &chunk {
                    Some(chunk) => events.push(chunk).ok_or_else(too_large)?,
                    None => events.finish(),
                };
                // Progress and log notifications come first. Requests from older servers are
                // left unanswered: this client declares no capability that allows them.
                let mut answers = messages.into_iter().filter(|m| is_answer(m, id));
                if let Some(message) = answers.next() {
                    return Ok(Some(message));
                }
                if chunk.is_none() {
                    return Err(Fail::Remote(
                        "The server closed the connection before answering.".into(),
                    ));
                }
            }
        }
        let mut body = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(|error| self.lost(error))? {
            if body.len() + chunk.len() > LINE_CAP {
                // An oversized error page still has a status worth reporting.
                if response.status().is_success() {
                    return Err(too_large());
                }
                return Ok(None);
            }
            body.extend_from_slice(&chunk);
        }
        // A refusal may not know which request it refuses, so its ID is not compared.
        Ok(serde_json::from_slice::<Value>(&body).ok().filter(|m| {
            is_answer(m, id) || (!response.status().is_success() && m["error"].is_object())
        }))
    }

    /// The result of a reply, or what went wrong in words for Settings.
    fn result(&self, reply: Reply) -> Result<Value, Fail> {
        if let Some(fail) = self.refusal(&reply) {
            return Err(fail);
        }
        if let Some(message) = &reply.message {
            let error = &message["error"];
            if error["code"].as_i64() == Some(UNSUPPORTED_VERSION) {
                // The server changed since it was asked; reconnecting asks it again.
                return Err(Fail::Remote("Unsupported MCP protocol version.".into()));
            }
            if error["code"].as_i64() == Some(HEADER_MISMATCH) {
                let text = self.rpc_error(error).message();
                return Err(match self.era {
                    Era::Modern => Fail::Rpc(format!(
                        "{text}\nThe tool may have changed. Use Refresh tools, then try again."
                    )),
                    // Only a 2026-07-28 server says this, so this one was upgraded.
                    Era::Older(_) => Fail::Remote(text),
                });
            }
            if error.is_object() {
                return Err(self.rpc_error(error));
            }
            if reply.status.is_success() {
                return Ok(message["result"].clone());
            }
        }
        Err(self.failure(&reply))
    }

    fn failure(&self, reply: &Reply) -> Fail {
        if let Some(fail) = self.refusal(reply) {
            return fail;
        }
        Fail::Remote(match reply.status {
            status if status.is_success() => {
                "The server's answer isn't MCP. Check the address.".into()
            }
            StatusCode::NOT_FOUND | StatusCode::METHOD_NOT_ALLOWED => format!(
                "The server answered HTTP {}. Check the address. Servers that only speak the older HTTP+SSE transport aren't supported.",
                reply.status.as_u16()
            ),
            status => format!("The server answered HTTP {}.", status.as_u16()),
        })
    }

    /// Answers that mean the same whatever was asked: sign-in, access, and redirects.
    fn refusal(&self, reply: &Reply) -> Option<Fail> {
        let text = match reply.status {
            StatusCode::UNAUTHORIZED if self.headers.is_empty() => {
                "The server needs a sign-in (HTTP 401). Agentica can't sign in through a browser yet. If the server accepts an access token or key, add it as a header.".into()
            }
            StatusCode::UNAUTHORIZED => {
                "The server refused the saved headers (HTTP 401). The token or key may be missing, wrong, or expired. Agentica can't sign in through a browser yet.".into()
            }
            StatusCode::FORBIDDEN => {
                "The server refused access (HTTP 403). The token or key may not allow this.".into()
            }
            status if status.is_redirection() => {
                let target = reply
                    .headers
                    .get(LOCATION)
                    .and_then(|location| location.to_str().ok())
                    .and_then(|location| self.url.join(location).ok());
                let to = target.map_or(String::new(), |mut url| {
                    url.set_query(None);
                    url.set_fragment(None);
                    let _ = url.set_username("");
                    let _ = url.set_password(None);
                    format!(" to {url}")
                });
                format!("The server redirected{to}. Agentica doesn't follow redirects, so your headers can't end up elsewhere. Change the address if you trust that one.")
            }
            _ => return None,
        };
        Some(Fail::Remote(self.scrub_text(text)))
    }

    fn lost(&self, error: reqwest::Error) -> Fail {
        if error.is_timeout() {
            return Fail::Timeout;
        }
        // The innermost cause is the useful one ("Connection refused", "invalid peer certificate").
        let error = error.without_url();
        let mut cause: &dyn Error = &error;
        while let Some(inner) = cause.source() {
            cause = inner;
        }
        let host = self.url.host_str().unwrap_or("the server");
        Fail::Remote(format!(
            "Lost or couldn't open the connection to {host}: {cause}"
        ))
    }

    fn scrub_text(&self, mut text: String) -> String {
        for secret in &self.secrets {
            if text.contains(secret.as_str()) {
                text = text.replace(secret.as_str(), REDACTED);
            }
        }
        text
    }

    /// Take saved header values out of what the server says, results included: the model
    /// provider is a third party that was never given them.
    fn scrub(&self, value: &mut Value) {
        match value {
            Value::String(text) => *text = self.scrub_text(std::mem::take(text)),
            Value::Array(items) => items.iter_mut().for_each(|item| self.scrub(item)),
            Value::Object(fields) => fields.values_mut().for_each(|item| self.scrub(item)),
            _ => {}
        }
    }

    fn rpc_error(&self, error: &Value) -> Fail {
        let text = error["message"]
            .as_str()
            .unwrap_or("The server returned an error.");
        Fail::Rpc(self.scrub_text(text.to_owned()))
    }
}

fn client_info() -> Value {
    json!({"name": "agentica", "version": env!("CARGO_PKG_VERSION")})
}

fn is_answer(message: &Value, id: u64) -> bool {
    message["id"] == json!(id) && (message.get("result").is_some() || message["error"].is_object())
}

/// A value as MCP puts it in a header: as is when it is plain ASCII, otherwise marked Base64.
fn encoded(text: &str) -> Result<HeaderValue, Fail> {
    let plain = text.bytes().all(|b| (0x20..0x7f).contains(&b))
        && text.trim() == text
        && !(text.starts_with("=?base64?") && text.ends_with("?="));
    let value = if plain {
        HeaderValue::from_str(text)
    } else {
        HeaderValue::from_str(&format!("=?base64?{}?=", STANDARD.encode(text)))
    };
    value.map_err(|_| Fail::Rpc("A value can't be sent as a header.".into()))
}

/// Where a tool's schema asks for an argument to be repeated as a header.
struct Mirrored {
    name: HeaderName,
    path: Vec<String>,
}

/// Every `x-mcp-header` in a schema, or why the tool must be left out.
fn mirrored(schema: &Value) -> Result<Vec<Mirrored>, &'static str> {
    /// `path` is `None` below anything but plain `properties`, where no mark is allowed.
    fn walk(
        schema: &Value,
        path: Option<&[String]>,
        found: &mut Vec<Mirrored>,
    ) -> Result<(), &'static str> {
        let Some(fields) = schema.as_object() else {
            if let Some(items) = schema.as_array() {
                for item in items {
                    walk(item, None, found)?;
                }
            }
            return Ok(());
        };
        if let Some(mark) = fields.get(MIRROR) {
            let path = path
                .filter(|path| !path.is_empty())
                .ok_or("it marks a header where the argument can't be found")?;
            let name = mark
                .as_str()
                .filter(|name| !name.is_empty())
                .and_then(|name| HeaderName::try_from(format!("mcp-param-{name}")).ok())
                .ok_or("it asks for an invalid header name")?;
            let kinds: Vec<&Value> = match &fields.get("type") {
                Some(Value::Array(kinds)) => kinds.iter().collect(),
                Some(kind) => vec![kind],
                None => Vec::new(),
            };
            let simple = |kind: &&Value| {
                matches!(
                    kind.as_str(),
                    Some("string" | "integer" | "boolean" | "null")
                )
            };
            if kinds.is_empty() || !kinds.iter().all(simple) {
                return Err("it marks an argument that isn't text, a whole number, or a yes or no");
            }
            found.push(Mirrored {
                name,
                path: path.to_vec(),
            });
        }
        for (key, child) in fields {
            match key.as_str() {
                // Data, not schemas.
                "const" | "default" | "enum" | "examples" => {}
                "properties" | "patternProperties" | "$defs" | "definitions"
                | "dependentSchemas" => {
                    // The keys here are names, so an argument called "x-mcp-header" is fine.
                    for (name, child) in child.as_object().into_iter().flatten() {
                        let below = path.filter(|_| key == "properties").map(|path| {
                            let mut below = path.to_vec();
                            below.push(name.clone());
                            below
                        });
                        walk(child, below.as_deref(), found)?;
                    }
                }
                _ => walk(child, None, found)?,
            }
        }
        Ok(())
    }
    let mut found = Vec::new();
    walk(schema, Some(&[]), &mut found)?;
    let mut names = HashSet::new();
    if found.iter().all(|mark| names.insert(mark.name.clone())) {
        Ok(found)
    } else {
        Err("it asks for the same header twice")
    }
}

/// Why a modern server's tool can't be called over HTTP, if it can't.
pub(super) fn unusable(schema: &Value) -> Option<&'static str> {
    mirrored(schema).err()
}

fn mirror(schema: &Value, arguments: &Value, headers: &mut HeaderMap) -> Result<(), Fail> {
    let marks = mirrored(schema)
        .map_err(|reason| Fail::Rpc(format!("This tool can't be called: {reason}.")))?;
    for mark in marks {
        let mut value = arguments;
        for step in &mark.path {
            value = &value[step.as_str()];
        }
        let text = match value {
            Value::Null => continue,
            Value::String(text) => text.clone(),
            Value::Bool(flag) => flag.to_string(),
            Value::Number(number) => number
                .as_i64()
                .or_else(|| {
                    number
                        .as_f64()
                        .filter(|n| n.fract() == 0.0)
                        .map(|n| n as i64)
                })
                .filter(|n| n.unsigned_abs() <= MAX_SAFE_INTEGER)
                .map(|n| n.to_string())
                .ok_or_else(|| Fail::Rpc("A number argument can't be sent as a header.".into()))?,
            _ => {
                return Err(Fail::Rpc(
                    "An argument this tool needs as a header has the wrong type.".into(),
                ))
            }
        };
        headers.insert(mark.name, encoded(&text)?);
    }
    Ok(())
}

/// Server-sent events, reduced to the JSON each one carries.
#[derive(Default)]
struct Events {
    line: Vec<u8>,
    data: Vec<u8>,
    /// Events of another type than `message` carry no JSON-RPC.
    other: bool,
    /// The last byte was a carriage return, so a line feed right after it ends no new line.
    after_return: bool,
}

impl Events {
    /// Messages completed by these bytes; `None` once one is larger than the client accepts.
    fn push(&mut self, bytes: &[u8]) -> Option<Vec<Value>> {
        let mut messages = Vec::new();
        for &byte in bytes {
            let after_return = std::mem::replace(&mut self.after_return, byte == b'\r');
            match byte {
                b'\n' if after_return => {}
                b'\n' | b'\r' => messages.extend(self.end_line()),
                _ => self.line.push(byte),
            }
            if self.line.len() + self.data.len() > LINE_CAP {
                return None;
            }
        }
        Some(messages)
    }

    fn end_line(&mut self) -> Option<Value> {
        let line = std::mem::take(&mut self.line);
        if line.is_empty() {
            return self.end_event();
        }
        let line = line.strip_prefix("\u{feff}".as_bytes()).unwrap_or(&line);
        let at = line.iter().position(|&b| b == b':').unwrap_or(line.len());
        let value = line.get(at + 1..).unwrap_or(b"");
        let value = value.strip_prefix(b" ").unwrap_or(value);
        match &line[..at] {
            b"data" => {
                self.data.extend_from_slice(value);
                self.data.push(b'\n');
            }
            b"event" => self.other = value != b"message",
            // Comments keep the connection open; IDs and retry times are for resuming.
            _ => {}
        }
        None
    }

    fn end_event(&mut self) -> Option<Value> {
        let data = std::mem::take(&mut self.data);
        let other = std::mem::take(&mut self.other);
        (!other)
            .then(|| serde_json::from_slice(&data).ok())
            .flatten()
    }

    /// The last event, when the server closed the stream without ending it.
    fn finish(&mut self) -> Vec<Value> {
        let last_line = self.end_line();
        last_line.or_else(|| self.end_event()).into_iter().collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_https_or_this_computer_is_contacted() {
        for ok in [
            "https://example.com/mcp",
            "https://10.0.0.5:8443/mcp?team=a",
            "http://localhost:3000/mcp",
            "http://127.0.0.1:3000",
            "http://[::1]:3000/mcp",
        ] {
            assert!(endpoint(ok).is_ok(), "{ok}");
        }
        for bad in [
            "",
            "example.com/mcp",
            "http://example.com/mcp",
            "http://192.168.1.4/mcp",
            "http://localhost.example.com/mcp",
            "http://127.0.0.1.example.com/mcp",
            "http://0.0.0.0:3000/mcp",
            "https://user:pass@example.com/mcp",
            "https://token@example.com/mcp",
            "https://example.com/mcp#part",
            "https://exam ple.com/",
            "https://example.com/\nmcp",
            "https:\\\\example.com",
            "file:///etc/passwd",
            "ftp://example.com/",
        ] {
            assert!(endpoint(bad).is_err(), "{bad}");
        }
        // What is stored is what is contacted, so lookalike spellings show their real form.
        assert_eq!(
            endpoint("http://2130706433/mcp").unwrap().as_str(),
            "http://127.0.0.1/mcp"
        );
    }

    #[test]
    fn headers_that_frame_or_split_a_request_are_refused() {
        assert_eq!(header_problem("Authorization", "Bearer abc"), None);
        assert_eq!(header_problem("X-API-Key", "abc"), None);
        for (name, value) in [
            ("Host", "other.example"),
            ("content-length", "0"),
            ("Transfer-Encoding", "chunked"),
            ("Mcp-Session-Id", "x"),
            ("bad name", "x"),
            ("", "x"),
            ("X-Ok", ""),
            ("X-Ok", " padded"),
            ("X-Ok", "a\r\nHost: other.example"),
            ("X-Ok", "é"),
        ] {
            assert!(header_problem(name, value).is_some(), "{name}: {value:?}");
        }
    }

    #[test]
    fn values_are_encoded_as_the_specification_shows() {
        for (value, header) in [
            ("us-west1", "us-west1"),
            ("Hello, 世界", "=?base64?SGVsbG8sIOS4lueVjA==?="),
            (" padded ", "=?base64?IHBhZGRlZCA=?="),
            ("line1\nline2", "=?base64?bGluZTEKbGluZTI=?="),
            ("=?base64?literal?=", "=?base64?PT9iYXNlNjQ/bGl0ZXJhbD89?="),
        ] {
            assert!(encoded(value).is_ok_and(|v| v == header), "{value}");
        }
    }

    #[test]
    fn marked_arguments_become_headers_and_bad_marks_leave_the_tool_out() {
        let schema = json!({"type": "object", "properties": {
            "region": {"type": "string", "x-mcp-header": "Region"},
            "x-mcp-header": {"type": "string"},
            "page": {"type": "object", "properties": {
                "size": {"type": ["integer", "null"], "x-mcp-header": "Page-Size"}}},
            "dry": {"type": "boolean", "x-mcp-header": "Dry"},
            "left": {"type": "string", "x-mcp-header": "Left"}}});
        let mut headers = HeaderMap::new();
        let arguments = json!({"region": "eu", "page": {"size": 42.0}, "dry": false, "left": null});
        assert!(mirror(&schema, &arguments, &mut headers).is_ok());
        assert_eq!(headers.len(), 3);
        assert_eq!(headers["mcp-param-region"], "eu");
        assert_eq!(headers["mcp-param-page-size"], "42");
        assert_eq!(headers["mcp-param-dry"], "false");
        assert!(mirror(&schema, &json!({"region": ["a"]}), &mut headers).is_err());
        for size in [json!(1.5), json!(-1e30), json!(i64::MIN), json!(1u64 << 53)] {
            let arguments = json!({"page": {"size": size}});
            assert!(mirror(&schema, &arguments, &mut headers).is_err());
        }

        let property = |schema: Value| json!({"type": "object", "properties": {"a": schema}});
        for bad in [
            json!({"type": "object", "x-mcp-header": "Root"}),
            property(json!({"type": "string", "x-mcp-header": ""})),
            property(json!({"type": "string", "x-mcp-header": "a b"})),
            property(json!({"type": "string", "x-mcp-header": "a\r\nb"})),
            property(json!({"type": "number", "x-mcp-header": "N"})),
            property(json!({"x-mcp-header": "N"})),
            property(json!({"type": "array", "items": {"type": "string", "x-mcp-header": "N"}})),
            property(json!({"anyOf": [{"type": "string", "x-mcp-header": "N"}]})),
            json!({"$defs": {"a": {"type": "string", "x-mcp-header": "N"}}}),
            json!({"properties": {"a": {"type": "string", "x-mcp-header": "N"},
                "b": {"type": "string", "x-mcp-header": "n"}}}),
        ] {
            assert!(unusable(&bad).is_some(), "{bad}");
        }
    }

    #[test]
    fn a_silent_server_times_out_and_its_connection_is_closed() {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/mcp", listener.local_addr().unwrap());
        let server = thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let _ = stream.read(&mut [0; 4096]).unwrap();
            let body = r#"{"jsonrpc":"2.0","id":1,"result":{"supportedVersions":["2026-07-28"]}}"#;
            let head = "HTTP/1.1 200 OK\r\nContent-Type: application/json";
            write!(
                stream,
                "{head}\r\nContent-Length: {}\r\n\r\n{body}",
                body.len()
            )
            .unwrap();
            // The same connection carries the next request, which never gets an answer.
            assert!(stream.read(&mut [0; 4096]).unwrap() > 0);
            stream
                .set_read_timeout(Some(Duration::from_secs(5)))
                .unwrap();
            stream.read(&mut [0; 1]).unwrap()
        });
        let mut client = HttpClient::connect(&url, &BTreeMap::new(), Arc::default(), 0)
            .unwrap_or_else(|fail| panic!("{}", fail.message()));
        let started = Instant::now();
        let wait = Duration::from_millis(100);
        let outcome = client.request("tools/call", json!({"name": "slow"}), None, wait);
        assert!(matches!(outcome, Err(Fail::Timeout)));
        assert!(started.elapsed() < Duration::from_secs(3));
        drop(client);
        assert_eq!(server.join().unwrap(), 0, "the connection was left open");
    }

    #[test]
    fn events_are_read_across_chunks_line_endings_and_comments() {
        for ending in ["\n", "\r\n", "\r"] {
            let text = [
                ": keep-alive",
                "event: message",
                "data: {\"a\":",
                "data: \"é\"}",
                "",
                "event: ping",
                "data: {\"skipped\":1}",
                "",
                "id: 7",
                "data:",
                "",
                "data: {\"b\":2}",
                "",
                "",
            ]
            .join(ending);
            for size in [1, 2, 5, 1000] {
                let mut events = Events::default();
                let mut seen = Vec::new();
                for chunk in text.as_bytes().chunks(size) {
                    seen.extend(events.push(chunk).unwrap());
                }
                seen.extend(events.finish());
                assert_eq!(
                    seen,
                    [json!({"a": "é"}), json!({"b": 2})],
                    "{ending:?} {size}"
                );
            }
        }
        let mut cut = Events::default();
        assert_eq!(cut.push(b"data: {\"c\":3}"), Some(vec![]));
        assert_eq!(cut.finish(), [json!({"c": 3})]);
        // Neither one endless line nor endless lines are buffered.
        assert!(Events::default().push(&vec![b'x'; LINE_CAP + 1]).is_none());
        assert!(Events::default()
            .push(&b"data: xxxxxxxx\n".repeat(LINE_CAP / 8))
            .is_none());
    }
}

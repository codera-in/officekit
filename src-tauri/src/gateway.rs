//! The local API as the page sees it: a loopback listener in the app process.
//!
//! It checks who is asking, answers the routes the app owns, and streams everything else to the
//! Python API on its private port. A request that arrives while Python is stopped starts it and waits.
//! Nothing here logs a body, a query, a token or a file name.

use std::convert::Infallible;
use std::sync::Arc;
use std::time::Duration;

use http_body_util::{combinators::UnsyncBoxBody, BodyExt, Full, LengthLimitError, Limited};
use hyper::body::{Body as _, Bytes, Incoming};
use hyper::header::{self, HeaderMap, HeaderName, HeaderValue};
use hyper::service::service_fn;
use hyper::{Method, Request, Response, StatusCode, Uri};
use hyper_util::rt::TokioIo;
use serde_json::{json, Value};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{OwnedSemaphorePermit, Semaphore};

use crate::backend::Backend;

const ACCEPT_RETRY: Duration = Duration::from_millis(100);
/// Requests handed to Python at the same time, each until its answer has been passed on.
const MAX_IN_FLIGHT: usize = 64;
/// The largest body read for a route the app answers itself.
const MAX_NATIVE_BODY_BYTES: usize = 64 * 1024 * 1024;

const TRUSTED_ORIGINS: [&str; 3] = [
    "tauri://localhost",
    "http://tauri.localhost",
    "http://127.0.0.1:8000",
];
const NATIVE_GRANT: HeaderName = HeaderName::from_static("x-officekit-native-grant");
/// Headers that describe one connection, not the request or response.
const HOP_BY_HOP: [HeaderName; 8] = [
    header::CONNECTION,
    HeaderName::from_static("keep-alive"),
    header::PROXY_AUTHENTICATE,
    header::PROXY_AUTHORIZATION,
    header::TE,
    header::TRAILER,
    header::TRANSFER_ENCODING,
    header::UPGRADE,
];

type BoxError = Box<dyn std::error::Error + Send + Sync>;
type Body = UnsyncBoxBody<Bytes, BoxError>;

/// Answers a route the app owns, from method, path with query, and JSON body, with a status and a
/// JSON answer. Runs on a blocking thread.
pub type NativeRoutes = dyn Fn(&str, &str, Option<&Value>) -> (u16, Value) + Send + Sync;

/// Whether the app answers a request, from method and path.
pub type OwnsRoute = dyn Fn(&str, &str) -> bool + Send + Sync;

/// What agents may do: their own token, and the routes it opens, by method and path.
pub struct AgentAccess {
    pub token: String,
    pub allows: fn(&str, &str) -> bool,
}

pub struct Gateway {
    token: String,
    agents: Option<AgentAccess>,
    /// Whether the native grant is passed on. Only the app itself has one.
    keeps_grant: bool,
    backend: Arc<Backend>,
    in_flight: Arc<Semaphore>,
    /// The same limit for the routes answered here. Apart, so slow Python work never blocks these.
    own_in_flight: Arc<Semaphore>,
    owns: Box<OwnsRoute>,
    native: Arc<NativeRoutes>,
}

impl Gateway {
    /// `owns` says, from method and path, whether `native` answers a request.
    pub fn new(
        token: String,
        agents: AgentAccess,
        backend: Arc<Backend>,
        owns: impl Fn(&str, &str) -> bool + Send + Sync + 'static,
        native: Arc<NativeRoutes>,
    ) -> Arc<Self> {
        Arc::new(Self {
            token,
            agents: Some(agents),
            keeps_grant: false,
            backend,
            in_flight: Arc::new(Semaphore::new(MAX_IN_FLIGHT)),
            own_in_flight: Arc::new(Semaphore::new(MAX_IN_FLIGHT)),
            owns: Box::new(owns),
            native,
        })
    }

    /// For the app's own calls to Python, on a port of their own: they wake it like any other request.
    pub fn for_app(token: String, backend: Arc<Backend>) -> Arc<Self> {
        Arc::new(Self {
            token,
            agents: None,
            keeps_grant: true,
            backend,
            in_flight: Arc::new(Semaphore::new(MAX_IN_FLIGHT)),
            own_in_flight: Arc::new(Semaphore::new(MAX_IN_FLIGHT)),
            owns: Box::new(|_, _| false),
            native: Arc::new(|_, _, _| (404, Value::Null)),
        })
    }

    /// Serves until the process ends.
    pub async fn serve(self: Arc<Self>, listener: std::net::TcpListener) -> std::io::Result<()> {
        listener.set_nonblocking(true)?;
        let listener = TcpListener::from_std(listener)?;
        loop {
            let stream = match listener.accept().await {
                Ok((stream, _)) => stream,
                // Out of file handles, or the caller already left: neither ends the listener.
                Err(_) => {
                    tokio::time::sleep(ACCEPT_RETRY).await;
                    continue;
                }
            };
            let _ = stream.set_nodelay(true);
            let gateway = self.clone();
            tokio::spawn(async move {
                let service = service_fn(move |request| {
                    let gateway = gateway.clone();
                    async move { Ok::<_, Infallible>(gateway.answer(request).await) }
                });
                let _ = hyper::server::conn::http1::Builder::new()
                    .serve_connection(TokioIo::new(stream), service)
                    .await;
            });
        }
    }

    async fn answer(&self, request: Request<Incoming>) -> Response<Body> {
        let origin = request.headers().get(header::ORIGIN).cloned();
        let trusted = match &origin {
            None => true,
            Some(origin) => TRUSTED_ORIGINS.iter().any(|known| origin == known),
        };
        if !host_is_loopback(request.headers()) {
            return detail(StatusCode::BAD_REQUEST, "Invalid host header");
        }
        if !trusted {
            return detail(
                StatusCode::FORBIDDEN,
                "Browser request origin is not allowed.",
            );
        }
        // Python adds these to its own answers, so only the ones made here need them.
        let mut response = match self.checked(request).await {
            Answer::Python(response) => return response,
            Answer::Own(response) => response,
        };
        if let Some(origin) = origin {
            let headers = response.headers_mut();
            headers.insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, origin);
            headers.insert(header::VARY, HeaderValue::from_static("Origin"));
        }
        response
    }

    async fn checked(&self, request: Request<Incoming>) -> Answer {
        let path = request.uri().path();
        if !path.starts_with("/api/") {
            return Answer::Own(detail(StatusCode::NOT_FOUND, "Not Found"));
        }
        // A browser's preflight carries no token and starts no work.
        if request.method() == Method::OPTIONS {
            return Answer::Own(preflight());
        }
        let is_agent = || {
            self.agents.as_ref().is_some_and(|agents| {
                (agents.allows)(request.method().as_str(), path)
                    && token_is_valid(request.headers(), &agents.token)
            })
        };
        if !token_is_valid(request.headers(), &self.token) && !is_agent() {
            return Answer::Own(detail(
                StatusCode::UNAUTHORIZED,
                "OfficeKit desktop authentication is required.",
            ));
        }
        if (self.owns)(request.method().as_str(), path) {
            return Answer::Own(self.answer_natively(request).await);
        }
        self.forward(request).await
    }

    async fn answer_natively(&self, request: Request<Incoming>) -> Response<Body> {
        let Ok(slot) = self.own_in_flight.clone().try_acquire_owned() else {
            return busy();
        };
        let (parts, body) = request.into_parts();
        let too_large = || detail(StatusCode::PAYLOAD_TOO_LARGE, "The request is too large.");
        // A declared size is refused before anything is read; the limit below covers the rest.
        if body.size_hint().lower() > MAX_NATIVE_BODY_BYTES as u64 {
            return too_large();
        }
        let bytes = match Limited::new(body, MAX_NATIVE_BODY_BYTES).collect().await {
            Ok(body) => body.to_bytes(),
            Err(error) if error.is::<LengthLimitError>() => return too_large(),
            Err(_) => return detail(StatusCode::BAD_REQUEST, "The request was cut off."),
        };
        let native = self.native.clone();
        let answer = tokio::task::spawn_blocking(move || {
            // Held until the work ends, even when the caller has left.
            let _slot = slot;
            let body = if bytes.is_empty() {
                None
            } else {
                match serde_json::from_slice::<Value>(&bytes) {
                    Ok(body) => Some(body),
                    Err(_) => {
                        return (
                            422,
                            json!({"detail": "Request contains invalid or unsupported values."}),
                        )
                    }
                }
            };
            let target = parts.uri.path_and_query().map_or("/", |path| path.as_str());
            native(parts.method.as_str(), target, body.as_ref())
        })
        .await;
        match answer {
            Ok((status, value)) => reply(
                StatusCode::from_u16(status).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR),
                &value,
            ),
            Err(_) => detail(
                StatusCode::INTERNAL_SERVER_ERROR,
                "OfficeKit could not complete the request.",
            ),
        }
    }

    async fn forward(&self, request: Request<Incoming>) -> Answer {
        let Ok(slot) = self.in_flight.clone().try_acquire_owned() else {
            return Answer::Own(busy());
        };
        // Python stays up until its answer begins; from then on it counts the request itself.
        let Ok((_using, stream)) = self.backend.connect().await else {
            return Answer::Own(problem(
                StatusCode::SERVICE_UNAVAILABLE,
                "backend_unavailable",
                "OfficeKit could not start this tool.",
            ));
        };
        let _ = stream.set_nodelay(true);
        match send(stream, request, self.keeps_grant, slot).await {
            Ok(response) => Answer::Python(response),
            Err(_) => Answer::Own(problem(
                StatusCode::BAD_GATEWAY,
                "backend_restarted",
                "OfficeKit had to restart this tool.",
            )),
        }
    }
}

enum Answer {
    /// Made here.
    Own(Response<Body>),
    /// Passed on from Python.
    Python(Response<Body>),
}

/// `slot` is given back when the answer has been passed on, failed, or is no longer wanted.
async fn send(
    stream: TcpStream,
    request: Request<Incoming>,
    keeps_grant: bool,
    slot: OwnedSemaphorePermit,
) -> hyper::Result<Response<Body>> {
    let (mut sender, connection) =
        hyper::client::conn::http1::handshake(TokioIo::new(stream)).await?;
    tokio::spawn(async move {
        let _ = connection.await;
    });
    let (mut parts, body) = request.into_parts();
    if !keeps_grant {
        parts.headers.remove(NATIVE_GRANT);
    }
    parts.headers.remove(header::EXPECT);
    drop_connection_headers(&mut parts.headers);
    parts.uri = parts
        .uri
        .path_and_query()
        .map_or(Uri::from_static("/"), |path| Uri::from(path.clone()));
    let mut response = sender
        .send_request(Request::from_parts(parts, body))
        .await?;
    drop_connection_headers(response.headers_mut());
    Ok(response.map(|body| {
        body.map_frame(move |frame| {
            let _held = &slot;
            frame
        })
        .map_err(BoxError::from)
        .boxed_unsync()
    }))
}

fn drop_connection_headers(headers: &mut HeaderMap) {
    let named: Vec<HeaderName> = headers
        .get_all(header::CONNECTION)
        .iter()
        .filter_map(|value| value.to_str().ok())
        .flat_map(|value| value.split(','))
        .filter_map(|name| name.trim().parse().ok())
        .collect();
    for name in named.iter().chain(&HOP_BY_HOP) {
        headers.remove(name);
    }
}

fn host_is_loopback(headers: &HeaderMap) -> bool {
    let host = headers
        .get(header::HOST)
        .and_then(|host| host.to_str().ok())
        .unwrap_or("");
    let name = host.split_once(':').map_or(host, |(name, _)| name);
    name == "127.0.0.1" || name.eq_ignore_ascii_case("localhost")
}

fn token_is_valid(headers: &HeaderMap, expected: &str) -> bool {
    let Some(value) = headers
        .get(header::AUTHORIZATION)
        .and_then(|value| value.to_str().ok())
    else {
        return false;
    };
    let mut parts = value.split_ascii_whitespace();
    let (Some(scheme), Some(given), None) = (parts.next(), parts.next(), parts.next()) else {
        return false;
    };
    // Every byte is compared, so the time taken says nothing about where they differ.
    let differences = given
        .bytes()
        .zip(expected.bytes())
        .fold(0_u8, |seen, (a, b)| seen | (a ^ b));
    scheme.eq_ignore_ascii_case("bearer")
        && !expected.is_empty()
        && given.len() == expected.len()
        && std::hint::black_box(differences) == 0
}

fn reply(status: StatusCode, value: &Value) -> Response<Body> {
    let text = if status == StatusCode::NO_CONTENT {
        String::new()
    } else {
        value.to_string()
    };
    let body = Full::new(Bytes::from(text));
    let mut response = Response::new(body.map_err(BoxError::from).boxed_unsync());
    *response.status_mut() = status;
    response.headers_mut().insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("application/json"),
    );
    response
}

fn detail(status: StatusCode, message: &str) -> Response<Body> {
    reply(status, &json!({ "detail": message }))
}

fn problem(status: StatusCode, code: &str, message: &str) -> Response<Body> {
    reply(
        status,
        &json!({"error": {"code": code, "message": message}}),
    )
}

fn busy() -> Response<Body> {
    problem(
        StatusCode::SERVICE_UNAVAILABLE,
        "backend_busy",
        "OfficeKit is busy. Try again in a moment.",
    )
}

fn preflight() -> Response<Body> {
    let mut response = Response::new(
        Full::new(Bytes::new())
            .map_err(BoxError::from)
            .boxed_unsync(),
    );
    for (name, value) in [
        (
            header::ACCESS_CONTROL_ALLOW_METHODS,
            "GET, POST, PUT, PATCH, DELETE",
        ),
        (
            header::ACCESS_CONTROL_ALLOW_HEADERS,
            "Accept, Accept-Language, Authorization, Content-Language, Content-Type, X-OfficeKit-Upload-Bytes, X-OfficeKit-Work",
        ),
        (header::ACCESS_CONTROL_MAX_AGE, "600"),
    ] {
        response
            .headers_mut()
            .insert(name, HeaderValue::from_static(value));
    }
    response
}

#[cfg(test)]
#[path = "gateway_tests.rs"]
mod tests;

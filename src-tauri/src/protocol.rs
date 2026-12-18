//! `kimg://` URI scheme: authenticated image proxy for the webview.
//!
//! `<img src="kimg://localhost/<serverId>/api/v1/books/<id>/pages/3">`
//! (on Windows: `http://kimg.localhost/...`). Credentials never reach the
//! webview. Downloaded pages and thumbnails are served from disk first, so
//! offline books render with no connection.

use crate::{downloads, state::AppState};
use reqwest::Method;
use std::time::Duration;
use tauri::http::{Request, Response};

fn respond(status: u16, content_type: &str, body: Vec<u8>) -> Response<Vec<u8>> {
    Response::builder()
        .status(status)
        .header("Content-Type", content_type)
        .header("Cache-Control", "private, max-age=86400")
        .header("Access-Control-Allow-Origin", "*")
        .body(body)
        .unwrap()
}

fn error(status: u16, msg: impl Into<String>) -> Response<Vec<u8>> {
    let mut r = respond(status, "text/plain", msg.into().into_bytes());
    r.headers_mut().remove("Cache-Control");
    r
}

fn serve_file(path: std::path::PathBuf, ct: String) -> Option<Response<Vec<u8>>> {
    std::fs::read(path).ok().map(|bytes| respond(200, &ct, bytes))
}

pub async fn handle(state: &AppState, request: Request<Vec<u8>>) -> Response<Vec<u8>> {
    let uri = request.uri();
    let path = uri.path().trim_start_matches('/');
    let Some((server_id, rest)) = path.split_once('/') else {
        return error(400, "expected /<serverId>/api/...");
    };
    if !rest.starts_with("api/") {
        return error(403, "only /api paths are proxied");
    }

    // Offline-first for downloaded books.
    let segs: Vec<&str> = rest.split('/').collect();
    match segs.as_slice() {
        // A downloaded page doubles as its own thumbnail (the reader's page grid).
        ["api", "v1", "books", book_id, "pages", n] | ["api", "v1", "books", book_id, "pages", n, "thumbnail"] => {
            if let Ok(n) = n.parse::<u32>() {
                if let Some((p, ct)) = downloads::local_page(&state.data_dir, server_id, book_id, n) {
                    if let Some(r) = serve_file(p, ct) {
                        return r;
                    }
                }
            }
        }
        ["api", "v1", "books", book_id, "thumbnail"] => {
            if let Some((p, ct)) = downloads::local_thumbnail(&state.data_dir, server_id, book_id) {
                if let Some(r) = serve_file(p, ct) {
                    return r;
                }
            }
        }
        _ => {}
    }

    let full = match uri.query() {
        Some(q) => format!("/{rest}?{q}"),
        None => format!("/{rest}"),
    };
    match state.send(server_id, Method::GET, &full, None, Duration::from_secs(60)).await {
        Ok(resp) => {
            let ct = resp
                .headers()
                .get(reqwest::header::CONTENT_TYPE)
                .and_then(|v| v.to_str().ok())
                .unwrap_or("application/octet-stream")
                .to_string();
            match resp.bytes().await {
                Ok(b) => respond(200, &ct, b.to_vec()),
                Err(e) => error(502, e.to_string()),
            }
        }
        Err(e) => error(502, e),
    }
}

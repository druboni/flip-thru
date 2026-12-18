//! Offline book storage.
//!
//! Layout: `<app data>/downloads/<serverId>/<bookId>/`
//!   manifest.json   book + series DTOs, page list, size
//!   0001.jpg ...    page images in their original format
//!   thumbnail.<ext>
//! Downloads are written to `<bookId>.partial` and renamed when complete, so
//! a half-finished download is never treated as available.

use crate::state::AppState;
use futures::{StreamExt, TryStreamExt};
use reqwest::Method;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    path::{Path, PathBuf},
    time::Duration,
};

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalPage {
    pub number: u32,
    pub media_type: String,
    pub file: String,
    #[serde(default)]
    pub width: Option<u32>,
    #[serde(default)]
    pub height: Option<u32>,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Manifest {
    pub server_id: String,
    pub book: Value,
    pub series: Option<Value>,
    pub pages: Vec<LocalPage>,
    pub thumbnail: Option<String>,
    pub size_bytes: u64,
    pub downloaded_at: u64,
}

/// Called with (pages done, total pages) as a download advances.
pub type OnProgress<'a> = &'a (dyn Fn(u32, u32) + Sync);

pub fn root(data_dir: &Path) -> PathBuf {
    data_dir.join("downloads")
}

fn book_dir(data_dir: &Path, server_id: &str, book_id: &str) -> PathBuf {
    root(data_dir).join(safe(server_id)).join(safe(book_id))
}

/// Ids come from Komga/our own uuids, but never trust them as path segments.
fn safe(s: &str) -> String {
    s.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_').collect()
}

fn ext_for(media_type: &str) -> &'static str {
    match media_type {
        "image/jpeg" => "jpg",
        "image/png" => "png",
        "image/webp" => "webp",
        "image/gif" => "gif",
        "image/avif" => "avif",
        "image/jxl" => "jxl",
        "image/heif" | "image/heic" => "heic",
        "image/bmp" => "bmp",
        "image/tiff" => "tiff",
        _ => "bin",
    }
}

pub fn read_manifest(data_dir: &Path, server_id: &str, book_id: &str) -> Option<Manifest> {
    let bytes = std::fs::read(book_dir(data_dir, server_id, book_id).join("manifest.json")).ok()?;
    serde_json::from_slice(&bytes).ok()
}

/// Returns (file path, content type) for a downloaded page, if present.
pub fn local_page(data_dir: &Path, server_id: &str, book_id: &str, number: u32) -> Option<(PathBuf, String)> {
    let m = read_manifest(data_dir, server_id, book_id)?;
    let p = m.pages.iter().find(|p| p.number == number)?;
    Some((book_dir(data_dir, server_id, book_id).join(&p.file), p.media_type.clone()))
}

pub fn local_thumbnail(data_dir: &Path, server_id: &str, book_id: &str) -> Option<(PathBuf, String)> {
    let m = read_manifest(data_dir, server_id, book_id)?;
    let file = m.thumbnail?;
    let ct = if file.ends_with(".png") { "image/png" } else if file.ends_with(".webp") { "image/webp" } else { "image/jpeg" };
    Some((book_dir(data_dir, server_id, book_id).join(file), ct.to_string()))
}

pub fn list(data_dir: &Path) -> Vec<Manifest> {
    let mut out = Vec::new();
    let Ok(servers) = std::fs::read_dir(root(data_dir)) else { return out };
    for s in servers.flatten() {
        let Ok(books) = std::fs::read_dir(s.path()) else { continue };
        for b in books.flatten() {
            if let Ok(bytes) = std::fs::read(b.path().join("manifest.json")) {
                if let Ok(m) = serde_json::from_slice::<Manifest>(&bytes) {
                    out.push(m);
                }
            }
        }
    }
    out.sort_by(|a, b| b.downloaded_at.cmp(&a.downloaded_at));
    out
}

pub fn delete(data_dir: &Path, server_id: &str, book_id: &str) -> Result<(), String> {
    let dir = book_dir(data_dir, server_id, book_id);
    if dir.exists() {
        std::fs::remove_dir_all(dir).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Keeps the offline copy's read progress current so the reader resumes
/// correctly without a connection.
pub fn set_local_progress(data_dir: &Path, server_id: &str, book_id: &str, page: u32, completed: bool) {
    let Some(mut m) = read_manifest(data_dir, server_id, book_id) else { return };
    let now = now_secs();
    m.book["readProgress"] = serde_json::json!({ "page": page, "completed": completed, "readDate": format!("{now}") });
    if let Ok(json) = serde_json::to_vec_pretty(&m) {
        let _ = std::fs::write(book_dir(data_dir, server_id, book_id).join("manifest.json"), json);
    }
}

fn now_secs() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

async fn get_json(state: &AppState, server_id: &str, path: &str) -> Result<Value, String> {
    state
        .send(server_id, Method::GET, path, None, Duration::from_secs(30))
        .await?
        .json()
        .await
        .map_err(|e| e.to_string())
}

pub async fn download_book(state: &AppState, server_id: &str, book_id: &str, on_progress: OnProgress<'_>) -> Result<Manifest, String> {
    let book = get_json(state, server_id, &format!("/api/v1/books/{book_id}")).await?;
    let pages = get_json(state, server_id, &format!("/api/v1/books/{book_id}/pages")).await?;
    let series = match book["seriesId"].as_str() {
        Some(sid) => get_json(state, server_id, &format!("/api/v1/series/{sid}")).await.ok(),
        None => None,
    };
    let pages: Vec<Value> = pages.as_array().cloned().unwrap_or_default();
    if pages.is_empty() {
        return Err("This book has no image pages (EPUB books are not supported yet)".into());
    }

    let final_dir = book_dir(&state.data_dir, server_id, book_id);
    let tmp_dir = final_dir.with_extension("partial");
    let _ = std::fs::remove_dir_all(&tmp_dir);
    std::fs::create_dir_all(&tmp_dir).map_err(|e| e.to_string())?;

    let total = pages.len() as u32;
    on_progress(0, total);

    let done = std::sync::atomic::AtomicU32::new(0);
    let mut tasks = Vec::with_capacity(pages.len());
    for p in &pages {
        let number = p["number"].as_u64().unwrap_or(0) as u32;
        let fallback_type = p["mediaType"].as_str().unwrap_or("image/jpeg").to_string();
        let width = p["width"].as_u64().map(|v| v as u32);
        let height = p["height"].as_u64().map(|v| v as u32);
        tasks.push(download_page(
            state, server_id, book_id, number, fallback_type, width, height, &tmp_dir, &done, total, on_progress,
        ));
    }
    let result: Result<Vec<LocalPage>, String> = futures::stream::iter(tasks).buffer_unordered(4).try_collect().await;
    let local_pages = match result {
        Ok(v) => v,
        Err(e) => {
            let _ = std::fs::remove_dir_all(&tmp_dir);
            return Err(e);
        }
    };

    let mut local_pages = local_pages;
    local_pages.sort_by_key(|p| p.number);

    let thumbnail = match state
        .send(server_id, Method::GET, &format!("/api/v1/books/{book_id}/thumbnail"), None, Duration::from_secs(30))
        .await
    {
        Ok(resp) => {
            let ct = resp.headers().get(reqwest::header::CONTENT_TYPE).and_then(|v| v.to_str().ok()).unwrap_or("image/jpeg").to_string();
            match resp.bytes().await {
                Ok(b) => {
                    let name = format!("thumbnail.{}", ext_for(ct.split(';').next().unwrap_or("")).replace("bin", "jpg"));
                    std::fs::write(tmp_dir.join(&name), &b).ok().map(|_| name)
                }
                Err(_) => None,
            }
        }
        Err(_) => None,
    };

    let size_bytes = std::fs::read_dir(&tmp_dir)
        .map(|rd| rd.flatten().filter_map(|e| e.metadata().ok()).map(|m| m.len()).sum())
        .unwrap_or(0);
    let manifest = Manifest {
        server_id: server_id.to_string(),
        book,
        series,
        pages: local_pages,
        thumbnail,
        size_bytes,
        downloaded_at: now_secs(),
    };
    std::fs::write(tmp_dir.join("manifest.json"), serde_json::to_vec_pretty(&manifest).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())?;
    let _ = std::fs::remove_dir_all(&final_dir);
    std::fs::rename(&tmp_dir, &final_dir).map_err(|e| e.to_string())?;
    Ok(manifest)
}

#[allow(clippy::too_many_arguments)]
async fn download_page(
    state: &AppState,
    server_id: &str,
    book_id: &str,
    number: u32,
    fallback_type: String,
    width: Option<u32>,
    height: Option<u32>,
    tmp_dir: &Path,
    done: &std::sync::atomic::AtomicU32,
    total: u32,
    on_progress: OnProgress<'_>,
) -> Result<LocalPage, String> {
    let resp = state
        .send(server_id, Method::GET, &format!("/api/v1/books/{book_id}/pages/{number}"), None, Duration::from_secs(120))
        .await?;
    // Komga may transcode unsupported formats; trust the response type.
    let media_type = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.split(';').next().unwrap_or(s).trim().to_string())
        .unwrap_or(fallback_type);
    let bytes = resp.bytes().await.map_err(|e| e.to_string())?;
    let file = format!("{number:04}.{}", ext_for(&media_type));
    tokio::fs::write(tmp_dir.join(&file), &bytes).await.map_err(|e| e.to_string())?;
    let n = done.fetch_add(1, std::sync::atomic::Ordering::SeqCst) + 1;
    on_progress(n, total);
    Ok(LocalPage { number, media_type, file, width, height })
}

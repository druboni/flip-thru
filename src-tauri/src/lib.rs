mod downloads;
mod protocol;
mod state;
#[cfg(test)]
mod tests;

use reqwest::Method;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use state::{normalize_url, AppState, Auth, Server};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State};

type CmdResult<T> = Result<T, String>;

// ---------- servers ----------

#[tauri::command]
fn list_servers(state: State<'_, AppState>) -> Vec<Server> {
    state.servers()
}

/// Adds a server (or replaces one when `id` is given) after verifying the
/// credentials against `/api/v1/libraries` (exists on every Komga version).
#[tauri::command]
async fn save_server(
    state: State<'_, AppState>,
    id: Option<String>,
    name: String,
    url: String,
    alt_url: Option<String>,
    auth: Auth,
) -> CmdResult<Server> {
    let previous = id.as_deref().and_then(|i| state.server(i).ok());
    let server = Server {
        id: id.unwrap_or_else(|| uuid::Uuid::new_v4().to_string()),
        name: if name.trim().is_empty() { "Komga".into() } else { name.trim().into() },
        url: normalize_url(&url),
        alt_url: alt_url.filter(|u| !u.trim().is_empty()).map(|u| normalize_url(&u)),
        auth_kind: auth.kind(),
        username: match &auth {
            Auth::Basic { username, .. } => Some(username.clone()),
            Auth::Apikey { .. } => None,
        },
    };
    state.stage_server(server.clone(), auth);
    let test = state
        .send(&server.id, Method::GET, "/api/v1/libraries", None, Duration::from_secs(10))
        .await;
    if let Err(e) = test {
        // Roll back to the previous definition (or drop the new one); the
        // keychain and servers.json were not touched yet.
        state.unstage_server(&server.id, previous);
        return Err(e);
    }
    state.commit_server(&server.id)?;
    Ok(server)
}

#[tauri::command]
fn remove_server(state: State<'_, AppState>, id: String) -> CmdResult<()> {
    state.remove_server(&id)
}

// ---------- generic API passthrough ----------

#[tauri::command]
async fn api(
    state: State<'_, AppState>,
    server_id: String,
    method: String,
    path: String,
    body: Option<Value>,
) -> CmdResult<Value> {
    if !path.starts_with("/api/") {
        return Err("path must start with /api/".into());
    }
    let method = Method::from_bytes(method.to_uppercase().as_bytes()).map_err(|e| e.to_string())?;
    let resp = state
        .send(&server_id, method, &path, body.as_ref(), Duration::from_secs(30))
        .await?;
    let text = resp.text().await.map_err(|e| e.to_string())?;
    if text.is_empty() {
        return Ok(Value::Null);
    }
    Ok(serde_json::from_str(&text).unwrap_or(Value::String(text)))
}

// ---------- downloads ----------

#[tauri::command]
async fn download_book(app: AppHandle, state: State<'_, AppState>, server_id: String, book_id: String) -> CmdResult<downloads::Manifest> {
    let emit = |done: u32, total: u32| {
        let _ = app.emit(
            "download-progress",
            serde_json::json!({ "serverId": server_id, "bookId": book_id, "done": done, "total": total }),
        );
    };
    downloads::download_book(&state, &server_id, &book_id, &emit).await
}

#[tauri::command]
fn list_downloads(state: State<'_, AppState>) -> Vec<downloads::Manifest> {
    downloads::list(&state.data_dir)
}

#[tauri::command]
fn get_download(state: State<'_, AppState>, server_id: String, book_id: String) -> Option<downloads::Manifest> {
    downloads::read_manifest(&state.data_dir, &server_id, &book_id)
}

#[tauri::command]
fn delete_download(state: State<'_, AppState>, server_id: String, book_id: String) -> CmdResult<()> {
    downloads::delete(&state.data_dir, &server_id, &book_id)
}

/// Stops a running download. The pages it has are kept, and the next
/// `download_book` continues from them unless `discard_download` drops them.
#[tauri::command]
fn stop_download(state: State<'_, AppState>, server_id: String, book_id: String) {
    state.stop_download(&server_id, &book_id);
}

#[tauri::command]
fn discard_download(state: State<'_, AppState>, server_id: String, book_id: String) {
    downloads::discard_partial(&state.data_dir, &server_id, &book_id);
}

// ---------- saved documents ----------

#[tauri::command]
fn load_doc(state: State<'_, AppState>, name: String) -> CmdResult<Option<Value>> {
    state.load_doc(&name)
}

#[tauri::command]
fn save_doc(state: State<'_, AppState>, name: String, value: Value) -> CmdResult<()> {
    state.save_doc(&name, &value)
}

#[tauri::command]
async fn main_address_reachable(state: State<'_, AppState>, server_id: String) -> CmdResult<bool> {
    state.main_address_reachable(&server_id).await
}

// ---------- read progress (with offline queue) ----------

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PendingProgress {
    server_id: String,
    book_id: String,
    page: u32,
    completed: bool,
}

fn pending_path(state: &AppState) -> std::path::PathBuf {
    state.data_dir.join("pending-progress.json")
}

fn read_pending(state: &AppState) -> Vec<PendingProgress> {
    std::fs::read(pending_path(state))
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default()
}

fn write_pending(state: &AppState, list: &[PendingProgress]) {
    if let Ok(json) = serde_json::to_vec_pretty(list) {
        let _ = std::fs::write(pending_path(state), json);
    }
}

async fn push_progress(state: &AppState, p: &PendingProgress) -> CmdResult<()> {
    let body = serde_json::json!({ "page": p.page, "completed": p.completed });
    state
        .send(&p.server_id, Method::PATCH, &format!("/api/v1/books/{}/read-progress", p.book_id), Some(&body), Duration::from_secs(15))
        .await
        .map(|_| ())
}

/// Saves progress to Komga; if that fails it is queued and retried by
/// `flush_progress`. Returns true when it reached the server.
pub(crate) async fn save_progress_inner(state: &AppState, server_id: String, book_id: String, page: u32, completed: bool) -> bool {
    downloads::set_local_progress(&state.data_dir, &server_id, &book_id, page, completed);
    let p = PendingProgress { server_id, book_id, page, completed };
    let ok = push_progress(state, &p).await.is_ok();
    let _guard = state.progress_lock.lock().await;
    let mut pending = read_pending(state);
    let before = pending.len();
    pending.retain(|q| !(q.server_id == p.server_id && q.book_id == p.book_id));
    if !ok {
        pending.push(p);
    }
    if !(ok && pending.len() == before) {
        write_pending(state, &pending);
    }
    ok
}

/// Retries queued progress updates. Returns how many are still pending.
pub(crate) async fn flush_progress_inner(state: &AppState) -> usize {
    let _guard = state.progress_lock.lock().await;
    let pending = read_pending(state);
    if pending.is_empty() {
        return 0;
    }
    let mut remaining = Vec::new();
    for p in pending {
        if push_progress(state, &p).await.is_err() {
            remaining.push(p);
        }
    }
    write_pending(state, &remaining);
    remaining.len()
}

#[tauri::command]
async fn save_progress(state: State<'_, AppState>, server_id: String, book_id: String, page: u32, completed: bool) -> CmdResult<bool> {
    Ok(save_progress_inner(&state, server_id, book_id, page, completed).await)
}

#[tauri::command]
async fn flush_progress(state: State<'_, AppState>) -> CmdResult<usize> {
    Ok(flush_progress_inner(&state).await)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    // Remembers window size, position and maximized state between launches.
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_window_state::Builder::default().build());
    builder
        .setup(|app| {
            let dir = app.path().app_data_dir().expect("app data dir");
            app.manage(AppState::new(dir));
            Ok(())
        })
        .register_asynchronous_uri_scheme_protocol("kimg", |ctx, request, responder| {
            let app = ctx.app_handle().clone();
            tauri::async_runtime::spawn(async move {
                let state = app.state::<AppState>();
                responder.respond(protocol::handle(&state, request).await);
            });
        })
        .invoke_handler(tauri::generate_handler![
            list_servers,
            save_server,
            remove_server,
            api,
            download_book,
            list_downloads,
            get_download,
            delete_download,
            stop_download,
            discard_download,
            load_doc,
            save_doc,
            main_address_reachable,
            save_progress,
            flush_progress,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

//! Server registry, credentials and the authenticated HTTP client.
//!
//! Server definitions (no secrets) live in `<app data>/servers.json`.
//! Credentials live in the OS keychain (macOS Keychain / Windows Credential
//! Manager) under one entry per server id, and are cached in memory.

use reqwest::Method;
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    path::PathBuf,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};

/// The operating system's credential store.
#[cfg(not(target_os = "android"))]
mod keychain {
    const SERVICE: &str = "com.briansmith.flipthru";

    pub fn set(id: &str, raw: &str) -> Result<(), String> {
        keyring::Entry::new(SERVICE, id).and_then(|e| e.set_password(raw)).map_err(|e| e.to_string())
    }
    pub fn get(id: &str) -> Result<String, String> {
        keyring::Entry::new(SERVICE, id).and_then(|e| e.get_password()).map_err(|e| e.to_string())
    }
    pub fn delete(id: &str) {
        if let Ok(e) = keyring::Entry::new(SERVICE, id) {
            let _ = e.delete_credential();
        }
    }
}
#[cfg(target_os = "android")]
mod keychain {
    pub fn set(_: &str, _: &str) -> Result<(), String> {
        Err("no keychain".into())
    }
    pub fn get(_: &str) -> Result<String, String> {
        Err("no keychain".into())
    }
    pub fn delete(_: &str) {}
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum AuthKind {
    Basic,
    Apikey,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Server {
    pub id: String,
    pub name: String,
    /// Primary URL, e.g. the LAN address.
    pub url: String,
    /// Optional fallback URL, e.g. the public reverse-proxied address.
    #[serde(default)]
    pub alt_url: Option<String>,
    pub auth_kind: AuthKind,
    #[serde(default)]
    pub username: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Auth {
    Basic { username: String, password: String },
    Apikey { key: String },
}

impl Auth {
    pub fn kind(&self) -> AuthKind {
        match self {
            Auth::Basic { .. } => AuthKind::Basic,
            Auth::Apikey { .. } => AuthKind::Apikey,
        }
    }
}

pub struct AppState {
    /// One client per server so each has its own cookie jar (Komga session):
    /// accounts never share a session and new credentials take effect.
    clients: Mutex<HashMap<String, reqwest::Client>>,
    pub data_dir: PathBuf,
    servers: Mutex<Vec<Server>>,
    secrets: Mutex<HashMap<String, Auth>>,
    /// Which of a server's URLs last answered, so we try it first.
    active_url: Mutex<HashMap<String, String>>,
    /// Serializes access to the pending-progress queue file.
    pub progress_lock: tokio::sync::Mutex<()>,
    /// Running downloads ("server/book") and the flag that stops each.
    downloading: Mutex<HashMap<String, Arc<AtomicBool>>>,
}

pub fn normalize_url(raw: &str) -> String {
    let mut u = raw.trim().trim_end_matches('/').to_string();
    if !u.starts_with("http://") && !u.starts_with("https://") {
        u = format!("http://{u}");
    }
    u
}

impl AppState {
    pub fn new(data_dir: PathBuf) -> Self {
        let _ = std::fs::create_dir_all(&data_dir);
        let servers: Vec<Server> = std::fs::read(data_dir.join("servers.json"))
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_default();
        Self {
            clients: Mutex::new(HashMap::new()),
            data_dir,
            servers: Mutex::new(servers),
            secrets: Mutex::new(HashMap::new()),
            active_url: Mutex::new(HashMap::new()),
            progress_lock: tokio::sync::Mutex::new(()),
            downloading: Mutex::new(HashMap::new()),
        }
    }

    // ---- running downloads ----

    pub fn begin_download(&self, server_id: &str, book_id: &str) -> Arc<AtomicBool> {
        let flag = Arc::new(AtomicBool::new(false));
        self.downloading.lock().unwrap().insert(format!("{server_id}/{book_id}"), flag.clone());
        flag
    }
    pub fn end_download(&self, server_id: &str, book_id: &str) {
        self.downloading.lock().unwrap().remove(&format!("{server_id}/{book_id}"));
    }
    /// Asks a running download to stop; it fails with `downloads::STOPPED`.
    pub fn stop_download(&self, server_id: &str, book_id: &str) {
        if let Some(f) = self.downloading.lock().unwrap().get(&format!("{server_id}/{book_id}")) {
            f.store(true, Ordering::SeqCst);
        }
    }

    // ---- small saved documents (bookmarks, download queue, ...) ----

    fn doc_path(&self, name: &str) -> Result<PathBuf, String> {
        if name.is_empty() || !name.chars().all(|c| c.is_ascii_lowercase() || c == '-') {
            return Err("bad document name".into());
        }
        Ok(self.data_dir.join(format!("doc-{name}.json")))
    }
    /// None when it was never saved. A file that exists but can't be read is
    /// an error, so the app doesn't replace it with an empty one.
    pub fn load_doc(&self, name: &str) -> Result<Option<serde_json::Value>, String> {
        match std::fs::read(self.doc_path(name)?) {
            Ok(b) => serde_json::from_slice(&b).map(Some).map_err(|e| format!("{name}: {e}")),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(e) => Err(format!("{name}: {e}")),
        }
    }
    pub fn save_doc(&self, name: &str, value: &serde_json::Value) -> Result<(), String> {
        let path = self.doc_path(name)?;
        let tmp = path.with_extension("tmp");
        std::fs::write(&tmp, serde_json::to_vec(value).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
        std::fs::rename(&tmp, &path).map_err(|e| e.to_string())
    }

    /// Whether the server's main (home) address answers right now. If it does,
    /// it's used first again, e.g. after coming home from the fallback address.
    pub async fn main_address_reachable(&self, server_id: &str) -> Result<bool, String> {
        let server = self.server(server_id)?;
        let ok = self
            .client(server_id)
            .get(format!("{}/api/v1/claim", server.url))
            .timeout(Duration::from_secs(5))
            .send()
            .await
            .is_ok_and(|r| r.status().is_success());
        if ok {
            self.active_url.lock().unwrap().insert(server.id, server.url);
        }
        Ok(ok)
    }

    pub fn servers(&self) -> Vec<Server> {
        self.servers.lock().unwrap().clone()
    }

    pub fn server(&self, id: &str) -> Result<Server, String> {
        self.servers
            .lock()
            .unwrap()
            .iter()
            .find(|s| s.id == id)
            .cloned()
            .ok_or_else(|| format!("Unknown server {id}"))
    }

    fn persist(&self) -> Result<(), String> {
        let json = serde_json::to_vec_pretty(&*self.servers.lock().unwrap()).map_err(|e| e.to_string())?;
        std::fs::write(self.data_dir.join("servers.json"), json).map_err(|e| e.to_string())
    }

    /// Adds or replaces a server. The secret is only cached in memory until
    /// `commit_server` stores it, so a failed connection test leaves no trace.
    pub fn stage_server(&self, server: Server, auth: Auth) {
        self.forget_connection(&server.id);
        self.secrets.lock().unwrap().insert(server.id.clone(), auth);
        let mut list = self.servers.lock().unwrap();
        list.retain(|s| s.id != server.id);
        list.push(server);
    }

    pub fn unstage_server(&self, id: &str, previous: Option<Server>) {
        self.secrets.lock().unwrap().remove(id);
        self.forget_connection(id);
        let mut list = self.servers.lock().unwrap();
        list.retain(|s| s.id != id);
        if let Some(prev) = previous {
            list.push(prev);
        }
    }

    pub fn commit_server(&self, id: &str) -> Result<(), String> {
        let auth = self.secrets.lock().unwrap().get(id).cloned().ok_or("missing credentials")?;
        self.secret_set(id, &serde_json::to_string(&auth).map_err(|e| e.to_string())?)?;
        self.persist()
    }

    pub fn remove_server(&self, id: &str) -> Result<(), String> {
        self.servers.lock().unwrap().retain(|s| s.id != id);
        self.secrets.lock().unwrap().remove(id);
        self.forget_connection(id);
        self.secret_delete(id);
        self.persist()
    }

    /// Drops the session cookies and remembered URL for a server.
    fn forget_connection(&self, id: &str) {
        self.clients.lock().unwrap().remove(id);
        self.active_url.lock().unwrap().remove(id);
    }

    fn client(&self, id: &str) -> reqwest::Client {
        self.clients
            .lock()
            .unwrap()
            .entry(id.to_string())
            .or_insert_with(|| {
                reqwest::Client::builder()
                    .connect_timeout(Duration::from_secs(4))
                    .cookie_store(true)
                    .user_agent(concat!("FlipThru/", env!("CARGO_PKG_VERSION")))
                    .build()
                    .expect("http client")
            })
            .clone()
    }

    pub(crate) fn auth(&self, id: &str) -> Result<Auth, String> {
        if let Some(a) = self.secrets.lock().unwrap().get(id) {
            return Ok(a.clone());
        }
        let raw = self
            .secret_get(id)
            .map_err(|e| format!("Saved login not found ({e}). Open Servers → Edit and enter it again."))?;
        let auth: Auth = serde_json::from_str(&raw).map_err(|e| e.to_string())?;
        self.secrets.lock().unwrap().insert(id.to_string(), auth.clone());
        Ok(auth)
    }

    // ---- secret storage ----
    // Release builds use the OS keychain. Debug builds use a file in the app
    // data dir instead: unsigned dev binaries change identity on every
    // rebuild, so macOS would ask for the keychain password each time.
    // Android has no keyring backend, so it always uses the file, which sits
    // in the app's private storage (readable only by this app). Linux uses the
    // desktop's keyring, and the file only where there is none.

    const KEYCHAIN: bool = cfg!(not(any(debug_assertions, target_os = "android")));
    const FILE_FALLBACK: bool = cfg!(target_os = "linux");

    fn secret_set(&self, id: &str, raw: &str) -> Result<(), String> {
        if !Self::KEYCHAIN {
            return self.file_set(id, raw);
        }
        match keychain::set(id, raw) {
            Ok(()) => {
                if Self::FILE_FALLBACK {
                    self.file_delete(id);
                }
                Ok(())
            }
            Err(_) if Self::FILE_FALLBACK => self.file_set(id, raw),
            Err(e) => Err(format!("Could not save credentials to the system keychain: {e}")),
        }
    }
    fn secret_get(&self, id: &str) -> Result<String, String> {
        if !Self::KEYCHAIN {
            return self.file_get(id);
        }
        match keychain::get(id) {
            Err(e) if Self::FILE_FALLBACK => self.file_get(id).map_err(|_| e),
            r => r,
        }
    }
    fn secret_delete(&self, id: &str) {
        if Self::KEYCHAIN {
            keychain::delete(id);
        }
        if !Self::KEYCHAIN || Self::FILE_FALLBACK {
            self.file_delete(id);
        }
    }

    fn secrets_file(&self) -> (PathBuf, HashMap<String, String>) {
        let path = self.data_dir.join(if cfg!(debug_assertions) { "dev-secrets.json" } else { "secrets.json" });
        let map = std::fs::read(&path).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        (path, map)
    }
    fn write_secrets(path: &std::path::Path, map: &HashMap<String, String>) -> Result<(), String> {
        use std::io::Write;
        let json = serde_json::to_vec_pretty(map).map_err(|e| e.to_string())?;
        let mut opts = std::fs::OpenOptions::new();
        opts.write(true).create(true).truncate(true);
        // Private from the moment it exists, not only after it's written.
        #[cfg(unix)]
        std::os::unix::fs::OpenOptionsExt::mode(&mut opts, 0o600);
        opts.open(path).and_then(|mut f| f.write_all(&json)).map_err(|e| e.to_string())
    }
    fn file_set(&self, id: &str, raw: &str) -> Result<(), String> {
        let (path, mut map) = self.secrets_file();
        map.insert(id.to_string(), raw.to_string());
        Self::write_secrets(&path, &map)
    }
    fn file_get(&self, id: &str) -> Result<String, String> {
        self.secrets_file().1.remove(id).ok_or_else(|| "credentials not found".to_string())
    }
    fn file_delete(&self, id: &str) {
        let (path, mut map) = self.secrets_file();
        if map.remove(id).is_some() {
            let _ = Self::write_secrets(&path, &map);
        }
    }

    fn candidate_urls(&self, server: &Server) -> Vec<String> {
        let mut urls = Vec::new();
        if let Some(active) = self.active_url.lock().unwrap().get(&server.id) {
            if *active == server.url || server.alt_url.as_ref() == Some(active) {
                urls.push(active.clone());
            }
        }
        for u in std::iter::once(&server.url).chain(server.alt_url.iter()) {
            if !u.is_empty() && !urls.contains(u) {
                urls.push(u.clone());
            }
        }
        urls
    }

    /// Sends an authenticated request to `path` (which starts with `/api/...`
    /// and may include a query string). Falls back to the alternate URL on
    /// connection failures. Non-2xx statuses are returned as errors.
    pub async fn send(
        &self,
        server_id: &str,
        method: Method,
        path: &str,
        body: Option<&serde_json::Value>,
        timeout: Duration,
    ) -> Result<reqwest::Response, String> {
        let server = self.server(server_id)?;
        let auth = self.auth(server_id)?;
        let client = self.client(server_id);
        let mut last_err = String::from("No server URL configured");

        for base in self.candidate_urls(&server) {
            let mut req = client
                .request(method.clone(), format!("{base}{path}"))
                .timeout(timeout);
            req = match &auth {
                Auth::Basic { username, password } => req.basic_auth(username, Some(password)),
                Auth::Apikey { key } => req.header("X-API-Key", key),
            };
            if let Some(b) = body {
                req = req.json(b);
            }
            match req.send().await {
                Ok(resp) => {
                    self.active_url.lock().unwrap().insert(server.id.clone(), base.clone());
                    return check_status(resp).await;
                }
                Err(e) if e.is_connect() || e.is_timeout() => {
                    last_err = format!("Cannot reach {base}: {e}");
                    continue;
                }
                Err(e) => return Err(e.to_string()),
            }
        }
        Err(last_err)
    }
}

async fn check_status(resp: reqwest::Response) -> Result<reqwest::Response, String> {
    let status = resp.status();
    if status.is_success() {
        return Ok(resp);
    }
    if status == reqwest::StatusCode::UNAUTHORIZED {
        return Err("HTTP 401: authentication failed".into());
    }
    let text = resp.text().await.unwrap_or_default();
    // Komga errors are JSON with a human-readable "message".
    let msg = serde_json::from_str::<serde_json::Value>(&text)
        .ok()
        .and_then(|v| v["message"].as_str().map(str::to_string))
        .unwrap_or_else(|| text.chars().take(300).collect());
    Err(format!("HTTP {}: {}", status.as_u16(), msg))
}

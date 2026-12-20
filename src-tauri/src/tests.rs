//! Integration tests against the local test Komga (dev/test-server).
//! Start it with `dev/test-server/start.sh` (+ `setup.sh` once), then
//! `cargo test`. Tests skip themselves when the server isn't running.
//!
//! Credentials are only staged in memory: nothing touches the keychain.

use crate::{downloads, flush_progress_inner, protocol, save_progress_inner, state::*};
use reqwest::Method;
use serde_json::Value;
use std::{path::PathBuf, time::Duration};

const URL: &str = "http://localhost:25601";
const DEAD: &str = "http://127.0.0.1:9"; // connection refused
const BLACKHOLE: &str = "http://192.0.2.1"; // TEST-NET-1: connect times out

fn basic() -> Auth {
    Auth::Basic { username: "admin@test.local".into(), password: "testpass123".into() }
}

fn server(id: &str, url: &str, alt: Option<&str>, auth: &Auth) -> Server {
    Server {
        id: id.into(),
        name: id.into(),
        url: url.into(),
        alt_url: alt.map(str::to_string),
        auth_kind: auth.kind(),
        username: None,
    }
}

fn temp_state() -> AppState {
    let dir: PathBuf = std::env::temp_dir().join(format!("flip-thru-test-{}", uuid::Uuid::new_v4()));
    AppState::new(dir)
}

async fn up() -> bool {
    let ok = reqwest::get(format!("{URL}/api/v1/claim")).await.is_ok();
    if !ok {
        eprintln!("SKIP: test Komga not running at {URL} (dev/test-server/start.sh)");
    }
    ok
}

async fn get_json(state: &AppState, id: &str, path: &str) -> Value {
    state.send(id, Method::GET, path, None, Duration::from_secs(10)).await.unwrap().json().await.unwrap()
}

/// First book of "Test LTR Comic" (12 pages, page 6 is a wide spread).
async fn ltr_book(state: &AppState, id: &str) -> String {
    let series = get_json(state, id, "/api/v1/series?search=Test%20LTR%20Comic").await;
    let sid = series["content"][0]["id"].as_str().unwrap().to_string();
    let books = get_json(state, id, &format!("/api/v1/series/{sid}/books?unpaged=true&sort=metadata.numberSort,asc")).await;
    books["content"][0]["id"].as_str().unwrap().to_string()
}

fn img_request(server_id: &str, path: &str) -> tauri::http::Request<Vec<u8>> {
    tauri::http::Request::builder().uri(format!("kimg://localhost/{server_id}{path}")).body(vec![]).unwrap()
}

#[tokio::test]
async fn basic_auth_works_and_bad_password_is_401() {
    if !up().await { return; }
    let st = temp_state();
    st.stage_server(server("s", URL, None, &basic()), basic());
    let libs = get_json(&st, "s", "/api/v1/libraries").await;
    assert!(libs.as_array().unwrap().iter().any(|l| l["name"] == "Test Comics"));

    let bad = Auth::Basic { username: "admin@test.local".into(), password: "wrong".into() };
    st.stage_server(server("s", URL, None, &bad), bad);
    let err = st.send("s", Method::GET, "/api/v1/libraries", None, Duration::from_secs(10)).await.unwrap_err();
    assert!(err.contains("401"), "{err}");
}

#[tokio::test]
async fn api_key_auth_works() {
    if !up().await { return; }
    let key_file = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../dev/test-server/data/apikey.txt");
    let Ok(key) = std::fs::read_to_string(key_file) else {
        eprintln!("SKIP: no API key (run dev/test-server/setup.sh)");
        return;
    };
    let st = temp_state();
    let auth = Auth::Apikey { key: key.trim().into() };
    st.stage_server(server("k", URL, None, &auth), auth);
    assert!(get_json(&st, "k", "/api/v1/libraries").await.is_array());
}

#[tokio::test]
async fn falls_back_when_primary_refuses() {
    if !up().await { return; }
    let st = temp_state();
    st.stage_server(server("f", DEAD, Some(URL), &basic()), basic());
    assert!(get_json(&st, "f", "/api/v1/libraries").await.is_array());
}

#[tokio::test]
async fn falls_back_when_primary_times_out_then_remembers() {
    if !up().await { return; }
    let st = temp_state();
    st.stage_server(server("t", BLACKHOLE, Some(URL), &basic()), basic());
    let t0 = std::time::Instant::now();
    get_json(&st, "t", "/api/v1/libraries").await;
    let first = t0.elapsed();
    let t1 = std::time::Instant::now();
    get_json(&st, "t", "/api/v1/libraries").await;
    let second = t1.elapsed();
    // Some networks reject TEST-NET instantly instead of timing out, so only
    // the second call's behaviour is asserted.
    eprintln!("first call (via unreachable primary) took {first:?}");
    assert!(second < Duration::from_secs(1), "second call should go straight to the working URL: {second:?}");
}

#[tokio::test]
async fn image_protocol_proxies_and_guards() {
    if !up().await { return; }
    let st = temp_state();
    st.stage_server(server("p", URL, None, &basic()), basic());
    let book = ltr_book(&st, "p").await;

    let r = protocol::handle(&st, img_request("p", &format!("/api/v1/books/{book}/pages/1"))).await;
    assert_eq!(r.status(), 200);
    assert_eq!(r.headers()["Content-Type"], "image/png");
    assert!(r.body().starts_with(b"\x89PNG"));

    let r = protocol::handle(&st, img_request("p", &format!("/api/v1/books/{book}/thumbnail"))).await;
    assert_eq!(r.status(), 200);

    let r = protocol::handle(&st, img_request("p", "/actuator/env")).await;
    assert_eq!(r.status(), 403, "non-/api paths must not be proxied");

    let r = protocol::handle(&st, img_request("nope", "/api/v1/libraries")).await;
    assert_eq!(r.status(), 502);
}

#[tokio::test]
async fn download_then_read_offline() {
    if !up().await { return; }
    let st = temp_state();
    st.stage_server(server("d", URL, None, &basic()), basic());
    let book = ltr_book(&st, "d").await;

    let calls = std::sync::Mutex::new(Vec::new());
    let on = |done: u32, total: u32| calls.lock().unwrap().push((done, total));
    let m = downloads::download_book(&st, "d", &book, &on).await.unwrap();

    assert_eq!(m.pages.len(), 12);
    assert!(m.pages.windows(2).all(|w| w[0].number < w[1].number), "pages sorted");
    let p6 = &m.pages[5];
    assert!(p6.width.unwrap() > p6.height.unwrap(), "page 6 is the wide spread");
    assert!(m.thumbnail.is_some());
    assert!(m.size_bytes > 0);
    let calls = calls.into_inner().unwrap();
    assert_eq!(calls.first(), Some(&(0, 12)));
    assert_eq!(calls.last(), Some(&(12, 12)));
    assert_eq!(downloads::list(&st.data_dir).len(), 1);
    assert!(!st.data_dir.join("downloads/d").read_dir().unwrap().any(|e| e.unwrap().path().extension().is_some_and(|x| x == "partial")));

    // Server becomes unreachable: pages and thumbnail still load from disk.
    st.stage_server(server("d", DEAD, None, &basic()), basic());
    let r = protocol::handle(&st, img_request("d", &format!("/api/v1/books/{book}/pages/6"))).await;
    assert_eq!(r.status(), 200);
    assert!(r.body().starts_with(b"\x89PNG"));
    let r = protocol::handle(&st, img_request("d", &format!("/api/v1/books/{book}/thumbnail"))).await;
    assert_eq!(r.status(), 200);
    let r = protocol::handle(&st, img_request("d", &format!("/api/v1/books/{book}/pages/6/thumbnail"))).await;
    assert_eq!(r.status(), 200, "page thumbnails fall back to the downloaded page");
    // A page that wasn't downloaded fails cleanly.
    let r = protocol::handle(&st, img_request("d", &format!("/api/v1/books/{book}/pages/99"))).await;
    assert_eq!(r.status(), 502);

    downloads::delete(&st.data_dir, "d", &book).unwrap();
    assert!(downloads::list(&st.data_dir).is_empty());
}

#[tokio::test]
async fn progress_queues_offline_and_flushes() {
    if !up().await { return; }
    let st = temp_state();
    st.stage_server(server("q", URL, None, &basic()), basic());
    let book = ltr_book(&st, "q").await;
    downloads::download_book(&st, "q", &book, &|_, _| {}).await.unwrap();

    // Offline: saved locally and queued.
    st.stage_server(server("q", DEAD, None, &basic()), basic());
    assert!(!save_progress_inner(&st, "q".into(), book.clone(), 4, false).await);
    assert!(!save_progress_inner(&st, "q".into(), book.clone(), 7, false).await);
    let m = downloads::read_manifest(&st.data_dir, "q", &book).unwrap();
    assert_eq!(m.book["readProgress"]["page"], 7, "offline copy tracks progress");
    let pending: Value = serde_json::from_slice(&std::fs::read(st.data_dir.join("pending-progress.json")).unwrap()).unwrap();
    assert_eq!(pending.as_array().unwrap().len(), 1, "one entry per book, latest wins");
    assert_eq!(flush_progress_inner(&st).await, 1, "still offline");

    // Back online: the queue drains and Komga has the latest page.
    st.stage_server(server("q", URL, None, &basic()), basic());
    assert_eq!(flush_progress_inner(&st).await, 0);
    let b = get_json(&st, "q", &format!("/api/v1/books/{book}")).await;
    assert_eq!(b["readProgress"]["page"], 7);

    // Online save goes straight through; then clean up.
    assert!(save_progress_inner(&st, "q".into(), book.clone(), 12, true).await);
    assert_eq!(get_json(&st, "q", &format!("/api/v1/books/{book}")).await["readProgress"]["completed"], true);
    st.send("q", Method::DELETE, &format!("/api/v1/books/{book}/read-progress"), None, Duration::from_secs(10)).await.unwrap();
}

#[tokio::test]
async fn stopped_download_resumes_from_its_pages() {
    if !up().await { return; }
    let st = temp_state();
    st.stage_server(server("r", URL, None, &basic()), basic());
    let book = ltr_book(&st, "r").await;

    // Stop as soon as the third page is in.
    let stop_at_3 = |done: u32, _: u32| if done == 3 { st.stop_download("r", &book) };
    let err = downloads::download_book(&st, "r", &book, &stop_at_3).await.err().unwrap();
    assert_eq!(err, downloads::STOPPED);
    assert!(downloads::list(&st.data_dir).is_empty(), "a partial download isn't available");
    let partial = st.data_dir.join(format!("downloads/r/{book}.partial"));
    let kept: Vec<_> = partial.read_dir().unwrap().flatten().filter(|e| e.path().extension().is_some_and(|x| x == "png")).collect();
    assert!(kept.len() >= 3 && kept.len() < 12, "kept {}", kept.len());
    // Mark a kept page, to prove it is reused rather than fetched again.
    let marked = kept[0].path();
    std::fs::write(&marked, b"kept").unwrap();

    let m = downloads::download_book(&st, "r", &book, &|_, _| {}).await.unwrap();
    assert_eq!(m.pages.len(), 12);
    assert!(m.pages.iter().all(|p| p.media_type == "image/png"));
    let name = marked.file_name().unwrap();
    assert_eq!(std::fs::read(st.data_dir.join("downloads/r").join(&book).join(name)).unwrap(), b"kept");
    assert!(!partial.exists());

    // Pages of an older version of the book are not reused.
    downloads::delete(&st.data_dir, "r", &book).unwrap();
    std::fs::create_dir_all(&partial).unwrap();
    std::fs::write(partial.join("version"), "older").unwrap();
    std::fs::write(partial.join("0001.png"), b"old").unwrap();
    downloads::download_book(&st, "r", &book, &|_, _| {}).await.unwrap();
    assert!(std::fs::read(st.data_dir.join("downloads/r").join(&book).join("0001.png")).unwrap().starts_with(b"\x89PNG"));
}

#[test]
fn documents_round_trip_and_guard_names() {
    let st = temp_state();
    assert_eq!(st.load_doc("bookmarks").unwrap(), None);
    let v = serde_json::json!([{ "page": 3 }]);
    st.save_doc("bookmarks", &v).unwrap();
    assert_eq!(st.load_doc("bookmarks").unwrap(), Some(v));
    assert!(st.save_doc("../servers", &Value::Null).is_err());
    std::fs::write(st.data_dir.join("doc-bookmarks.json"), "{broken").unwrap();
    assert!(st.load_doc("bookmarks").is_err(), "a damaged file is reported, not treated as empty");
}

#[tokio::test]
async fn main_address_check_goes_back_to_the_main_address() {
    if !up().await { return; }
    let st = temp_state();
    st.stage_server(server("m", DEAD, Some(URL), &basic()), basic());
    get_json(&st, "m", "/api/v1/libraries").await;
    assert!(!st.main_address_reachable("m").await.unwrap());
    st.stage_server(server("m", URL, Some(DEAD), &basic()), basic());
    assert!(st.main_address_reachable("m").await.unwrap());
}

/// Saved logins on Linux, in builds without debug assertions (as released).
/// CI runs it once with a keyring running and once without one:
/// FLIPTHRU_KEYRING_TEST=keyring|file.
#[cfg(all(target_os = "linux", not(debug_assertions)))]
#[test]
fn linux_logins_survive_a_restart() {
    use std::os::unix::fs::PermissionsExt;
    let Ok(expect) = std::env::var("FLIPTHRU_KEYRING_TEST") else {
        eprintln!("SKIP: FLIPTHRU_KEYRING_TEST not set");
        return;
    };
    let st = temp_state();
    let id = uuid::Uuid::new_v4().to_string();
    st.stage_server(server(&id, URL, None, &basic()), basic());
    st.commit_server(&id).unwrap();
    let file = st.data_dir.join("secrets.json");
    if expect == "keyring" {
        assert!(!file.exists(), "with a keyring running, nothing goes in a file");
    } else {
        assert_eq!(file.metadata().unwrap().permissions().mode() & 0o777, 0o600);
    }
    // A fresh start reads it back from storage.
    let again = AppState::new(st.data_dir.clone());
    assert!(matches!(again.auth(&id).unwrap(), Auth::Basic { password, .. } if password == "testpass123"));
    again.remove_server(&id).unwrap();
    assert!(AppState::new(st.data_dir.clone()).auth(&id).is_err());
}

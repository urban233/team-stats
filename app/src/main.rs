//! The window, and the few commands its page may call.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod account;
mod updates;

use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;
use team_stats_core::store::Store;
use team_stats_core::{Error, Result, reports, share};

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct Settings {
    active: String,
    auto: bool,
    /// The person agreed to have weeks sent to Claude.
    report_ok: bool,
    login: String,
    /// `browser` or `cli`, or empty when signed out.
    via: String,
}

struct Core {
    folder: PathBuf,
    /// Held while a project is read, changed and written.
    store: Mutex<Store>,
    settings: Mutex<Settings>,
    token: Mutex<Option<String>>,
    sign_in: Mutex<Arc<AtomicBool>>,
    queue: updates::Queue,
}

/// A panic elsewhere must not lock people out of their data.
fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

impl Core {
    fn open(folder: PathBuf) -> Result<Self> {
        let store = Store::open(&folder)?;
        let settings = std::fs::read(folder.join("settings.json")).ok().and_then(|b| serde_json::from_slice(&b).ok());
        Ok(Self {
            folder,
            store: Mutex::new(store),
            settings: Mutex::new(settings.unwrap_or_default()),
            token: Mutex::default(),
            sign_in: Mutex::default(),
            queue: updates::Queue::default(),
        })
    }

    fn change(&self, edit: impl FnOnce(&mut Settings)) -> Result<()> {
        let mut settings = lock(&self.settings);
        edit(&mut settings);
        let (path, new) = (self.folder.join("settings.json"), self.folder.join("settings.new"));
        let text = serde_json::to_string_pretty(&*settings).map_err(|e| Error(e.to_string()))?;
        std::fs::write(&new, text).and_then(|()| std::fs::rename(new, path)).map_err(|e| Error(format!("The settings could not be saved: {e}")))
    }
}

type Answer<T> = std::result::Result<T, String>;

fn words(e: Error) -> String {
    e.0
}

fn tell(app: &AppHandle, news: Value) {
    let _ = app.emit("core", news);
}

#[tauri::command(async)]
fn load(core: State<Core>) -> Answer<Value> {
    let (projects, broken) = lock(&core.store).all().map_err(words)?;
    let settings = lock(&core.settings).clone();
    let projects: Map<String, Value> = projects.into_iter().map(|p| (p.id.clone(), json!(p))).collect();
    Ok(json!({
        "projects": projects, "broken": broken, "active": settings.active, "auto": settings.auto, "reportOk": settings.report_ok,
        "login": settings.login, "via": settings.via, "browserSignIn": account::CLIENT.is_some(), "cli": account::program("gh").is_some(), "cliSetup": account::cli_setup(),
        "claude": account::program("claude").is_some(), "jobs": core.queue.ids(),
    }))
}

#[tauri::command(async)]
fn project(core: State<Core>, id: String) -> Answer<Value> {
    Ok(json!(lock(&core.store).get(&id).map_err(words)?))
}

#[tauri::command(async)]
fn open_project(core: State<Core>, id: String) -> Answer<()> {
    core.change(|s| s.active = id).map_err(words)
}

#[tauri::command(async)]
fn remove(core: State<Core>, id: String) -> Answer<()> {
    let store = lock(&core.store);
    if !core.queue.ids().is_empty() {
        return Err("Remove it when no project is being updated.".into());
    }
    store.remove(&id).and_then(|()| store.clear_clones()).map_err(words)
}

#[derive(Deserialize)]
struct Choices {
    rules: Map<String, Value>,
    overrides: std::collections::BTreeMap<String, String>,
    monorepo: String,
}

#[tauri::command(async)]
fn save_choices(core: State<Core>, id: String, choices: Choices) -> Answer<()> {
    let store = lock(&core.store);
    let Some(mut project) = store.get(&id).map_err(words)? else { return Ok(()) };
    project.rules = choices.rules;
    project.overrides = choices.overrides;
    if project.kind == team_stats_core::model::Kind::Org {
        for r in &mut project.repos {
            r.is_monorepo = r.name.eq_ignore_ascii_case(&choices.monorepo);
        }
        project.monorepo = choices.monorepo;
    }
    store.put(&project).map_err(words)
}

#[tauri::command(async)]
fn set_auto(core: State<Core>, on: bool) -> Answer<()> {
    core.change(|s| s.auto = on).map_err(words)
}

#[tauri::command(async)]
fn write_report(app: AppHandle, core: State<Core>, id: String, week: String, prompt: String) -> Answer<()> {
    let claude = account::program("claude").ok_or("Claude Code was not found on this computer.")?;
    core.change(|s| s.report_ok = true).map_err(words)?;
    std::thread::spawn(move || {
        let now = team_stats_core::now();
        let saved = reports::write(&claude, account::path(), &prompt, &now).and_then(|report| {
            let core = app.state::<Core>();
            let store = lock(&core.store);
            let mut project = store.get(&id)?.ok_or_else(|| Error("The project is no longer here.".into()))?;
            project.reports.insert(week.clone(), report.clone());
            store.put(&project)?;
            Ok(report)
        });
        tell(&app, match saved {
            Ok(report) => json!({ "kind": "report", "id": id, "week": week, "report": report }),
            Err(e) => json!({ "kind": "report", "id": id, "week": week, "error": e.0 }),
        });
    });
    Ok(())
}

#[tauri::command(async)]
fn import(app: AppHandle, core: State<Core>) -> Answer<Option<Vec<String>>> {
    let Some(file) = app.dialog().file().add_filter("Dashboard", &["html", "htm"]).blocking_pick_file() else { return Ok(None) };
    let path = file.into_path().map_err(|e| e.to_string())?;
    let html = std::fs::read_to_string(path).map_err(|e| format!("The file could not be read: {e}"))?;
    lock(&core.store).import(&html).map(Some).map_err(words)
}

#[tauri::command(async)]
fn share(app: AppHandle, project: String, name: String) -> Answer<Option<String>> {
    let page = share::page(&project).map_err(words)?;
    let name: String = name.chars().map(|c| if c.is_alphanumeric() || "._-".contains(c) { c } else { '-' }).collect();
    let Some(file) = app.dialog().file().add_filter("Web page", &["html"]).set_file_name(format!("{name}-shared.html")).blocking_save_file() else { return Ok(None) };
    let path = file.into_path().map_err(|e| e.to_string())?;
    std::fs::write(&path, page).map_err(|e| format!("The copy could not be saved: {e}"))?;
    Ok(Some(path.file_name().unwrap_or(path.as_os_str()).to_string_lossy().into_owned()))
}

#[tauri::command(async)]
fn open_link(app: AppHandle, url: String) -> Answer<()> {
    // The page shows text from many people. Only links to GitHub leave the app.
    if !url.starts_with("https://github.com/") {
        return Err("Team Stats only opens links to GitHub.".into());
    }
    app.opener().open_url(url, None::<&str>).map_err(|e| e.to_string())
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            // Another folder is for trying things out without touching the real data.
            let folder = match std::env::var_os("TEAM_STATS_FOLDER") {
                Some(folder) => Path::new(&folder).to_owned(),
                None => app.path().app_data_dir()?,
            };
            app.manage(Core::open(folder)?);
            updates::keep_up_to_date(app.handle().clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            load, project, open_project, remove, save_choices, set_auto, write_report, import, share, open_link,
            updates::add, updates::update, account::sign_in, account::cancel_sign_in, account::sign_in_with_cli, account::sign_out,
        ])
        .run(tauri::generate_context!())
        .expect("Team Stats could not start");
}

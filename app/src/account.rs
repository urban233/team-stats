//! Signing in. The token is in the system's keychain, or stays with the GitHub CLI.

use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, OnceLock};

use serde_json::{Value, json};
use tauri::{AppHandle, Manager, State};
use team_stats_core::github::{GitHub, text};
use team_stats_core::signin::SignIn;
use team_stats_core::{Error, Result};

use crate::{Answer, Core, lock, tell, words};

/// The client ID of the GitHub OAuth app, given while building. It is no secret.
pub const CLIENT: Option<&str> = match option_env!("TEAM_STATS_CLIENT_ID") {
    Some(id) if !id.is_empty() => Some(id),
    _ => None,
};
const WEB: &str = "https://github.com";

/// Where programs are. An app started from the Dock does not get the PATH of the terminal.
pub fn path() -> &'static str {
    static PATH: OnceLock<String> = OnceLock::new();
    PATH.get_or_init(|| {
        let home = std::env::var("HOME").unwrap_or_default();
        let user = std::env::var("USER").unwrap_or_default();
        let mut all = vec![std::env::var("PATH").unwrap_or_default()];
        if cfg!(unix) {
            all.extend([
                format!("{home}/.local/bin"),
                format!("{home}/.claude/local"),
                format!("{home}/.nix-profile/bin"),
                format!("/etc/profiles/per-user/{user}/bin"),
                "/run/current-system/sw/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin".into(),
            ]);
        }
        all.retain(|p| !p.is_empty());
        all.join(if cfg!(windows) { ";" } else { ":" })
    })
}

pub fn program(name: &str) -> Option<PathBuf> {
    let file = format!("{name}{}", std::env::consts::EXE_SUFFIX);
    std::env::split_paths(path()).map(|p| p.join(&file)).find(|p| p.is_file())
}

fn keychain() -> Result<keyring::Entry> {
    keyring::Entry::new("Team Stats", "github.com").map_err(|_| Error("The keychain could not be opened.".into()))
}

fn cli_token() -> Result<String> {
    let none = || Error("The GitHub CLI is not signed in. Run gh auth login in a terminal.".into());
    let gh = program("gh").ok_or_else(none)?;
    let out = Command::new(gh).args(["auth", "token", "--hostname", "github.com"]).env("PATH", path()).stdin(Stdio::null()).output().map_err(|_| none())?;
    let token = String::from_utf8_lossy(&out.stdout).trim().to_owned();
    if out.status.success() && !token.is_empty() { Ok(token) } else { Err(none()) }
}

/// GitHub with the current sign-in, if there is one.
pub fn github(core: &Core) -> Result<GitHub> {
    let via = lock(&core.settings).via.clone();
    let token = match via.as_str() {
        // Asked each time, since the CLI may get another token.
        "cli" => Some(cli_token()?),
        "browser" => {
            let mut kept = lock(&core.token);
            if kept.is_none() {
                *kept = Some(keychain()?.get_password().map_err(|_| Error("The keychain did not give out the sign-in. Allow it, or sign in again.".into()))?);
            }
            kept.clone()
        }
        _ => None,
    };
    Ok(GitHub::new(token))
}

fn login_of(token: &str) -> Result<String> {
    Ok(text(&GitHub::new(Some(token.to_owned())).get("user")?, "login"))
}

#[tauri::command(async)]
pub fn sign_in(app: AppHandle, core: State<Core>) -> Answer<String> {
    let client = CLIENT.ok_or("This build of Team Stats has no sign-in with GitHub.")?;
    let sign_in = SignIn::start(WEB, client).map_err(words)?;
    let code = sign_in.code.clone();
    let cancel = Arc::new(AtomicBool::new(false));
    // A new sign-in ends the one before.
    std::mem::replace(&mut *lock(&core.sign_in), cancel.clone()).store(true, Ordering::Relaxed);
    std::thread::spawn(move || {
        let done = sign_in.wait(&cancel).and_then(|token| {
            let Some(token) = token else { return Ok(None) };
            let login = login_of(&token)?;
            keychain()?.set_password(&token).map_err(|_| Error("The sign-in could not be saved in the keychain.".into()))?;
            let core = app.state::<Core>();
            *lock(&core.token) = Some(token);
            core.change(|s| (s.login, s.via) = (login.clone(), "browser".into()))?;
            Ok(Some(login))
        });
        match done {
            Ok(Some(login)) => tell(&app, json!({ "kind": "account", "login": login, "via": "browser" })),
            Ok(None) => {}
            Err(e) => tell(&app, json!({ "kind": "account", "login": "", "via": "", "error": e.0 })),
        }
    });
    Ok(code)
}

#[tauri::command(async)]
pub fn cancel_sign_in(core: State<Core>) {
    lock(&core.sign_in).store(true, Ordering::Relaxed);
}

#[tauri::command(async)]
pub fn sign_in_with_cli(core: State<Core>) -> Answer<Value> {
    let login = cli_token().and_then(|t| login_of(&t)).map_err(words)?;
    core.change(|s| (s.login, s.via) = (login.clone(), "cli".into())).map_err(words)?;
    Ok(json!({ "login": login, "via": "cli" }))
}

#[tauri::command(async)]
pub fn sign_out(core: State<Core>) -> Answer<()> {
    let via = lock(&core.settings).via.clone();
    *lock(&core.token) = None;
    if via == "browser" {
        match keychain().map_err(words)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => {}
            Err(_) => return Err("The sign-in could not be removed from the keychain.".into()),
        }
    }
    core.change(|s| (s.login, s.via) = Default::default()).map_err(words)
}

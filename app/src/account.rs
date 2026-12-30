//! Signing in. The token is in the system's keychain, or stays with the GitHub CLI.

use std::path::PathBuf;
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, OnceLock};

use serde_json::{Value, json};
use tauri::{AppHandle, Manager, State};
use team_stats_core::github::{GitHub, text};
use team_stats_core::signin::SignIn;
use team_stats_core::{Error, Result, command};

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
        let var = |name| std::env::var(name).unwrap_or_default();
        let home = var(if cfg!(windows) { "USERPROFILE" } else { "HOME" });
        let user = var("USER");
        let mut all = vec![var("PATH")];
        if cfg!(unix) {
            all.extend([
                format!("{home}/.local/bin"),
                format!("{home}/.claude/local"),
                format!("{home}/.nix-profile/bin"),
                format!("/etc/profiles/per-user/{user}/bin"),
                "/run/current-system/sw/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin".into(),
            ]);
        }
        if cfg!(windows) {
            // What was installed since the last sign-in to Windows is not in PATH yet.
            all.extend([
                format!("{home}\\.local\\bin"),
                format!("{}\\GitHub CLI", var("ProgramFiles")),
                format!("{}\\Microsoft\\WinGet\\Links", var("LOCALAPPDATA")),
                format!("{}\\npm", var("APPDATA")),
            ]);
        }
        all.retain(|p| !p.is_empty());
        all.join(if cfg!(windows) { ";" } else { ":" })
    })
}

pub fn program(name: &str) -> Option<PathBuf> {
    // On Windows, npm installs programs as .cmd files.
    let endings: &[&str] = if cfg!(windows) { &[".exe", ".cmd"] } else { &[""] };
    std::env::split_paths(path()).flat_map(|p| endings.iter().map(move |e| p.join(format!("{name}{e}")))).find(|p| p.is_file())
}

/// The line for a terminal that installs the GitHub CLI and signs in to it.
pub fn cli_setup() -> Option<&'static str> {
    if cfg!(target_os = "macos") {
        return Some("brew install gh && gh auth login -w");
    }
    if cfg!(windows) {
        return Some(r#"winget install GitHub.cli; & "$env:ProgramFiles\GitHub CLI\gh.exe" auth login -w"#);
    }
    [
        ("apt", "sudo apt install gh && gh auth login -w"),
        ("dnf", "sudo dnf install gh && gh auth login -w"),
        ("zypper", "sudo zypper install gh && gh auth login -w"),
        ("pacman", "sudo pacman -S github-cli && gh auth login -w"),
    ]
    .into_iter()
    .find_map(|(tool, line)| program(tool).map(|_| line))
}

fn keychain() -> Result<keyring::Entry> {
    keyring::Entry::new("Team Stats", "github.com").map_err(|_| Error("The keychain could not be opened.".into()))
}

fn cli_token() -> Result<String> {
    let gh = program("gh").ok_or_else(|| Error("The GitHub CLI was not found on this computer.".into()))?;
    // Versions before 2.17, such as the one in Ubuntu 22.04, only know the second way.
    [["auth", "token", "--hostname", "github.com"].as_slice(), &["config", "get", "oauth_token", "--host", "github.com"]]
        .into_iter()
        .find_map(|args| {
            let out = command(&gh).args(args).env("PATH", path()).stdin(Stdio::null()).output().ok()?;
            let token = String::from_utf8_lossy(&out.stdout).trim().to_owned();
            (out.status.success() && !token.is_empty()).then_some(token)
        })
        .ok_or_else(|| Error("The GitHub CLI is not signed in. Run gh auth login in a terminal.".into()))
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

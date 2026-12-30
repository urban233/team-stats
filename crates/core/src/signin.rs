//! Signs in to GitHub with a code that a person enters there, so the app never sees a password.

use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use serde_json::{Value, json};

use crate::{Error, Result};

/// Reading private repositories takes `repo`. GitHub has no smaller permission for it.
const SCOPE: &str = "repo read:org";

pub struct SignIn {
    agent: ureq::Agent,
    web: String,
    client: String,
    device: String,
    /// What the person enters.
    pub code: String,
    pause: Duration,
    until: Instant,
}

fn post(agent: &ureq::Agent, url: &str, body: &Value) -> Result<Value> {
    let away = |_| Error("GitHub could not be reached. Check the internet connection.".into());
    let mut answer = agent.post(url).header("Accept", "application/json").send_json(body).map_err(away)?;
    answer.body_mut().read_json().map_err(away)
}

impl SignIn {
    pub fn start(web: &str, client: &str) -> Result<Self> {
        let agent: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).timeout_global(Some(Duration::from_secs(30))).user_agent("team-stats").build().into();
        let answer = post(&agent, &format!("{web}/login/device/code"), &json!({ "client_id": client, "scope": SCOPE }))?;
        let (Some(device), Some(code)) = (answer["device_code"].as_str(), answer["user_code"].as_str()) else {
            return Err(Error("GitHub does not offer the sign-in for this app.".into()));
        };
        let seconds = |key: &str, usual| Duration::from_secs(answer[key].as_u64().unwrap_or(usual));
        Ok(Self {
            web: web.to_owned(),
            client: client.to_owned(),
            device: device.to_owned(),
            code: code.to_owned(),
            pause: seconds("interval", 5),
            until: Instant::now() + seconds("expires_in", 900),
            agent,
        })
    }

    /// Waits until the person has entered the code. `None` means that `cancel` was set.
    pub fn wait(mut self, cancel: &AtomicBool) -> Result<Option<String>> {
        let body = json!({ "client_id": self.client, "device_code": self.device, "grant_type": "urn:ietf:params:oauth:grant-type:device_code" });
        while Instant::now() < self.until {
            let next = Instant::now() + self.pause;
            loop {
                if cancel.load(Ordering::Relaxed) {
                    return Ok(None);
                }
                if Instant::now() >= next {
                    break;
                }
                std::thread::sleep(Duration::from_millis(100).min(self.pause));
            }
            // A lost connection is no reason to give up while the code is valid.
            let Ok(answer) = post(&self.agent, &format!("{}/login/oauth/access_token", self.web), &body) else { continue };
            if let Some(token) = answer["access_token"].as_str() {
                return Ok(Some(token.to_owned()));
            }
            match answer["error"].as_str() {
                Some("authorization_pending") => {}
                Some("slow_down") => self.pause += Duration::from_secs(5),
                Some("access_denied") => return Err(Error("The sign-in was declined on GitHub.".into())),
                Some("expired_token") => break,
                _ => return Err(Error("GitHub refused the sign-in.".into())),
            }
        }
        Err(Error("The code has expired. Start again.".into()))
    }
}

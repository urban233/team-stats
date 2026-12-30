//! The project format. It is the one the page reads, and the one older dashboard files hold.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

/// Added lines, removed lines and path of one file in a commit.
pub type FileChange = (u32, u32, String);

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Commit {
    /// Repository name and short hash, such as `crabshub:054da36c1d`.
    pub h: String,
    /// Repository name.
    pub r: String,
    /// Author name.
    pub a: String,
    /// GitHub login, or empty.
    #[serde(default)]
    pub l: String,
    /// Author email. It only serves to find the login, and is removed after that.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub e: String,
    /// Day of the commit, in the author's time zone.
    pub d: String,
    /// First line of the message.
    #[serde(default)]
    pub s: String,
    #[serde(default)]
    pub f: Vec<FileChange>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Review {
    pub a: String,
    pub state: String,
    pub d: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct PullRequest {
    pub r: String,
    pub n: u64,
    pub t: String,
    pub a: String,
    pub state: String,
    pub draft: bool,
    pub created: String,
    pub merged: String,
    pub closed: String,
    pub add: u64,
    pub del: u64,
    pub files: u64,
    pub reviews: Vec<Review>,
}

impl PullRequest {
    /// The last day on which something is known to have happened.
    pub fn last_day(&self) -> &str {
        let days = [&self.created, &self.merged, &self.closed].into_iter().chain(self.reviews.iter().map(|r| &r.d));
        days.max().map_or("", |d| d.as_str())
    }
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Repo {
    /// How commits and pull requests name it: `name` in an organization, `owner/name` in a profile.
    pub name: String,
    pub full_name: String,
    pub description: String,
    pub is_private: bool,
    pub is_archived: bool,
    pub is_monorepo: bool,
    pub default_branch: String,
    pub pushed_at: String,
    pub html_url: String,
    pub language: String,
    pub language_color: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Member {
    pub login: String,
    pub name: String,
    pub avatar_url: String,
    pub html_url: String,
    #[serde(skip)]
    pub email: String,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    #[default]
    Org,
    Repo,
    User,
}

/// Which pull requests of a repository were read, so the next update asks only for changed ones.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct PrsRead {
    /// First day covered, or empty for everything.
    pub from: String,
    /// When they were read.
    pub at: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Project {
    pub schema_version: u32,
    pub id: String,
    pub label: String,
    pub kind: Kind,
    pub generated_at: String,
    pub org: String,
    pub monorepo: String,
    pub window_days: u32,
    pub since_date: String,
    /// The first day from which all pull requests are there. Missing in older files: unknown.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub prs_since: Option<String>,
    pub repos: Vec<Repo>,
    pub members: Vec<Member>,
    pub commits: Vec<Commit>,
    pub prs: Vec<PullRequest>,
    pub reports: Map<String, Value>,
    pub rules: Map<String, Value>,
    pub overrides: BTreeMap<String, String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub profile: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub calendar: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub gh_totals: Option<Value>,
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    pub prs_read: BTreeMap<String, PrsRead>,
    /// Repositories that the last update could not read, and why.
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    pub failed: BTreeMap<String, String>,
}

impl Project {
    /// Reads a project from JSON. Older files keep every path once and name it by its number.
    pub fn from_json(mut value: Value) -> crate::Result<Self> {
        if let Some(paths) = value.get_mut("paths").map(Value::take) {
            for commit in value.get_mut("commits").and_then(Value::as_array_mut).into_iter().flatten() {
                for file in commit.get_mut("f").and_then(Value::as_array_mut).into_iter().flatten() {
                    if let Some(i) = file.get(2).and_then(Value::as_u64) {
                        file[2] = paths.get(i as usize).cloned().unwrap_or_else(|| "".into());
                    }
                }
            }
        }
        serde_json::from_value(value).map_err(|e| crate::Error(format!("This project could not be read: {e}")))
    }
}

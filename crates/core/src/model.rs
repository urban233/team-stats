//! The project format. It is the one the page reads, and the one older dashboard files hold.

use serde::{Deserialize, Serialize};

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
    /// Author email. Used to find the login, and never stored.
    #[serde(skip)]
    pub email: String,
    /// Day of the commit, in the author's time zone.
    pub d: String,
    /// First line of the message.
    pub s: String,
    pub f: Vec<FileChange>,
}

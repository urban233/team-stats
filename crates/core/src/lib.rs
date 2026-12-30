//! Everything Team Stats does without a window.

pub mod collect;
pub mod git;
pub mod github;
pub mod model;
mod people;
mod renames;
pub mod store;

/// What went wrong, in words for the person using the app.
#[derive(Debug, Clone, PartialEq)]
pub struct Error(pub String);

impl std::fmt::Display for Error {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for Error {}

impl From<git2::Error> for Error {
    fn from(e: git2::Error) -> Self {
        Self(format!("Git: {}", e.message()))
    }
}

pub type Result<T> = std::result::Result<T, Error>;

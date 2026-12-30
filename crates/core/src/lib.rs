//! Everything Team Stats does without a window.

pub mod collect;
pub mod git;
pub mod github;
pub mod model;
mod people;
mod renames;
pub mod reports;
pub mod share;
pub mod signin;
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

/// The time as projects write it.
pub fn now() -> String {
    jiff::Timestamp::from_second(jiff::Timestamp::now().as_second()).unwrap_or_default().to_string()
}

/// Hours since such a time. One that cannot be read is long ago.
pub fn hours_since(time: &str) -> f64 {
    time.parse::<jiff::Timestamp>().map_or(f64::INFINITY, |t| (jiff::Timestamp::now().as_second() - t.as_second()) as f64 / 3600.0)
}

/// A program to run in the background. On Windows, it would otherwise open a console window.
pub fn command(program: &std::path::Path) -> std::process::Command {
    #[allow(unused_mut)]
    let mut command = std::process::Command::new(program);
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut command, 0x0800_0000); // CREATE_NO_WINDOW
    command
}

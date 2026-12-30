# Team Stats

A small desktop app that shows what happened on GitHub: in an organization, in one repository, or in all the work of one developer. It shows commits, pull requests, reviews and fair line counts, week by week, and compares them with the period before.

Everything stays on your computer. Nothing else needs to be installed.

## Use it

1. Open **Team Stats** and go to **Projects**.
2. Sign in to GitHub. Public repositories also work without it, but without their pull requests.
3. Add `owner/repo`, `@username` or the name of an organization.
4. Press **Update** when you want newer data, or let the app do it every hour while it is open.

The first update of a large repository takes a few minutes. Later ones take seconds.

- **Weekly reports** are written by [Claude Code](https://claude.com/claude-code), if it is installed, with your own account. It gets names, commit messages, pull request titles, folder names and figures of the week, but no code and no tools.
- **Share a copy** saves one web page without commit messages, pull request titles, file names, reports and the names of private repositories. People become Person 1, Person 2 and so on, unless you keep their names. The organization's name, public repositories and dates stay in it.
- **Import a dashboard** takes over projects, rules and reports from the HTML dashboard that came before this app.

If a repository cannot be read, the app names it and keeps its earlier data.

## Install it on a Mac

Build it as described below, open `target/release/bundle/dmg/Team Stats_0.1.0_aarch64.dmg` and drag the app to Applications. The app is not signed by a registered Apple developer. On another Mac, macOS therefore blocks it at first: allow it under **System Settings > Privacy & Security**.

## Signing in

There are two ways:

- **With the GitHub CLI**, if `gh` is installed and signed in. The app asks it for the token each time and stores nothing.
- **With the browser.** The app shows a code to enter on GitHub, and keeps the token in the system's keychain. This needs an OAuth app, registered once:
  1. On GitHub, open **Settings > Developer settings > OAuth Apps > New OAuth App**.
  2. Name it Team Stats, and enter this repository's address as homepage and as callback URL. The callback is not used.
  3. Tick **Enable Device Flow** and register it.
  4. Put its client ID in [.cargo/config.toml](.cargo/config.toml) and build the app again. It needs no client secret.

An organization may have to approve the OAuth app before it shows its private repositories. GitHub has no permission to only read private repositories, so the sign-in also allows writing. Team Stats never writes to GitHub.

## Where the data is

On a Mac, in `~/Library/Application Support/io.github.urban233.team-stats`: one file per project, the settings, and copies of the repositories without working files. The files hold commit messages and titles from private repositories, so treat them that way. Removing a project deletes its file and the copies that no other project uses.

## Build it

You need [Rust](https://rustup.rs), Node.js for the packaging tool, and on a Mac the Xcode command line tools.

```bash
npx @tauri-apps/cli@2 build
```

| Folder | What is in it |
|---|---|
| [crates/core](crates/core/src) | Everything without a window: reading commits, GitHub, projects, sharing, reports |
| [app](app/src) | The window, its commands, sign-in and the queue of updates |
| [ui](ui) | The page, in plain HTML, CSS and JavaScript |
| [docs](docs) | [Design](docs/design.md) and [plan](docs/plan.md) |

Run the tests:

```bash
cargo test
```

To try the app without touching your data, set `TEAM_STATS_FOLDER` to another folder before you start it. Line counts match `git log --no-merges -M -w --numstat`. [read.rs](crates/core/examples/read.rs) prints the commits of a repository, to compare them.

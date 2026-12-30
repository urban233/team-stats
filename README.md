<p align="center"><img src="app/icons/128x128@2x.png" width="96" alt=""></p>

<h1 align="center">Team Stats</h1>

<p align="center">See what happened on GitHub each week, in an organization, a repository or one developer's work.</p>

<p align="center">
  <a href="TUTORIAL.md">Tutorial</a> |
  <a href="#install">Install</a> |
  <a href="#privacy">Privacy</a> |
  <a href="#development">Development</a>
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/overview-dark.png">
  <img src="docs/images/overview.png" alt="The overview of the repository urban233/team-stats, with the pages on the left, a timeline and a written summary">
</picture>

Team Stats is a small desktop app. It reads commits, pull requests and reviews from GitHub and turns them into one clear page per project. Using it takes no Python, git or server, and your data stays on your computer.

The screenshots show Team Stats looking at its own repository.

## What it does

- **Three kinds of projects.** Add an organization, a single repository or a developer profile. A profile covers the person's work in all repositories, with their languages and contribution calendar.
- **Fair line counts.** Lock files, generated code, bulk deletions and huge imports don't distort the numbers. You can change every rule and see its effect.
- **Comparisons.** Teams and repositories are compared with the period before. People are never ranked or compared.
- **One button to update.** Press **Update**, or let the app do it every hour while it is open. If a repository can't be read, the app names it and keeps its earlier data.
- **Weekly reports.** [Claude Code](https://claude.com/claude-code) can write a short summary of a week. This is optional.
- **Copies that are safe to share.** Save a project as one web page without commit messages, file names or private repository names.

| A weekly report | What each commit counts for |
|---|---|
| ![A report with a summary of the week and one for each person](docs/images/report.png) | ![A list of commits with raw lines, adjusted lines and the rules applied](docs/images/commits.png) |

## Install

Team Stats runs on Macs. Windows and Linux are untested. There is no download yet, so build the installer once.

You need:

- [Rust](https://rustup.rs)
- [Node.js](https://nodejs.org), for the packaging tool
- Apple's command line tools: `xcode-select --install`

Then run this in the repository's folder:

```bash
npx @tauri-apps/cli@2 build
```

Open the `.dmg` file in `target/release/bundle/dmg` and drag **Team Stats** to **Applications**.

The app is not signed by a registered Apple developer, so another Mac blocks it at first. Allow it there under **System Settings > Privacy & Security**.

## Get started

1. Open Team Stats. Without a project, it starts with the welcome screen.
2. Choose **Use the GitHub CLI's sign-in**. This needs the [GitHub CLI](https://cli.github.com), signed in with `gh auth login`. You can also set up [sign-in with the browser](#sign-in-with-the-browser).
3. Enter `owner/repo`, `@username` or the name of an organization, and choose **Add project**.

The first update of a large repository can take several minutes. Later ones are much faster.

The [tutorial](TUTORIAL.md) explains every page, with screenshots.

## Privacy

Team Stats talks to GitHub and to nothing else, unless you ask for a weekly report.

| What | Where it goes |
|---|---|
| Projects, settings and copies of the repositories | `~/Library/Application Support/io.github.urban233.team-stats` on your Mac |
| The token from signing in with the browser | The macOS keychain |
| The GitHub CLI's token | Nowhere. The app asks the GitHub CLI for it each time |
| Weekly reports | Names, commit messages, pull request titles, folder names and figures of that week go to Claude, through your own account. Code does not |

The project files hold commit messages and titles from private repositories, so treat them with care. Removing a project deletes its file, and the repository copies that no other project uses.

GitHub has no read-only permission for private repositories, so signing in with the browser also allows writing. Team Stats never writes to GitHub.

## Sign-in with the browser

People without the GitHub CLI can sign in with their browser. That needs a GitHub OAuth app, which you register once:

1. On GitHub, open **Settings > Developer settings > OAuth Apps** and create a new app.
2. Name it Team Stats. Use this repository's address as the homepage and as the callback URL. The callback is not used.
3. Tick **Enable Device Flow** and register the app.
4. Put its client ID in [.cargo/config.toml](.cargo/config.toml) and build Team Stats again. The client ID is not a secret, and no client secret is needed.

An organization may have to approve the OAuth app before its private repositories appear.

## Development

Team Stats is built with [Tauri](https://tauri.app). The core is written in Rust, and the page is plain HTML, CSS and JavaScript without a build step. Its fonts (Bodoni Moda and Noto Sans), icons and pictures are part of the app, so the page loads nothing from the internet except profile photos.

| Folder | What is in it |
|---|---|
| [crates/core](crates/core/src) | Reading commits, GitHub, projects, sharing and reports. Works without a window |
| [app](app/src) | The window, its commands, sign-in and the queue of updates |
| [ui](ui) | The page |
| [docs](docs) | The [design](docs/design.md), the [build plan](docs/plan.md) and the screenshots |

Run the tests:

```bash
cargo test
```

Start the app from the source code:

```bash
npx @tauri-apps/cli@2 dev
```

To leave your own projects alone while you try something, quit Team Stats and set `TEAM_STATS_FOLDER` to another folder first.

Line counts match `git log --no-merges -M -w --numstat`. To check a repository yourself, print its commits with [read.rs](crates/core/examples/read.rs) and compare.

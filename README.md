<p align="center"><img src="app/icons/128x128@2x.png" width="96" alt=""></p>

<h1 align="center">Team Stats</h1>

<p align="center">See what happened on GitHub each week, in an organization, a repository or one developer's work.</p>

<p align="center">
  <a href="TUTORIAL.md">Tutorial</a> |
  <a href="#install">Install</a> |
  <a href="#privacy">Privacy</a> |
  <a href="#development">Development</a> |
  <a href="#for-experts">For experts</a>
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

Download the package for your system. There is nothing else to build or set up.

| System | Package | How to install it |
|---|---|---|
| macOS, Apple and Intel chips | [team-stats-macos.dmg](https://github.com/urban233/team-stats/releases/latest/download/team-stats-macos.dmg) | Open it and drag **Team Stats** to **Applications** |
| Windows 10 and 11 | [team-stats-windows-x64.zip](https://github.com/urban233/team-stats/releases/latest/download/team-stats-windows-x64.zip) | Unpack it and open **Team Stats.exe** |
| Ubuntu 22.04, Debian 12 or newer | [team-stats-linux-x64.deb](https://github.com/urban233/team-stats/releases/latest/download/team-stats-linux-x64.deb) | `sudo apt install ./team-stats-linux-x64.deb` |
| Fedora | [team-stats-linux-x64.rpm](https://github.com/urban233/team-stats/releases/latest/download/team-stats-linux-x64.rpm) | `sudo dnf install ./team-stats-linux-x64.rpm` |
| openSUSE Leap 16, Tumbleweed | [team-stats-linux-x64.rpm](https://github.com/urban233/team-stats/releases/latest/download/team-stats-linux-x64.rpm) | `sudo zypper install --allow-unsigned-rpm ./team-stats-linux-x64.rpm` |
| Other Linux systems | [team-stats-linux-x64.tar.gz](https://github.com/urban233/team-stats/releases/latest/download/team-stats-linux-x64.tar.gz) | Install WebKitGTK 4.1 from your system's packages, then run `tar -xzf team-stats-linux-x64.tar.gz -C ~/.local` |

While this repository is private, the links only work for people who can see it and are signed in to GitHub.

**Warnings:** the packages are not signed by a registered developer, so your system may warn you when you install the app or start it for the first time.

- **macOS:** try to open the app once. Then choose **Open Anyway** under **System Settings > Privacy & Security**.
- **Windows:** choose **More info**, then **Run anyway**.
- **openSUSE:** without `--allow-unsigned-rpm`, zypper reports "Signature verification failed" and stops.

### Sign in with the GitHub CLI

Team Stats uses the sign-in of the [GitHub CLI](https://cli.github.com). One line installs it and signs you in. Answer its questions with Enter, and confirm in the browser.

macOS, with [Homebrew](https://brew.sh):

```bash
brew install gh && gh auth login -w
```

Windows, in PowerShell:

```powershell
winget install GitHub.cli; & "$env:ProgramFiles\GitHub CLI\gh.exe" auth login -w
```

Ubuntu and Debian:

```bash
sudo apt install gh && gh auth login -w
```

Fedora:

```bash
sudo dnf install gh && gh auth login -w
```

openSUSE:

```bash
sudo zypper install gh && gh auth login -w
```

For other systems, see the [GitHub CLI's own instructions](https://github.com/cli/cli#installation).

## Get started

1. Open Team Stats. Without a project, it starts with the welcome screen.
2. Choose **Use the GitHub CLI's sign-in**. If the GitHub CLI is missing, the app shows the line that [installs it](#sign-in-with-the-github-cli).
3. Enter `owner/repo`, `@username` or the name of an organization, and choose **Add project**.

The first update of a large repository can take several minutes. Later ones are much faster.

The [tutorial](TUTORIAL.md) explains every page, with screenshots.

## Privacy

Team Stats talks to GitHub and to nothing else, unless you ask for a weekly report.

| What | Where it goes |
|---|---|
| Projects, settings and copies of the repositories | A folder on your computer, see below |
| The token from signing in with the browser | Your system's keychain |
| The GitHub CLI's token | Nowhere. The app asks the GitHub CLI for it each time |
| Weekly reports | Names, commit messages, pull request titles, folder names and figures of that week go to Claude, through your own account. Code does not |

The folder is called `io.github.urban233.team-stats`. It is in `~/Library/Application Support` on macOS, `%APPDATA%` on Windows and `~/.local/share` on Linux.

The project files hold commit messages and titles from private repositories, so treat them with care. Removing a project deletes its file, and the repository copies that no other project uses.

GitHub has no read-only permission for private repositories, so signing in with the browser also allows writing. Team Stats never writes to GitHub.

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

## For experts

Nobody needs this section to use Team Stats.

### Build it yourself

You need [Rust](https://rustup.rs), [Node.js](https://nodejs.org) and what [Tauri needs on your system](https://tauri.app/start/prerequisites/). Then run this in the repository's folder:

```bash
npx @tauri-apps/cli@2 build
```

The packages are in `target/release/bundle`. On Windows, add `--no-bundle` and take `target/release/team-stats.exe`.

### Sign in with the browser

Team Stats can also offer a **Sign in with GitHub** button, so that people don't need the GitHub CLI. That takes a GitHub OAuth app, which you register once, and a build of your own:

1. On GitHub, open **Settings > Developer settings > OAuth Apps** and create a new app.
2. Name it Team Stats. Use this repository's address as the homepage and as the callback URL. The callback is not used.
3. Tick **Enable Device Flow** and register the app.
4. Put its client ID in [.cargo/config.toml](.cargo/config.toml) and build Team Stats again. The client ID is not a secret, and no client secret is needed.

An organization may have to approve the OAuth app before its private repositories appear.

### Publish a new version

[A workflow](.github/workflows/packages.yml) builds all packages on GitHub, starts each of them once and publishes them. Change `version` in [Cargo.toml](Cargo.toml), commit, and push a tag with the same number:

```bash
git tag v0.1.0 && git push origin v0.1.0
```

If the client ID is in `.cargo/config.toml` by then, everyone who downloads the packages can sign in with the browser.

# Team Stats: design

Status: built. The look was redone in December 2026, see [The look](#the-look).

## Why

The dashboard works well, but updating it needs Python, git, a GitHub sign-in in the terminal and an AI agent. It takes several minutes, and one failed request can leave part of the data old. Team Stats should need nothing but itself: install it, sign in, press **Update**.

## What it does

- **Three kinds of projects:** a whole organization, a single repository, and a developer profile with its analytics (repositories, languages, contribution calendar).
- **The same page as today:** timeline, comparisons with the period before, people, repositories, pull requests, commits, rules and reports. The counting rules stay as they are.
- **Update:** one button, and an optional refresh in the background. Progress is shown for each repository. If one fails, it is tried again, then named, and its earlier data stays.
- **Share:** saves one HTML file without private details, as the dashboard does now.
- **Weekly reports:** optional, written by Claude Code if it is installed. Everything else works without AI. The app says what is sent before the first report.
- **Import:** opens an existing dashboard file and takes over its projects, rules and reports.

## Not in the first version

- Ranking or scoring people
- A server, accounts or syncing between computers
- Signed installers and automatic updates
- Windows and Linux builds. Nothing should rule them out, but they are not tested yet

## Ways to build it

| Way | For | Against |
|---|---|---|
| **Tauri, with the update tool rewritten in Rust (chosen)** | Nothing else to install. The page is reused | The update tool has to be rewritten and checked |
| Tauri around the current Python tool | Quick | Still needs Python, git and the GitHub CLI, or a much larger download |
| A local page with an **Update** button | Quickest | Same setup as today |

## How it is built

- **Page:** the HTML, CSS and JavaScript from the dashboard, without a framework. A thin layer asks the app for data instead of reading it from the file.
- **Core, in Rust, without any window code:** fetching, counting input, merging, storing and the shared copy. It can be tested on its own.
- **Sign-in:** GitHub's device flow. The app shows a code, and you confirm it in the browser. The token is kept in the system keychain and never written to a file.
- **Commits:** read from local bare clones through a git library that is built in. GitHub's own line counts include whitespace changes and the dashboard's do not, so its API is not enough.
- **Pull requests and profiles:** GitHub's GraphQL API. Failed requests are repeated with smaller pages, since large ones run into server errors on busy repositories.
- **Storage:** one file per project in the app's data folder, replaced only when an update is complete.
- **Safety:** the page can load nothing from the internet except profile pictures, and may call only the few commands it needs. Commit messages are treated as text, never as instructions.

## The look

The page follows the owner's personal design system. Its colors and sizes are variables at the top of [styles.css](../ui/styles.css).

- **One blue on cream paper.** There is no grey, black or pure white. Dark mode has its own shades of the same colors.
- **Three areas:** a toolbar for the project, the period and **Update**, a sidebar for the pages, and one panel that scrolls. A second panel on the right shows one person's details.
- **One main button per screen**, which is **Update** in the toolbar.
- **Bodoni Moda only for the title** of a page, a dialog or the welcome screen. Everything else is Noto Sans.
- **Plots in one color.** The heights in the timeline follow the square root, so a quiet day next to a busy one stays visible. The caption says so.
- **Status is never shown by color alone.** It always has a symbol and words.
- **Pictures only where a page is empty:** a stone circle on the welcome screen, which stands for a team, and a standing stone where a report is missing.

## Biggest risk

The built-in git library may count renamed files or whitespace differently from git itself. This is checked first, before any window exists: the same repositories go through the current tool and the new core, and every commit must have the same numbers. If they cannot be made to match, the app ships with its own copy of git.

## Order of work

1. Read commits in Rust and compare them with the current tool
2. Pull requests, organizations and profiles, compared in the same way
3. The window with the existing page, on imported data
4. Sign-in, project selection, **Update** and progress
5. The shared copy, import and reports
6. A Mac app that can be installed

## Needed from you

- **A GitHub OAuth app**, registered once in your account, so people can sign in. It takes a name and a web address, and has no cost. An organization may have to approve it before the app can read private repositories.
- **An Apple Developer membership**, only if the app should open on other Macs without a warning. It is not needed for your own Mac.

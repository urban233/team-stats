# Team Stats: build plan

Builds the design in [design.md](design.md).

## Decisions made while building

- **Complete clones.** Shortened ones made a merge count as 1.5 million added lines, and could not always be updated.
- **Git's own rename rules** are in `crates/core/src/renames.rs`. The git library pairs files differently in about 1 of 800 commits.
- **The GitHub CLI's sign-in can be used too**, so the app works before its OAuth app is registered. Its token is asked for each time and never stored.
- **Pull requests are read in full once**, then only those that changed since.
- **OpenSSL is built in**, and uses the certificates of the system.

## Parts

| Part | What it does |
|---|---|
| `crates/core` | Everything without a window. `git` reads commits, `github` talks to GitHub, `collect` builds a project, `people` matches authors to accounts, `store` keeps projects, `share` writes the shared copy, `reports` prepares and checks weekly reports |
| `app` | The Tauri window, its commands, sign-in, the keychain and the queue of updates |
| `ui` | The page, taken over from the dashboard |

## Steps

1. [x] Commits: every commit has the same numbers as in git
2. [x] Pull requests, organizations and profiles: a project has the same content as one from the old tool
3. [x] The page in a window, on imported data
4. [x] Sign-in, choosing projects, **Update** with progress
5. [x] Shared copy, import, weekly reports
6. [x] A Mac app

## What must not go wrong

- A repository that cannot be read keeps its earlier data and is named.
- An update that is interrupted leaves the earlier project as it was.
- A token never appears in a file, a log or an error message.
- Text from GitHub never runs as code in the page.
- An author without a GitHub account still appears, under the name in the commit.

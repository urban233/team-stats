# Team Stats tutorial

This tutorial takes you from the first start to a copy you can share. The screenshots show Team Stats looking at its own repository, `urban233/team-stats`. To install the app, see the [README](README.md#install).

1. [Sign in to GitHub](#1-sign-in-to-github)
2. [Add a project](#2-add-a-project)
3. [Find your way around](#3-find-your-way-around)
4. [Read the overview](#4-read-the-overview)
5. [Look at one person](#5-look-at-one-person)
6. [Check pull requests and commits](#6-check-pull-requests-and-commits)
7. [Change how lines are counted](#7-change-how-lines-are-counted)
8. [Get a weekly report](#8-get-a-weekly-report)
9. [Share a copy](#9-share-a-copy)
10. [Keep the data current](#10-keep-the-data-current)
11. [Solve problems](#11-solve-problems)

## 1. Sign in to GitHub

Without a project, the app opens with a welcome screen. Everything you need to set up is below the picture. **Add a project** takes you there.

![The welcome screen at the first start, with the setup below it](docs/images/first-start.png)

Without signing in, you can only read public repositories, and without their pull requests. To sign in, Team Stats uses the [GitHub CLI](https://cli.github.com).

1. If you don't have it yet, or are not signed in to it, run the line for your system in a terminal. Answer its questions with Enter, and confirm in the browser. The app shows this line too when the GitHub CLI is missing.

   | System | Line |
   |---|---|
   | macOS | `brew install gh && gh auth login -w` |
   | Windows | `winget install GitHub.cli; & "$env:ProgramFiles\GitHub CLI\gh.exe" auth login -w` |
   | Ubuntu, Debian | `sudo apt install gh && gh auth login -w` |
   | Fedora | `sudo dnf install gh && gh auth login -w` |
   | openSUSE | `sudo zypper install gh && gh auth login -w` |

2. In Team Stats, choose **Use the GitHub CLI's sign-in**.

### With the browser

Some builds also have a **Sign in with GitHub** button. The packages to download don't have it yet. [The README](README.md#sign-in-with-the-browser) explains how to add it.

1. Choose **Sign in with GitHub**. The app shows a code.
2. Choose **Open GitHub** and enter the code there.

<img src="docs/images/sign-in-code.png" width="460" alt="A code to enter on GitHub, with the buttons Open GitHub and Cancel">

The code in the picture is an example. After you confirm on GitHub, the app shows your username.

## 2. Add a project

Under **Add a project**, enter what you want to follow:

| Enter | You get | Usual history |
|---|---|---|
| `owner/repo` | One repository | Everything |
| `@username` | One developer's work in all repositories you can see | Last 60 days |
| `organization` | All repositories of an organization that you can see | Last 60 days |

A link to a GitHub page works too. To read more or less of the past, choose another **History**. Then choose **Add project**.

![A project being added, with its progress below the button](docs/images/add-project.png)

The app shows how many repositories it has read. The first time can take several minutes for large repositories. You can add as many projects as you like.

**If you used the older HTML dashboard:** choose **Choose a file** under **Import a dashboard** and pick its HTML file. Your projects, rules and weekly reports are taken over.

## 3. Find your way around

![The overview, with the toolbar at the top and the pages on the left](docs/images/overview.png)

At the top of the window:

- **The project list** on the left switches between projects.
- **The period** is one week, the last 7 to 365 days, or all history. The arrows move to the week before or after.
- **The repository list** appears if a project has several repositories. Choose one to see only its activity.
- **Update** gets the newest data for this project.

Your choices apply to all pages.

In the sidebar:

- **Activity** has the pages Overview, Reports, Pull requests and Commits. The numbers show how many of each there are.
- **People** or **Contributors** opens the page of one person. A developer profile lists its busiest repositories instead.
- **Setup** has the rules and your projects.
- **Auto, Light and Dark** at the bottom set the colors. **Auto** follows your computer.

The button in the top left corner hides the sidebar and shows it again. In a narrow window, the sidebar is hidden until you press it.

## 4. Read the overview

**The timeline** has one line per person, or one per repository in a developer profile. Each column is a day, or a longer stretch when the period is long. The text below the timeline says which. The taller the column, the more adjusted lines, and a gap means no commits. Heights follow the square root, so a day with four times the lines is twice as tall. Point at a column to see the exact numbers, and click a week to select it.

**Adjusted lines** are the lines that remain after the [rules](#7-change-how-lines-are-counted) have removed generated files, bulk deletions and similar noise.

**Compared with before** shows whether the team and each repository did more or less than before. A week that is still running is compared with the same days of the week before. People are not compared. If the data doesn't reach back far enough, the app says so. That is why the screenshots here have no comparison: the repository is in its first week.

**People** or **Contributors** lists everyone's figures for the period. Click a row to open that person's details on the right. Close them with the cross or the Escape key. In a narrow window, the person's page opens instead.

![A selected contributor, with the details in a panel on the right](docs/images/contributors.png)

**Who works where** shows which folders each person changed. The stronger the color, the more lines. The scale below the table shows which end is which. The two lists on the right change the folder depth and switch between adjusted and raw lines.

![Adjusted lines per folder](docs/images/folders.png)

In an organization or a profile, you also see each repository. A developer profile adds the contribution calendar of the past 12 months and the languages used.

> Lines and pull requests show activity, not a person's value. Architecture, debugging, mentoring and reviews often leave few lines behind.

## 5. Look at one person

Click a name in the sidebar to see that person's work in this project: their timeline, folders, pull requests and commits.

![The page of one person](docs/images/person.png)

**Work in all repositories** opens their developer profile. If you don't have that profile yet, you can add it as a project.

## 6. Check pull requests and commits

**Pull requests** lists the pull requests of the period. You can filter them by state and author.

**Commits** shows what each commit counts for, and which rules changed its number.

![The list of commits with raw lines, adjusted lines and the rules applied](docs/images/commits.png)

If a rule judges a commit wrongly, change it under **Count it**:

- **By the rules** is the normal setting.
- **In full** counts every line.
- **Not at all** leaves the lines out.

To find commits worth checking, sort by **Most reduced by the rules**. The code next to a commit opens it on GitHub.

## 7. Change how lines are counted

Raw line counts reward deletions, lock files and imports. The rules on **Rules** correct that, and they are the same for everyone.

![The rules on the left, and their effect on the period on the right](docs/images/rules.png)

| Rule | What it does |
|---|---|
| Discount bulk removals | Deleting up to 100 lines in a commit counts in full. Beyond that, 5% counts |
| Ignore generated and third-party files | Leaves out files that match a pattern, such as `Cargo.lock` |
| Count an edited line once | Git reports a changed line as one removed and one added |
| Taper very large commits | Beyond 400 lines, more lines count less and less |
| Cancel out reverts | A revert and the commit it undoes both count as zero |
| Hide bots | Leaves out Dependabot, Renovate and similar accounts |
| Merge names of the same person | For people who commit under several names |

**Effect on this period** shows how many lines each rule removes. In the picture, 23,178 raw lines become 3,886 adjusted lines.

Changes apply at once and are saved for each project. **Restore default rules** brings back the original ones.

Two settings on the right help with people:

- **Show organization members only** hides people from outside, and shows members who had no commits.
- **GitHub usernames** connects a name in the commits to a GitHub account, if the app didn't find it.

## 8. Get a weekly report

Claude Code can write a short summary of a week. This needs [Claude Code](https://claude.com/claude-code) on your computer, signed in to your account. Everything else works without it.

1. Choose a week, open **Reports** and choose **Write the report**.
2. The first time, the app tells you what it sends. Choose **Write the report** again to agree.

![The question before the first report, which lists what is sent to Claude](docs/images/report-question.png)

The report takes a minute or two. It has a summary for the team and one for each person.

![A finished weekly report](docs/images/report.png)

A report is written by AI, so check it before you pass it on. **Commits behind this** shows what each summary is based on. **Copy as Markdown** copies the report for an email or a chat.

## 9. Share a copy

You can save a project as one HTML file. People open it in their browser and don't need Team Stats.

1. Open the project you want to share, then go to **Projects**.
2. Decide whether to tick **Keep people's names and photos**.
3. Choose **Save a copy to share** and pick a place for the file.

<img src="docs/images/share.png" width="460" alt="The settings for a shared copy">

The copy shows the same figures without the private details. This is the copy of the project above:

![A shared copy, in which the repository is called Repository 1 and the person is called Person 1](docs/images/shared-copy.png)

| Left out | Stays in |
|---|---|
| Commit messages and pull request titles | Figures and dates |
| File and folder names | The name of an organization |
| Weekly reports | Public repository names |
| Private repository names | |
| Names and photos, unless you keep them | |

People who know your team may still guess who is who. Look through the copy before you send it.

## 10. Keep the data current

- **Update** at the top updates the project you are viewing. On **Projects**, each project has its own update button, the two arrows.
- **Update every hour** on **Projects** is a switch. When it is on, all projects are updated while the app is open.
- The bottom of each page shows how old the data is. If an update fails, a message at the top says why.

An update keeps your rules and reports. The bin on **Projects** deletes a project from your computer, including its rules and reports. Nothing changes on GitHub.

## 11. Solve problems

| What you see | What to do |
|---|---|
| A repository or organization is not found | Check the spelling. If it is private, check that your GitHub account can open it. The organization may also have to approve the sign-in |
| There are no pull requests | Sign in to GitHub, then update |
| "The GitHub CLI was not found on this computer" | Install it with the line [for your system](#1-sign-in-to-github), then choose the button again |
| A repository could not be read | The app keeps its earlier data and shows the reason. Update again later |
| One person appears twice | Add a line such as `other name = main name` under **Merge names of the same person** |
| "Claude Code was not found on this computer" | Install [Claude Code](https://claude.com/claude-code) and open the app again |
| macOS blocks the app | Allow it under **System Settings > Privacy & Security** |

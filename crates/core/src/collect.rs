//! Builds a project from GitHub, or brings one up to date.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::sync::atomic::{AtomicUsize, Ordering};

use jiff::civil::Date;
use jiff::{Timestamp, ToSpan, tz::TimeZone};
use regex_lite::Regex;
use serde_json::{Value, json};

use crate::github::{self, GitHub, text};
use crate::model::{Commit, Kind, Member, Project, PrsRead, PullRequest, Repo};
use crate::{Error, Result, git, people};

/// What a person asked to follow.
#[derive(Clone, Debug, PartialEq)]
pub enum Target {
    Org(String),
    Repo(String, String),
    User(String),
}

impl Target {
    /// Understands `owner/repo`, `@username`, a name, and links to any of them.
    pub fn parse(input: &str, github: &GitHub) -> Result<Self> {
        let input = input.trim();
        let repo = Regex::new(r"^(?:https?://)?(?:www\.)?(?:github\.com/)?([A-Za-z0-9][A-Za-z0-9-]*)/([\w.-]+?)(?:\.git)?(?:[/?#].*)?$").unwrap();
        let name = Regex::new(r"^(?:https?://)?(?:www\.)?(?:github\.com/)?(@?)([A-Za-z0-9][A-Za-z0-9-]{0,38})/?$").unwrap();
        if let Some(m) = name.captures(input) {
            let login = m[2].to_owned();
            if &m[1] == "@" {
                return Ok(Self::User(login));
            }
            let account = github.get(&format!("users/{login}"))?;
            return Ok(if account["type"] == "Organization" { Self::Org(login) } else { Self::User(login) });
        }
        if let Some(m) = repo.captures(input) {
            return Ok(Self::Repo(m[1].to_owned(), m[2].to_owned()));
        }
        Err(Error("Enter owner/repo, @username or the name of an organization.".into()))
    }

    pub fn of(project: &Project) -> Self {
        match project.kind {
            Kind::Org => Self::Org(project.org.clone()),
            Kind::Repo => Self::Repo(project.org.clone(), project.monorepo.clone()),
            Kind::User => Self::User(project.org.clone()),
        }
    }

    pub fn id(&self) -> String {
        match self {
            Self::Org(name) => name.clone(),
            Self::Repo(owner, name) => format!("{owner}/{name}"),
            Self::User(login) => format!("@{login}"),
        }
    }

    pub fn usual_days(&self) -> u32 {
        if matches!(self, Self::Repo(..)) { 0 } else { 60 }
    }
}

#[derive(Clone, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    pub done: usize,
    pub total: usize,
    pub repo: String,
}

/// Collects `target`. What `previous` holds is kept where GitHub cannot be read, and saves reading it again.
/// The result lacks what people chose and wrote. [`take_over`] adds it from the project as it is by then.
/// `clones` is the folder for local copies of the repositories.
pub fn collect(github: &GitHub, target: &Target, days: u32, previous: Option<&Project>, clones: &Path, progress: &(dyn Fn(Progress) + Sync)) -> Result<Project> {
    let now = Timestamp::now();
    let today = now.to_zoned_datetime(TimeZone::UTC).date();
    let since = if days == 0 { None } else { Some(today.checked_sub(i64::from(days).days()).map_err(|_| Error("That is too far back.".into()))?) };
    let empty = Project::default();
    let previous = previous.unwrap_or(&empty);
    if github.token().is_none() && previous.repos.iter().any(|r| r.is_private) {
        return Err(Error("Sign in to update this project. It has private repositories.".into()));
    }

    let mut project = Project {
        schema_version: 2,
        id: target.id(),
        label: target.id(),
        generated_at: now.round(jiff::Unit::Second).unwrap_or(now).to_string(),
        window_days: days,
        since_date: since.map(|d| d.to_string()).unwrap_or_default(),
        prs_since: github.token().map(|_| String::new()),
        ..Project::default()
    };
    match target {
        Target::Org(org) => describe_org(github, org, previous, &mut project)?,
        Target::Repo(owner, name) => describe_repo(github, owner, name, &mut project)?,
        Target::User(login) => describe_user(github, login, today, since, &mut project)?,
    }

    let gone = lost_repos(github, previous, &project);
    let read = read_all(github, &project, previous, since, clones, progress);
    let mut raw = Vec::new();
    let mut failed: HashSet<&str> = HashSet::new();
    for (repo, result) in project.repos.iter().zip(read) {
        match result {
            Ok((commits, prs)) => {
                raw.extend(commits);
                project.prs.extend(prs);
                if github.token().is_some() {
                    project.prs_read.insert(repo.name.clone(), PrsRead { from: project.since_date.clone(), at: project.generated_at.clone() });
                } else if let Some(read) = previous.prs_read.get(&repo.name) {
                    project.prs_read.insert(repo.name.clone(), read.clone());
                }
            }
            Err(e) => {
                failed.insert(&repo.name);
                project.failed.insert(repo.name.clone(), e.0);
            }
        }
    }
    if !project.repos.is_empty() && failed.len() == project.repos.len() {
        return Err(Error(project.failed.values().next().cloned().unwrap_or_default()));
    }
    let gone: Vec<Repo> = gone;
    for repo in &gone {
        failed.insert(&repo.name);
        project.failed.insert(repo.name.clone(), "GitHub no longer shows this repository to you.".into());
    }

    let names = people::resolve(&mut raw, &project.members);
    if project.kind == Kind::User {
        let login = project.org.to_lowercase();
        raw.retain(|c| c.l.to_lowercase() == login);
        project.prs.retain(|p| p.a.to_lowercase() == login || p.reviews.iter().any(|r| r.a.to_lowercase() == login));
        project.rules.insert("logins".into(), json!(format!("{} = {}", project.members[0].name, project.org)));
    } else {
        project.rules.insert("names".into(), json!(lines(names.aliases)));
        project.rules.insert("logins".into(), json!(lines(names.logins)));
    }

    // A repository that could not be read keeps what the last update found.
    raw.extend(previous.commits.iter().filter(|c| failed.contains(c.r.as_str()) && c.d >= project.since_date).cloned());
    project.prs.extend(previous.prs.iter().filter(|p| failed.contains(p.r.as_str()) && p.last_day() >= project.since_date.as_str()).cloned());
    for repo in &failed {
        if let Some(read) = previous.prs_read.get(*repo) {
            project.prs_read.insert((*repo).to_owned(), read.clone());
        }
    }
    let any_failed = !failed.is_empty();
    drop(failed);
    project.repos.extend(gone);
    if any_failed {
        // Their pull requests are only as complete as they were before.
        project.prs_since.clone_from(&previous.prs_since);
    }
    raw.sort_by(|a, b| b.d.cmp(&a.d));
    project.commits = raw;

    if project.kind == Kind::User {
        let used: HashSet<&str> = project.commits.iter().map(|c| c.r.as_str()).chain(project.prs.iter().map(|p| p.r.as_str())).collect();
        let (repos, failed) = (std::mem::take(&mut project.repos), &project.failed);
        project.repos = repos.into_iter().filter(|r| used.contains(r.name.as_str()) || failed.contains_key(&r.name)).collect();
    }
    project.rules.insert("orgOnly".into(), json!(project.kind != Kind::Repo));
    project.rules.insert("period".into(), json!(match project.kind {
        Kind::Org => "week:latest".to_owned(),
        Kind::Repo => "days:0".to_owned(),
        Kind::User => format!("days:{days}"),
    }));
    Ok(project)
}

/// Adds what people chose and wrote in `current`: rules, choices for single commits, and reports.
pub fn take_over(project: &mut Project, current: &Project) {
    project.reports.clone_from(&current.reports);
    project.overrides = carry_over(&current.overrides, &project.commits);
    for (rule, value) in &current.rules {
        let value = match rule.as_str() {
            "names" | "logins" => merge_pairs(project.rules.get(rule), value),
            // A saved week is the one that was open. After an update the newest one is of interest.
            "period" if value.as_str().is_none_or(|v| v.is_empty() || v.starts_with("week:")) => json!("week:latest"),
            _ => value.clone(),
        };
        project.rules.insert(rule.clone(), value);
    }
}

/// Private repositories that GitHub listed before and now denies, perhaps because of a new sign-in.
fn lost_repos(github: &GitHub, previous: &Project, project: &Project) -> Vec<Repo> {
    let listed: HashSet<&str> = project.repos.iter().map(|r| r.full_name.as_str()).collect();
    let missing = previous.repos.iter().filter(|r| r.is_private && !listed.contains(r.full_name.as_str()));
    missing.filter(|r| github.get(&format!("repos/{}", r.full_name)).is_err()).cloned().collect()
}

fn describe_org(github: &GitHub, org: &str, previous: &Project, project: &mut Project) -> Result<()> {
    project.org = org.to_owned();
    project.label = format!("{org} (Org)");
    let wanted = if previous.monorepo.is_empty() { org } else { &previous.monorepo };
    let mut repos: Vec<Repo> = github.list(&format!("orgs/{org}/repos"))?.iter().map(github::repo_from_rest).filter(|r| !r.is_archived && !r.pushed_at.is_empty()).collect();
    for r in &mut repos {
        r.is_monorepo = r.name.eq_ignore_ascii_case(wanted);
    }
    repos.sort_by(|a, b| (b.is_monorepo, &b.pushed_at).cmp(&(a.is_monorepo, &a.pushed_at)));
    project.monorepo = repos.iter().find(|r| r.is_monorepo).map(|r| r.name.clone()).unwrap_or_default();
    project.repos = repos;
    project.members = github.members(github.list(&format!("orgs/{org}/members"))?.iter().map(|m| text(m, "login")));
    Ok(())
}

fn describe_repo(github: &GitHub, owner: &str, name: &str, project: &mut Project) -> Result<()> {
    let mut repo = github::repo_from_rest(&github.get(&format!("repos/{owner}/{name}"))?);
    repo.is_monorepo = true;
    project.kind = Kind::Repo;
    // GitHub knows how the names are really written, also after a move.
    let (owner, name) = repo.full_name.split_once('/').unwrap_or((owner, name));
    (project.org, project.monorepo) = (owner.to_owned(), name.to_owned());
    project.id = format!("{owner}/{name}");
    project.label.clone_from(&project.id);
    let people = github.get(&format!("repos/{owner}/{name}/contributors?per_page=60"))?;
    let people = people.as_array().into_iter().flatten().filter(|c| c["type"] == "User").map(|c| text(c, "login"));
    project.members = github.members(people);
    project.repos = vec![repo];
    Ok(())
}

fn describe_user(github: &GitHub, login: &str, today: Date, since: Option<Date>, project: &mut Project) -> Result<()> {
    if github.token().is_none() {
        return Err(Error("Sign in to add a developer profile.".into()));
    }
    let year = format!("{}T00:00:00Z", today.checked_sub(364.days()).unwrap_or(today));
    // GitHub answers for one year at most.
    let window = since.map(|d| format!("{d}T00:00:00Z")).filter(|d| *d > year).unwrap_or_else(|| year.clone());
    let data = github.graphql(github::PROFILE, &json!({ "login": login, "calFrom": year, "calTo": format!("{today}T23:59:59Z"), "winFrom": window }))?;
    let user = &data["user"];
    if user.is_null() {
        return Err(Error(format!("GitHub has no user named {login}.")));
    }
    let login = text(user, "login");
    let name = Some(text(user, "name")).filter(|n| !n.is_empty()).unwrap_or_else(|| login.clone());
    project.kind = Kind::User;
    project.id = format!("@{login}");
    project.label = if name.eq_ignore_ascii_case(&login) { format!("@{login} (Profile)") } else { format!("@{login} — {name}") };
    (project.org, project.monorepo) = (login.clone(), login.clone());
    project.members = vec![Member { login: login.clone(), name: name.clone(), avatar_url: text(user, "avatarUrl"), html_url: text(user, "url"), email: String::new() }];
    project.profile = Some(json!({
        "login": login, "name": name, "bio": text(user, "bio"), "company": text(user, "company"), "location": text(user, "location"),
        "avatarUrl": user["avatarUrl"], "htmlUrl": user["url"], "followers": user["followers"]["totalCount"], "ownedRepos": user["ownedRepos"]["totalCount"],
    }));
    let calendar = &user["year"]["contributionCalendar"];
    let days = calendar["weeks"].as_array().into_iter().flatten().flat_map(|w| w["contributionDays"].as_array().into_iter().flatten());
    project.calendar = Some(days.map(|d| json!({ "d": d["date"], "n": d["contributionCount"] })).collect());
    project.gh_totals = Some(json!({ "calendarTotal": calendar["totalContributions"], "restrictedContributions": user["window"]["restrictedContributionsCount"] }));

    let mut repos: BTreeMap<String, Repo> = BTreeMap::new();
    let mut add = |repo: Repo| {
        let old = since.is_some_and(|d| !repo.pushed_at.is_empty() && repo.pushed_at.as_str() < d.to_string().as_str());
        if !repo.is_archived && !repo.default_branch.is_empty() && !old {
            repos.entry(repo.full_name.clone()).or_insert(repo);
        }
    };
    for list in ["commits", "pulls", "reviews"] {
        user["window"][list].as_array().into_iter().flatten().for_each(|e| add(github::repo_from_graphql(&e["repository"])));
    }
    for list in ["accessible", "contributed"] {
        user[list]["nodes"].as_array().into_iter().flatten().for_each(|r| add(github::repo_from_graphql(r)));
    }
    for org in github.get(&format!("users/{login}/orgs")).unwrap_or(Value::Null).as_array().into_iter().flatten() {
        let found = github.get(&format!("orgs/{}/repos?sort=pushed&per_page=30", text(org, "login"))).unwrap_or(Value::Null);
        for r in found.as_array().into_iter().flatten() {
            let mut repo = github::repo_from_rest(r);
            repo.name.clone_from(&repo.full_name);
            add(repo);
        }
    }
    let mut repos: Vec<Repo> = repos.into_values().collect();
    repos.sort_by(|a, b| b.pushed_at.cmp(&a.pushed_at));
    repos.truncate(25);
    project.repos = repos;
    Ok(())
}

type Read = (Vec<Commit>, Vec<PullRequest>);

/// Reads several repositories at a time, and answers in their order.
fn read_all(github: &GitHub, project: &Project, previous: &Project, since: Option<Date>, clones: &Path, progress: &(dyn Fn(Progress) + Sync)) -> Vec<Result<Read>> {
    let total = project.repos.len();
    let (next, done) = (AtomicUsize::new(0), AtomicUsize::new(0));
    let results: Mutex<Vec<Option<Result<Read>>>> = Mutex::new((0..total).map(|_| None).collect());
    progress(Progress { done: 0, total, repo: String::new() });
    std::thread::scope(|scope| {
        for _ in 0..total.min(4) {
            scope.spawn(|| {
                while let Some((i, repo)) = Some(next.fetch_add(1, Ordering::Relaxed)).and_then(|i| Some((i, project.repos.get(i)?))) {
                    let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| read(github, repo, previous, since, clones)))
                        .unwrap_or_else(|_| Err(Error("It could not be read because of an error in Team Stats.".into())));
                    results.lock().unwrap()[i] = Some(result);
                    progress(Progress { done: done.fetch_add(1, Ordering::Relaxed) + 1, total, repo: repo.name.clone() });
                }
            });
        }
    });
    results.into_inner().unwrap().into_iter().map(|r| r.unwrap_or_else(|| Err(Error("It was not read.".into())))).collect()
}

fn read(github: &GitHub, repo: &Repo, previous: &Project, since: Option<Date>, clones: &Path) -> Result<Read> {
    let (owner, name) = repo.full_name.split_once('/').ok_or_else(|| Error("This repository has no owner.".into()))?;
    let start = since.and_then(|d| d.to_zoned_datetime(TimeZone::UTC).ok()).map(|z| z.timestamp().as_second());
    let url = format!("{}/{owner}/{name}.git", github.web);
    let commits = git::update_and_read(&clone_path(clones, &repo.full_name), &url, &repo.name, &repo.default_branch, github.token(), start)?;
    if github.token().is_none() {
        // Without a sign-in GitHub offers no way to read many pull requests.
        return Ok((commits, previous.prs.iter().filter(|p| p.r == repo.name).cloned().collect()));
    }

    let since = since.map(|d| d.to_string()).unwrap_or_default();
    // Ask only for what changed, if everything before that is here already.
    let known = previous.prs_read.get(&repo.name).filter(|read| read.from <= since && read.at.len() >= 10);
    let Some(known) = known else {
        return Ok((commits, github.pull_requests(owner, name, &repo.name, &since)?));
    };
    let mut prs = github.pull_requests(owner, name, &repo.name, &known.at[..10])?;
    let fresh: HashSet<u64> = prs.iter().map(|p| p.n).collect();
    prs.extend(previous.prs.iter().filter(|p| p.r == repo.name && !fresh.contains(&p.n) && p.last_day() >= since.as_str()).cloned());
    Ok((commits, prs))
}

/// Where the local copy of a repository is. The name can hold nothing but letters, digits, `.`, `_` and `-`.
pub fn clone_path(clones: &Path, full_name: &str) -> PathBuf {
    let name: String = full_name.to_lowercase().chars().map(|c| if c.is_ascii_alphanumeric() || "._-".contains(c) { c } else { '+' }).collect();
    clones.join(format!("{name}.git"))
}

fn lines(pairs: BTreeMap<String, String>) -> String {
    pairs.into_iter().map(|(k, v)| format!("{k} = {v}")).collect::<Vec<_>>().join("\n")
}

/// Joins two lists of `name = value` lines. Those in `kept` win, since a person may have changed them.
fn merge_pairs(found: Option<&Value>, kept: &Value) -> Value {
    let mut all = BTreeMap::new();
    for line in found.into_iter().chain([kept]).filter_map(Value::as_str).flat_map(str::lines) {
        if let Some((name, _)) = line.rsplit_once('=').filter(|(k, v)| !k.trim().is_empty() && !v.trim().is_empty()) {
            all.insert(name.trim().to_lowercase(), line.trim());
        }
    }
    json!(all.into_values().collect::<Vec<_>>().join("\n"))
}

/// Keeps a person's choices for single commits. Older files write hashes at another length.
fn carry_over(overrides: &BTreeMap<String, String>, commits: &[Commit]) -> BTreeMap<String, String> {
    if overrides.is_empty() {
        return BTreeMap::new();
    }
    let short = |h: &str| h.rsplit_once(':').map(|(r, h)| (r.to_owned(), h.chars().take(7).collect::<String>()));
    let by_short: HashMap<_, _> = commits.iter().filter_map(|c| Some((short(&c.h)?, &c.h))).collect();
    overrides.iter().filter_map(|(h, choice)| Some(((*by_short.get(&short(h)?)?).clone(), choice.clone()))).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn understands_what_people_enter() {
        let github = GitHub::at("http://127.0.0.1:9", "", None);
        let repo = |o: &str, n: &str| Ok(Target::Repo(o.into(), n.into()));
        assert_eq!(Target::parse(" ada/engine ", &github), repo("ada", "engine"));
        assert_eq!(Target::parse("https://github.com/ada/engine.js.git", &github), repo("ada", "engine.js"));
        assert_eq!(Target::parse("https://github.com/ada/engine/pulls?q=1", &github), repo("ada", "engine"));
        assert_eq!(Target::parse("@ada", &github), Ok(Target::User("ada".into())));
        for bad in ["", "a b", "../x", "ada/engine;rm", "--upload-pack=x"] {
            assert!(Target::parse(bad, &github).is_err(), "{bad}");
        }
    }

    #[test]
    fn a_clone_stays_in_its_folder() {
        assert_eq!(clone_path(Path::new("/c"), "Ada/../x"), Path::new("/c/ada+..+x.git"));
    }

    #[test]
    fn keeps_edited_names_and_choices() {
        let merged = merge_pairs(Some(&json!("ada = Ada L\nBob = Robert")), &json!("Ada = Countess\nbroken"));
        assert_eq!(merged, "Ada = Countess\nBob = Robert");
        let commits = [Commit { h: "x:0123456789".into(), ..Commit::default() }];
        let choices = BTreeMap::from([("x:012345678".into(), "out".into()), ("x:fffffff".into(), "full".into())]);
        assert_eq!(carry_over(&choices, &commits), BTreeMap::from([("x:0123456789".into(), "out".into())]));
    }
}

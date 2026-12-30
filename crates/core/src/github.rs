//! Talks to GitHub. Failed requests are repeated, and error messages never contain the token.

use std::time::Duration;

use serde_json::{Value, json};

use crate::model::{Member, PullRequest, Repo, Review};
use crate::{Error, Result, people};

const TRIES: u32 = 4;

pub struct GitHub {
    agent: ureq::Agent,
    api: String,
    /// Where the repositories are.
    pub web: String,
    token: Option<String>,
}

enum Failure {
    /// Worth another try.
    Passing(Error),
    Lasting(Error),
}

pub fn text(v: &Value, key: &str) -> String {
    v[key].as_str().unwrap_or_default().trim().to_owned()
}

fn day(v: &Value, key: &str) -> String {
    v[key].as_str().and_then(|s| s.get(..10)).unwrap_or_default().to_owned()
}

impl GitHub {
    pub fn new(token: Option<String>) -> Self {
        Self::at("https://api.github.com", "https://github.com", token)
    }

    pub fn at(api: &str, web: &str, token: Option<String>) -> Self {
        let agent = ureq::Agent::config_builder()
            .http_status_as_error(false)
            .timeout_global(Some(Duration::from_secs(60)))
            .user_agent("team-stats")
            .build()
            .into();
        Self { agent, api: api.to_owned(), web: web.to_owned(), token }
    }

    pub fn token(&self) -> Option<&str> {
        self.token.as_deref()
    }

    fn send(&self, path: &str, body: Option<&Value>) -> std::result::Result<Value, Failure> {
        let url = format!("{}/{path}", self.api);
        let auth = self.token.as_ref().map(|t| format!("Bearer {t}"));
        let sent = match body {
            Some(body) => {
                let mut r = self.agent.post(&url).header("Accept", "application/vnd.github+json");
                if let Some(auth) = &auth {
                    r = r.header("Authorization", auth);
                }
                r.send_json(body)
            }
            None => {
                let mut r = self.agent.get(&url).header("Accept", "application/vnd.github+json");
                if let Some(auth) = &auth {
                    r = r.header("Authorization", auth);
                }
                r.call()
            }
        };
        let mut answer = sent.map_err(|_| Failure::Passing(Error("GitHub could not be reached. Check the internet connection.".into())))?;
        let status = answer.status().as_u16();
        let header = |name: &str| answer.headers().get(name).and_then(|v| v.to_str().ok()).map(str::to_owned);
        let used_up = header("x-ratelimit-remaining").as_deref() == Some("0");
        let wait = header("retry-after").is_some();
        let value: Value = answer.body_mut().with_config().limit(64 << 20).read_json().unwrap_or(Value::Null);
        match status {
            200..=299 => Ok(value),
            401 => Err(Failure::Lasting(Error("GitHub no longer accepts the sign-in. Sign in again.".into()))),
            403 | 429 if used_up => Err(Failure::Lasting(Error("GitHub's hourly limit is used up. Try again later.".into()))),
            403 | 429 if wait => Err(Failure::Passing(Error("GitHub asked for a pause. Try again in a few minutes.".into()))),
            404 => Err(Failure::Lasting(Error("GitHub did not find it, or you may not see it.".into()))),
            500..=599 => Err(Failure::Passing(Error(format!("GitHub had a problem (error {status}).")))),
            _ => Err(Failure::Lasting(Error(format!("GitHub refused the request (error {status}): {}", text(&value, "message"))))),
        }
    }

    fn pause(&self, attempt: u32) {
        if self.api.starts_with("https:") {
            std::thread::sleep(Duration::from_millis(1_000 << attempt));
        }
    }

    pub fn get(&self, path: &str) -> Result<Value> {
        let mut attempt = 0;
        loop {
            match self.send(path, None) {
                Ok(v) => return Ok(v),
                Err(Failure::Passing(_)) if attempt + 1 < TRIES => self.pause(attempt),
                Err(Failure::Passing(e) | Failure::Lasting(e)) => return Err(e),
            }
            attempt += 1;
        }
    }

    /// All pages of a list.
    pub fn list(&self, path: &str) -> Result<Vec<Value>> {
        let mut out = Vec::new();
        for page in 1.. {
            let sign = if path.contains('?') { '&' } else { '?' };
            let Value::Array(items) = self.get(&format!("{path}{sign}per_page=100&page={page}"))? else { break };
            let last = items.len() < 100;
            out.extend(items);
            if last {
                break;
            }
        }
        Ok(out)
    }

    fn query(&self, query: &str, variables: &Value) -> std::result::Result<Value, Failure> {
        let mut answer = self.send("graphql", Some(&json!({ "query": query, "variables": variables })))?;
        if let Some(error) = answer["errors"].get(0) {
            let message = text(error, "message");
            let passing = message.contains("went wrong") || message.contains("timeout") || message.contains("timed out");
            let e = Error(format!("GitHub: {message}"));
            // Part of a profile may be hidden from this account. The rest still counts.
            if answer["data"].is_null() || passing {
                return Err(if passing { Failure::Passing(e) } else { Failure::Lasting(e) });
            }
        }
        Ok(answer["data"].take())
    }

    pub fn graphql(&self, query: &str, variables: &Value) -> Result<Value> {
        let mut attempt = 0;
        loop {
            match self.query(query, variables) {
                Ok(v) => return Ok(v),
                Err(Failure::Passing(_)) if attempt + 1 < TRIES => self.pause(attempt),
                Err(Failure::Passing(e) | Failure::Lasting(e)) => return Err(e),
            }
            attempt += 1;
        }
    }

    /// Pull requests that changed on `since` or later. An empty `since` means all of them.
    pub fn pull_requests(&self, owner: &str, repo: &str, tag: &str, since: &str) -> Result<Vec<PullRequest>> {
        let mut out = Vec::new();
        let (mut cursor, mut size, mut attempt) = (Value::Null, 100, 0);
        loop {
            let variables = json!({ "owner": owner, "repo": repo, "cursor": cursor, "size": size });
            let data = match self.query(PULL_REQUESTS, &variables) {
                Ok(data) => data,
                // GitHub gives up on large answers from busy repositories. Smaller ones get through.
                Err(Failure::Passing(_)) if attempt < 6 => {
                    self.pause(attempt.min(3));
                    attempt += 1;
                    size = (size / 2).max(10);
                    continue;
                }
                Err(Failure::Passing(e) | Failure::Lasting(e)) => return Err(e),
            };
            attempt = 0;
            let found = &data["repository"]["pullRequests"];
            for node in found["nodes"].as_array().into_iter().flatten() {
                if !since.is_empty() && day(node, "updatedAt").as_str() < since {
                    return Ok(out);
                }
                out.push(pull_request(node, tag));
            }
            if found["pageInfo"]["hasNextPage"] != true {
                return Ok(out);
            }
            cursor = found["pageInfo"]["endCursor"].clone();
        }
    }

    /// People with their public names. An account that cannot be read keeps its login as name.
    pub fn members(&self, logins: impl IntoIterator<Item = String>) -> Vec<Member> {
        let mut logins: Vec<String> = logins.into_iter().filter(|l| !people::is_bot(l)).collect();
        logins.sort_by_key(|l| l.to_lowercase());
        logins.dedup();
        logins
            .into_iter()
            .map(|login| {
                let p = self.get(&format!("users/{login}")).unwrap_or(Value::Null);
                let or = |s: String, other: String| if s.is_empty() { other } else { s };
                Member {
                    name: or(text(&p, "name"), login.clone()),
                    avatar_url: or(text(&p, "avatar_url"), format!("https://github.com/{login}.png")),
                    html_url: or(text(&p, "html_url"), format!("https://github.com/{login}")),
                    email: text(&p, "email").to_lowercase(),
                    login,
                }
            })
            .collect()
    }
}

fn pull_request(v: &Value, tag: &str) -> PullRequest {
    let count = |key: &str| v[key].as_u64().unwrap_or(0);
    let author = text(&v["author"], "login");
    PullRequest {
        r: tag.to_owned(),
        n: count("number"),
        t: text(v, "title"),
        a: if author.is_empty() { "ghost".into() } else { author },
        state: text(v, "state"),
        draft: v["isDraft"] == true,
        created: day(v, "createdAt"),
        merged: day(v, "mergedAt"),
        closed: day(v, "closedAt"),
        add: count("additions"),
        del: count("deletions"),
        files: count("changedFiles"),
        reviews: v["reviews"]["nodes"]
            .as_array()
            .into_iter()
            .flatten()
            .map(|r| Review { a: text(&r["author"], "login"), state: text(r, "state"), d: day(r, "submittedAt") })
            .filter(|r| !r.a.is_empty() && !r.d.is_empty())
            .collect(),
    }
}

/// A repository as the REST interface describes it.
pub fn repo_from_rest(v: &Value) -> Repo {
    Repo {
        name: text(v, "name"),
        full_name: text(v, "full_name"),
        description: text(v, "description"),
        is_private: v["private"] == true,
        is_archived: v["archived"] == true,
        is_monorepo: false,
        default_branch: text(v, "default_branch"),
        pushed_at: text(v, "pushed_at"),
        html_url: text(v, "html_url"),
        language: text(v, "language"),
        language_color: String::new(),
    }
}

/// A repository as the GraphQL interface describes it.
pub fn repo_from_graphql(v: &Value) -> Repo {
    Repo {
        name: text(v, "nameWithOwner"),
        full_name: text(v, "nameWithOwner"),
        description: text(v, "description"),
        is_private: v["isPrivate"] == true,
        is_archived: v["isArchived"] == true,
        is_monorepo: false,
        default_branch: text(&v["defaultBranchRef"], "name"),
        pushed_at: text(v, "pushedAt"),
        html_url: text(v, "url"),
        language: text(&v["primaryLanguage"], "name"),
        language_color: text(&v["primaryLanguage"], "color"),
    }
}

const PULL_REQUESTS: &str = "
query($owner: String!, $repo: String!, $cursor: String, $size: Int!) {
  repository(owner: $owner, name: $repo) {
    pullRequests(first: $size, after: $cursor, orderBy: {field: UPDATED_AT, direction: DESC}) {
      pageInfo { hasNextPage endCursor }
      nodes {
        number title state isDraft createdAt updatedAt mergedAt closedAt additions deletions changedFiles
        author { login }
        reviews(first: 40) { nodes { state submittedAt author { login } } }
      }
    }
  }
}";

pub const PROFILE: &str = "
query($login: String!, $calFrom: DateTime!, $calTo: DateTime!, $winFrom: DateTime!) {
  user(login: $login) {
    login name bio company location avatarUrl url
    followers { totalCount }
    ownedRepos: repositories(ownerAffiliations: OWNER) { totalCount }
    year: contributionsCollection(from: $calFrom, to: $calTo) {
      contributionCalendar { totalContributions weeks { contributionDays { date contributionCount } } }
    }
    window: contributionsCollection(from: $winFrom, to: $calTo) {
      restrictedContributionsCount
      commits: commitContributionsByRepository(maxRepositories: 50) { repository { ...repo } }
      pulls: pullRequestContributionsByRepository(maxRepositories: 50) { repository { ...repo } }
      reviews: pullRequestReviewContributionsByRepository(maxRepositories: 50) { repository { ...repo } }
    }
    accessible: repositories(first: 40, affiliations: [OWNER, COLLABORATOR, ORGANIZATION_MEMBER], orderBy: {field: PUSHED_AT, direction: DESC}) { nodes { ...repo } }
    contributed: repositoriesContributedTo(first: 30, includeUserRepositories: true, orderBy: {field: PUSHED_AT, direction: DESC}) { nodes { ...repo } }
  }
}
fragment repo on Repository {
  nameWithOwner description isPrivate isArchived pushedAt url
  primaryLanguage { name color }
  defaultBranchRef { name }
}";

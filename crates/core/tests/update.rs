//! Updates a project from a GitHub made up here, with real repositories on disk.

use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpListener;
use std::path::Path;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};

use serde_json::{Value, json};
use team_stats_core::collect::{Progress, Target, collect};
use team_stats_core::github::GitHub;
use team_stats_core::model::Project;

type Answer = Box<dyn Fn(&str, &Value) -> (u16, Value) + Send>;

/// Answers each request with what `answer` returns for its path and body.
fn serve(answer: Answer) -> String {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = format!("http://{}", listener.local_addr().unwrap());
    let answer = Arc::new(Mutex::new(answer));
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            let (mut stream, answer) = (stream.unwrap(), answer.clone());
            std::thread::spawn(move || {
                let mut reader = BufReader::new(stream.try_clone().unwrap());
                let (mut first, mut length) = (String::new(), 0);
                reader.read_line(&mut first).unwrap();
                loop {
                    let mut line = String::new();
                    reader.read_line(&mut line).unwrap();
                    if let Some(n) = line.to_lowercase().strip_prefix("content-length:") {
                        length = n.trim().parse().unwrap();
                    }
                    if line.trim().is_empty() {
                        break;
                    }
                }
                let mut body = vec![0; length];
                reader.read_exact(&mut body).unwrap();
                let path = first.split(' ').nth(1).unwrap_or_default();
                let (status, value) = answer.lock().unwrap()(path, &serde_json::from_slice(&body).unwrap_or(Value::Null));
                let text = value.to_string();
                let _ = write!(stream, "HTTP/1.1 {status} x\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{text}", text.len());
            });
        }
    });
    address
}

fn add_commit(repo: &Path, file: &str, text: &str) {
    let repo = git2::Repository::open(repo).or_else(|_| git2::Repository::init_bare(repo)).unwrap();
    let parent = repo.find_reference("refs/heads/main").ok().map(|r| r.peel_to_commit().unwrap());
    let mut tree = repo.treebuilder(parent.as_ref().map(|c| c.tree().unwrap()).as_ref()).unwrap();
    tree.insert(file, repo.blob(text.as_bytes()).unwrap(), 0o100_644).unwrap();
    let tree = repo.find_tree(tree.write().unwrap()).unwrap();
    let who = git2::Signature::now("Ada", "1+ada1@users.noreply.github.com").unwrap();
    let parents: Vec<_> = parent.iter().collect();
    repo.commit(Some("refs/heads/main"), &who, &who, &format!("Add {file}"), &tree, &parents).unwrap();
}

fn acme(path: &str, _: &Value) -> (u16, Value) {
    let repo = |name: &str| json!({ "name": name, "full_name": format!("acme/{name}"), "default_branch": "main", "pushed_at": "2026-01-01T00:00:00Z", "private": name == "two" });
    match path.split('?').next().unwrap() {
        "/orgs/acme/repos" => (200, json!([repo("one"), repo("two")])),
        "/orgs/acme/members" => (200, json!([{ "login": "ada1" }, { "login": "dependabot[bot]" }])),
        "/users/ada1" => (200, json!({ "name": "Ada Lovelace" })),
        "/graphql" => (200, json!({ "data": { "repository": { "pullRequests": { "nodes": [
            { "number": 1, "title": "Now", "updatedAt": "2999-01-01T00:00:00Z", "createdAt": "2999-01-01T00:00:00Z", "author": { "login": "ada1" } },
            { "number": 2, "title": "Long ago", "updatedAt": "2001-01-01T00:00:00Z" },
        ] } } } })),
        _ => (404, json!({})),
    }
}

fn update(github: &GitHub, previous: Option<&Project>, clones: &Path) -> team_stats_core::Result<Project> {
    collect(github, &Target::Org("acme".into()), 60, previous, clones, &|_| {})
}

#[test]
fn a_repository_that_fails_keeps_what_was_there() {
    let dir = tempfile::tempdir().unwrap();
    let (web, clones) = (dir.path().join("web"), dir.path().join("clones"));
    add_commit(&web.join("acme/one.git"), "a", "1\n");
    add_commit(&web.join("acme/two.git"), "b", "1\n2\n");
    let github = GitHub::at(&serve(Box::new(acme)), web.to_str().unwrap(), Some("secret".into()));

    let seen = Mutex::new(Vec::new());
    let first = collect(&github, &Target::Org("acme".into()), 60, None, &clones, &|p: Progress| seen.lock().unwrap().push((p.done, p.total))).unwrap();
    assert_eq!(first.commits.len(), 2);
    assert!(first.commits.iter().all(|c| c.a == "Ada Lovelace" && c.l == "ada1"));
    assert_eq!(first.members.len(), 1);
    assert_eq!(first.prs.len(), 2);
    assert_eq!((first.failed.len(), first.prs_since.as_deref()), (0, Some("")));
    assert!(seen.into_inner().unwrap().contains(&(2, 2)));

    // One repository gets a commit, the other one cannot be read.
    add_commit(&web.join("acme/one.git"), "c", "1\n");
    std::fs::rename(web.join("acme/two.git"), web.join("gone")).unwrap();
    let second = update(&github, Some(&first), &clones).unwrap();
    assert_eq!(second.failed.keys().collect::<Vec<_>>(), ["two"]);
    let count = |name: &str| second.commits.iter().filter(|c| c.r == name).count();
    assert_eq!((count("one"), count("two")), (2, 1));
    assert_eq!(second.prs.len(), 2);
    let all = serde_json::to_string(&second).unwrap();
    assert!(!all.contains("secret") && !all.contains("noreply"));

    // Nothing can be read: an error, and the caller keeps what it has.
    std::fs::remove_dir_all(web.join("acme")).unwrap();
    assert!(update(&github, Some(&second), &clones).is_err());
}

#[test]
fn a_damaged_clone_is_fetched_again() {
    let dir = tempfile::tempdir().unwrap();
    let (web, clones) = (dir.path().join("web"), dir.path().join("clones"));
    add_commit(&web.join("acme/one.git"), "a", "1\n");
    add_commit(&web.join("acme/two.git"), "b", "1\n");
    let github = GitHub::at(&serve(Box::new(acme)), web.to_str().unwrap(), Some("secret".into()));
    update(&github, None, &clones).unwrap();
    std::fs::remove_dir_all(clones.join("acme+one.git/objects")).unwrap();
    let again = update(&github, None, &clones).unwrap();
    assert_eq!((again.commits.len(), again.failed.len()), (2, 0));
}

#[test]
fn large_answers_that_fail_are_asked_for_in_parts() {
    let calls = Arc::new(AtomicU32::new(0));
    let counted = calls.clone();
    let server = serve(Box::new(move |_, body| {
        counted.fetch_add(1, Ordering::Relaxed);
        if body["variables"]["size"].as_u64().unwrap() > 30 { (502, json!({})) } else { acme("/graphql", body) }
    }));
    let github = GitHub::at(&server, "", Some("secret".into()));
    assert_eq!(github.pull_requests("acme", "one", "one", "2020-01-01").unwrap().len(), 1);
    assert_eq!(calls.load(Ordering::Relaxed), 3);
}

#[test]
fn an_expired_sign_in_says_so() {
    let github = GitHub::at(&serve(Box::new(|_, _| (401, json!({ "message": "Bad credentials" })))), "", Some("secret".into()));
    let error = github.get("user").unwrap_err().to_string();
    assert!(error.contains("Sign in again") && !error.contains("secret"));
}

#[test]
fn signing_out_or_losing_access_drops_nothing() {
    let dir = tempfile::tempdir().unwrap();
    let (web, clones) = (dir.path().join("web"), dir.path().join("clones"));
    add_commit(&web.join("acme/one.git"), "a", "1\n");
    add_commit(&web.join("acme/two.git"), "b", "1\n");
    let web = web.to_str().unwrap();
    let mut first = update(&GitHub::at(&serve(Box::new(acme)), web, Some("secret".into())), None, &clones).unwrap();

    // GitHub lists only what this account may see.
    let less = serve(Box::new(|path, body| {
        let (status, mut answer) = acme(path, body);
        if path.starts_with("/orgs/acme/repos") {
            answer.as_array_mut().unwrap().pop();
        }
        (status, answer)
    }));
    let second = update(&GitHub::at(&less, web, Some("other".into())), Some(&first), &clones).unwrap();
    assert_eq!((second.commits.len(), second.repos.len(), second.prs.len()), (2, 2, 2));
    assert!(second.failed.contains_key("two"));

    let signed_out = GitHub::at(&less, web, None);
    assert!(update(&signed_out, Some(&first), &clones).unwrap_err().to_string().contains("Sign in"));
    first.repos.retain(|r| !r.is_private);
    let third = update(&signed_out, Some(&first), &clones).unwrap();
    assert_eq!((third.prs.len(), third.prs_since), (1, None));
}

#[test]
fn signs_in_with_a_code() {
    use team_stats_core::signin::SignIn;
    let asked = AtomicU32::new(0);
    let server = serve(Box::new(move |path, _| match path {
        "/login/device/code" => (200, json!({ "device_code": "d", "user_code": "AB-12", "interval": 0, "expires_in": 60 })),
        _ if asked.fetch_add(1, Ordering::Relaxed) == 0 => (200, json!({ "error": "authorization_pending" })),
        _ => (200, json!({ "access_token": "token" })),
    }));
    let sign_in = SignIn::start(&server, "client").unwrap();
    assert_eq!(sign_in.code, "AB-12");
    assert_eq!(sign_in.wait(&false.into()).unwrap().as_deref(), Some("token"));
    assert_eq!(SignIn::start(&server, "client").unwrap().wait(&true.into()).unwrap(), None);
    assert!(SignIn::start("http://127.0.0.1:9", "client").is_err());
}

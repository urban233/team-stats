//! Reads commits the way `git log --no-merges -M -w --numstat` does.

use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::sync::atomic::{AtomicUsize, Ordering};

use git2::{Cred, Delta, DiffFile, DiffOptions, ErrorClass, FetchOptions, Mailmap, Oid, Patch, RemoteCallbacks, Repository, Sort};

use jiff::{Timestamp, tz::TimeZone};

use crate::model::{Commit, FileChange};
use crate::renames::{self, File};

/// The day at a place `offset` minutes ahead of UTC.
fn day(seconds: i64, offset: i32) -> String {
    let time = Timestamp::from_second(seconds.saturating_add(i64::from(offset) * 60)).unwrap_or_default();
    time.to_zoned_datetime(TimeZone::UTC).date().to_string()
}

/// Beside the clone. The number grows when commits are read in another way.
const READ_BEFORE: &str = "team-stats-commits-1.json";

fn is_merge_message(subject: &str) -> bool {
    ["Merge remote-tracking branch", "Merge branch", "Merge pull request"]
        .iter()
        .any(|p| subject.strip_prefix(p).is_some_and(|rest| !rest.starts_with(|c: char| c.is_alphanumeric() || c == '_')))
}

/// Clones `url` into `path`, or updates the clone there.
///
/// The clone always has the complete history. A shortened one ends in commits whose parents are missing,
/// and such a commit looks as if it had added every file.
pub fn sync(path: &Path, url: &str, branch: &str, token: Option<&str>) -> Result<Repository, git2::Error> {
    let repo = Repository::open_bare(path).or_else(|_| Repository::init_bare(path))?;
    let mut callbacks = RemoteCallbacks::new();
    if let Some(token) = token {
        let mut asked = false;
        callbacks.credentials(move |_, _, _| {
            // Asked twice means the first answer was refused.
            if std::mem::replace(&mut asked, true) {
                return Err(git2::Error::from_str("GitHub refused the sign-in"));
            }
            Cred::userpass_plaintext("x-access-token", token)
        });
    }
    let mut options = FetchOptions::new();
    options.remote_callbacks(callbacks).download_tags(git2::AutotagOption::None);
    repo.remote_anonymous(url)?.fetch(&[format!("+refs/heads/{branch}:refs/heads/{branch}")], Some(&mut options), None)?;
    Ok(repo)
}

/// Updates a clone and reads its commits. What was read before is kept beside the clone.
pub fn update_and_read(path: &Path, url: &str, name: &str, branch: &str, token: Option<&str>, since: Option<i64>) -> crate::Result<Vec<Commit>> {
    let result = update_and_read_once(path, url, name, branch, token, since);
    let network = |e: &git2::Error| matches!(e.class(), ErrorClass::Net | ErrorClass::Http | ErrorClass::Ssl | ErrorClass::Callback | ErrorClass::Os);
    match result {
        // The clone is damaged. It holds nothing that GitHub does not, so fetch it again.
        Err(e) if !network(&e) && path.exists() => {
            let _ = std::fs::remove_dir_all(path);
            Ok(update_and_read_once(path, url, name, branch, token, since)?)
        }
        result => Ok(result?),
    }
}

fn update_and_read_once(path: &Path, url: &str, name: &str, branch: &str, token: Option<&str>, since: Option<i64>) -> Result<Vec<Commit>, git2::Error> {
    let repo = sync(path, url, branch, token)?;
    let kept = path.join(READ_BEFORE);
    let known: HashMap<Oid, Commit> = std::fs::read(&kept).ok().and_then(|b| serde_json::from_slice(&b).ok()).map(|k: HashMap<String, Commit>| k.into_iter().filter_map(|(id, c)| Some((id.parse().ok()?, c))).collect()).unwrap_or_default();
    let commits = read_commits(&repo, branch, since, &known)?;
    if commits.iter().any(|(id, _)| !known.contains_key(id)) {
        let all: HashMap<String, &Commit> = known.iter().map(|(id, c)| (id.to_string(), c)).chain(commits.iter().map(|(id, c)| (id.to_string(), c))).collect();
        if let Ok(bytes) = serde_json::to_vec(&all) {
            // Losing this file costs time and nothing else.
            let _ = std::fs::write(&kept, bytes);
        }
    }
    let named = |(id, mut c): (Oid, Commit)| {
        c.h = format!("{name}:{}", &id.to_string()[..10]);
        c.r = name.to_owned();
        c
    };
    Ok(commits.into_iter().map(named).collect())
}

/// Commits reachable from `branch` that were committed at `since` (Unix time) or later, without merges.
/// They carry no repository name yet. Those in `known` are not read again.
pub fn read_commits(repo: &Repository, branch: &str, since: Option<i64>, known: &HashMap<Oid, Commit>) -> Result<Vec<(Oid, Commit)>, git2::Error> {
    let mut walk = repo.revwalk()?;
    walk.set_sorting(Sort::TIME)?;
    walk.push_ref(&format!("refs/heads/{branch}"))?;
    let mut ids = Vec::new();
    for id in walk {
        let id = id?;
        let commit = repo.find_commit(id)?;
        if commit.parent_count() < 2 && since.is_none_or(|s| commit.time().seconds() >= s) {
            ids.push(id);
        }
    }
    let threads = std::thread::available_parallelism().map_or(4, |n| n.get()).min(ids.len().max(1));
    let next = AtomicUsize::new(0);
    let path = repo.path();
    let found = std::thread::scope(|scope| {
        let workers: Vec<_> = (0..threads)
            .map(|_| {
                scope.spawn(|| {
                    let repo = Repository::open_bare(path)?;
                    let mailmap = repo.mailmap().or_else(|_| Mailmap::new())?;
                    let mut out = Vec::new();
                    while let Some(id) = ids.get(next.fetch_add(1, Ordering::Relaxed)) {
                        let commit = match known.get(id) {
                            Some(c) => Some(c.clone()),
                            None => read_commit(&repo, &mailmap, *id)?,
                        };
                        out.extend(commit.map(|c| (*id, c)));
                    }
                    Ok::<_, git2::Error>(out)
                })
            })
            .collect();
        workers.into_iter().map(|w| w.join().expect("a reader stopped")).collect::<Result<Vec<_>, _>>()
    })?;
    let mut found: HashMap<Oid, Commit> = found.into_iter().flatten().collect();
    Ok(ids.iter().filter_map(|id| found.remove(id).map(|c| (*id, c))).collect())
}

fn read_commit(repo: &Repository, mailmap: &Mailmap, id: Oid) -> Result<Option<Commit>, git2::Error> {
    let commit = repo.find_commit(id)?;
    let subject = commit.summary_bytes().map(|s| String::from_utf8_lossy(s).trim().to_owned()).unwrap_or_default();
    if is_merge_message(&subject) {
        return Ok(None);
    }
    let raw = commit.author();
    let author = mailmap.resolve_signature(&raw).unwrap_or_else(|_| raw.to_owned());
    let when = raw.when();
    Ok(Some(Commit {
        a: String::from_utf8_lossy(author.name_bytes()).trim().to_owned(),
        e: String::from_utf8_lossy(raw.email_bytes()).trim().to_lowercase(),
        d: day(when.seconds(), when.offset_minutes()),
        s: subject,
        f: changes(repo, &commit)?,
        ..Commit::default()
    }))
}

fn changes(repo: &Repository, commit: &git2::Commit) -> Result<Vec<FileChange>, git2::Error> {
    let new = commit.tree()?;
    let old = commit.parents().next().map(|p| p.tree()).transpose()?;
    let options = || {
        let mut options = DiffOptions::new();
        options.ignore_whitespace(true).context_lines(0).include_typechange(true);
        options
    };
    let diff = repo.diff_tree_to_tree(old.as_ref(), Some(&new), Some(&mut options()))?;

    let (mut removed, mut added) = (Vec::new(), Vec::new());
    for (i, delta) in diff.deltas().enumerate() {
        match delta.status() {
            Delta::Deleted => removed.push((i, delta.old_file())),
            Delta::Added => added.push((i, delta.new_file())),
            _ => {}
        }
    }
    let mut old_of = HashMap::new();
    let mut moved = HashSet::new();
    if !removed.is_empty() && !added.is_empty() {
        let odb = repo.odb()?;
        let files = |list: &[(usize, DiffFile)]| {
            list.iter()
                .map(|(_, f)| {
                    let mode = u32::from(f.mode());
                    // A submodule names a commit of another repository, which is not here.
                    let size = if mode == 0o160_000 { 0 } else { odb.read_header(f.id())?.0 as u64 };
                    Ok(File { path: f.path_bytes().unwrap_or_default().to_vec(), id: f.id(), size, mode })
                })
                .collect::<Result<Vec<_>, git2::Error>>()
        };
        let pairs = renames::pair(&files(&removed)?, &files(&added)?, &mut |id| repo.find_blob(*id).map(|b| b.content().to_vec()))?;
        for (n, o) in pairs.into_iter().enumerate() {
            if let Some(o) = o {
                old_of.insert(added[n].0, removed[o].1.id());
                moved.insert(removed[o].0);
            }
        }
    }

    let mut out = Vec::new();
    for (i, delta) in diff.deltas().enumerate() {
        if moved.contains(&i) {
            continue;
        }
        let file = if delta.status() == Delta::Deleted { delta.old_file() } else { delta.new_file() };
        let path = file.path_bytes().map(|p| String::from_utf8_lossy(p).into_owned()).unwrap_or_default();
        if let Some(&old) = old_of.get(&i) {
            let (mut add, mut del) = (0, 0);
            if old != file.id() {
                let (old, new) = (repo.find_blob(old)?, repo.find_blob(file.id())?);
                let patch = Patch::from_blobs(&old, None, &new, None, Some(&mut options()))?;
                (_, add, del) = patch.line_stats()?;
            }
            out.push((add as u32, del as u32, path));
            continue;
        }
        let (add, del, binary) = match Patch::from_diff(&diff, i)? {
            Some(patch) => {
                let (_, add, del) = patch.line_stats()?;
                (add as u32, del as u32, patch.delta().flags().is_binary())
            }
            None => (0, 0, true),
        };
        // git leaves out files in which only whitespace changed.
        let same_mode = delta.old_file().mode() == delta.new_file().mode();
        if add == 0 && del == 0 && !binary && same_mode && delta.status() == Delta::Modified {
            continue;
        }
        out.push((add, del, path));
    }
    Ok(out)
}

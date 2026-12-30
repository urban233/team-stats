//! Reads commits the way `git log --no-merges -M -w --numstat` does.

use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::sync::atomic::{AtomicUsize, Ordering};

use git2::{Cred, Delta, DiffFile, DiffOptions, FetchOptions, Mailmap, Oid, Patch, RemoteCallbacks, Repository, Sort};

use crate::model::{Commit, FileChange};
use crate::renames::{self, File};

/// Days since 1970-01-01 as a calendar date.
fn civil_date(days: i64) -> String {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    format!("{year:04}-{month:02}-{day:02}")
}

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

/// Commits reachable from `branch` that were committed at `since` (Unix time) or later, without merges.
pub fn read_commits(repo: &Repository, name: &str, branch: &str, since: Option<i64>) -> Result<Vec<Commit>, git2::Error> {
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
                        out.extend(read_commit(&repo, &mailmap, name, *id)?.map(|c| (*id, c)));
                    }
                    Ok::<_, git2::Error>(out)
                })
            })
            .collect();
        workers.into_iter().map(|w| w.join().expect("a reader stopped")).collect::<Result<Vec<_>, _>>()
    })?;
    let mut found: HashMap<Oid, Commit> = found.into_iter().flatten().collect();
    Ok(ids.iter().filter_map(|id| found.remove(id)).collect())
}

fn read_commit(repo: &Repository, mailmap: &Mailmap, name: &str, id: Oid) -> Result<Option<Commit>, git2::Error> {
    let commit = repo.find_commit(id)?;
    let subject = commit.summary_bytes().map(|s| String::from_utf8_lossy(s).trim().to_owned()).unwrap_or_default();
    if is_merge_message(&subject) {
        return Ok(None);
    }
    let raw = commit.author();
    let author = mailmap.resolve_signature(&raw).unwrap_or_else(|_| raw.to_owned());
    let when = raw.when();
    Ok(Some(Commit {
        h: format!("{name}:{}", &id.to_string()[..10]),
        r: name.to_owned(),
        a: String::from_utf8_lossy(author.name_bytes()).trim().to_owned(),
        l: String::new(),
        email: String::from_utf8_lossy(raw.email_bytes()).trim().to_lowercase(),
        d: civil_date((when.seconds() + i64::from(when.offset_minutes()) * 60).div_euclid(86_400)),
        s: subject,
        f: changes(repo, &commit)?,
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

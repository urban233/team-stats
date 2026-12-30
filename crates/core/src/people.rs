//! Finds the GitHub account behind each commit author.

use std::collections::{BTreeMap, HashMap};

use crate::model::{Commit, Member};

pub fn is_bot(name: &str) -> bool {
    let name = name.to_lowercase();
    name.contains("[bot]") || ["dependabot", "renovate", "github-actions", "claude"].iter().any(|b| name.strip_prefix(b).is_some_and(|rest| !rest.starts_with(|c: char| c.is_alphanumeric() || c == '_')))
}

fn compact(s: &str) -> String {
    s.to_lowercase().chars().filter(|c| c.is_ascii_alphanumeric()).collect()
}

/// The login in an address such as `12345+login@users.noreply.github.com`.
fn noreply_login(email: &str) -> Option<&str> {
    let user = email.strip_suffix("@users.noreply.github.com")?;
    let login = user.split_once('+').map_or(user, |(_, login)| login);
    (!login.is_empty() && !login.contains('[')).then_some(login)
}

#[derive(Default)]
pub struct Names {
    /// Other names that authors used, and the one they are shown under.
    pub aliases: BTreeMap<String, String>,
    pub logins: BTreeMap<String, String>,
}

/// Gives every commit its author's one name and login, and removes the email.
pub fn resolve(commits: &mut [Commit], members: &[Member]) -> Names {
    let mut by_login = HashMap::new();
    let mut by_name = HashMap::new();
    let mut by_compact = HashMap::new();
    let mut words: HashMap<String, Vec<usize>> = HashMap::new();
    for (i, m) in members.iter().enumerate() {
        by_login.insert(m.login.to_lowercase(), i);
        by_name.insert(m.name.to_lowercase(), i);
        for key in [compact(&m.name), compact(&m.login)] {
            if !key.is_empty() {
                by_compact.insert(key, i);
            }
        }
        for word in m.name.to_lowercase().split(|c: char| c.is_whitespace() || "._-".contains(c)) {
            if word.chars().count() >= 3 {
                words.entry(word.to_owned()).or_default().push(i);
            }
        }
    }
    let word = |w: &str| words.get(w).filter(|l| l.len() == 1).map(|l| l[0]);
    let named = |name: &str| {
        let low = name.to_lowercase();
        let found = by_login.get(&low).or_else(|| by_name.get(&low)).or_else(|| by_compact.get(&compact(name)));
        found.copied().or_else(|| word(&low))
    };

    let mut by_email: HashMap<String, usize> =
        members.iter().enumerate().filter(|(_, m)| !m.email.is_empty()).map(|(i, m)| (m.email.clone(), i)).collect();
    let mut names_of: HashMap<String, BTreeMap<String, usize>> = HashMap::new();
    for c in commits.iter().filter(|c| !c.e.is_empty()) {
        *names_of.entry(c.e.clone()).or_default().entry(c.a.clone()).or_default() += 1;
        if let Some(i) = noreply_login(&c.e).and_then(|l| by_login.get(l)) {
            by_email.insert(c.e.clone(), *i);
        }
        if by_email.contains_key(&c.e) {
            continue;
        }
        let user = c.e.split('@').next().unwrap_or_default();
        let from_address = || {
            let whole = by_login.get(user).or_else(|| by_compact.get(&compact(user))).copied();
            whole.or_else(|| user.split(|c| "._+-".contains(c)).find_map(word))
        };
        if let Some(i) = named(&c.a).or_else(from_address) {
            by_email.insert(c.e.clone(), i);
        }
    }

    let mut out = Names { logins: members.iter().map(|m| (m.name.clone(), m.login.clone())).collect(), ..Names::default() };
    for c in commits.iter_mut() {
        let email = std::mem::take(&mut c.e);
        let name = match by_email.get(&email).copied().or_else(|| named(&c.a)) {
            Some(i) => {
                c.l = members[i].login.clone();
                members[i].name.clone()
            }
            None => {
                // One address with several names is one person: show the name used most.
                let name = names_of.get(&email).and_then(|n| n.iter().max_by_key(|(_, n)| **n)).map_or(&c.a, |(n, _)| n).clone();
                c.l = noreply_login(&email).unwrap_or_default().to_owned();
                if !c.l.is_empty() {
                    out.logins.insert(name.clone(), c.l.clone());
                }
                name
            }
        };
        if c.a.to_lowercase() != name.to_lowercase() {
            out.aliases.insert(c.a.clone(), name.clone());
        }
        c.a = name;
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn commit(name: &str, email: &str) -> Commit {
        Commit { a: name.into(), e: email.into(), ..Commit::default() }
    }

    #[test]
    fn finds_accounts_and_forgets_addresses() {
        let members = [Member { login: "ada1".into(), name: "Ada Lovelace".into(), ..Member::default() }];
        let mut commits = [
            commit("Ada", "ada@example.org"),
            commit("someone", "77+ada1@users.noreply.github.com"),
            commit("Grace", "9+grace@users.noreply.github.com"),
            commit("No Account", "x@example.org"),
        ];
        let names = resolve(&mut commits, &members);
        let found: Vec<_> = commits.iter().map(|c| (c.a.as_str(), c.l.as_str())).collect();
        assert_eq!(found, [("Ada Lovelace", "ada1"), ("Ada Lovelace", "ada1"), ("Grace", "grace"), ("No Account", "")]);
        assert!(commits.iter().all(|c| c.e.is_empty()));
        assert_eq!(names.aliases["Ada"], "Ada Lovelace");
        assert_eq!(names.logins["Grace"], "grace");
    }
}

//! Finds renamed files the way git does (diffcore-rename.c and diffcore-delta.c with -M50%).
//! The git library has rules of its own, and then a commit counts other lines than it does in git.

use std::collections::{BTreeMap, HashMap};

const MAX_SCORE: f64 = 60_000.0;
const MIN_SCORE: u32 = 30_000;
/// A file that kept its name only has to be compared with its namesake, but must be more alike.
const MIN_NAMESAKE_SCORE: u32 = 45_000;
const MOST_PAIRS: usize = 1_000 * 1_000;
const CANDIDATES: usize = 4;

/// One file that a commit added or removed.
pub struct File<Id> {
    pub path: Vec<u8>,
    pub id: Id,
    pub size: u64,
    /// Type and permissions. Links and submodules are renamed only as they are.
    pub mode: u32,
}

impl<Id> File<Id> {
    fn is_regular(&self) -> bool {
        self.mode & 0o170_000 == 0o100_000
    }
    fn name(&self) -> &[u8] {
        self.path.rsplit(|b| *b == b'/').next().unwrap_or_default()
    }
}

/// Bytes per piece of content. A piece is a line, or 64 bytes of a longer one.
type Pieces = HashMap<u32, u64>;

fn pieces(content: &[u8]) -> Pieces {
    let text = !content[..content.len().min(8_000)].contains(&0);
    let mut out = Pieces::new();
    let (mut a, mut b, mut n) = (0u32, 0u32, 0u64);
    for (i, &c) in content.iter().enumerate() {
        if text && c == b'\r' && content.get(i + 1) == Some(&b'\n') {
            continue;
        }
        let before = a;
        a = (a << 7) ^ (b >> 25);
        b = (b << 7) ^ (before >> 25);
        a = a.wrapping_add(u32::from(c));
        n += 1;
        if n < 64 && c != b'\n' {
            continue;
        }
        *out.entry(a.wrapping_add(b.wrapping_mul(0x61)) % 107_927).or_default() += n;
        (a, b, n) = (0, 0, 0);
    }
    if n > 0 {
        *out.entry(a.wrapping_add(b.wrapping_mul(0x61)) % 107_927).or_default() += n;
    }
    out
}

struct Contents<'a, Id, E> {
    load: &'a mut dyn FnMut(&Id) -> Result<Vec<u8>, E>,
    known: HashMap<(bool, usize), Pieces>,
}

impl<Id, E> Contents<'_, Id, E> {
    fn similarity(&mut self, old: (usize, &File<Id>), new: (usize, &File<Id>), least: u32) -> Result<u32, E> {
        let (o, n) = (old.1, new.1);
        if !o.is_regular() || !n.is_regular() || n.size == 0 {
            return Ok(0);
        }
        let larger = o.size.max(n.size) as f64;
        if larger * (MAX_SCORE - f64::from(least)) < o.size.abs_diff(n.size) as f64 * MAX_SCORE {
            return Ok(0);
        }
        for (key, file) in [((false, old.0), o), ((true, new.0), n)] {
            if !self.known.contains_key(&key) {
                let found = pieces(&(self.load)(&file.id)?);
                self.known.insert(key, found);
            }
        }
        let (o, n) = (&self.known[&(false, old.0)], &self.known[&(true, new.0)]);
        let copied: u64 = o.iter().map(|(k, v)| v.min(n.get(k).unwrap_or(&0))).sum();
        Ok((copied as f64 * MAX_SCORE / larger) as u32)
    }
}

/// Pairs removed files with added ones: `result[i]` is the old file of `added[i]`.
/// Both lists are sorted by path.
pub fn pair<Id: Eq + std::hash::Hash, E>(
    removed: &[File<Id>],
    added: &[File<Id>],
    load: &mut dyn FnMut(&Id) -> Result<Vec<u8>, E>,
) -> Result<Vec<Option<usize>>, E> {
    let mut result = vec![None; added.len()];
    let mut used = vec![false; removed.len()];

    // 1. The same content, and best with the same name.
    let mut by_id: HashMap<&Id, Vec<usize>> = HashMap::new();
    for (i, file) in removed.iter().enumerate() {
        by_id.entry(&file.id).or_default().push(i);
    }
    for (n, new) in added.iter().enumerate() {
        let mut best = None;
        for &o in by_id.get(&new.id).into_iter().flatten().take(100) {
            let old = &removed[o];
            if used[o] || ((!new.is_regular() || !old.is_regular()) && new.mode != old.mode) {
                continue;
            }
            if old.name() == new.name() {
                best = Some(o);
                break;
            }
            best = best.or(Some(o));
        }
        if let Some(o) = best {
            result[n] = Some(o);
            used[o] = true;
        }
    }

    let mut contents = Contents { load, known: HashMap::new() };

    // 2. The only old and the only new file of one name.
    let only = |files: &[File<Id>], taken: &dyn Fn(usize) -> bool| {
        let mut names: BTreeMap<Vec<u8>, Option<usize>> = BTreeMap::new();
        for (i, file) in files.iter().enumerate().filter(|(i, _)| !taken(*i)) {
            names.entry(file.name().to_vec()).and_modify(|x| *x = None).or_insert(Some(i));
        }
        names
    };
    let (old_names, new_names) = (only(removed, &|i| used[i]), only(added, &|i| result[i].is_some()));
    for (name, o) in &old_names {
        let (Some(o), Some(Some(n))) = (*o, new_names.get(name)) else { continue };
        if contents.similarity((o, &removed[o]), (*n, &added[*n]), MIN_NAMESAKE_SCORE)? >= MIN_NAMESAKE_SCORE {
            result[*n] = Some(o);
            used[o] = true;
        }
    }

    // 3. Everything left with everything left, the most alike first.
    let old: Vec<usize> = (0..removed.len()).filter(|&o| !used[o]).collect();
    let new: Vec<usize> = (0..added.len()).filter(|&n| result[n].is_none()).collect();
    if old.is_empty() || new.is_empty() || old.len() * new.len() > MOST_PAIRS {
        return Ok(result);
    }
    let mut pairs: Vec<Match> = Vec::new();
    for &n in &new {
        let mut best: [Option<Match>; CANDIDATES] = [None; CANDIDATES];
        for &o in &old {
            let score = contents.similarity((o, &removed[o]), (n, &added[n]), MIN_SCORE)?;
            let found = Some(Match { score, same_name: removed[o].name() == added[n].name(), o, n });
            let mut worst = 0;
            for i in 1..CANDIDATES {
                if rank(&best[i]) < rank(&best[worst]) {
                    worst = i;
                }
            }
            if rank(&best[worst]) < rank(&found) {
                best[worst] = found;
            }
        }
        pairs.extend(best.into_iter().flatten());
    }
    pairs.sort_by_key(|m| std::cmp::Reverse((m.score, m.same_name)));
    for m in pairs.iter().take_while(|m| m.score >= MIN_SCORE) {
        if result[m.n].is_none() && !used[m.o] {
            result[m.n] = Some(m.o);
            used[m.o] = true;
        }
    }
    Ok(result)
}

#[derive(Clone, Copy)]
struct Match {
    score: u32,
    same_name: bool,
    o: usize,
    n: usize,
}

fn rank(m: &Option<Match>) -> Option<(u32, bool)> {
    m.map(|m| (m.score, m.same_name))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(removed: &[(&str, &str)], added: &[(&str, &str)]) -> Vec<Option<usize>> {
        let files = |list: &[(&str, &str)]| -> Vec<File<String>> {
            list.iter()
                .map(|(p, c)| File { path: p.as_bytes().to_vec(), id: (*c).to_owned(), size: c.len() as u64, mode: 0o100_644 })
                .collect()
        };
        pair::<_, ()>(&files(removed), &files(added), &mut |id| Ok(id.as_bytes().to_vec())).unwrap()
    }

    #[test]
    fn the_same_content_is_a_rename_and_prefers_its_name() {
        assert_eq!(run(&[("a/x", "1\n"), ("b/y", "1\n")], &[("c/y", "1\n")]), [Some(1)]);
    }

    #[test]
    fn half_the_content_is_enough_and_less_is_not() {
        assert_eq!(run(&[("a", "1\n2\n3\n4\n")], &[("b", "1\n2\n5\n6\n")]), [Some(0)]);
        assert_eq!(run(&[("a", "1\n2\n3\n4\n")], &[("b", "1\n7\n5\n6\n")]), [None]);
    }

    #[test]
    fn the_most_alike_wins_and_an_old_file_is_used_once() {
        assert_eq!(run(&[("a", "1\n2\n3\n4\n")], &[("b", "1\n2\n5\n6\n"), ("c", "1\n2\n3\n6\n")]), [None, Some(0)]);
    }
}

//! Keeps projects in the app's folder, one file each.

use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};

use serde_json::{Map, Value};

use crate::collect::clone_path;
use crate::model::Project;
use crate::{Error, Result};

pub struct Store {
    folder: PathBuf,
}

fn failed(what: &str) -> impl Fn(std::io::Error) -> Error + '_ {
    move |e| Error(format!("{what}: {e}"))
}

impl Store {
    pub fn open(folder: &Path) -> Result<Self> {
        fs::create_dir_all(folder.join("projects")).map_err(failed("The app's folder could not be created"))?;
        Ok(Self { folder: folder.to_owned() })
    }

    pub fn clones(&self) -> PathBuf {
        self.folder.join("clones")
    }

    fn path(&self, id: &str) -> PathBuf {
        // Hex, so that any name is a file name, also where case does not count.
        let name: String = id.to_lowercase().bytes().map(|b| format!("{b:02x}")).collect();
        self.folder.join("projects").join(format!("{name}.json"))
    }

    /// All projects, by name, and the files that could not be read.
    pub fn all(&self) -> Result<(Vec<Project>, Vec<String>)> {
        let (mut projects, mut broken) = (Vec::new(), Vec::new());
        for entry in fs::read_dir(self.folder.join("projects")).map_err(failed("The projects could not be read"))? {
            let path = entry.map_err(failed("The projects could not be read"))?.path();
            if path.extension().is_none_or(|e| e != "json") {
                continue;
            }
            match read(&path) {
                Ok(project) => projects.push(project),
                Err(_) => broken.push(path.display().to_string()),
            }
        }
        projects.sort_by_key(|p| (p.kind as u8, p.id.to_lowercase()));
        Ok((projects, broken))
    }

    pub fn get(&self, id: &str) -> Result<Option<Project>> {
        let path = self.path(id);
        if path.exists() { read(&path).map(Some) } else { Ok(None) }
    }

    /// Writes next to the old file and then swaps them, so an interruption leaves one of the two.
    pub fn put(&self, project: &Project) -> Result<()> {
        let path = self.path(&project.id);
        let new = path.with_extension("new");
        let text = serde_json::to_string(project).map_err(|e| Error(e.to_string()))?;
        fs::write(&new, text).and_then(|()| fs::rename(&new, &path)).map_err(failed("The project could not be saved"))
    }

    pub fn remove(&self, id: &str) -> Result<()> {
        let path = self.path(id);
        if path.exists() { fs::remove_file(path).map_err(failed("The project could not be removed")) } else { Ok(()) }
    }

    /// Deletes the local copies of repositories that no project uses.
    pub fn clear_clones(&self) -> Result<()> {
        let clones = self.clones();
        if !clones.exists() {
            return Ok(());
        }
        let used: HashSet<PathBuf> = self.all()?.0.iter().flat_map(|p| &p.repos).map(|r| clone_path(&clones, &r.full_name)).collect();
        let gone = |e| failed("A local copy could not be deleted")(e);
        for entry in fs::read_dir(&clones).map_err(gone)? {
            let path = entry.map_err(gone)?.path();
            if !used.contains(&path) {
                fs::remove_dir_all(&path).map_err(gone)?;
            }
        }
        Ok(())
    }

    /// Takes over the projects of a dashboard file. A project that is here already is kept, and gains
    /// the reports it lacks.
    pub fn import(&self, html: &str) -> Result<Vec<String>> {
        let mut names = Vec::new();
        for project in projects_in(html)? {
            let project = match self.get(&project.id)? {
                Some(mut here) => {
                    for (week, report) in project.reports {
                        here.reports.entry(week).or_insert(report);
                    }
                    here
                }
                None => project,
            };
            self.put(&project)?;
            names.push(project.id);
        }
        Ok(names)
    }
}

fn read(path: &Path) -> Result<Project> {
    let text = fs::read_to_string(path).map_err(failed("The project could not be read"))?;
    Project::from_json(serde_json::from_str(&text).map_err(|e| Error(e.to_string()))?)
}

fn projects_in(html: &str) -> Result<Vec<Project>> {
    let not_one = || Error("This is not a dashboard file.".into());
    let start = html.find("<script id=\"opp-embedded-data\"").ok_or_else(not_one)?;
    let rest = &html[start..];
    let rest = &rest[rest.find('>').ok_or_else(not_one)? + 1..];
    let json = &rest[..rest.find("</script>").ok_or_else(not_one)?];
    let bundle: Value = serde_json::from_str(json.trim()).map_err(|_| not_one())?;
    let Some(Value::Object(projects)) = bundle.get("projects").cloned() else { return Err(not_one()) };
    let projects: Map<String, Value> = projects.into_iter().filter(|(_, p)| p["commits"].as_array().is_some_and(|c| !c.is_empty())).collect();
    if projects.values().any(|p| p.get("shared").is_some()) {
        return Err(Error("This is a shared copy. Import the original dashboard file.".into()));
    }
    projects.into_values().map(Project::from_json).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn page(project: &Value) -> String {
        format!("<p><script id=\"opp-embedded-data\" type=\"application/json\">{}</script>", json!({ "projects": { "Ada/x": project } }))
    }

    #[test]
    fn imports_a_dashboard_and_keeps_what_is_here() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let old = json!({ "id": "Ada/x", "kind": "repo", "org": "Ada", "monorepo": "x", "paths": ["src/a.rs"],
            "commits": [{ "h": "x:1", "r": "x", "a": "Ada", "l": "", "d": "2026-01-02", "s": "one", "f": [[3, 1, 0]] }],
            "reports": { "2026-W01": { "all": {} } } });
        assert_eq!(store.import(&page(&old)).unwrap(), ["Ada/x"]);
        let mut here = store.get("ada/X").unwrap().unwrap();
        assert_eq!(here.commits[0].f, [(3, 1, "src/a.rs".to_owned())]);

        here.reports.clear();
        here.commits[0].s = "newer".into();
        store.put(&here).unwrap();
        store.import(&page(&old)).unwrap();
        let (all, broken) = store.all().unwrap();
        assert_eq!((all.len(), broken.len()), (1, 0));
        assert_eq!(all[0].commits[0].s, "newer");
        assert!(all[0].reports.contains_key("2026-W01"));
    }

    #[test]
    fn clears_only_copies_that_no_project_uses() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let project = json!({ "id": "a", "repos": [{ "name": "x", "fullName": "Ada/x" }] });
        store.put(&Project::from_json(project).unwrap()).unwrap();
        for name in ["ada+x.git", "ada+y.git"] {
            fs::create_dir_all(store.clones().join(name)).unwrap();
        }
        store.clear_clones().unwrap();
        let left: Vec<_> = fs::read_dir(store.clones()).unwrap().map(|e| e.unwrap().file_name()).collect();
        assert_eq!(left, ["ada+x.git"]);
    }

    #[test]
    fn refuses_other_pages_and_shared_copies_and_survives_a_broken_file() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        assert!(store.import("<html></html>").is_err());
        assert!(store.import(&page(&json!({ "commits": [{ "h": "", "r": "", "a": "", "d": "" }], "shared": {} }))).is_err());
        fs::write(dir.path().join("projects/00.json"), "{").unwrap();
        assert_eq!(store.all().unwrap().1.len(), 1);
    }
}

//! Brings projects up to date, one after the other, away from the window.

use std::collections::VecDeque;
use std::sync::Mutex;
use std::time::Duration;

use serde_json::json;
use tauri::{AppHandle, Manager, State};
use team_stats_core::collect::{Progress, Target, collect, take_over};
use team_stats_core::model::Project;
use team_stats_core::{Error, Result, hours_since};

use crate::{Answer, Core, account, lock, tell, words};

#[derive(Clone)]
struct Job {
    id: String,
    target: Target,
    days: u32,
    /// Not in the app yet.
    new: bool,
}

/// The first one is being worked on.
#[derive(Default)]
pub struct Queue(Mutex<VecDeque<Job>>);

impl Queue {
    pub fn ids(&self) -> Vec<String> {
        lock(&self.0).iter().map(|j| j.id.clone()).collect()
    }

    fn push(&self, app: &AppHandle, job: Job) {
        let mut jobs = lock(&self.0);
        if jobs.iter().any(|j| j.id == job.id) {
            return;
        }
        jobs.push_back(job);
        if jobs.len() == 1 {
            let app = app.clone();
            std::thread::spawn(move || work(&app));
        }
    }
}

fn work(app: &AppHandle) {
    let core = app.state::<Core>();
    loop {
        let Some(job) = lock(&core.queue.0).front().cloned() else { return };
        let done = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| run(app, &core, &job)));
        let done = done.unwrap_or_else(|_| Err(Error("Team Stats made an error.".into())));
        // Another job may only start once this one is out of the queue.
        let last = {
            let mut jobs = lock(&core.queue.0);
            jobs.pop_front();
            jobs.is_empty()
        };
        tell(app, match done {
            Ok(id) => json!({ "kind": "updated", "id": id, "job": job.id }),
            Err(e) => json!({ "kind": "failed", "id": job.id, "error": e.0 }),
        });
        if last {
            return;
        }
    }
}

fn run(app: &AppHandle, core: &Core, job: &Job) -> Result<String> {
    let github = account::github(core)?;
    let (before, clones) = {
        let store = lock(&core.store);
        (store.get(&job.id)?, store.clones())
    };
    let progress = |p: Progress| tell(app, json!({ "kind": "progress", "id": job.id, "done": p.done, "total": p.total, "repo": p.repo }));
    let mut project = collect(&github, &job.target, job.days, before.as_ref(), &clones, &progress)?;

    // Rules may have changed and reports may have come in while this ran.
    let store = lock(&core.store);
    match store.get(&job.id)?.or(store.get(&project.id)?) {
        Some(now) => take_over(&mut project, &now),
        None if !job.new => return Err(Error("The project was removed.".into())),
        None => {}
    }
    store.put(&project)?;
    if !project.id.eq_ignore_ascii_case(&job.id) {
        // GitHub calls it by another name now.
        store.remove(&job.id)?;
    }
    Ok(project.id)
}

fn job_for(project: &Project) -> Job {
    Job { id: project.id.clone(), target: Target::of(project), days: project.window_days, new: false }
}

#[tauri::command(async)]
pub fn update(app: AppHandle, core: State<Core>, id: String) -> Answer<()> {
    let project = lock(&core.store).get(&id).map_err(words)?.ok_or("The project is no longer here.")?;
    core.queue.push(&app, job_for(&project));
    Ok(())
}

#[tauri::command(async)]
pub fn add(app: AppHandle, core: State<Core>, input: String, days: Option<u32>) -> Answer<String> {
    let target = account::github(&core).and_then(|github| Target::parse(&input, &github)).map_err(words)?;
    let here = lock(&core.store).get(&target.id()).map_err(words)?;
    let mut job = match &here {
        Some(project) => job_for(project),
        None => Job { id: target.id(), days: target.usual_days(), target, new: true },
    };
    job.days = days.unwrap_or(job.days);
    let id = job.id.clone();
    core.queue.push(&app, job);
    Ok(id)
}

/// Looks every minute whether a project is an hour old, if the person wants that.
pub fn keep_up_to_date(app: AppHandle) {
    std::thread::spawn(move || {
        // A project that just failed waits for its next hour too.
        let mut tried = std::collections::HashMap::new();
        loop {
            std::thread::sleep(Duration::from_secs(60));
            let core = app.state::<Core>();
            if !lock(&core.settings).auto {
                continue;
            }
            let Ok((projects, _)) = lock(&core.store).all() else { continue };
            for project in projects {
                let waited = tried.get(&project.id).is_none_or(|t: &std::time::Instant| t.elapsed() > Duration::from_secs(3600));
                if waited && hours_since(&project.generated_at) >= 1.0 {
                    tried.insert(project.id.clone(), std::time::Instant::now());
                    core.queue.push(&app, job_for(&project));
                }
            }
        }
    });
}

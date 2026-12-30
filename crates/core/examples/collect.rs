//! Collects a project into a folder, as the app does: collect <folder> <owner/repo | @user | org> [days]
//! The token comes from GITHUB_TOKEN.
use team_stats_core::{collect, github::GitHub, store::Store};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<String> = std::env::args().collect();
    let github = GitHub::new(std::env::var("GITHUB_TOKEN").ok());
    let store = Store::open(args[1].as_ref())?;
    let target = collect::Target::parse(&args[2], &github)?;
    let days = args.get(3).map(|d| d.parse()).transpose()?.unwrap_or(target.usual_days());
    let start = std::time::Instant::now();
    let previous = store.get(&target.id())?;
    let mut project = collect::collect(&github, &target, days, previous.as_ref(), &store.clones(), &|p| eprintln!("{}/{} {}", p.done, p.total, p.repo))?;
    if let Some(previous) = &previous {
        collect::take_over(&mut project, previous);
    }
    store.put(&project)?;
    eprintln!("{}: {} commits, {} pull requests in {:.1}s, failed {:?}", project.id, project.commits.len(), project.prs.len(), start.elapsed().as_secs_f32(), project.failed);
    Ok(())
}

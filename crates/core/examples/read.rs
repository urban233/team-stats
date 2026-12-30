//! Clones or updates a repository and prints its commits as JSON, to compare them with git:
//! read <folder> <url> <branch> [since, as Unix time]. The token comes from GITHUB_TOKEN.
use team_stats_core::git;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<String> = std::env::args().collect();
    let since = args.get(4).map(|s| s.parse()).transpose()?;
    let token = std::env::var("GITHUB_TOKEN").ok();
    let start = std::time::Instant::now();
    let commits = git::update_and_read(args[1].as_ref(), &args[2], "x", &args[3], token.as_deref(), since)?;
    eprintln!("{:.1}s", start.elapsed().as_secs_f32());
    println!("{}", serde_json::to_string(&commits)?);
    Ok(())
}

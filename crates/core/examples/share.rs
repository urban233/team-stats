//! Turns the JSON of a shared project into its page: share <project.json> <copy.html>
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<String> = std::env::args().collect();
    Ok(std::fs::write(&args[2], team_stats_core::share::page(&std::fs::read_to_string(&args[1])?)?)?)
}

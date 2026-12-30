//! Writes the shared copy: the page itself in one file, with the data of one project.
//! `ui/js/share.js` decides what that data holds.

use base64::{Engine, engine::general_purpose::STANDARD};
use regex_lite::{Captures, Regex};
use serde_json::Value;

use crate::{Error, Result};

const PAGE: &str = include_str!("../../../ui/index.html");
const STYLES: &str = include_str!("../../../ui/styles.css");
const FONTS: [(&str, &[u8]); 5] = [
    ("fonts/bodoni-moda-ext.woff2", include_bytes!("../../../ui/fonts/bodoni-moda-ext.woff2")),
    ("fonts/bodoni-moda.woff2", include_bytes!("../../../ui/fonts/bodoni-moda.woff2")),
    ("fonts/noto-sans-ext.woff2", include_bytes!("../../../ui/fonts/noto-sans-ext.woff2")),
    ("fonts/noto-sans.woff2", include_bytes!("../../../ui/fonts/noto-sans.woff2")),
    ("fonts/noto-sans-mono.woff2", include_bytes!("../../../ui/fonts/noto-sans-mono.woff2")),
];
const SCRIPTS: [(&str, &str); 9] = [
    ("js/theme.js", include_str!("../../../ui/js/theme.js")),
    ("js/icons.js", include_str!("../../../ui/js/icons.js")),
    ("js/model.js", include_str!("../../../ui/js/model.js")),
    ("js/compare.js", include_str!("../../../ui/js/compare.js")),
    ("js/projects.js", include_str!("../../../ui/js/projects.js")),
    ("js/share.js", include_str!("../../../ui/js/share.js")),
    ("js/timeline.js", include_str!("../../../ui/js/timeline.js")),
    ("js/views.js", include_str!("../../../ui/js/views.js")),
    ("js/main.js", include_str!("../../../ui/js/main.js")),
];
/// The copy may load profile pictures and nothing else.
const RULES: &str = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; font-src data:; img-src data: https://avatars.githubusercontent.com https://github.com";

/// `project` is the JSON that `shareProject` returns.
pub fn page(project: &str) -> Result<String> {
    let data: Value = serde_json::from_str(project).map_err(|_| Error("The copy could not be made.".into()))?;
    if !data["shared"].is_object() {
        return Err(Error("Only a project prepared for sharing can be saved.".into()));
    }
    let mut styles = STYLES.to_owned();
    for (name, bytes) in FONTS {
        styles = styles.replace(name, &format!("data:font/woff2;base64,{}", STANDARD.encode(bytes)));
    }
    let page = Regex::new(r"(?s)<!--app-->.*?<!--/app-->\n?").unwrap().replace_all(PAGE, "").into_owned();
    let page = page.replace("<link rel=\"stylesheet\" href=\"styles.css\">", &format!("<meta http-equiv=\"Content-Security-Policy\" content=\"{RULES}\">\n<style>\n{styles}</style>"));
    // The data goes in last, so nothing in it is taken for a place to fill.
    let page = Regex::new(r#"<script src="([^"]+)"></script>"#).unwrap().replace_all(&page, |m: &Captures| {
        let text = SCRIPTS.iter().find(|(name, _)| *name == &m[1]).map_or("", |(_, text)| *text);
        format!("<script>\n{text}</script>")
    });
    let data = data.to_string().replace('<', "\\u003c");
    Ok(page.replace("<!--data-->", &format!("<script id=\"shared-data\" type=\"application/json\">{data}</script>")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn is_one_file_and_data_stays_data() {
        let page = page(r#"{"shared":{"names":false},"label":"</script><script>alert(1)</script>"}"#).unwrap();
        assert!(!page.contains("<script src=") && !page.contains("href=\"styles.css\"") && !page.contains("url(fonts/"));
        assert!(!page.contains("app-->") && !page.contains("v-projects\"") && !page.contains("js/app.js"));
        assert!(!page.contains("<script>alert(1)"));
        assert_eq!(page.matches("<script>\n").count(), SCRIPTS.len());
        assert!(super::page(r#"{"commits":[]}"#).is_err());
    }
}

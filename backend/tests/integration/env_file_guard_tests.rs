//! No test may load a developer's whole `.env`.
//!
//! That file can name a real mail server and a real backup bucket. Tests that
//! loaded it ran against them, and the backup tests' cleanup deleted real
//! backups. `common::load_database_url` takes the one value tests need.

use std::path::Path;

/// The crate that reads `.env`, spelled so that this file does not name it.
const CRATE: &str = concat!("dotenv", "y");

/// The lines of `source` that use the crate in any other way than reading its
/// entries one by one in `common/mod.rs`. Comments may mention it.
fn forbidden_uses(file: &str, source: &str) -> Vec<String> {
    let allowed = format!("{CRATE}::dotenv_iter()");
    source
        .lines()
        .enumerate()
        .filter(|(_, line)| {
            let line = line.trim_start();
            let code = if file == "common/mod.rs" {
                line.replace(&allowed, "")
            } else {
                line.to_string()
            };
            !line.starts_with("//") && code.contains(CRATE)
        })
        .map(|(i, line)| format!("{file}:{}: {}", i + 1, line.trim()))
        .collect()
}

fn scan(root: &Path, dir: &Path, seen: &mut usize, found: &mut Vec<String>) {
    for entry in std::fs::read_dir(dir).expect("read the tests folder") {
        let path = entry.expect("folder entry").path();
        if path.is_dir() {
            scan(root, &path, seen, found);
        } else if path.extension().is_some_and(|ext| ext == "rs") {
            let file = path.strip_prefix(root).unwrap().to_string_lossy();
            let source = std::fs::read_to_string(&path).expect("read a test file");
            *seen += 1;
            found.extend(forbidden_uses(&file, &source));
        }
    }
}

#[test]
fn no_test_loads_the_whole_env_file() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests");
    let (mut seen, mut found) = (0, Vec::new());
    scan(&root, &root, &mut seen, &mut found);
    assert!(seen > 50, "only {seen} test files were looked at");
    assert!(
        found.is_empty(),
        "use common::load_database_url() instead:\n{}",
        found.join("\n")
    );
}

#[test]
fn the_guard_sees_every_way_to_load_it() {
    for line in [
        format!("    {CRATE}::dotenv().ok();"),
        format!("use {CRATE}::dotenv;"),
        format!("{CRATE}::from_filename(\".env\").unwrap();"),
        format!("for (k, v) in {CRATE}::dotenv_iter().unwrap().flatten() {{"),
    ] {
        assert_eq!(forbidden_uses("integration/x.rs", &line).len(), 1, "{line}");
    }
    let iter = format!("let Ok(entries) = {CRATE}::dotenv_iter() else {{");
    assert!(forbidden_uses("common/mod.rs", &iter).is_empty());
    let all = format!("{CRATE}::dotenv().ok();");
    assert_eq!(forbidden_uses("common/mod.rs", &all).len(), 1);
    let comment = format!("    // Pin before {CRATE} runs.");
    assert!(forbidden_uses("integration/x.rs", &comment).is_empty());
}

//! The answers of the command line, as a script or a CI job would use them.

use std::process::{Command, Output};

fn rplan(args: &[&str]) -> Output {
    Command::new(env!("CARGO_BIN_EXE_rplan")).args(args).env("RPLAN_HOME", home()).output().unwrap()
}

/// Settings, and whatever is installed, stay in here.
fn home() -> std::path::PathBuf {
    std::env::temp_dir().join(format!("rplan-cli-home-{}", std::process::id()))
}

fn plan(name: &str, body: &str) -> String {
    let dir = std::env::temp_dir().join(format!("rplan-cli-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let f = dir.join(name);
    std::fs::write(&f, format!("project T\nstart 2026-11-09\n{body}")).unwrap();
    f.to_string_lossy().to_string()
}

fn text(o: &Output) -> String {
    String::from_utf8(o.stdout.clone()).unwrap()
}

#[test]
fn check_fails_only_when_a_deadline_is_missed() {
    let good = plan("good.plan", "task 1 | A | 3d | | | | deadline=2026-11-11\ntask 2 | B | 1d | 1");
    let bad = plan("bad.plan", "task 1 | A | 5d | | | | deadline=2026-11-11\ntask 2 | B | 1d | 1");
    let g = rplan(&["check", &good]);
    assert_eq!(g.status.code(), Some(0), "{}", text(&g));
    let b = rplan(&["check", &bad]);
    assert_eq!(b.status.code(), Some(1));
    assert!(text(&b).contains("1 deadline(s) missed") && text(&b).contains("try: "), "{}", text(&b));
    let j = rplan(&["check", &bad, "--json"]);
    assert_eq!(j.status.code(), Some(1));
    assert!(text(&j).starts_with(r#"{"ok":false,"deadlinesMissed":true"#));
    // A plan with other problems still passes.
    let busy = plan("busy.plan", "task 1 | A | 3d | | Ana\ntask 2 | B | 3d | | Ana");
    assert_eq!(rplan(&["check", &busy]).status.code(), Some(0));
}

#[test]
fn why_risk_compare_and_show() {
    let a = plan("a.plan", "risk default 90%-130%\ntask 1 | A | 3d\ntask 2 | B | 1d | 1");
    let b = plan("b.plan", "task 1 | A | 5d\ntask 2 | B | 1d | 1");
    let w = text(&rplan(&["why", &a, "2"]));
    assert!(w.contains("waits for #1 A (FS)") && w.contains("3d earlier"), "{w}");
    let r = text(&rplan(&["risk", &a, "--runs", "300"]));
    assert!(r.contains("80% sure by") && r.contains("300 runs"), "{r}");
    assert_eq!(rplan(&["risk", &a, "--json"]).stdout, rplan(&["risk", &a, "--json"]).stdout, "the same seed, the same answer");
    let c = text(&rplan(&["compare", &a, &b]));
    assert!(c.contains("(+2d)") && c.contains("moved"), "{c}");
    for args in [vec!["show", &a, "--json"], vec!["why", &a, "2", "--json"], vec!["compare", &a, &b, "--json"], vec!["risk", &a, "--json"]] {
        assert!(text(&rplan(&args)).starts_with(r#"{"ok":true"#), "{args:?}");
    }
    assert_eq!(rplan(&["why", &a, "9"]).status.code(), Some(1));
}

#[test]
fn without_arguments_a_script_gets_help() {
    let o = rplan(&[]);
    assert_eq!(o.status.code(), Some(0));
    assert!(text(&o).starts_with("rplan — plain-text") && text(&o).contains("rplan install | uninstall"), "{}", text(&o));
    let o = rplan(&["nonsense"]);
    assert_eq!(o.status.code(), Some(1));
    assert!(o.stdout.is_empty() && String::from_utf8_lossy(&o.stderr).contains("unknown command"));
}

#[test]
#[cfg(not(target_os = "macos"))]
fn installs_and_uninstalls_inside_rplan_home() {
    let o = rplan(&["install"]);
    assert_eq!(o.status.code(), Some(0), "{}", String::from_utf8_lossy(&o.stderr));
    let exe = home().join("computer").join("programs").join(if cfg!(windows) { "rplan/rplan.exe" } else { "rplan" });
    assert!(exe.is_file());
    assert_eq!(rplan(&["uninstall", "--quiet"]).status.code(), Some(0));
    assert!(!exe.exists());
    assert_eq!(rplan(&["uninstall"]).status.code(), Some(1), "nothing left to remove");
}

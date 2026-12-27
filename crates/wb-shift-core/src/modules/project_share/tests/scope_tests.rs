use super::*;

#[tokio::test]
async fn disabling_after_switching_keeps_all_projects_sessions_and_receipts() {
    let _guard = lock().await;
    let s = Sandbox::new();
    init(&s, true);
    let dir = s.project_dir("alpha");
    project(&s, "uid-a", "aid", "Alpha", &dir, true);
    task(&s, "uid-a", "a1", "Original task", "aid", &dir, false);
    enable(&s, &dir);
    let receipt = run_after_close(WbVariant::Ai).unwrap();
    assert_eq!(receipt["copied"], 2);
    let db_before = std::fs::read(s.data().join("workbuddy.db")).unwrap();
    let conn = Connection::open(s.data().join("workbuddy.db")).unwrap();
    let spaces_before: i64 = conn
        .query_row("SELECT COUNT(*) FROM spaces", [], |r| r.get(0))
        .unwrap();
    let sessions_before: i64 = conn
        .query_row("SELECT COUNT(*) FROM sessions", [], |r| r.get(0))
        .unwrap();
    let source = rows(&s, "uid-a", "aid");
    let target_b = rows(&s, "uid-b", "");
    assert_eq!(target_b.len(), 1);
    assert_eq!(spaces_before, 3);
    assert_eq!(sessions_before, 3);
    assert_eq!(target_b.len(), 1);
    let receipt_copy = status().unwrap();
    disable(WbVariant::Ai).unwrap();
    assert_eq!(status().unwrap()["enabled"], false);
    assert_eq!(status().unwrap()["projects"], receipt_copy["projects"]);
    assert!(status().unwrap()["lastResult"].is_object());
    assert_eq!(
        std::fs::read(s.data().join("workbuddy.db")).unwrap(),
        db_before,
        "disable only writes policy; never removes or changes projects, rows, or files"
    );
    assert_eq!(rows(&s, "uid-a", "aid"), source);
    assert_eq!(rows(&s, "uid-b", ""), target_b);
    let frozen = run_after_close(WbVariant::Ai).unwrap();
    assert_eq!(frozen["enabled"], false);
    assert_eq!(frozen["copied"], 0);
    assert_eq!(
        std::fs::read(s.data().join("workbuddy.db")).unwrap(),
        db_before
    );
    // Moved directories must not prevent turning the option off.
    std::fs::remove_dir_all(&dir).unwrap();
    disable(WbVariant::Ai).unwrap();
    assert_eq!(status().unwrap()["enabled"], false);
}

#[tokio::test]
async fn missing_or_unknown_source_identity_blocks_without_touching_projects() {
    let _guard = lock().await;
    let s = Sandbox::new();
    init(&s, true);
    let dir = s.project_dir("alpha");
    project(&s, "uid-a", "aid", "Alpha", &dir, true);
    task(&s, "uid-a", "a1", "Original task", "aid", &dir, false);
    enable(&s, &dir);
    let db_before = std::fs::read(s.data().join("workbuddy.db")).unwrap();
    std::fs::remove_file(s.data().join("auth").join("workbuddy-desktop-ai.info")).unwrap();
    assert!(run_after_close(WbVariant::Ai).is_err());
    set_auth(&s, "not-registered");
    assert!(run_after_close(WbVariant::Ai).is_err());
    assert_eq!(
        std::fs::read(s.data().join("workbuddy.db")).unwrap(),
        db_before,
        "identity failure must not create projects or change sessions"
    );
    assert_eq!(rows(&s, "uid-b", "").len(), 0);
}

#[tokio::test]
async fn catch_up_skips_unselected_projects_and_does_not_overwrite_a_moved_linked_target() {
    let _guard = lock().await;
    let s = Sandbox::new();
    init(&s, true);
    let dir = s.project_dir("alpha");
    let other = s.project_dir("other");
    project(&s, "uid-a", "aid", "Alpha", &dir, true);
    project(&s, "uid-b", "other-b", "B Other", &other, true);
    task(&s, "uid-a", "a1", "Original task", "aid", &dir, false);
    task(
        &s,
        "uid-b",
        "b-other",
        "Unselected task",
        "other-b",
        &other,
        true,
    );
    enable(&s, &dir);
    run_after_close(WbVariant::Ai).unwrap();
    // Restrict this scope fixture to two saved accounts.
    let accounts: Vec<Value> = account::load_accounts_at(&account::accounts_file_in(&s.store()))
        .into_iter()
        .filter(|a| uid_of(a) != "uid-c")
        .collect();
    account::save_accounts_at(&account::accounts_file_in(&s.store()), &accounts).unwrap();
    let conn = Connection::open(s.data().join("workbuddy.db")).unwrap();
    let linked_b: String = conn
        .query_row(
            "SELECT id FROM sessions WHERE user_id='uid-b' AND space_id!='other-b'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    drop(conn);
    let bfile = crate::modules::session::find_project_jsonl_for_mirror_test(&linked_b).unwrap();
    let other_before = std::fs::read(
        crate::modules::session::find_project_jsonl_for_mirror_test("b-other").unwrap(),
    )
    .unwrap();
    // Move the earlier copy into B's unrelated project. A has a newer turn.
    {
        let conn = Connection::open(s.data().join("workbuddy.db")).unwrap();
        conn.execute(
            "UPDATE sessions SET space_id='other-b' WHERE id=?1 AND user_id='uid-b'",
            [&linked_b],
        )
        .unwrap();
    }
    // Moving the linked B copy out of Alpha leaves it untouched; A's newer
    // turn is not fast-forwarded into it. The old pair is reported as existing,
    // and no second session is silently created for the same linked pair.
    let afile = crate::modules::session::find_project_jsonl_for_mirror_test("a1").unwrap();
    std::fs::write(&afile, body("a1", true)).unwrap();
    let moved_before = std::fs::read(&bfile).unwrap();
    set_auth(&s, "uid-b");
    let report = run_after_close(WbVariant::Ai).unwrap();
    assert_eq!(report["copied"], 0);
    assert_eq!(report["alreadyLinked"], 1);
    assert_eq!(report["synced"], 0);
    assert_eq!(
        report["conflicts"], 0,
        "unscoped linked groups are untouched, not conflicts"
    );
    assert_eq!(std::fs::read(&bfile).unwrap(), moved_before);
    assert_eq!(
        std::fs::read(
            crate::modules::session::find_project_jsonl_for_mirror_test("b-other").unwrap()
        )
        .unwrap(),
        other_before
    );
    let conn = Connection::open(s.data().join("workbuddy.db")).unwrap();
    let moved_space: String = conn
        .query_row(
            "SELECT space_id FROM sessions WHERE id=?1",
            [&linked_b],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(moved_space, "other-b");
    let alpha_count: i64 = conn.query_row("SELECT COUNT(*) FROM sessions s JOIN spaces p ON p.id=s.space_id WHERE s.user_id='uid-b' AND p.primary_folder_path=?1", [dir.to_string_lossy()], |r| r.get(0)).unwrap();
    assert_eq!(alpha_count, 0);
}

#[tokio::test]
async fn automatic_mirror_does_not_claim_an_identical_target_session_outside_the_selected_project()
{
    let _guard = lock().await;
    let s = Sandbox::new();
    init(&s, true);
    let dir = s.project_dir("alpha");
    let other = s.project_dir("other");
    project(&s, "uid-a", "aid", "Alpha", &dir, true);
    project(&s, "uid-b", "other-b", "B Other", &other, true);
    task(&s, "uid-a", "a1", "Original task", "aid", &dir, false);
    // Identical content and title/cwd already exists in B's unrelated project.
    let same_id = "same-b-existing";
    let conn = Connection::open(s.data().join("workbuddy.db")).unwrap();
    conn.execute("INSERT INTO sessions (id,user_id,cwd,title,status,created_at,updated_at,deleted_at,is_playground,space_id,project_id,transport) VALUES (?1,'uid-b',?2,'Original task','completed',100,100,NULL,0,'other-b',NULL,'local')", rusqlite::params![same_id,dir.to_string_lossy()]).unwrap();
    drop(conn);
    let same_path = body_path(&s, same_id, &dir);
    std::fs::write(&same_path, body(same_id, false)).unwrap();
    enable(&s, &dir);
    let result = run_after_close(WbVariant::Ai).unwrap();
    assert_eq!(result["copied"], 2);
    assert_eq!(result["alreadyLinked"], 0);
    let conn = Connection::open(s.data().join("workbuddy.db")).unwrap();
    let same_space: String = conn
        .query_row(
            "SELECT space_id FROM sessions WHERE id=?1",
            [same_id],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(
        same_space, "other-b",
        "the unrelated target session stays in its original project"
    );
    let new_id: String = conn
        .query_row(
            "SELECT id FROM sessions WHERE user_id='uid-b' AND space_id!='other-b'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_ne!(new_id, same_id, "automatic mirror copies to the selected project instead of claiming an unrelated project's session");
    let new_space: String = conn
        .query_row(
            "SELECT space_id FROM sessions WHERE id=?1",
            [&new_id],
            |r| r.get(0),
        )
        .unwrap();
    assert_ne!(new_space, "other-b");
    let linked: String = std::fs::read_to_string(s.store().join("session_links.json")).unwrap();
    assert!(
        !linked.contains(same_id),
        "outside-project session must not be added to a link group"
    );
}

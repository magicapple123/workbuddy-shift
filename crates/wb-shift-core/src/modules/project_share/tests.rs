use super::*;
use rusqlite::Connection;
use std::ffi::OsString;

struct Sandbox {
    root: PathBuf,
    old_home: Option<OsString>,
}
impl Sandbox {
    fn new() -> Self {
        let root = std::env::temp_dir().join(format!(
            "wb-shift-project-share-{}",
            uuid::Uuid::new_v4().simple()
        ));
        std::fs::create_dir_all(&root).unwrap();
        let old_home = std::env::var_os(crate::modules::config::HOME_ENV_VAR);
        // Every test holds TEST_ENV_LOCK and redirects only the process to an isolated home.
        unsafe { std::env::set_var(crate::modules::config::HOME_ENV_VAR, &root) };
        Self { root, old_home }
    }
    fn data(&self) -> PathBuf {
        self.root.join(".workbuddy-ai")
    }
    fn store(&self) -> PathBuf {
        self.root.join(".workbuddy-shift")
    }
    fn project_dir(&self, name: &str) -> PathBuf {
        let p = self.root.join("workspaces").join(name);
        std::fs::create_dir_all(&p).unwrap();
        p
    }
}
impl Drop for Sandbox {
    fn drop(&mut self) {
        match self.old_home.take() {
            Some(v) => unsafe { std::env::set_var(crate::modules::config::HOME_ENV_VAR, v) },
            None => unsafe { std::env::remove_var(crate::modules::config::HOME_ENV_VAR) },
        }
        let _ = std::fs::remove_dir_all(&self.root);
    }
}
async fn lock() -> tokio::sync::MutexGuard<'static, ()> {
    crate::modules::TEST_ENV_LOCK.lock().await
}
fn body(cid: &str, extra: bool) -> String {
    let mut lines = vec![
        json!({"type":"user","sessionId":cid,"text":"test request one"}),
        json!({"type":"assistant","sessionId":cid,"text":"test answer one"}),
    ];
    if extra {
        lines.push(json!({"type":"user","sessionId":cid,"text":"test request two"}));
        lines.push(json!({"type":"assistant","sessionId":cid,"text":"test answer two"}));
    }
    lines
        .iter()
        .map(Value::to_string)
        .collect::<Vec<_>>()
        .join("\n")
        + "\n"
}
fn body_path(s: &Sandbox, cid: &str, _dir: &Path) -> PathBuf {
    // Keep fixture workspace directories relative and short on every platform.
    // A Windows temp root (drive + backslashes) is absolute; joining it below
    // `projects/` would escape the sandbox and exceed MAX_PATH. Session ids are
    // unique within each sandbox, so one fixed workspace directory is enough.
    let path = s
        .data()
        .join("projects")
        .join("ws-a")
        .join(format!("{cid}.jsonl"));
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    path
}
fn init(s: &Sandbox, with_dir: bool) {
    let db = s.data().join("workbuddy.db");
    std::fs::create_dir_all(db.parent().unwrap()).unwrap();
    let conn = Connection::open(db).unwrap();
    conn.execute_batch("
        CREATE TABLE sessions (id TEXT PRIMARY KEY,user_id TEXT NOT NULL,cwd TEXT,title TEXT,custom_title TEXT,status TEXT,created_at INTEGER,updated_at INTEGER,deleted_at INTEGER,is_playground INTEGER,space_id TEXT,project_id TEXT,transport TEXT);
        CREATE TABLE spaces (id TEXT PRIMARY KEY,user_id TEXT NOT NULL,device_id TEXT NOT NULL,name TEXT NOT NULL,primary_folder_path TEXT,create_folder_path TEXT,pinned INTEGER NOT NULL DEFAULT 0,sort_order INTEGER,status TEXT NOT NULL DEFAULT 'active',transport TEXT NOT NULL DEFAULT 'local',deleted_at INTEGER NOT NULL DEFAULT -1,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL,source_kind TEXT,last_activity_at INTEGER);
        CREATE TABLE space_folders (space_id TEXT NOT NULL,path TEXT NOT NULL,sort_order INTEGER NOT NULL DEFAULT 0,type TEXT NOT NULL DEFAULT 'local',PRIMARY KEY(space_id,path));
        CREATE TABLE edge_sync_mapping (session_id TEXT,conversation_id TEXT,msg_channel TEXT,created_at INTEGER);
    ").unwrap();
    if with_dir {
        std::fs::create_dir(s.data().join("projects")).unwrap();
    }
    let auth = s.data().join("auth").join("workbuddy-desktop-ai.info");
    std::fs::create_dir_all(auth.parent().unwrap()).unwrap();
    std::fs::write(auth, json!({"account":{"uid":"uid-a"}}).to_string()).unwrap();
    let accounts: Vec<Value> = ["a","b","c"].iter().map(|id| json!({"id":format!("acc-{id}"),"uid":format!("uid-{id}"),"variant":"ai","nickname":format!("User {id}"),"access_token":"fixture-only"})).collect();
    account::save_accounts_at(&account::accounts_file_in(&s.store()), &accounts).unwrap();
}
fn project(s: &Sandbox, owner: &str, id: &str, name: &str, root: &Path, with_bound: bool) {
    let conn = Connection::open(s.data().join("workbuddy.db")).unwrap();
    conn.execute("INSERT INTO spaces (id,user_id,device_id,name,primary_folder_path,pinned,status,transport,deleted_at,created_at,updated_at) VALUES (?1,?2,'device-fixture',?3,?4,0,'active','local',-1,1,1)", rusqlite::params![id,owner,name,root.to_string_lossy()]).unwrap();
    if with_bound {
        conn.execute(
            "INSERT INTO space_folders (space_id,path) VALUES (?1,?2)",
            rusqlite::params![id, root.to_string_lossy()],
        )
        .unwrap();
    }
}
fn task(s: &Sandbox, uid: &str, id: &str, title: &str, space: &str, root: &Path, extra: bool) {
    let conn = Connection::open(s.data().join("workbuddy.db")).unwrap();
    conn.execute("INSERT INTO sessions (id,user_id,cwd,title,status,created_at,updated_at,deleted_at,is_playground,space_id,project_id,transport) VALUES (?1,?2,?3,?4,'completed',100,100,NULL,0,?5,NULL,'local')", rusqlite::params![id,uid,root.to_string_lossy(),title,space]).unwrap();
    std::fs::write(body_path(s, id, root), body(id, extra)).unwrap();
}
fn set_auth(s: &Sandbox, uid: &str) {
    std::fs::write(
        s.data().join("auth").join("workbuddy-desktop-ai.info"),
        json!({"account":{"uid":uid}}).to_string(),
    )
    .unwrap();
}
fn rows(s: &Sandbox, uid: &str, space: &str) -> Vec<(String, Option<String>)> {
    let conn = Connection::open(s.data().join("workbuddy.db")).unwrap();
    let mut stmt = conn
        .prepare("SELECT id,space_id FROM sessions WHERE user_id=?1 ORDER BY id")
        .unwrap();
    stmt.query_map([uid], |r| Ok((r.get(0)?, r.get(1)?)))
        .unwrap()
        .map(Result::unwrap)
        .filter(|(_, sp): &(String, Option<String>)| {
            space.is_empty() || sp.as_deref() == Some(space)
        })
        .collect()
}
fn enable(_s: &Sandbox, root: &Path) {
    configure(WbVariant::Ai, json!({"enabled":true,"projects":[root]})).unwrap();
}

#[tokio::test]
async fn settings_fail_closed_and_disabled_is_noop() {
    let _guard = lock().await;
    let s = Sandbox::new();
    init(&s, true);
    let dir = s.project_dir("alpha");
    let dir_text = dir.to_string_lossy().to_string();
    assert!(!enabled(WbVariant::Ai).unwrap());
    assert_eq!(run_after_close(WbVariant::Ai).unwrap()["enabled"], false);
    assert_eq!(discover_projects(WbVariant::Ai).unwrap().len(), 0);
    assert!(configure(WbVariant::Ai, json!({"enabled":true,"projects":[dir_text]})).is_err());
    project(&s, "uid-a", "aid", "Alpha", &dir, true);
    assert_eq!(discover_projects(WbVariant::Ai).unwrap().len(), 1);
    enable(&s, &dir);
    assert_eq!(status().unwrap()["enabled"], true);
    let pass = run_after_close(WbVariant::Ai).unwrap();
    assert_eq!(pass["enabled"], true);
    assert_eq!(pass["conflicts"], 0);
    assert_eq!(
        rows(&s, "uid-b", "").len(),
        0,
        "empty source projects only mirror cards"
    );
    disable(WbVariant::Ai).unwrap();
    assert_eq!(status().unwrap()["enabled"], false);
    assert!(configure(WbVariant::Cn, json!({"enabled":true,"projects":[dir_text]})).is_err());
}

#[tokio::test]
async fn first_mirror_creates_independent_cards_idempotent_and_preserves_existing_target() {
    let _guard = lock().await;
    let s = Sandbox::new();
    init(&s, true);
    let dir = s.project_dir("alpha");
    let existing = s.project_dir("target-existing");
    project(&s, "uid-a", "aid", "Alpha", &dir, true);
    project(&s, "uid-b", "bid", "My B project", &existing, true);
    task(&s, "uid-a", "a1", "Original task", "aid", &dir, false);
    enable(&s, &dir);
    let first = run_after_close(WbVariant::Ai).unwrap();
    assert_eq!(first["copied"], 2);
    assert_eq!(first["synced"], 0);
    let conn = Connection::open(s.data().join("workbuddy.db")).unwrap();
    let new_b: String = conn
        .query_row(
            "SELECT id FROM spaces WHERE user_id='uid-b' AND name='Alpha'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    let new_c: String = conn
        .query_row(
            "SELECT id FROM spaces WHERE user_id='uid-c' AND name='Alpha'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(rows(&s, "uid-a", "aid").len(), 1);
    assert_eq!(rows(&s, "uid-b", &new_b).len(), 1);
    assert_eq!(rows(&s, "uid-c", &new_c).len(), 1);
    assert_eq!(rows(&s, "uid-b", "bid"), vec![]);
    assert!(conn
        .query_row(
            "SELECT primary_folder_path FROM spaces WHERE id='bid'",
            [],
            |r| r.get::<_, String>(0)
        )
        .unwrap()
        .contains("target-existing"));
    let source_before = rows(&s, "uid-a", "aid");
    set_auth(&s, "uid-b");
    let again = run_after_close(WbVariant::Ai).unwrap();
    assert_eq!(again["copied"], 0);
    assert_eq!(rows(&s, "uid-a", "aid"), source_before);
    assert_eq!(rows(&s, "uid-b", &new_b).len(), 1);
    assert_eq!(
        s.store()
            .join("backups/local-project-share")
            .read_dir()
            .unwrap()
            .count(),
        1
    );
}

#[tokio::test]
async fn later_turns_fast_forward_without_rewriting_newest_and_conflicts_are_kept() {
    let _guard = lock().await;
    let s = Sandbox::new();
    init(&s, true);
    let dir = s.project_dir("alpha");
    project(&s, "uid-a", "aid", "Alpha", &dir, true);
    task(&s, "uid-a", "a1", "Original task", "aid", &dir, false);
    enable(&s, &dir);
    run_after_close(WbVariant::Ai).unwrap();
    let before: BTreeMap<String, Vec<u8>> = {
        let conn = Connection::open(s.data().join("workbuddy.db")).unwrap();
        let mut st = conn
            .prepare("SELECT id FROM sessions WHERE user_id='uid-b' OR user_id='uid-c'")
            .unwrap();
        st.query_map([], |r| r.get::<_, String>(0))
            .unwrap()
            .map(Result::unwrap)
            .map(|id| {
                (
                    id.clone(),
                    std::fs::read(
                        crate::modules::session::find_project_jsonl_for_mirror_test(&id).unwrap(),
                    )
                    .unwrap(),
                )
            })
            .collect()
    };
    assert_eq!(before.len(), 2);
    let conn = Connection::open(s.data().join("workbuddy.db")).unwrap();
    let b: String = conn
        .query_row("SELECT id FROM sessions WHERE user_id='uid-b'", [], |r| {
            r.get(0)
        })
        .unwrap();
    let c: String = conn
        .query_row("SELECT id FROM sessions WHERE user_id='uid-c'", [], |r| {
            r.get(0)
        })
        .unwrap();
    let bfile = crate::modules::session::find_project_jsonl_for_mirror_test(&b).unwrap();
    let cfile = crate::modules::session::find_project_jsonl_for_mirror_test(&c).unwrap();
    std::fs::write(&cfile, body(&c, true)).unwrap();
    set_auth(&s, "uid-c");
    let report = run_after_close(WbVariant::Ai).unwrap();
    assert_eq!(report["conflicts"], 0);
    assert!(report["synced"].as_u64().unwrap() >= 1);
    assert_eq!(std::fs::read_to_string(&cfile).unwrap(), body(&c, true));
    assert_eq!(std::fs::read_to_string(&bfile).unwrap(), body(&b, true));
    assert!(before[&b].len() < std::fs::read(&bfile).unwrap().len());
    let afile = crate::modules::session::find_project_jsonl_for_mirror_test("a1").unwrap();
    assert_eq!(std::fs::read_to_string(&afile).unwrap(), body("a1", true));
    for (id, file, turn) in [
        ("a1", &afile, "A local new turn"),
        (b.as_str(), &bfile, "B local conflicting turn"),
    ] {
        let mut text = std::fs::read_to_string(file).unwrap();
        text.push_str(&json!({"type":"user","sessionId":id,"text":turn}).to_string());
        text.push_str(&format!(
            "\n{}\n",
            json!({"type":"assistant","sessionId":id,"text":"local answer"})
        ));
        std::fs::write(file, text).unwrap();
    }
    let protected_b = std::fs::read(&bfile).unwrap();
    let protected_a = std::fs::read(&afile).unwrap();
    set_auth(&s, "uid-a");
    let report = run_after_close(WbVariant::Ai).unwrap();
    assert_eq!(report["conflicts"], 1);
    assert!(report["warnings"][0]
        .as_str()
        .unwrap()
        .contains("未自动覆盖"));
    assert_eq!(std::fs::read(&bfile).unwrap(), protected_b);
    assert_eq!(std::fs::read(&afile).unwrap(), protected_a);
}

mod scope_tests;

//! Local project-card discovery and creation for explicit automatic sharing.
//! Existing cards are never rewritten. New cards belong to one saved account and
//! point at the same local directory; no cloud project service is involved.

use super::discovery::path_key;
use super::*;
use crate::modules::config::now_ms;
use rusqlite::Connection;

pub(super) fn table_columns(conn: &Connection, table: &str) -> BTreeSet<String> {
    let mut names = BTreeSet::new();
    let Ok(mut stmt) = conn.prepare(&format!("PRAGMA table_info({table})")) else {
        return names;
    };
    if let Ok(rows) = stmt.query_map([], |r| r.get::<_, String>(1)) {
        names.extend(rows.flatten());
    }
    names
}
pub(super) fn find_space(
    conn: &Connection,
    uid: &str,
    root: &str,
) -> Result<Option<String>, String> {
    let cols = table_columns(conn, "spaces");
    if !["id", "user_id", "transport"]
        .iter()
        .all(|c| cols.contains(*c))
    {
        return Err("目标项目表缺少必要字段".to_string());
    }
    let mut hits = Vec::new();
    let active_filter = if cols.contains("status") {
        " AND status='active'"
    } else {
        ""
    };
    let sql = format!("SELECT id FROM spaces WHERE user_id=?1 AND transport='local' AND COALESCE(deleted_at,-1)=-1{active_filter}");
    let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
    for id in stmt
        .query_map([uid], |r| r.get::<_, String>(0))
        .map_err(|e| e.to_string())?
        .flatten()
    {
        let primary = if cols.contains("primary_folder_path") {
            conn.query_row(
                "SELECT primary_folder_path FROM spaces WHERE id=?1",
                [&id],
                |r| r.get::<_, Option<String>>(0),
            )
            .ok()
            .flatten()
        } else {
            None
        };
        let effective = primary
            .filter(|p| Path::new(p.trim()).is_dir())
            .or_else(|| {
                let mut paths = BTreeSet::new();
                if !cols.is_empty() && table_columns(conn, "space_folders").contains("path") {
                    let typed = if table_columns(conn, "space_folders").contains("type") {
                        " AND type='local'"
                    } else {
                        ""
                    };
                    if let Ok(mut f) = conn.prepare(&format!(
                        "SELECT path FROM space_folders WHERE space_id=?1{typed}"
                    )) {
                        if let Ok(rows) = f.query_map([&id], |r| r.get::<_, Option<String>>(0)) {
                            for p in rows.flatten().flatten() {
                                if Path::new(p.trim()).is_dir() {
                                    paths.insert(path_key(&p));
                                }
                            }
                        }
                    }
                }
                (paths.len() == 1).then(|| paths.pop_first()).flatten()
            });
        if effective
            .as_deref()
            .is_some_and(|p| path_key(p) == path_key(root))
        {
            hits.push(id);
        }
    }
    if hits.len() > 1 {
        return Err(format!("目标账号有多个本地项目绑定同一目录：{root}"));
    }
    Ok(hits.pop())
}

pub(super) fn ensure_space(
    conn: &Connection,
    uid: &str,
    source: &LocalProject,
) -> Result<String, String> {
    if let Some(id) = find_space(conn, uid, &source.root)? {
        return Ok(id);
    }
    let cols = table_columns(conn, "spaces");
    for required in [
        "id",
        "user_id",
        "device_id",
        "name",
        "primary_folder_path",
        "status",
        "transport",
        "pinned",
        "deleted_at",
        "created_at",
        "updated_at",
    ] {
        if !cols.contains(required) {
            return Err(format!("创建目标项目缺少字段 {required}，未改登录态"));
        }
    }
    let id = uuid::Uuid::new_v4().to_string();
    let now = now_ms();
    let tx = conn
        .unchecked_transaction()
        .map_err(|e| format!("创建目标项目失败：{e}"))?;
    tx.execute(
        "INSERT INTO spaces (id,user_id,device_id,name,primary_folder_path,pinned,status,transport,deleted_at,created_at,updated_at) \
         VALUES (?1,?2,?3,?4,?5,?6,'active','local',-1,?7,?7)",
        rusqlite::params![id, uid, source.device_id, source.name, source.root, source.pinned, now],
    ).map_err(|e| format!("创建目标项目失败，未改登录态：{e}"))?;
    let folder_cols = table_columns(&tx, "space_folders");
    if ["space_id", "path"]
        .iter()
        .all(|c| folder_cols.contains(*c))
    {
        let typed = folder_cols.contains("type");
        let sorted = folder_cols.contains("sort_order");
        for (path, order) in &source.folders {
            let sql = match (typed, sorted) {
                (true,true) => "INSERT OR IGNORE INTO space_folders (space_id,path,sort_order,type) VALUES (?1,?2,?3,'local')",
                (true,false) => "INSERT OR IGNORE INTO space_folders (space_id,path,type) VALUES (?1,?2,'local')",
                (false,true) => "INSERT OR IGNORE INTO space_folders (space_id,path,sort_order) VALUES (?1,?2,?3)",
                (false,false) => "INSERT OR IGNORE INTO space_folders (space_id,path) VALUES (?1,?2)",
            };
            let outcome = match (typed, sorted) {
                (true, true) | (false, true) => tx.execute(sql, rusqlite::params![id, path, order]),
                _ => tx.execute(sql, rusqlite::params![id, path]),
            };
            outcome.map_err(|e| format!("保存目标项目目录失败，未改登录态：{e}"))?;
        }
    }
    tx.commit()
        .map_err(|e| format!("创建目标项目失败，未改登录态：{e}"))?;
    Ok(id)
}

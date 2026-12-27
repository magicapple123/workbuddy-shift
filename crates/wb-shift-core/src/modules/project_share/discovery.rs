//! Read-only discovery of WorkBuddy AI's local project cards and account-scoped
//! reconciliation ledgers. Native cloud projects are deliberately excluded.

use super::*;

fn table_columns(conn: &Connection, table: &str) -> BTreeSet<String> {
    let mut out = BTreeSet::new();
    let Ok(mut stmt) = conn.prepare(&format!("PRAGMA table_info({table})")) else {
        return out;
    };
    if let Ok(rows) = stmt.query_map([], |r| r.get::<_, String>(1)) {
        out.extend(rows.flatten());
    }
    out
}

pub(super) fn open_db_read(path: &Path) -> Result<Connection, String> {
    if !path.is_file() {
        return Err("尚未找到 WorkBuddy 国际版数据库".to_string());
    }
    let conn = Connection::open_with_flags(
        path,
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY | rusqlite::OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )
    .map_err(|e| format!("读取 WorkBuddy 本地项目数据库失败：{e}"))?;
    conn.busy_timeout(std::time::Duration::from_secs(5))
        .map_err(|e| format!("读取 WorkBuddy 本地项目数据库失败：{e}"))?;
    Ok(conn)
}

pub(super) fn path_key(text: &str) -> String {
    let canonical =
        std::fs::canonicalize(text.trim()).unwrap_or_else(|_| PathBuf::from(text.trim()));
    canonical
        .to_string_lossy()
        .trim_end_matches(['/', '\\'])
        .replace('\\', "/")
        .to_lowercase()
}

fn absolute_existing_dir(text: &str) -> bool {
    let path = Path::new(text.trim());
    path.is_absolute() && path.is_dir()
}

fn local_folders(
    conn: &Connection,
    columns: &BTreeSet<String>,
    space_id: &str,
) -> Vec<(String, i64)> {
    if !columns.contains("path") || !columns.contains("space_id") {
        return Vec::new();
    }
    let sorted = columns.contains("sort_order");
    let typed = columns.contains("type");
    let sql = match (sorted, typed) {
        (true, true) => "SELECT path,sort_order FROM space_folders WHERE space_id=?1 AND type='local' ORDER BY sort_order",
        (true, false) => "SELECT path,sort_order FROM space_folders WHERE space_id=?1 ORDER BY sort_order",
        (false, true) => "SELECT path,0 FROM space_folders WHERE space_id=?1 AND type='local'",
        (false, false) => "SELECT path,0 FROM space_folders WHERE space_id=?1",
    };
    let mut out = Vec::new();
    let mut seen = BTreeSet::new();
    let Ok(mut stmt) = conn.prepare(sql) else {
        return out;
    };
    let Ok(rows) = stmt.query_map([space_id], |r| {
        Ok((r.get::<_, Option<String>>(0)?, r.get::<_, Option<i64>>(1)?))
    }) else {
        return out;
    };
    for (path, order) in rows.flatten() {
        let Some(path) = path.filter(|p| absolute_existing_dir(p)) else {
            continue;
        };
        let path = std::fs::canonicalize(path.trim())
            .unwrap_or_else(|_| PathBuf::from(path.trim()))
            .to_string_lossy()
            .to_string();
        if seen.insert(path_key(&path)) {
            out.push((path, order.unwrap_or(0)));
        }
    }
    out
}

pub(super) fn scan_projects(conn: &Connection) -> Result<Vec<LocalProject>, String> {
    let columns = table_columns(conn, "spaces");
    for required in [
        "id",
        "user_id",
        "name",
        "device_id",
        "transport",
        "deleted_at",
    ] {
        if !columns.contains(required) {
            return Err("当前 WorkBuddy 本地项目表缺少必要字段，暂不支持自动共享".to_string());
        }
    }
    let folder_columns = table_columns(conn, "space_folders");
    let native_filter = if columns.contains("project_id") {
        " AND (project_id IS NULL OR trim(project_id)='')"
    } else {
        ""
    };
    let active_filter = if columns.contains("status") {
        " AND status='active'"
    } else {
        ""
    };
    let optional = |name: &str, fallback: &str| {
        if columns.contains(name) {
            name.to_string()
        } else {
            fallback.to_string()
        }
    };
    let sql = format!(
        "SELECT id,user_id,name,device_id,{},{},{},{},{},{} FROM spaces \
         WHERE transport='local' AND COALESCE(deleted_at,-1)=-1 {native_filter}{active_filter} \
         ORDER BY name,id",
        optional("primary_folder_path", "NULL"),
        optional("create_folder_path", "NULL"),
        optional("source_kind", "NULL"),
        optional("sort_order", "NULL"),
        optional("pinned", "0"),
        optional("last_activity_at", "NULL"),
    );
    let mut stmt = conn
        .prepare(&sql)
        .map_err(|e| format!("读取本地项目失败：{e}"))?;
    let rows = stmt
        .query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, String>(3)?,
                r.get::<_, Option<String>>(4)?,
                r.get::<_, Option<String>>(5)?,
                r.get::<_, Option<String>>(6)?,
                r.get::<_, Option<i64>>(7)?,
                r.get::<_, Option<i64>>(8)?,
                r.get::<_, Option<i64>>(9)?,
            ))
        })
        .map_err(|e| format!("读取本地项目失败：{e}"))?;
    let mut out = Vec::new();
    for row in rows {
        let (id, uid, name, device, primary, _create, _kind, _sort_order, pinned, _activity) =
            row.map_err(|e| format!("读取本地项目失败：{e}"))?;
        let name = name.trim().to_string();
        if id.trim().is_empty()
            || uid.trim().is_empty()
            || device.trim().is_empty()
            || name.is_empty()
        {
            continue;
        }
        let mut folders = local_folders(conn, &folder_columns, &id);
        // Prefer a real primary directory. On older layouts with no primary, only a
        // single unambiguous local folder is safe to treat as the project root.
        let root = primary
            .as_deref()
            .filter(|p| absolute_existing_dir(p))
            .map(|p| std::fs::canonicalize(p.trim()).unwrap_or_else(|_| PathBuf::from(p.trim())))
            .or_else(|| {
                let keys = folders
                    .iter()
                    .map(|(p, _)| path_key(p))
                    .collect::<BTreeSet<_>>();
                (keys.len() == 1)
                    .then(|| folders.first().map(|(p, _)| PathBuf::from(p)))
                    .flatten()
            });
        let Some(root) = root else { continue };
        let root = root.to_string_lossy().to_string();
        if folders.is_empty() || !folders.iter().any(|(p, _)| path_key(p) == path_key(&root)) {
            folders.push((root.clone(), 0));
        }
        out.push(LocalProject {
            id,
            uid,
            name,
            root,
            device_id: device,
            folders,
            pinned: pinned.unwrap_or(0),
        });
    }
    Ok(out)
}

pub(super) fn inventory(conn: &Connection, accounts: &[Value]) -> Result<Vec<Value>, String> {
    let by_uid = accounts_map(accounts);
    let mut grouped: BTreeMap<String, Vec<LocalProject>> = BTreeMap::new();
    for p in scan_projects(conn)? {
        if by_uid.contains_key(&p.uid) {
            grouped.entry(path_key(&p.root)).or_default().push(p);
        }
    }
    Ok(grouped
        .into_values()
        .map(|owners| {
            let first = &owners[0];
            json!({
                "name": first.name,
                "root": first.root,
                "accounts": owners.iter().map(|owner| {
                    let account = &by_uid[&owner.uid];
                    json!({"uid": owner.uid, "accountName": account::account_display_name(account)})
                }).collect::<Vec<_>>()
            })
        })
        .collect())
}

pub(super) fn recent_reports(path: &Path, limit: usize) -> Result<Vec<Value>, String> {
    if !path.exists() {
        return Ok(Vec::new());
    }
    let text =
        std::fs::read_to_string(path).map_err(|e| format!("读取本地项目共享记录失败：{e}"))?;
    Ok(text
        .lines()
        .rev()
        .filter_map(|line| serde_json::from_str::<Value>(line).ok())
        .filter_map(|event| event.get("report").cloned())
        .take(limit.clamp(1, 30))
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .collect())
}

pub(super) fn record_report(root: &Path, event: &str, report: &Value) -> Result<(), String> {
    use std::io::Write;
    std::fs::create_dir_all(root).map_err(|e| format!("创建共享记录目录失败：{e}"))?;
    let path = root.join(JOURNAL);
    let line = json!({"event": event, "variant": "ai", "report": report}).to_string();
    let mut file = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(&path)
        .map_err(|e| format!("写本地项目共享记录失败：{e}"))?;
    writeln!(file, "{line}").map_err(|e| format!("写本地项目共享记录失败：{e}"))?;
    // Receipts are useful for recent diagnosis, not an unbounded data store.
    if file.metadata().is_ok_and(|m| m.len() > 128 * 1024) {
        drop(file);
        let keep: Vec<String> = std::fs::read_to_string(&path)
            .map_err(|e| format!("整理本地项目共享记录失败：{e}"))?
            .lines()
            .rev()
            .filter(|s| serde_json::from_str::<Value>(s).is_ok())
            .take(80)
            .map(str::to_string)
            .collect::<Vec<_>>()
            .into_iter()
            .rev()
            .collect();
        let mut content = keep.join("\n");
        content.push('\n');
        atomic_write(&path, &content).map_err(|e| format!("整理本地项目共享记录失败：{e}"))?;
    }
    Ok(())
}

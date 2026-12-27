//! Sandbox-friendly reconciliation primitives and switch-time orchestration.

use super::discovery::{open_db_read, record_report, scan_projects};
use super::projects::{ensure_space, find_space};
use super::*;
use crate::modules::session::{self, CopyOptions, SessionPaths, SyncSelection};
use crate::modules::session_link::SyncMode;
use rusqlite::Connection;
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;

/// One account's pre-copy local-project session IDs, grouped per selected root.
type RootSessions = Vec<(String, Vec<String>)>;
type ProjectSnapshots = Vec<RootSessions>;

struct Mirror<'a> {
    store: &'a Path,
    paths: SessionPaths,
    catch_up_groups: Vec<RootGroup>,
}

impl<'a> Mirror<'a> {
    fn current(&mut self, accounts: &[Value]) -> Result<Value, String> {
        let policy = load_policy(self.store)?;
        let started = crate::modules::config::now_ms();
        let mut report = json!({
            "enabled": true,
            "copied": 0,
            "synced": 0,
            "alreadyLinked": 0,
            "conflicts": 0,
            "warnings": [],
            "startedAt": started
        });
        if !policy.enabled {
            report["enabled"] = json!(false);
            report["finishedAt"] = json!(crate::modules::config::now_ms());
            return Ok(report);
        }
        let departure = session::current_user_uid_at(&self.paths.auth_file).ok_or_else(|| {
            "无法确认刚退出的 WorkBuddy 国际版账号；共享未执行，未改登录态".to_string()
        })?;
        report["sourceUid"] = json!(departure);
        let registered: BTreeSet<String> = accounts.iter().map(uid_of).collect();
        if !registered.contains(&departure) {
            return Err(
                "当前退出账号不在国际版账号库中，无法安全确认本地项目归属；未改登录态".to_string(),
            );
        }
        if !session::session_copy_supported_at(&self.paths.data_root) {
            return Err("当前 WorkBuddy 国际版会话布局不支持自动镜像；未改登录态".to_string());
        }
        let mut selected = selected_roots(
            &scan_projects(&open_db_read(&self.paths.workbuddy_db())?)?,
            &policy,
            &registered,
        )?;
        if selected.is_empty() {
            report["finishedAt"] = json!(crate::modules::config::now_ms());
            return Ok(report);
        }
        // The caller holds the edition-wide operation lock from before the
        // snapshots through the final catch-up. No credential lock is held here.
        if session::current_user_uid_at(&self.paths.auth_file).as_deref()
            != Some(departure.as_str())
        {
            return Err("共享期间登录态发生变化，取消本次写入；未改登录态".to_string());
        }
        // Only linked groups active in one of these selected project cards
        // may be automatically fast-forwarded; this snapshot is also used
        // after creating cards/copies for the final catch-up phase.
        self.catch_up_groups = selected.clone();
        report["accounts"] = json!(accounts.len().saturating_sub(1));
        report["projects"] = json!(selected.len());
        // Read all pre-existing project-bound sessions before creating copies.
        let snapshots = self.session_snapshots(&mut selected)?;
        let backup = self.backup_before_project_write(&selected, accounts, started)?;
        report["backup"] = json!(backup);
        let mut linked = BTreeSet::new();
        self.mirror_copies(accounts, &selected, &snapshots, &mut linked, &mut report)?;
        self.catch_up(accounts, &linked, &mut report)?;
        if session::current_user_uid_at(&self.paths.auth_file).as_deref()
            != Some(departure.as_str())
        {
            return Err("共享期间登录态发生变化，取消本次认证切换；未改登录态".to_string());
        }
        report["finishedAt"] = json!(crate::modules::config::now_ms());
        Ok(report)
    }

    fn session_snapshots(&self, roots: &mut [RootGroup]) -> Result<ProjectSnapshots, String> {
        let conn = open_db_read(&self.paths.workbuddy_db())?;
        let mut out = Vec::new();
        for group in roots.iter_mut() {
            // Re-resolve using the exact IDs read in the same snapshot.
            let mut group_rows = Vec::new();
            for owner in &mut group.owners {
                let target_id = find_space(&conn, &owner.uid, &owner.root)?
                    .ok_or_else(|| "共享项目表在预检期间改变，取消自动镜像".to_string())?;
                owner.id = target_id.clone();
                let mut stmt = conn
                    .prepare(
                        "SELECT id FROM sessions WHERE user_id=?1 AND space_id=?2 \
                     AND transport='local' AND deleted_at IS NULL \
                     AND COALESCE(is_playground,0)=0 ORDER BY created_at,id",
                    )
                    .map_err(|e| format!("无法读取本地项目会话：{e}"))?;
                let ids = stmt
                    .query_map(rusqlite::params![&owner.uid, &target_id], |r| {
                        r.get::<_, String>(0)
                    })
                    .map_err(|e| format!("无法读取本地项目会话：{e}"))?
                    .collect::<Result<Vec<_>, _>>()
                    .map_err(|e| format!("无法读取本地项目会话：{e}"))?;
                group_rows.push((owner.uid.clone(), ids));
            }
            out.push(group_rows);
        }
        Ok(out)
    }

    fn backup_before_project_write(
        &self,
        roots: &[RootGroup],
        accounts: &[Value],
        started: i64,
    ) -> Result<Option<String>, String> {
        let conn = open_db_read(&self.paths.workbuddy_db())?;
        let mut needed = false;
        for group in roots {
            for peer in accounts_map(accounts).keys() {
                if find_space(&conn, peer, &group.root)?.is_none() {
                    needed = true;
                }
            }
        }
        if !needed {
            return Ok(None);
        }
        let dir = self.store.join("backups").join("local-project-share");
        std::fs::create_dir_all(&dir).map_err(|e| format!("无法创建共享备份目录：{e}"))?;
        let dest = dir.join(format!("ai-{started}-{}.db", uuid::Uuid::new_v4().simple()));
        session::snapshot_workbuddy_db(&self.paths.workbuddy_db(), &dest)
            .map_err(|e| format!("本地项目共享前备份数据库失败：{e}"))?;
        Ok(Some(dest.to_string_lossy().to_string()))
    }

    fn mirror_copies(
        &self,
        accounts: &[Value],
        roots: &[RootGroup],
        snapshots: &[RootSessions],
        linked: &mut BTreeSet<String>,
        report: &mut Value,
    ) -> Result<(), String> {
        let by_uid = accounts_map(accounts);
        let departure = report["sourceUid"].as_str().unwrap_or("").to_string();
        {
            let conn = Connection::open(self.paths.workbuddy_db())
                .map_err(|e| format!("打开目标项目数据库失败：{e}"))?;
            conn.busy_timeout(std::time::Duration::from_secs(5))
                .map_err(|e| e.to_string())?;
            for group in roots {
                let seed = group
                    .owners
                    .iter()
                    .find(|p| p.uid == departure)
                    .unwrap_or(&group.owners[0]);
                for uid in by_uid.keys() {
                    ensure_space(&conn, uid, seed)?;
                }
            }
        }
        for (group, rows) in roots.iter().zip(snapshots) {
            for (uid, ids) in rows {
                if ids.is_empty() {
                    continue;
                }
                let source = &by_uid[uid];
                let mut scoped_ids = Vec::new();
                for id in ids {
                    if session::mirror_session_in_local_project(uid, id, &group.root)? {
                        scoped_ids.push(id.clone());
                    }
                }
                if scoped_ids.is_empty() {
                    continue;
                }
                for target_uid in by_uid.keys() {
                    if target_uid == uid {
                        continue;
                    }
                    let target = &by_uid[target_uid];
                    let dest = {
                        let conn = open_db_read(&self.paths.workbuddy_db())?;
                        find_space(&conn, target_uid, &group.root)?.ok_or_else(|| {
                            format!(
                                "本地项目「{}」的目标账号缺少独立项目卡，未复制会话",
                                group.owners[0].name
                            )
                        })?
                    };
                    let opts = CopyOptions::new(false, false)
                        .with_confirm_large_sessions(false)
                        .with_mirror_root(group.root.clone())
                        .with_target_space_id(dest);
                    let outcome =
                        session::copy_sessions_mirror_held_lock(source, target, &scoped_ids, opts);
                    let result = outcome.map_err(|e| {
                        format!(
                            "本地项目「{}」暂未共享该会话，尚未切换账号：{e}",
                            group.owners[0].name
                        )
                    })?;
                    if result.get("needsRecovery").and_then(Value::as_bool) == Some(true)
                        || result
                            .get("errors")
                            .and_then(Value::as_array)
                            .is_some_and(|a| !a.is_empty())
                        || result
                            .get("needsConfirm")
                            .and_then(Value::as_array)
                            .is_some_and(|a| !a.is_empty())
                        || result
                            .get("auxFailed")
                            .and_then(Value::as_array)
                            .is_some_and(|a| !a.is_empty())
                        || result.get("canIgnoreAux").and_then(Value::as_bool) == Some(true)
                    {
                        return Err(format!(
                            "本地项目「{}」存在未完成的复制，尚未切换账号；请再次切号以恢复",
                            group.owners[0].name
                        ));
                    }
                    let copied = result
                        .get("copied")
                        .and_then(Value::as_array)
                        .map_or(0, Vec::len);
                    let existing = result
                        .get("alreadyLinked")
                        .and_then(Value::as_array)
                        .map_or(0, Vec::len);
                    if copied + existing != ids.len() {
                        return Err(format!(
                            "本地项目「{}」复制确认数量不符，尚未切换账号",
                            group.owners[0].name
                        ));
                    }
                    for key in ["copied", "alreadyLinked"] {
                        for item in result
                            .get(key)
                            .and_then(Value::as_array)
                            .cloned()
                            .unwrap_or_default()
                        {
                            let id =
                                item.get("groupId").and_then(Value::as_str).ok_or_else(|| {
                                    "本地项目复制回执缺少会话关联编号，尚未切换账号".to_string()
                                })?;
                            linked.insert(id.to_string());
                        }
                    }
                    let count = report["copied"].as_u64().unwrap_or(0) + copied as u64;
                    report["copied"] = json!(count);
                    report["alreadyLinked"] =
                        json!(report["alreadyLinked"].as_u64().unwrap_or(0) + existing as u64);
                }
            }
        }
        Ok(())
    }

    fn catch_up(
        &self,
        accounts: &[Value],
        linked: &BTreeSet<String>,
        report: &mut Value,
    ) -> Result<(), String> {
        if linked.is_empty() {
            return Ok(());
        }
        let mut previews: Vec<(String, String, Vec<Value>)> = Vec::new();
        let mut edges: BTreeMap<String, Vec<(String, String, String)>> = BTreeMap::new();
        let mut titles: BTreeMap<String, String> = BTreeMap::new();
        let mut scoped: BTreeSet<String> = BTreeSet::new();
        for src in accounts {
            for dst in accounts {
                let source = uid_of(src);
                let target = uid_of(dst);
                if source == target {
                    continue;
                }
                let p = session::session_links_preview_cross(src, dst)
                    .map_err(|e| format!("无法检查会话能否安全追平，尚未切换账号：{e}"))?;
                if p.get("supported").and_then(Value::as_bool) == Some(false) {
                    return Err("当前国际版会话结构不支持自动追平，尚未切换账号".to_string());
                }
                if p.get("storeStatus").and_then(Value::as_str) != Some("ready") {
                    return Err("无法读取会话关联记录，尚未切换账号；请检查关联记录".to_string());
                }
                let groups = p
                    .get("groups")
                    .and_then(Value::as_array)
                    .cloned()
                    .unwrap_or_default();
                let mut scoped_groups = Vec::new();
                for group in &groups {
                    let Some(id) = group.get("groupId").and_then(Value::as_str) else {
                        continue;
                    };
                    if !linked.contains(id) {
                        continue;
                    }
                    // Catch-up only applies when both active members belong to
                    // a selected local project. A member moved to another project
                    // is left untouched; never move or overwrite it silently.
                    let Some(source_session) = group
                        .get("source")
                        .and_then(|v| v.get("sessionId"))
                        .and_then(Value::as_str)
                    else {
                        continue;
                    };
                    let Some(target_session) = group
                        .get("target")
                        .and_then(|v| v.get("sessionId"))
                        .and_then(Value::as_str)
                    else {
                        continue;
                    };
                    let mut in_selected = false;
                    for root_group in &self.catch_up_groups {
                        let source_ok = session::mirror_session_in_local_project(
                            &source,
                            source_session,
                            &root_group.root,
                        )?;
                        let target_ok = session::mirror_session_in_local_project(
                            &target,
                            target_session,
                            &root_group.root,
                        )?;
                        if source_ok && target_ok {
                            in_selected = true;
                            break;
                        }
                    }
                    if !in_selected {
                        continue;
                    }
                    scoped.insert(id.to_string());
                    scoped_groups.push(group.clone());
                    let verdict = group
                        .get("verdict")
                        .and_then(Value::as_str)
                        .unwrap_or("unknown");
                    edges.entry(id.to_string()).or_default().push((
                        source.clone(),
                        target.clone(),
                        verdict.to_string(),
                    ));
                    if let Some(title) = group
                        .get("title")
                        .and_then(Value::as_str)
                        .filter(|t| !t.trim().is_empty())
                    {
                        titles.insert(id.to_string(), title.to_string());
                    }
                }
                previews.push((source, target, scoped_groups));
            }
        }
        let mut conflicts = BTreeSet::new();
        let mut newest: BTreeMap<String, BTreeSet<String>> = BTreeMap::new();
        for id in linked {
            if !scoped.contains(id) {
                continue;
            }
            let pairs = edges.get(id).cloned().unwrap_or_default();
            // An auto-mirror group may initially contain only one owner and one
            // peer. Other account pairs are separate groups until joined later.
            // Check every ordered pair among *this group's* known members, not
            // unrelated accounts that don't participate in the group.
            let members: BTreeSet<&str> = pairs
                .iter()
                .flat_map(|(src, dst, _)| [src.as_str(), dst.as_str()])
                .collect();
            let expected = members
                .len()
                .saturating_mul(members.len().saturating_sub(1));
            if members.len() < 2
                || pairs.len() != expected
                || pairs
                    .iter()
                    .any(|(_, _, v)| v == "diverge" || v == "unknown")
            {
                conflicts.insert(id.clone());
                continue;
            }
            let behind: BTreeSet<&str> = pairs
                .iter()
                .filter(|(_, _, v)| v == "fastForward")
                .map(|(_, dst, _)| dst.as_str())
                .collect();
            let sources: BTreeSet<String> = pairs
                .iter()
                .filter(|(_, _, v)| v == "fastForward")
                .map(|(src, _, _)| src.clone())
                .collect();
            newest.insert(
                id.clone(),
                sources
                    .into_iter()
                    .filter(|uid| !behind.contains(uid.as_str()))
                    .collect(),
            );
        }
        let mut tasks: BTreeMap<(String, String), Vec<SyncSelection>> = BTreeMap::new();
        let mut assigned: BTreeMap<String, BTreeSet<String>> = BTreeMap::new();
        for (source, target, groups) in &previews {
            for group in groups {
                let Some(id) = group.get("groupId").and_then(Value::as_str) else {
                    continue;
                };
                if !scoped.contains(id)
                    || conflicts.contains(id)
                    || group.get("verdict").and_then(Value::as_str) != Some("fastForward")
                {
                    continue;
                }
                if !newest.get(id).is_some_and(|s| s.contains(source)) {
                    continue;
                }
                if assigned.entry(id.to_string()).or_default().contains(target) {
                    continue;
                }
                let Some(token) = group.get("previewToken").and_then(Value::as_str) else {
                    return Err("无法保存自动追平校验凭据，尚未切换账号".to_string());
                };
                tasks
                    .entry((source.clone(), target.clone()))
                    .or_default()
                    .push(SyncSelection {
                        group_id: id.to_string(),
                        preview_token: token.to_string(),
                        mode: SyncMode::FastForward,
                    });
                assigned
                    .entry(id.to_string())
                    .or_default()
                    .insert(target.clone());
            }
        }
        let by_uid = accounts_map(accounts);
        for ((source, target), selections) in tasks {
            let expected = selections.len();
            let outcome = session::sync_sessions_mirror_held_lock(
                &by_uid[&source],
                &by_uid[&target],
                &selections,
            );
            let outcome =
                outcome.map_err(|e| format!("本地项目会话自动追平失败，尚未切换账号：{e}"))?;
            if outcome.get("needsRecovery").and_then(Value::as_bool) == Some(true)
                || outcome
                    .get("errors")
                    .and_then(Value::as_array)
                    .is_some_and(|a| !a.is_empty())
                || outcome
                    .get("skipped")
                    .and_then(Value::as_array)
                    .is_some_and(|a| !a.is_empty())
                || outcome
                    .get("needsConfirm")
                    .and_then(Value::as_array)
                    .is_some_and(|a| !a.is_empty())
                || outcome
                    .get("retryableRecovery")
                    .and_then(Value::as_u64)
                    .is_some_and(|n| n > 0)
            {
                return Err(
                    "本地项目会话追平未完成，尚未切换账号；请在关联会话检查或重新切号".to_string(),
                );
            }
            let synced = outcome
                .get("synced")
                .and_then(Value::as_array)
                .map_or(0, Vec::len);
            if synced != expected {
                return Err("本地项目会话追平确认数量不符，尚未切换账号".to_string());
            }
            report["synced"] = json!(report["synced"].as_u64().unwrap_or(0) + synced as u64);
        }
        let mut warnings = BTreeSet::new();
        for id in &conflicts {
            let title = titles.get(id).map(String::as_str).unwrap_or("未命名会话");
            warnings.insert(format!("会话「{title}」在多个账号内容不一致或无法验证，未自动覆盖；请在「关联会话」手动处理"));
        }
        report["conflicts"] = json!(conflicts.len());
        report["warnings"] = json!(warnings);
        Ok(())
    }
}

fn run_pass(variant: WbVariant, home: &Path, store: &Path) -> Result<Value, String> {
    let accounts = accounts_for_variant(
        &account::load_accounts_at(&account::accounts_file_in(store)),
        variant,
    );
    let _ = home;
    let mut mirror = Mirror {
        store,
        paths: SessionPaths::for_variant(variant),
        catch_up_groups: Vec::new(),
    };
    let _ops_lock =
        crate::modules::session_link::try_acquire_variant_ops_lock(&mirror.paths, variant)
            .map_err(|e| format!("{e}；未改登录态，请再次切号"))?;
    let report = mirror.current(&accounts)?;
    record_report(store, "auto_project_share", &report)?;
    Ok(report)
}

/// Only called after WorkBuddy closed, before any credentials are changed.
/// Non-AI editions and disabled policy do no I/O beyond checking the switch.
pub fn run_after_close(variant: WbVariant) -> Result<Value, String> {
    if variant != WbVariant::Ai {
        return Ok(
            json!({"enabled": false, "copied": 0, "synced": 0, "conflicts": 0, "warnings": []}),
        );
    }
    if !enabled(variant)? {
        return Ok(
            json!({"enabled": false, "copied": 0, "synced": 0, "conflicts": 0, "warnings": []}),
        );
    }
    let home = crate::modules::config::home_dir();
    let store = store_dir();
    run_pass(variant, &home, &store).map_err(|e| {
        let _ = record_report(&store, "auto_project_share_failed", &json!({"error": e}));
        e
    })
}

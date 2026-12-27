//! Opt-in mirror of explicitly selected **local** WorkBuddy AI projects.
//!
//! This is separate from `workbuddy_projects` (account-private cloud projects).
//! Each saved AI account gets its own local project card and session copies,
//! joined by Shift's existing copy/sync ledger. Reconciliation runs on a client
//! switch, after WorkBuddy closes and before credentials change. It is not live
//! shared storage and never edits an existing target project definition.
//!
//! Disabling does not delete projects, sessions, backups or links. Large files
//! requiring confirmation, unavailable storage and incomplete writes pause the
//! switch before authentication is changed. Divergent conversation copies are
//! reported and left for explicit manual resolution; they are never overwritten.
//! Cloud projects, plan tables, drive assets, connector authorization, account
//! memory/model settings and run activity are outside this feature.

use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};

use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::modules::account;
use crate::modules::config::{atomic_write, store_dir};
use crate::modules::session::SessionPaths;
use crate::modules::variant::WbVariant;

mod discovery;
mod projects;
mod run;

pub use run::run_after_close;

/// Read-only project-root identity shared with session scope guards.
pub(crate) fn root_key(path: &str) -> String {
    discovery::path_key(path)
}

const POLICY: &str = "local-project-share.json";
const JOURNAL: &str = "local-project-share.jsonl";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Policy {
    schema_version: u32,
    enabled: bool,
    /// Project root directories explicitly chosen by the user.
    projects: Vec<String>,
}

impl Default for Policy {
    fn default() -> Self {
        Self {
            schema_version: 1,
            enabled: false,
            projects: Vec::new(),
        }
    }
}

#[derive(Debug, Clone)]
struct LocalProject {
    id: String,
    uid: String,
    name: String,
    root: String,
    device_id: String,
    folders: Vec<(String, i64)>,
    pinned: i64,
}

#[derive(Debug, Clone)]
struct RootGroup {
    root: String,
    owners: Vec<LocalProject>,
}

fn policy_file(root: &Path) -> PathBuf {
    root.join(POLICY)
}

fn load_policy(root: &Path) -> Result<Policy, String> {
    let path = policy_file(root);
    if !path.exists() {
        return Ok(Policy::default());
    }
    let text =
        std::fs::read_to_string(path).map_err(|e| format!("读取本地项目共享设置失败：{e}"))?;
    let policy: Policy =
        serde_json::from_str(&text).map_err(|e| format!("解析本地项目共享设置失败：{e}"))?;
    if policy.schema_version != 1 {
        return Err(format!(
            "不支持的本地项目共享设置版本：{}",
            policy.schema_version
        ));
    }
    Ok(policy)
}

fn save_policy(root: &Path, policy: &Policy) -> Result<(), String> {
    if policy.schema_version != 1 {
        return Err("无效的本地项目共享设置版本".to_string());
    }
    std::fs::create_dir_all(root).map_err(|e| format!("创建共享设置目录失败：{e}"))?;
    let mut content = serde_json::to_string_pretty(policy).map_err(|e| e.to_string())?;
    content.push('\n');
    atomic_write(&policy_file(root), &content).map_err(|e| format!("保存本地项目共享设置失败：{e}"))
}

/// Cheap, fail-closed check made before a switch closes WorkBuddy.
pub fn enabled(variant: WbVariant) -> Result<bool, String> {
    if variant != WbVariant::Ai {
        return Ok(false);
    }
    let policy = load_policy(&store_dir())?;
    if policy.enabled && policy.projects.is_empty() {
        return Err("本地项目自动共享已启用但没有选择项目；请重新选择或关闭该开关".to_string());
    }
    Ok(policy.enabled)
}

/// Settings snapshot. It contains paths and aggregate receipts, never messages
/// or credentials. `lastResult` is the compact most recent execution record.
pub fn status() -> Result<Value, String> {
    let policy = load_policy(&store_dir())?;
    let last = history(1)?.into_iter().next();
    Ok(json!({
        "supported": true,
        "enabled": policy.enabled && !policy.projects.is_empty(),
        "projects": policy.projects,
        "lastResult": last
    }))
}

/// Read-only inventory of local project cards for the settings surface.
/// Native cloud projects, other editions and unregistered accounts are excluded.
pub fn discover_projects(variant: WbVariant) -> Result<Vec<Value>, String> {
    if variant != WbVariant::Ai {
        return Err("本地项目自动共享目前仅支持 WorkBuddy 国际版".to_string());
    }
    let root = store_dir();
    let accounts = accounts_for_variant(
        &account::load_accounts_at(&account::accounts_file_in(&root)),
        variant,
    );
    let conn = discovery::open_db_read(&SessionPaths::for_variant(variant).workbuddy_db())?;
    discovery::inventory(&conn, &accounts)
}

/// Save an explicit project selection. Enabling on older or unsupported client
/// layouts fails closed before any project/session is written.
pub fn configure(variant: WbVariant, input: Value) -> Result<Value, String> {
    if variant != WbVariant::Ai {
        return Err("本地项目自动共享目前仅支持 WorkBuddy 国际版".to_string());
    }
    let enabled = input
        .get("enabled")
        .and_then(Value::as_bool)
        .ok_or_else(|| "请明确提供 enabled（true/false）".to_string())?;
    let raw = input
        .get("projects")
        .and_then(Value::as_array)
        .ok_or_else(|| "projects 必须是本地项目目录数组".to_string())?;
    let store = store_dir();
    let paths = SessionPaths::for_variant(variant);
    let accounts = accounts_for_variant(
        &account::load_accounts_at(&account::accounts_file_in(&store)),
        variant,
    );
    let registered: BTreeSet<String> = accounts
        .iter()
        .filter_map(|a| account::get_str(a, "uid"))
        .collect();
    let actual = if enabled {
        if !crate::modules::session::session_copy_supported_at(&paths.data_root) {
            return Err("当前 WorkBuddy 国际版数据布局暂不支持自动共享，未保存设置".to_string());
        }
        discovery::scan_projects(&discovery::open_db_read(&paths.workbuddy_db())?)?
    } else {
        Vec::new()
    };
    let mut selected = Vec::new();
    let mut seen = BTreeSet::new();
    for item in raw {
        let path = item
            .as_str()
            .map(str::trim)
            .filter(|s| !s.is_empty() && Path::new(s).is_absolute())
            .ok_or_else(|| "projects 只能包含绝对本地目录".to_string())?;
        if enabled && !Path::new(path).is_dir() {
            return Err(format!("项目目录不可用：{path}"));
        }
        let key = discovery::path_key(path);
        if !seen.insert(key.clone()) {
            continue;
        }
        if enabled {
            let hits: Vec<_> = actual
                .iter()
                .filter(|p| discovery::path_key(&p.root) == key && registered.contains(&p.uid))
                .collect();
            if hits.is_empty() {
                return Err("所选目录不是当前 WorkBuddy 国际版已保存账号的本地项目".to_string());
            }
            let mut uids = BTreeSet::new();
            if hits.iter().any(|p| !uids.insert(p.uid.as_str())) {
                return Err(format!("同一账号有多个本地项目绑定这个目录：{path}"));
            }
            selected.push(hits[0].root.clone());
        } else {
            selected.push(path.trim_end_matches(['/', '\\']).to_string());
        }
    }
    if enabled && selected.is_empty() {
        return Err("请至少选择一个本地项目".to_string());
    }
    let next = Policy {
        schema_version: 1,
        enabled,
        projects: selected,
    };
    save_policy(&store, &next)?;
    status()
}

/// Turn the feature off without touching any official-client data. Existing
/// target cards and copies stay intact and can be managed in WorkBuddy.
pub fn disable(variant: WbVariant) -> Result<Value, String> {
    if variant != WbVariant::Ai {
        return Err("本地项目自动共享目前仅支持 WorkBuddy 国际版".to_string());
    }
    let root = store_dir();
    let mut policy = load_policy(&root)?;
    policy.enabled = false;
    save_policy(&root, &policy)?;
    status()
}

/// Compact most recent switch receipts (path/credential free).
pub fn history(limit: usize) -> Result<Vec<Value>, String> {
    let root = store_dir();
    discovery::recent_reports(&root.join(JOURNAL), limit)
}

/// Unique saved accounts of the requested edition (stable UID order).
fn accounts_for_variant(accounts: &[Value], variant: WbVariant) -> Vec<Value> {
    let mut seen = BTreeSet::new();
    let mut selected: Vec<Value> = accounts
        .iter()
        .filter(|a| account::variant_of(a) == variant)
        .filter(|a| account::get_str(a, "uid").is_some_and(|uid| seen.insert(uid)))
        .cloned()
        .collect();
    selected.sort_by_key(|a| account::get_str(a, "uid"));
    selected
}

fn uid_of(account: &Value) -> String {
    account::get_str(account, "uid").unwrap_or_default()
}

fn accounts_map(accounts: &[Value]) -> BTreeMap<String, Value> {
    accounts
        .iter()
        .map(|a| (uid_of(a), a.clone()))
        .collect::<BTreeMap<_, _>>()
}

fn selected_roots(
    all: &[LocalProject],
    policy: &Policy,
    registered: &BTreeSet<String>,
) -> Result<Vec<RootGroup>, String> {
    let mut groups = Vec::new();
    for root in &policy.projects {
        let key = discovery::path_key(root);
        let owners: Vec<LocalProject> = all
            .iter()
            .filter(|p| discovery::path_key(&p.root) == key && registered.contains(&p.uid))
            .cloned()
            .collect();
        if owners.is_empty() {
            return Err(
                "已选择的本地项目不可用、目录已移动或所属账号已不在 Shift 中；未切换账号"
                    .to_string(),
            );
        }
        let mut by_uid = BTreeSet::new();
        if owners.iter().any(|p| !by_uid.insert(p.uid.as_str())) {
            return Err(format!("同一账号有多个本地项目绑定目录：{root}"));
        }
        let root = owners[0].root.clone();
        groups.push(RootGroup { root, owners });
    }
    Ok(groups)
}

#[cfg(test)]
mod tests;

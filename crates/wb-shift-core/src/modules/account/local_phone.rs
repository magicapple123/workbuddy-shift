//! 本机手机号补全偏好（仅桌面宿主可访问）。
//!
//! # 为什么单独一个文件
//!
//! 官方 `profile_raw.phoneNumber` 可能是遮盖形态（如 `130****0000`）。用户本人可以手动补全
//! 被遮盖的数字，但这份补全结果属于**本机隐私偏好**：
//!
//! - 不写进 `accounts.json`（那会被导出、备份、导入、账号同步、诊断等路径带走）；
//! - 不进入 `account_meta` / 账号列表 / 统计 / 通知 / 设置包；
//! - 不注册 HTTP 路由：WebUI 的远程浏览器拿不到，也不把它当成桌面本机（保留脱敏）；
//! - 只通过桌面宿主的 Tauri command 读写，按稳定身份 `variant:uid`（无 uid 回退 `id`）隔离；
//! - 账号被删除后由 [`prune_local_phone_profiles`] 清掉失效条目。
//!
//! 文件：`<store_root>/local_phone_profiles.json`
//! ```json
//! {"version":1,"profiles":{"cn:uid-1":{"digits":"1234","masked":"130****0000","showFullOnCard":false,"updatedAt":0}}}
//! ```
//!
//! 「完整官方号码优先」：官方号码已是完整国内手机号时，直接以官方值为准，手动补全不生效。
//! 遮盖号码只有匹配 `^1\d{2}\*{4}\d{4}$`（国内手机号 3+4+4 遮盖形态）时才允许补全 4 位数字；
//! 无号码或其他地区/其他格式一律不提供补全，绝不猜测。

use std::collections::BTreeMap;
use std::path::Path;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::modules::config::{atomic_write, local_phone_profiles_file, now_ms};

use super::display::profile_phone_number;
use super::identity::variant_of;

/// 当前存储格式版本（目前只有 1）。
const STORE_VERSION: u32 = 1;

/// 单个账号的本机补全记录。
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct StoredPhoneProfile {
    /// 用户手动补全的 4 位数字（遮盖位）。
    digits: String,
    /// 补全时官方下发的遮盖号码（`130****0000`）；官方号码变化后旧补全自动失效。
    masked: String,
    /// 是否允许在账号卡片显示完整手机号（仅当 `displayField == "phone"` 且存在完整号码时生效）。
    show_full_on_card: bool,
    /// 最后修改时刻（毫秒）。
    updated_at: i64,
}

/// `local_phone_profiles.json` 的整体内容。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct PhoneProfileStore {
    version: u32,
    profiles: BTreeMap<String, StoredPhoneProfile>,
}

impl Default for PhoneProfileStore {
    fn default() -> Self {
        Self {
            version: STORE_VERSION,
            profiles: BTreeMap::new(),
        }
    }
}

/// 官方号码形态。
enum PhoneKind {
    /// 完整国内手机号（11 位、1 开头）。
    Full(String),
    /// 遮盖形态：`130****0000`。
    Masked { masked: String },
    /// 无号码或其他格式（不支持补全）。
    Other(Option<String>),
}

fn is_full_cn_mobile(value: &str) -> bool {
    value.len() == 11 && value.starts_with('1') && value.bytes().all(|b| b.is_ascii_digit())
}

/// 判断遮盖形态并返回原串；只有 `1xxxxxxxxxx` 的 3+4+4 遮盖才算，其他格式不猜测。
fn is_masked_cn_mobile(value: &str) -> bool {
    let bytes = value.as_bytes();
    bytes.len() == 11
        && bytes[0] == b'1'
        && bytes[1].is_ascii_digit()
        && bytes[2].is_ascii_digit()
        && bytes[3..7] == *b"****"
        && bytes[7..11].iter().all(u8::is_ascii_digit)
}

fn classify_phone(official: Option<String>) -> PhoneKind {
    match official {
        Some(value) if is_full_cn_mobile(&value) => PhoneKind::Full(value),
        Some(value) if is_masked_cn_mobile(&value) => PhoneKind::Masked { masked: value },
        other => PhoneKind::Other(other),
    }
}

/// 遮盖一个完整或已遮盖的国内手机号，用于默认展示。
fn masked_display(kind: &PhoneKind) -> Option<String> {
    match kind {
        PhoneKind::Full(full) => Some(format!("{}****{}", &full[0..3], &full[7..11])),
        PhoneKind::Masked { masked } => Some(masked.clone()),
        PhoneKind::Other(value) => value.clone(),
    }
}

/// 稳定账号身份键：`variant:uid`，无 uid 时回退 `id`；两者皆无返回 `None`。
fn identity_key(account: &Value) -> Option<String> {
    let variant = variant_of(account).as_str();
    let uid = account
        .get("uid")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let id = account
        .get("id")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty());
    uid.or(id).map(|token| format!("{variant}:{token}"))
}

fn is_four_digits(value: &str) -> bool {
    value.len() == 4 && value.bytes().all(|b| b.is_ascii_digit())
}

/// 计算某账号对外的本机号码视图（**只给桌面渲染层**）。
fn profile_json(account: &Value, stored: Option<&StoredPhoneProfile>) -> Value {
    let official = profile_phone_number(account);
    let kind = classify_phone(official);
    let masked = masked_display(&kind);
    let can_complete = matches!(kind, PhoneKind::Masked { .. });
    let full = match &kind {
        PhoneKind::Full(full) => Some(full.clone()),
        PhoneKind::Masked { masked } => stored.and_then(|record| {
            if record.masked == *masked && is_four_digits(&record.digits) {
                Some(format!(
                    "{}{}{}",
                    &masked[0..3],
                    record.digits,
                    &masked[7..11]
                ))
            } else {
                None
            }
        }),
        PhoneKind::Other(_) => None,
    };
    let has_completion = matches!(kind, PhoneKind::Masked { .. }) && full.is_some();
    // 官方号码由遮盖变为完整时，此前在遮盖态勾选的「卡片显示完整号」自动失效（需用户重新确认）；
    // 官方完整号本来就在、从未做过手动补全的账号不受影响。
    let stale_completion_on_full = matches!(kind, PhoneKind::Full(_))
        && stored.is_some_and(|record| !record.digits.is_empty());
    let show_full_on_card = !stale_completion_on_full
        && stored.is_some_and(|record| record.show_full_on_card)
        && full.is_some();
    json!({
        "accountId": account.get("id").and_then(Value::as_str).unwrap_or_default(),
        "maskedPhone": masked,
        "fullPhone": full,
        "canComplete": can_complete,
        "hasCompletion": has_completion,
        "showFullOnCard": show_full_on_card,
    })
}

fn load_store_at(path: &Path) -> PhoneProfileStore {
    let Ok(text) = std::fs::read_to_string(path) else {
        return PhoneProfileStore::default();
    };
    let mut store = serde_json::from_str::<PhoneProfileStore>(&text).unwrap_or_default();
    // 丢弃畸形条目：合法形态只有两种——
    // 1) 有手动补全：4 位数字 + 合法遮盖串签名；
    // 2) 无补全但开启卡片完整显示（官方完整号账号）：digits / masked 都为空。
    store.profiles.retain(|_, record| {
        let official_only = record.digits.is_empty() && record.masked.is_empty();
        let completed = is_four_digits(&record.digits) && is_masked_cn_mobile(&record.masked);
        official_only || completed
    });
    store.version = STORE_VERSION;
    store
}

fn save_store_at(path: &Path, store: &PhoneProfileStore) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("创建本机号码目录失败：{e}"))?;
    }
    let content =
        serde_json::to_string_pretty(store).map_err(|e| format!("序列化本机号码偏好失败：{e}"))?;
    atomic_write(path, &content).map_err(|e| format!("写入本机号码偏好失败：{e}"))
}

fn load_store() -> PhoneProfileStore {
    load_store_at(&local_phone_profiles_file())
}

fn save_store(store: &PhoneProfileStore) -> Result<(), String> {
    save_store_at(&local_phone_profiles_file(), store)
}

fn find_account<'a>(accounts: &'a [Value], account_id: &str) -> Option<&'a Value> {
    accounts
        .iter()
        .find(|account| account.get("id").and_then(Value::as_str) == Some(account_id))
}

/// 列出所有账号的本机号码视图（仅桌面宿主 command 调用）。
pub fn list_local_phone_profiles() -> Value {
    let accounts = super::load_accounts();
    let store = load_store();
    let mut profiles = serde_json::Map::new();
    for account in &accounts {
        let Some(id) = account.get("id").and_then(Value::as_str) else {
            continue;
        };
        let stored = identity_key(account).and_then(|key| store.profiles.get(&key));
        profiles.insert(id.to_string(), profile_json(account, stored));
    }
    json!({ "profiles": Value::Object(profiles) })
}

/// 更新某账号的本机手机号偏好：`patch` 可含 `digits`（4 位数字 / `""` / `null` 清除）与
/// `showFullOnCard`（布尔）。返回 `{ ok, profile }`。
///
/// 校验失败时不修改文件；错误文案不包含用户输入的数字。
pub fn update_local_phone_profile(account_id: &str, patch: &Value) -> Result<Value, String> {
    let accounts = super::load_accounts();
    let account = find_account(&accounts, account_id).ok_or_else(|| "账号不存在".to_string())?;
    let mut store = load_store();
    let updated = update_profile_in(&mut store, account, patch)?;
    save_store(&store)?;
    let stored = updated.as_ref();
    Ok(json!({ "ok": true, "profile": profile_json(account, stored) }))
}

/// 内存实现：校验 + 修改 store（不落盘，便于单测）。返回该账号更新后的存储条目。
fn update_profile_in(
    store: &mut PhoneProfileStore,
    account: &Value,
    patch: &Value,
) -> Result<Option<StoredPhoneProfile>, String> {
    let key = identity_key(account).ok_or_else(|| "账号身份缺失，无法保存本机号码".to_string())?;
    let official = profile_phone_number(account);
    let kind = classify_phone(official);
    let existing = store.profiles.get(&key).cloned();
    let mut record = existing.clone().unwrap_or_default();
    // 官方号码由遮盖变为完整：旧的手动补全与随它勾选的「卡片显示完整号」一并作废，
    // 后续是否在卡片显示官方完整号必须由用户再次明确勾选（不能用旧授权自动放行）。
    if matches!(kind, PhoneKind::Full(_)) && !record.digits.is_empty() {
        record = StoredPhoneProfile::default();
    }
    let now = now_ms();

    if let Some(value) = patch.get("digits") {
        let digits = match value {
            Value::Null => String::new(),
            Value::String(text) => text.trim().to_string(),
            _ => return Err("补全号码格式无效".to_string()),
        };
        if digits.is_empty() {
            record.digits.clear();
            record.masked.clear();
            record.show_full_on_card = false;
        } else {
            let masked = match &kind {
                PhoneKind::Masked { masked } => masked.clone(),
                PhoneKind::Full(_) => {
                    return Err("官方号码已完整，无需补全".to_string());
                }
                PhoneKind::Other(_) => {
                    return Err("当前号码格式不支持补全".to_string());
                }
            };
            if !is_four_digits(&digits) {
                return Err("请填写 4 位数字，或清除补全".to_string());
            }
            record.digits = digits;
            record.masked = masked;
        }
        record.updated_at = now;
    }

    let resolved_full = match &kind {
        PhoneKind::Full(full) => Some(full.clone()),
        PhoneKind::Masked { masked } => {
            if record.masked == *masked && is_four_digits(&record.digits) {
                Some(format!(
                    "{}{}{}",
                    &masked[0..3],
                    record.digits,
                    &masked[7..11]
                ))
            } else {
                None
            }
        }
        PhoneKind::Other(_) => None,
    };

    if let Some(value) = patch.get("showFullOnCard") {
        let flag = value
            .as_bool()
            .ok_or_else(|| "卡片显示偏好格式无效".to_string())?;
        if flag && resolved_full.is_none() {
            return Err("尚无完整手机号，请先补全后再开启".to_string());
        }
        record.show_full_on_card = flag;
        record.updated_at = now;
    }

    let effective_show = record.show_full_on_card && resolved_full.is_some();
    let keep = !record.digits.is_empty() || effective_show;
    if keep {
        record.show_full_on_card = effective_show;
        store.profiles.insert(key, record.clone());
        Ok(Some(record))
    } else {
        store.profiles.remove(&key);
        Ok(None)
    }
}

/// 账号删除后清理：移除已不存在账号的补全记录（账号重登/改 id 时 uid 不变仍保留）。
///
/// 返回是否修改了存储；写盘失败静默忽略（删除本身已经成功，不因清理失败反报删除失败）。
pub fn prune_local_phone_profiles(accounts: &[Value]) {
    prune_store_at(&local_phone_profiles_file(), accounts);
}

fn prune_store_at(path: &Path, accounts: &[Value]) {
    let live: std::collections::BTreeSet<String> =
        accounts.iter().filter_map(identity_key).collect();
    let mut store = load_store_at(path);
    let before = store.profiles.len();
    store.profiles.retain(|key, _| live.contains(key));
    if store.profiles.len() != before {
        let _ = save_store_at(path, &store);
    }
}

#[cfg(test)]
#[path = "tests/local_phone.rs"]
mod tests;

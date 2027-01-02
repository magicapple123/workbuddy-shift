//! 切号前的目标账号会话预检（#159 / WorkBuddy 5.14.x 会话管理）。
//!
//! 官方 5.14.x「切换账号 / 退出登录」会吊销被切走账号的旧会话；Shift 若把已失效的旧凭据
//! 写回认证文件并拉起客户端，客户端刷新会被拒并登出。这里在切号的**任何副作用之前**
//! （收回所有权 / 备份 / 关客户端 / 写认证之前）用目标账号当前 access token 做一次只读
//! `GET /auth/sessions/status` 预检：
//!
//! - 只有服务端明确返回 `session_revoked` 才命中；失败 / 超时 / 非 200 / 非 `session_revoked`
//!   一律放行（`Allow`）；
//! - 本地已标 `needs_relogin`（含 `needs_relogin_kind=session_revoked`）的账号不再发请求，
//!   直接按命中处理；
//! - 当前 live 账号（空操作）与走登录态快照恢复（`handoff_ready`）的目标不探测；
//! - 模式：`WB_SHIFT_SESSION_STATUS_PROBE=0` → `off`；否则环境变量 `WB_SHIFT_SWITCH_PRECHECK`
//!   （`block` / `warn` / `off`）→ `<store_root>/switch_precheck.json` 的 `{"mode":"..."}` →
//!   缺省 `block`。`block` 拦截并提示先重新登录；`warn` 照常切换但在结果里追加
//!   `targetSession` 供前端提示；`off` 完全跳过（0 请求、0 提示）。
//!
//! 只读：不发 refresh、不写账号库、不写 `needs_relogin_kind`、不改变所有权。

use std::path::Path;
use std::time::Duration;

use serde_json::Value;

use crate::modules::account;
use crate::modules::refresh::{self, SessionProbeOutcome};

pub(super) const PRECHECK_CONFIG_FILE: &str = "switch_precheck.json";
pub(super) const PRECHECK_MODE_ENV: &str = "WB_SHIFT_SWITCH_PRECHECK";
pub(super) const PRECHECK_BUDGET: Duration = Duration::from_secs(2);
const REVOKED_REASON: &str = "session_revoked";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum SwitchPrecheckMode {
    Block,
    Warn,
    Off,
}

impl SwitchPrecheckMode {
    fn parse(raw: &str) -> Option<Self> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "block" => Some(Self::Block),
            "warn" => Some(Self::Warn),
            "off" => Some(Self::Off),
            _ => None,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum PrecheckDecision {
    Allow,
    WarnRevoked,
    BlockRevoked,
}

/// 模式解析（纯函数，便于单测）：总闸 → 环境变量 → 配置文件 → 默认 block。
fn resolve_mode(
    probe_disabled: bool,
    env_value: Option<&str>,
    file_value: Option<&str>,
) -> SwitchPrecheckMode {
    if probe_disabled {
        return SwitchPrecheckMode::Off;
    }
    if let Some(mode) = env_value.and_then(SwitchPrecheckMode::parse) {
        return mode;
    }
    file_value
        .and_then(SwitchPrecheckMode::parse)
        .unwrap_or(SwitchPrecheckMode::Block)
}

fn read_config_mode(store_root: &Path) -> Option<String> {
    let text = std::fs::read_to_string(store_root.join(PRECHECK_CONFIG_FILE)).ok()?;
    let value: Value = serde_json::from_str(&text).ok()?;
    value
        .get("mode")
        .and_then(Value::as_str)
        .map(str::to_string)
}

fn resolve_mode_for_store(store_root: &Path) -> SwitchPrecheckMode {
    let env_value = std::env::var(PRECHECK_MODE_ENV).ok();
    let file_value = read_config_mode(store_root);
    resolve_mode(
        refresh::session_probe_disabled_by_env(),
        env_value.as_deref(),
        file_value.as_deref(),
    )
}

/// 本地已标「需重新登录 / 会话已被移除」：不再发请求，按预检命中处理。
fn locally_marked_revoked(account: &Value) -> bool {
    account.get("needs_relogin").and_then(Value::as_bool) == Some(true)
        || account.get("needs_relogin_kind").and_then(Value::as_str) == Some(REVOKED_REASON)
}

fn revoked_decision(mode: SwitchPrecheckMode) -> PrecheckDecision {
    match mode {
        SwitchPrecheckMode::Block => PrecheckDecision::BlockRevoked,
        SwitchPrecheckMode::Warn => PrecheckDecision::WarnRevoked,
        SwitchPrecheckMode::Off => PrecheckDecision::Allow,
    }
}

/// 纯决策：跳过规则 → 本地标记 → 只读探测 → 按模式映射。
fn evaluate_with_mode(
    account: &Value,
    target_is_current_live: bool,
    handoff_ready: bool,
    mode: SwitchPrecheckMode,
    probe: impl FnOnce() -> SessionProbeOutcome,
) -> PrecheckDecision {
    if mode == SwitchPrecheckMode::Off || target_is_current_live || handoff_ready {
        return PrecheckDecision::Allow;
    }
    let revoked = if locally_marked_revoked(account) {
        true
    } else {
        matches!(probe(), SessionProbeOutcome::Revoked)
    };
    if revoked {
        revoked_decision(mode)
    } else {
        PrecheckDecision::Allow
    }
}

/// 生产入口：解析模式并按需只读探测目标账号会话。
pub(super) fn evaluate_target<F: Fn(&str)>(
    account: &Value,
    target_is_current_live: bool,
    handoff_ready: bool,
    progress: &F,
) -> PrecheckDecision {
    let mode = resolve_mode_for_store(&crate::modules::config::store_dir());
    evaluate_with_mode(account, target_is_current_live, handoff_ready, mode, || {
        progress("正在检查目标账号的登录状态…");
        refresh::probe_session_status_for_switch(account, PRECHECK_BUDGET)
    })
}

/// 阻断文案（不含 token；账号展示名与卡片一致）。
pub(super) fn block_message(account: &Value) -> String {
    format!(
        "目标账号「{}」的登录会话已被服务端移除（session_revoked），切换过去后官方客户端会要求重新登录。\
         已暂停切换：未关闭客户端、未修改认证文件。请先对该账号点「重新登录」，完成后再切换。",
        account::account_display_name(account)
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::cell::Cell;

    #[test]
    fn mode_resolution_follows_gate_env_file_default() {
        assert_eq!(
            resolve_mode(true, Some("warn"), Some("block")),
            SwitchPrecheckMode::Off
        );
        assert_eq!(
            resolve_mode(false, Some("warn"), Some("off")),
            SwitchPrecheckMode::Warn
        );
        assert_eq!(
            resolve_mode(false, Some("invalid"), Some("off")),
            SwitchPrecheckMode::Off
        );
        assert_eq!(
            resolve_mode(false, None, Some("warn")),
            SwitchPrecheckMode::Warn
        );
        assert_eq!(
            resolve_mode(false, None, Some("bogus")),
            SwitchPrecheckMode::Block
        );
        assert_eq!(resolve_mode(false, None, None), SwitchPrecheckMode::Block);
    }

    fn account() -> Value {
        json!({
            "id": "acc-1",
            "uid": "u1",
            "variant": "cn",
            "nickname": "目标号",
            "access_token": "AT",
        })
    }

    #[test]
    fn probe_outcome_maps_to_decision_by_mode() {
        for (mode, expected) in [
            (SwitchPrecheckMode::Block, PrecheckDecision::BlockRevoked),
            (SwitchPrecheckMode::Warn, PrecheckDecision::WarnRevoked),
            (SwitchPrecheckMode::Off, PrecheckDecision::Allow),
        ] {
            let decision = evaluate_with_mode(&account(), false, false, mode, || {
                SessionProbeOutcome::Revoked
            });
            assert_eq!(decision, expected, "{mode:?}");
        }
    }

    #[test]
    fn non_revoked_or_failed_probe_allows_switch() {
        for outcome in [
            SessionProbeOutcome::NotRevoked,
            SessionProbeOutcome::Inconclusive,
        ] {
            let decision =
                evaluate_with_mode(&account(), false, false, SwitchPrecheckMode::Block, || {
                    outcome
                });
            assert_eq!(decision, PrecheckDecision::Allow);
        }
    }

    #[test]
    fn probe_is_skipped_when_live_snapshot_or_off() {
        let calls = Cell::new(0);
        for (live, handoff, mode) in [
            (true, false, SwitchPrecheckMode::Block),
            (false, true, SwitchPrecheckMode::Block),
            (false, false, SwitchPrecheckMode::Off),
        ] {
            let decision = evaluate_with_mode(&account(), live, handoff, mode, || {
                calls.set(calls.get() + 1);
                SessionProbeOutcome::Revoked
            });
            assert_eq!(decision, PrecheckDecision::Allow);
        }
        assert_eq!(calls.get(), 0, "跳过条件成立时不得发探测");
    }

    #[test]
    fn locally_marked_accounts_block_without_network_probe() {
        for marked in [
            json!({"id": "a", "uid": "u", "nickname": "目标号", "needs_relogin": true}),
            json!({"id": "a", "uid": "u", "nickname": "目标号", "needs_relogin_kind": "session_revoked"}),
        ] {
            let calls = Cell::new(0);
            let decision =
                evaluate_with_mode(&marked, false, false, SwitchPrecheckMode::Block, || {
                    calls.set(calls.get() + 1);
                    SessionProbeOutcome::NotRevoked
                });
            assert_eq!(decision, PrecheckDecision::BlockRevoked);
            assert_eq!(calls.get(), 0, "本地已标吊销不应再发请求");
            assert_eq!(
                evaluate_with_mode(&marked, false, false, SwitchPrecheckMode::Warn, || {
                    SessionProbeOutcome::NotRevoked
                }),
                PrecheckDecision::WarnRevoked
            );
        }
    }

    #[test]
    fn block_message_names_account_and_recovery() {
        let message = block_message(&account());
        assert!(message.contains("目标号"), "{message}");
        assert!(message.contains("重新登录"), "{message}");
        assert!(message.contains("未修改认证文件"), "{message}");
    }
}

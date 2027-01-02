//! 诊断包的结构化脱敏前置规则：`key=value` 里的账号展示名与带掩码的手机号。
//!
//! # 为什么单靠通用词法脱敏不够
//!
//! `redact` 按词匹配形态（路径 / 邮箱 / UUID / 长令牌 / 长数字），有两类内容它认不出来：
//!
//! - **账号展示名**：`error.log` 的 `account=…` 来自账号的展示名（昵称、备注或手机号），
//!   中文昵称没有任何 ASCII 边界，通用规则会原样保留；
//! - **带掩码的手机号片段**：`138****1234` 被 `*` 切成 `138` 与 `1234` 两个短词，两边都
//!   达不到「长数字」阈值，整个片段原样漏出。
//!
//! 因此这里在通用脱敏**之前**先做一轮只认结构化位置的处理：
//!
//! - `account=` / `accountName=` / `nickname=` / `displayName=` / `note=` / `phone=`
//!   等键的值整体替换为 [`MASK_ACCOUNT`]（值可以含空格，边界是下一个 `key=` 或行尾）；
//!   `account=4` / `account=#4` 这种纯账号序号保留——诊断报告里的 `#4` 靠它对应，
//!   而且它不是身份信息；
//! - 任何「数字 + 至少两个 `*` + 数字」的连续片段（≥6 字符、至少 3 位数字）替换为
//!   [`MASK_NUM`]。
//!
//! 两条规则都只做替换、不读取环境；重复执行幂等（占位符本身不会被再次命中）。

use super::redact::MASK_NUM;

/// 账号展示占位符（`key=<account>`）。
pub const MASK_ACCOUNT: &str = "<account>";

/// 值属于「账号展示名」的键（按 `key=` 精确匹配，键前必须是非标识符边界）。
const ACCOUNT_KEYS: [&str; 8] = [
    "account",
    "accountName",
    "account_name",
    "nickname",
    "note",
    "displayName",
    "display_name",
    "phone",
];

/// 诊断包脱敏的前置一步：返回替换后的文本与替换次数。
///
/// 由 `redact_with_user` 在通用词法脱敏之前调用；单独暴露给本模块单测。
pub(crate) fn mask_sensitive_values(text: &str) -> (String, usize) {
    let (stage1, n1) = mask_keyed_values(text);
    let (stage2, n2) = mask_masked_phone_numbers(&stage1);
    (stage2, n1 + n2)
}

/// 把敏感键的值换成 [`MASK_ACCOUNT`]。
fn mask_keyed_values(text: &str) -> (String, usize) {
    let mut out = String::with_capacity(text.len());
    let mut replacements = 0usize;
    let mut i = 0usize;
    while i < text.len() {
        if let Some(value_start) = keyed_value_start(text, i) {
            let value_end = find_value_end(text, value_start);
            let raw = &text[value_start..value_end];
            out.push_str(&text[i..value_start]);
            let trimmed = raw.trim();
            if trimmed.is_empty() || is_account_index(trimmed) {
                out.push_str(raw);
            } else {
                out.push_str(MASK_ACCOUNT);
                replacements += 1;
            }
            i = value_end;
            continue;
        }
        let Some(ch) = text[i..].chars().next() else {
            break;
        };
        out.push(ch);
        i += ch.len_utf8();
    }
    (out, replacements)
}

/// 若 `i` 处是白名单里的 `key=`，返回值的起始字节偏移。
fn keyed_value_start(text: &str, i: usize) -> Option<usize> {
    // 键前必须是非标识符边界，避免把 `myaccount=` 里的 `account=` 当命中。
    if let Some(prev) = text[..i].chars().next_back() {
        if prev.is_ascii_alphanumeric() || prev == '_' || prev == '-' {
            return None;
        }
    }
    let rest = &text[i..];
    for key in ACCOUNT_KEYS {
        if let Some(after) = rest.strip_prefix(key) {
            if after.starts_with('=') {
                return Some(i + key.len() + 1);
            }
        }
    }
    None
}

/// 值可以含空格：一直延伸到「空白 + 下一个 `key=`」、换行或行尾。
fn find_value_end(text: &str, start: usize) -> usize {
    let mut j = start;
    while j < text.len() {
        let Some(ch) = text[j..].chars().next() else {
            break;
        };
        if ch == '\n' || ch == '\r' {
            return j;
        }
        if ch == ' ' || ch == '\t' {
            let mut next = j;
            while next < text.len() {
                let Some(space) = text[next..].chars().next() else {
                    break;
                };
                if space == ' ' || space == '\t' {
                    next += space.len_utf8();
                } else {
                    break;
                }
            }
            if next >= text.len() {
                return text.len();
            }
            let Some(first) = text[next..].chars().next() else {
                return j;
            };
            if first == '\n' || first == '\r' {
                return j;
            }
            if looks_like_key_assignment(text, next) {
                return j;
            }
            j = next;
            continue;
        }
        j += ch.len_utf8();
    }
    text.len()
}

/// `next` 处是否像 `ascii_key=`（下一个字段的起点）。
fn looks_like_key_assignment(text: &str, next: usize) -> bool {
    let bytes = text.as_bytes();
    let Some(&first) = bytes.get(next) else {
        return false;
    };
    if !first.is_ascii_alphabetic() {
        return false;
    }
    let mut k = next + 1;
    while k < bytes.len() && (bytes[k].is_ascii_alphanumeric() || bytes[k] == b'_') {
        k += 1;
    }
    bytes.get(k) == Some(&b'=')
}

/// 纯账号序号（`4` / `#4`）：不是身份信息，保留下标才能与报告的 `#4` 对应。
fn is_account_index(value: &str) -> bool {
    let digits = value.strip_prefix('#').unwrap_or(value);
    !digits.is_empty() && digits.len() <= 4 && digits.bytes().all(|b| b.is_ascii_digit())
}

/// 遮掩孤立的带星号手机号片段（如 `138****1234`）。
fn mask_masked_phone_numbers(text: &str) -> (String, usize) {
    let bytes = text.as_bytes();
    let mut out = String::with_capacity(text.len());
    let mut replacements = 0usize;
    let mut i = 0usize;
    while i < bytes.len() {
        let byte = bytes[i];
        if byte.is_ascii_digit() || byte == b'*' {
            let start = i;
            let mut stars = 0usize;
            let mut digits = 0usize;
            while i < bytes.len() && (bytes[i].is_ascii_digit() || bytes[i] == b'*') {
                if bytes[i] == b'*' {
                    stars += 1;
                } else {
                    digits += 1;
                }
                i += 1;
            }
            if i - start >= 6 && stars >= 2 && digits >= 3 {
                out.push_str(MASK_NUM);
                replacements += 1;
            } else {
                out.push_str(&text[start..i]);
            }
            continue;
        }
        let Some(ch) = text[i..].chars().next() else {
            break;
        };
        out.push(ch);
        i += ch.len_utf8();
    }
    (out, replacements)
}

#[cfg(test)]
fn masked(input: &str) -> String {
    crate::modules::diagnostics::redact::redact_with_user(input, None).text
}

#[cfg(test)]
fn masked_count(input: &str) -> (String, usize) {
    mask_sensitive_values(input)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn masks_account_display_names_in_error_log_shape() {
        let (text, count) = masked_count(
            "account=账号D accountId=550e8400-e29b-41d4-a716-446655440000 variant=cn url=https://www.workbuddy.cn/x error=401",
        );
        assert_eq!(
            text,
            "account=<account> accountId=550e8400-e29b-41d4-a716-446655440000 variant=cn url=https://www.workbuddy.cn/x error=401"
        );
        assert_eq!(count, 1);
    }

    #[test]
    fn masks_account_values_with_spaces_and_phones() {
        assert_eq!(
            masked_count("account=John Doe accountId=x").0,
            "account=<account> accountId=x"
        );
        assert_eq!(
            masked_count("account=138****1234 source=credits").0,
            "account=<account> source=credits"
        );
        assert_eq!(
            masked_count("account=alice@example.com source=credits").0,
            "account=<account> source=credits"
        );
    }

    #[test]
    fn keeps_plain_account_indexes() {
        assert_eq!(
            masked_count("account=4 source=credits hop=summary").0,
            "account=4 source=credits hop=summary"
        );
        assert_eq!(
            masked_count("account=#4 source=credits").0,
            "account=#4 source=credits"
        );
        assert_eq!(
            masked_count("account= source=credits").0,
            "account= source=credits"
        );
    }

    #[test]
    fn ignores_non_key_occurrences() {
        assert_eq!(
            masked_count("myaccount=账号D && account_name=账号E").0,
            "myaccount=账号D && account_name=<account>"
        );
        // 值在换行处结束，不吞下一行。
        assert_eq!(
            masked_count("account=账号D\nvariant=cn").0,
            "account=<account>\nvariant=cn"
        );
    }

    #[test]
    fn masks_standalone_masked_phone_fragments() {
        let (text, count) = masked_count("手机号 138****1234 已脱敏");
        assert_eq!(text, "手机号 <num> 已脱敏");
        assert_eq!(count, 1);
        // 普通日期与短数字不受影响。
        assert_eq!(masked_count("2027-01-02 16:45:57").1, 0);
        assert_eq!(masked_count("3*4").1, 0);
        assert_eq!(masked_count("版本 5.14.2").0, "版本 5.14.2");
    }

    #[test]
    fn is_idempotent_and_integrates_with_redact() {
        let input = "account=私有昵称 account=138****1234";
        let once = masked(input);
        assert_eq!(once, "account=<account> account=<account>");
        assert_eq!(masked(&once), once);
    }
}

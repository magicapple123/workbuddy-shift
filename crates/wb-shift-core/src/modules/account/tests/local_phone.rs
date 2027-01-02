use super::*;
use crate::modules::variant::WbVariant;

fn account(id: &str, uid: &str, phone: Option<&str>) -> Value {
    let mut acc = json!({
        "id": id,
        "uid": uid,
        "variant": WbVariant::Cn.as_str(),
    });
    if let Some(phone) = phone {
        acc["profile_raw"] = json!({ "phoneNumber": phone });
    }
    acc
}

#[test]
fn classifies_only_cn_mobile_shapes() {
    assert!(is_full_cn_mobile("13812345678"));
    assert!(!is_full_cn_mobile("23812345678"));
    assert!(!is_full_cn_mobile("1381234567"));
    assert!(is_masked_cn_mobile("130****0000"));
    assert!(!is_masked_cn_mobile("130***00000"));
    assert!(!is_masked_cn_mobile("+86130****0000"));
    assert!(!is_masked_cn_mobile("86130****0000"));
    assert!(!is_masked_cn_mobile("130****000a"));
}

#[test]
fn full_official_phone_wins_and_disables_completion() {
    let acc = account("a1", "u1", Some("13812345678"));
    let mut store = PhoneProfileStore::default();
    let view = profile_json(&acc, None);
    assert_eq!(view["fullPhone"], "13812345678");
    assert_eq!(view["maskedPhone"], "138****5678");
    assert_eq!(view["canComplete"], false);
    assert_eq!(view["hasCompletion"], false);
    assert!(update_profile_in(&mut store, &acc, &json!({"digits": "9999"})).is_err());
    // 可开启卡片显示完整号（官方完整号）
    let updated = update_profile_in(&mut store, &acc, &json!({"showFullOnCard": true}))
        .expect("full official can enable card display");
    assert_eq!(updated.map(|r| r.show_full_on_card), Some(true));
    let view = profile_json(&acc, store.profiles.get("cn:u1"));
    assert_eq!(view["showFullOnCard"], true);
}

#[test]
fn masked_official_requires_four_digits_and_keeps_known_digits() {
    let acc = account("a1", "u1", Some("130****0000"));
    let mut store = PhoneProfileStore::default();
    assert!(update_profile_in(&mut store, &acc, &json!({"digits": "12a4"})).is_err());
    assert!(update_profile_in(&mut store, &acc, &json!({"digits": "123"})).is_err());
    assert!(update_profile_in(&mut store, &acc, &json!({"digits": "12345"})).is_err());
    // 无完整号时不能开卡片完整显示
    assert!(update_profile_in(&mut store, &acc, &json!({"showFullOnCard": true})).is_err());
    let updated = update_profile_in(
        &mut store,
        &acc,
        &json!({"digits": "1234", "showFullOnCard": true}),
    )
    .unwrap();
    let record = updated.unwrap_or_default();
    assert_eq!(record.digits, "1234");
    let view = profile_json(&acc, Some(&record));
    assert_eq!(view["fullPhone"], "13012340000");
    assert_eq!(view["maskedPhone"], "130****0000");
    assert_eq!(view["hasCompletion"], true);
    assert_eq!(view["showFullOnCard"], true);
    assert_eq!(view["canComplete"], true);
}

#[test]
fn other_or_missing_phone_is_not_treated_as_four_digit_mask() {
    for phone in [
        None,
        Some("+86 130 0000 0000"),
        Some("abc****0000"),
        Some("130***0000"),
    ] {
        let acc = account("a1", "u1", phone);
        let mut store = PhoneProfileStore::default();
        let view = profile_json(&acc, None);
        assert_eq!(view["canComplete"], false);
        assert_eq!(view["fullPhone"], Value::Null);
        assert!(update_profile_in(&mut store, &acc, &json!({"digits": "1234"})).is_err());
    }
}

#[test]
fn clearing_completion_also_clears_card_flag_and_removes_entry() {
    let acc = account("a1", "u1", Some("130****0000"));
    let mut store = PhoneProfileStore::default();
    update_profile_in(
        &mut store,
        &acc,
        &json!({"digits": "1234", "showFullOnCard": true}),
    )
    .unwrap();
    assert!(store.profiles.contains_key("cn:u1"));
    let updated = update_profile_in(&mut store, &acc, &json!({"digits": ""})).unwrap();
    assert!(updated.is_none());
    assert!(!store.profiles.contains_key("cn:u1"));
    let view = profile_json(&acc, None);
    assert_eq!(view["hasCompletion"], false);
    assert_eq!(view["showFullOnCard"], false);
}

#[test]
fn official_mask_change_invalidates_previous_completion() {
    let acc = account("a1", "u1", Some("130****0000"));
    let mut store = PhoneProfileStore::default();
    update_profile_in(
        &mut store,
        &acc,
        &json!({"digits": "1234", "showFullOnCard": true}),
    )
    .unwrap();
    let changed = account("a1", "u1", Some("139****8888"));
    let record = store.profiles.get("cn:u1").cloned();
    let view = profile_json(&changed, record.as_ref());
    assert_eq!(view["fullPhone"], Value::Null);
    assert_eq!(view["hasCompletion"], false);
    assert_eq!(view["showFullOnCard"], false);
    // 重新补全新号码的 4 位后生效
    let updated = update_profile_in(&mut store, &changed, &json!({"digits": "5678"})).unwrap();
    let view = profile_json(&changed, updated.as_ref());
    assert_eq!(view["fullPhone"], "13956788888");
}

#[test]
fn identity_is_isolated_by_variant_and_uid() {
    let cn = account("a1", "same-uid", Some("130****0000"));
    let ai = json!({"id": "a2", "uid": "same-uid", "variant": "ai"});
    let mut store = PhoneProfileStore::default();
    update_profile_in(&mut store, &cn, &json!({"digits": "1234"})).unwrap();
    let ai_view = profile_json(&ai, store.profiles.get("ai:same-uid"));
    assert_eq!(ai_view["fullPhone"], Value::Null);
    // 不同 id 但同 uid（重登换 id）仍命中同一份补全
    let relogin = account("a9", "same-uid", Some("130****0000"));
    let view = profile_json(&relogin, store.profiles.get("cn:same-uid"));
    assert_eq!(view["fullPhone"], "13012340000");
}

#[test]
fn prune_removes_orphans_only() {
    let mut store = PhoneProfileStore::default();
    let keep = account("a1", "u1", Some("130****0000"));
    let gone = account("a2", "u2", Some("131****0000"));
    update_profile_in(&mut store, &keep, &json!({"digits": "1234"})).unwrap();
    update_profile_in(&mut store, &gone, &json!({"digits": "5678"})).unwrap();
    assert_eq!(store.profiles.len(), 2);
    let live: std::collections::BTreeSet<String> =
        [keep.clone()].iter().filter_map(identity_key).collect();
    store.profiles.retain(|key, _| live.contains(key));
    assert!(store.profiles.contains_key("cn:u1"));
    assert!(!store.profiles.contains_key("cn:u2"));
}

#[test]
fn prune_store_at_persists_cleanup_for_removed_account() {
    let dir = std::env::temp_dir().join(format!(
        "wb-shift-local-phone-prune-{}-{}",
        std::process::id(),
        now_ms()
    ));
    let path = dir.join("local_phone_profiles.json");
    let mut store = PhoneProfileStore::default();
    let keep = account("a1", "u1", Some("130****0000"));
    let gone = account("a2", "u2", Some("131****0000"));
    update_profile_in(&mut store, &keep, &json!({"digits": "1234"})).unwrap();
    update_profile_in(&mut store, &gone, &json!({"digits": "5678"})).unwrap();
    save_store_at(&path, &store).unwrap();
    // 删除 gone 后只剩 keep：清理结果必须落盘
    prune_store_at(&path, std::slice::from_ref(&keep));
    let reloaded = load_store_at(&path);
    assert!(reloaded.profiles.contains_key("cn:u1"));
    assert!(!reloaded.profiles.contains_key("cn:u2"));
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn official_full_card_flag_survives_reload() {
    let dir = std::env::temp_dir().join(format!(
        "wb-shift-local-phone-official-{}-{}",
        std::process::id(),
        now_ms()
    ));
    let path = dir.join("local_phone_profiles.json");
    let acc = account("a1", "u1", Some("13812345678"));
    let mut store = PhoneProfileStore::default();
    let updated = update_profile_in(&mut store, &acc, &json!({"showFullOnCard": true}))
        .expect("official full can enable card display");
    assert_eq!(updated.map(|r| r.show_full_on_card), Some(true));
    assert_eq!(
        store.profiles.get("cn:u1").map(|r| r.digits.as_str()),
        Some("")
    );
    save_store_at(&path, &store).unwrap();
    let reloaded = load_store_at(&path);
    let record = reloaded.profiles.get("cn:u1").cloned();
    assert!(record.is_some(), "official-full flag must survive reload");
    let view = profile_json(&acc, record.as_ref());
    assert_eq!(view["showFullOnCard"], true);
    assert_eq!(view["fullPhone"], "13812345678");
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn official_becoming_full_revokes_previous_card_full_flag() {
    let masked_acc = account("a1", "u1", Some("130****0000"));
    let mut store = PhoneProfileStore::default();
    update_profile_in(
        &mut store,
        &masked_acc,
        &json!({"digits": "1234", "showFullOnCard": true}),
    )
    .unwrap();
    let full_acc = account("a1", "u1", Some("13812345678"));
    let record = store.profiles.get("cn:u1").cloned();
    // 读侧：官方变完整后旧授权不再生效，完整号仍为官方值
    let view = profile_json(&full_acc, record.as_ref());
    assert_eq!(view["showFullOnCard"], false);
    assert_eq!(view["fullPhone"], "13812345678");
    // 写侧：任意更新都清理旧的补全与旧开关
    let updated = update_profile_in(&mut store, &full_acc, &json!({})).unwrap();
    assert!(updated.is_none());
    assert!(!store.profiles.contains_key("cn:u1"));
    // 用户再次明确勾选后才重新生效（且不再带旧补全数字）
    let updated =
        update_profile_in(&mut store, &full_acc, &json!({"showFullOnCard": true})).unwrap();
    let saved = updated.expect("explicit opt-in should persist");
    assert!(saved.digits.is_empty());
    assert!(saved.show_full_on_card);
    let view = profile_json(&full_acc, Some(&saved));
    assert_eq!(view["showFullOnCard"], true);
}

import { describe, expect, it } from "vitest";

import { accountIdentity, cardDisplayName, displayName, maskPhoneValue } from "./account-display";

/**
 * R5-07：显示名七级回退。
 *
 * 用例与后端 `crates/wb-shift-core/src/modules/account/tests/display.rs` 的
 * `display_name_*` 一一对应——两边规则必须逐条一致，改一处必须同步另一处。
 */
describe("account-display", () => {
  const base = { nickname: "林小凤", uid: "u1", id: "i1", email: "a@b.com" };

  it("有备注时显示备注（备注优先于昵称 / 邮箱）", () => {
    expect(displayName({ ...base, note: "设计组-主号" })).toBe("设计组-主号");
    // 存量数据里被钉在昵称上的账号也跟着备注走：displayField === "nickname" 不再压制备注。
    expect(displayName({ ...base, note: "设计组-主号", displayField: "nickname" })).toBe(
      "设计组-主号",
    );
    // `note` 偏好与新默认等价，保留只为兼容存量数据。
    expect(displayName({ ...base, note: "设计组-主号", displayField: "note" })).toBe("设计组-主号");
  });

  it("显式选手机号时手机号压过备注（唯一例外）", () => {
    expect(
      displayName({ ...base, note: "设计组-主号", phoneNumber: "13800000000", displayField: "phone" }),
    ).toBe("13800000000");
    // 没有手机号时继续往下走，而不是显示空。
    expect(displayName({ ...base, note: "设计组-主号", displayField: "phone" })).toBe("设计组-主号");
  });

  it("备注为空（含纯空白）时回退昵称 → 邮箱 → uid → id → 未命名账号", () => {
    expect(displayName({ ...base, note: "   " })).toBe("林小凤");
    expect(displayName({ email: "a@b.com", uid: "u1", id: "i1" })).toBe("a@b.com");
    expect(displayName({ uid: "u1", id: "i1" })).toBe("u1");
    expect(displayName({ id: "i1" })).toBe("i1");
    expect(displayName({})).toBe("未命名账号");
    expect(displayName({ nickname: "", note: null, email: null, uid: null, id: null })).toBe(
      "未命名账号",
    );
  });

  it("清空备注后回退到昵称（卡片 / 下拉 / 积分页同名）", () => {
    expect(displayName({ ...base, note: "设计组-主号" })).toBe("设计组-主号");
    expect(displayName({ ...base, note: null })).toBe("林小凤");
  });

  it("accountIdentity 对邮箱本地段脱敏（只留首字符，至少 3 个星号）", () => {
    expect(accountIdentity({ email: "alice@example.com" })).toBe("a****@example.com");
    expect(accountIdentity({ email: "a@example.com" })).toBe("a***@example.com");
  });

  it("accountIdentity 对无域名邮箱原样返回", () => {
    expect(accountIdentity({ email: "not-an-email" })).toBe("not-an-email");
  });

  it("accountIdentity 无邮箱时回退 UID / ID", () => {
    expect(accountIdentity({ uid: "u1" })).toBe("UID · u1");
    expect(accountIdentity({ id: "i1" })).toBe("ID · i1");
  });
});

describe("005 手机号显示与卡片显示名", () => {
  const base = { nickname: "林小凤", uid: "u1", id: "i1", email: "a@b.com" };

  it("maskPhoneValue 把完整国内手机号遮盖为 3+4+4，遮盖串与其他格式原样返回", () => {
    expect(maskPhoneValue("13812345678")).toBe("138****5678");
    expect(maskPhoneValue("138****5678")).toBe("138****5678");
    expect(maskPhoneValue("+86 138 1234 5678")).toBe("+86 138 1234 5678");
    expect(maskPhoneValue(null)).toBeNull();
    expect(maskPhoneValue("   ")).toBeNull();
  });

  it("未选择手机号时与 displayName 逐字一致（备注优先）", () => {
    expect(cardDisplayName({ ...base, note: "备注" }, { fullPhone: "13012340000", maskedPhone: "130****0000", showFullOnCard: true })).toBe("备注");
    expect(cardDisplayName({ ...base, displayField: "nickname" })).toBe("林小凤");
  });

  it("选择手机号：默认只显示遮盖号；仅明确开启且存在完整号时才显示完整号", () => {
    const account = { ...base, displayField: "phone" as const, phoneNumber: "130****0000" };
    expect(cardDisplayName(account, { maskedPhone: "130****0000", fullPhone: "13012340000", showFullOnCard: false })).toBe("130****0000");
    expect(cardDisplayName(account, { maskedPhone: "130****0000", fullPhone: "13012340000", showFullOnCard: true })).toBe("13012340000");
  });

  it("本机偏好缺失（WebUI/演示/未加载）时保留遮盖：官方完整号也不直接上卡片", () => {
    const account = { ...base, displayField: "phone" as const, note: "备注", phoneNumber: "13812345678" };
    expect(cardDisplayName(account, null)).toBe("138****5678");
    expect(cardDisplayName(account, {})).toBe("138****5678");
    // 官方完整号 + 明确开启 → 显示官方完整号（官方优先）
    expect(cardDisplayName(account, { maskedPhone: "138****5678", fullPhone: "13812345678", showFullOnCard: true })).toBe("13812345678");
  });

  it("选择手机号但没有任何号码时回退到账号名口径（不显示空）", () => {
    const account = { ...base, displayField: "phone" as const, phoneNumber: null, note: "备注" };
    expect(cardDisplayName(account, { maskedPhone: null, fullPhone: null, showFullOnCard: false })).toBe("备注");
  });

  it("共享 displayName 本身不感知本机补全（防明文进入通用显示名）", () => {
    const account = { ...base, displayField: "phone" as const, phoneNumber: "130****0000" };
    expect(displayName(account)).toBe("130****0000");
  });
});

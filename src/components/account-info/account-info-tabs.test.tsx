import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import type { LocalPhoneProfile } from "@/lib/api/local-phone";
import type { AccountMeta, CreditExpiry } from "@/lib/types";

import { CardDisplayTab, savedCompletionDigits } from "./card-display-tab";
import { DetailsTab } from "./details-tab";
import { OverviewTab, type OverviewTabProps } from "./overview-tab";

const ACCOUNT: AccountMeta = {
  id: "acc-local-1",
  uid: "uid-1",
  nickname: "工作账号",
  email: "work@example.com",
  enterpriseName: "示例企业",
  expiresAt: null,
  refreshExpiresAt: null,
  refreshedAt: null,
  createdAt: 1767225600000,
  needsRelogin: false,
  needsReloginReason: null,
};

function profile(overrides: Partial<LocalPhoneProfile> = {}): LocalPhoneProfile {
  return {
    accountId: "acc-local-1",
    maskedPhone: "130****0000",
    fullPhone: "13012340000",
    canComplete: true,
    hasCompletion: true,
    showFullOnCard: false,
    ...overrides,
  };
}

function cardTab(overrides: Partial<Parameters<typeof CardDisplayTab>[0]> = {}) {
  return createElement(CardDisplayTab, {
    idPrefix: "t",
    note: "开发",
    onNoteChange: () => {},
    field: "phone",
    onFieldChange: () => {},
    hasPhone: true,
    maskedPhone: "130****0000",
    phonePreview: "130****0000",
    namePreview: "开发",
    localAvailable: true,
    profile: profile(),
    digitsDraft: "1234",
    onDigitsDraftChange: () => {},
    showFullDraft: false,
    onShowFullDraftChange: () => {},
    phoneEditorOpen: false,
    onTogglePhoneEditor: () => {},
    digitsInputRef: { current: null },
    digitsError: null,
    checkinLabel: "今日未签到",
    creditLabel: "2,200 积分",
    ...overrides,
  });
}

describe("savedCompletionDigits（005）", () => {
  it("只有有效手动补全才回填中间四位", () => {
    expect(savedCompletionDigits(profile())).toBe("1234");
    expect(savedCompletionDigits(profile({ hasCompletion: false }))).toBe("");
    expect(savedCompletionDigits(null)).toBe("");
    // 官方完整号（非补全）不回填
    expect(
      savedCompletionDigits(
        profile({ maskedPhone: "138****5678", fullPhone: "13812345678", hasCompletion: false, canComplete: false }),
      ),
    ).toBe("");
    // 遮盖位与完整号不匹配时不回填
    expect(savedCompletionDigits(profile({ maskedPhone: "130****0000", fullPhone: "13099991111" }))).toBe("");
  });
});

describe("CardDisplayTab（007 卡片显示 + 005 本机补全）", () => {
  it("备注上限 24 与计数、两项显示选择、预览与遮盖提示", () => {
    const html = renderToStaticMarkup(cardTab());
    expect(html).toContain("2 / 24");
    expect(html).toMatch(/maxlength="24"/i);
    expect(html).toContain("账号名");
    expect(html).toContain("手机号");
    expect(html).toContain("选择账号名时优先显示备注，选择手机号时忽略备注。");
    expect(html).toContain("在账号卡片显示完整手机号");
    expect(html).toContain("管理本机号码");
    expect(html).toContain("卡片仅显示遮盖号码。");
    // 默认未开启时预览为遮盖号
    expect(html).toContain("130****0000");
    expect(html).not.toContain("13012340000");
  });

  it("明确开启后预览显示完整手机号", () => {
    const html = renderToStaticMarkup(cardTab({ showFullDraft: true, phonePreview: "13012340000" }));
    expect(html).toContain("13012340000");
    expect(html).toContain("卡片将显示完整手机号");
  });

  it("展开本机号码编辑器时只有 4 位数字输入与清除按钮，不出现完整号静态文本", () => {
    const html = renderToStaticMarkup(cardTab({ phoneEditorOpen: true }));
    expect(html).toContain("中间四位");
    expect(html).toContain("清除补全");
    expect(html).toContain("不写入账号库、备份、导出、同步或诊断");
    expect(html).toContain("value=\"1234\"");
    expect(html).not.toContain("13012340000");
  });

  it("无完整号码时禁用卡片完整显示并提示补全", () => {
    const html = renderToStaticMarkup(
      cardTab({
        digitsDraft: "",
        showFullDraft: false,
        profile: profile({ fullPhone: null, hasCompletion: false }),
      }),
    );
    expect(html).toContain("disabled");
    expect(html).toContain("尚无完整手机号");
  });

  it("WebUI/演示（本机能力不可用）保留脱敏并说明边界", () => {
    const html = renderToStaticMarkup(
      cardTab({ localAvailable: false, profile: null, phoneEditorOpen: false }),
    );
    expect(html).toContain("本机号码补全仅在桌面版本机可用；当前保留脱敏显示。");
    expect(html).not.toContain("管理本机号码");
  });

  it("官方完整号码显示为已完整、无需补全", () => {
    const html = renderToStaticMarkup(
      cardTab({
        digitsDraft: "",
        profile: profile({
          maskedPhone: "138****5678",
          fullPhone: "13812345678",
          canComplete: false,
          hasCompletion: false,
        }),
      }),
    );
    expect(html).toContain("官方号码已完整，无需补全");
    expect(html).not.toContain("管理本机号码");
  });
});

describe("DetailsTab（007 详细信息）", () => {
  it("展示企业名、UID、内部 ID 与创建时间，并给出复制入口", () => {
    const html = renderToStaticMarkup(createElement(DetailsTab, { account: ACCOUNT }));
    expect(html).toContain("企业名");
    expect(html).toContain("示例企业");
    expect(html).toContain("UID");
    expect(html).toContain("uid-1");
    expect(html).toContain("内部 ID");
    expect(html).toContain("acc-local-1");
    expect(html).toContain("创建时间");
    expect(html).toContain("复制 UID");
    expect(html).toContain("复制内部 ID");
  });

  it("缺失字段显示占位符而非空/NaN", () => {
    const html = renderToStaticMarkup(
      createElement(DetailsTab, {
        account: { ...ACCOUNT, uid: null, enterpriseName: null, createdAt: null },
      }),
    );
    expect(html).toContain("未知");
    expect(html).not.toContain("NaN");
    expect(html).not.toContain("复制 UID");
  });
});

describe("OverviewTab（007 概览页签）", () => {
  const base: OverviewTabProps = {
    account: ACCOUNT,
    now: 1767312000000,
    credit: {
      ok: true,
      totalRemaining: 2200,
      resources: [
        {
          packageCode: "p1",
          packageName: "基础包",
          total: 3000,
          remaining: 2200,
          used: 800,
          status: 1,
          expireAt: 1768000000000,
          expired: false,
          expiringSoon: false,
        },
      ],
    } as CreditExpiry,
    creditLoading: false,
    creditUpdatedAt: 1767311000000,
    todayCheckedIn: true,
    travelStatus: undefined,
    health: null,
    renewalRows: [
      { key: "refreshed", label: "本工具上次刷新", clock: "2027-01-01 09:00", relative: "1 天前", tone: "success", missingHint: "" },
      { key: "accessExpiry", label: "登录凭据到期", clock: null, relative: null, tone: "neutral", missingHint: "未记录" },
      { key: "refreshExpiry", label: "刷新凭据到期", clock: null, relative: null, tone: "neutral", missingHint: "未记录" },
    ],
    renewalBlocked: false,
    riskNotes: ["刷新凭据到期后需重新登录。"],
    busyAction: null,
  };

  it("概览包含积分与积分包、快捷动作、续期三行、最近使用与今日状态", () => {
    const html = renderToStaticMarkup(createElement(OverviewTab, base));
    expect(html).toContain("可用积分");
    expect(html).toContain("2,200");
    expect(html).toContain("1 个积分包");
    expect(html).toContain("查看积分包");
    for (const label of ["立即续期", "刷新积分", "重新登录"]) expect(html).toContain(label);
    for (const label of ["本工具上次刷新", "登录凭据到期", "刷新凭据到期"]) expect(html).toContain(label);
    expect(html).toContain("续期说明");
    expect(html).toContain("上次切换");
    expect(html).toContain("今日签到");
    expect(html).toContain("今日旅行");
    expect(html).toContain("今日已签到");
  });

  it("异常健康提示始终渲染、说明默认收起", () => {
    const html = renderToStaticMarkup(
      createElement(OverviewTab, {
        ...base,
        health: { tone: "danger" as const, label: "需要重新登录", detail: "刷新凭据已被吊销", overridesRenewalTone: true },
        renewalBlocked: true,
      }),
    );
    expect(html).toContain("账号健康");
    expect(html).toContain("需要重新登录");
    expect(html).toContain("刷新凭据已被吊销");
    // 续期说明默认收起：风险说明文本不在静态输出里
    expect(html).not.toContain("第一行只记录本工具自己的刷新");
    // 需重新登录徽标仍出现
    expect(html).toContain("需重新登录");
  });

  it("积分查询失败不显示为 0，保留失败原因", () => {
    const html = renderToStaticMarkup(
      createElement(OverviewTab, { ...base, credit: { ok: false, error: "读取超时" } }),
    );
    expect(html).toContain("读取超时");
    expect(html).not.toContain("0 个积分包");
  });

  it("未传快捷动作 handler 时按钮禁用（不静默执行）", () => {
    const html = renderToStaticMarkup(
      createElement(OverviewTab, { ...base, onRefreshToken: undefined, onRefreshCredits: undefined, onRelogin: undefined }),
    );
    expect(html).toContain("立即续期");
    expect(html).toContain("disabled");
  });
});

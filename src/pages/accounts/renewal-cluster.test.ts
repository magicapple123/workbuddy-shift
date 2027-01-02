import { describe, expect, it } from "vitest";

import type {
  RenewalAccountOwnership,
  RenewalOwner,
  RenewalOwnershipSnapshot,
  RenewalRole,
} from "@/lib/types";

import {
  formatRenewalCheckedAt,
  RENEWAL_REFRESH_UNCHANGED_TEXT,
  RENEWAL_SETTINGS_HREF,
  renewalClusterModel,
  renewalRefreshFeedback,
} from "./renewal-cluster";

/**
 * 002｜续期状态入口（紧凑 chip + 详情浮层）的纯文案模型。
 *
 * 六种状态必须**各说各的话**，而且全档位计数与当前档位队列**不能混**：
 * 正常 / 只读副机 / 待确认（迁移期） / 当前档位需处理 / 结果未知 / 读取失败。
 */
const DEFAULTS: RenewalOwnershipSnapshot["defaults"] = {
  role: "primary",
  readonlyBlocksRefresh: true,
  readonlyBlocksCredentialWrites: true,
  unknownOwnerBlocksRefresh: true,
  manualBypass: false,
};

function entry(
  id: string,
  owner: RenewalOwner,
  allowed: boolean,
  extra: Partial<RenewalAccountOwnership> = {},
): RenewalAccountOwnership {
  return {
    accountId: id,
    owner,
    generation: 1,
    allowed,
    reason: allowed ? null : "owner_unknown",
    recovery: allowed ? null : "请对账号完成一次 OAuth 重新登录。",
    updatedAt: null,
    updatedBy: null,
    rtJtiPrefix: null,
    ...extra,
  };
}

function snapshot(
  accounts: RenewalAccountOwnership[],
  role: RenewalRole = "primary",
  inflightCount = 0,
): RenewalOwnershipSnapshot {
  return { role, roleSource: "file", accounts, inflightCount, defaults: { ...DEFAULTS, role } };
}

describe("renewalClusterModel：六种状态各有各的结论", () => {
  it("读取失败 → danger「续期状态读取失败」，原因写进说明，且不给任何计数", () => {
    const model = renewalClusterModel({
      snapshot: snapshot([entry("a", "shift", true)]),
      error: "读取超时",
      actionable: 0,
    });
    expect(model.tone).toBe("danger");
    expect(model.summary).toBe("续期状态读取失败");
    expect(model.detail).toBe("续期状态读取失败");
    expect(model.note).toContain("fail-closed");
    expect(model.note).toContain("读取超时");
    expect(model.counts).toEqual([]);
  });

  it("还没读到过快照（且没报错）→ 正在读取", () => {
    const model = renewalClusterModel({ snapshot: null, error: null, actionable: 0 });
    expect(model.tone).toBe("muted");
    expect(model.summary).toContain("正在读取续期状态");
  });

  it("正常 → success「续期状态正常」", () => {
    const model = renewalClusterModel({
      snapshot: snapshot([entry("a", "shift", true), entry("b", "shift", true)]),
      error: null,
      actionable: 0,
    });
    expect(model.tone).toBe("success");
    expect(model.summary).toBe("续期状态正常");
    expect(model.detail).toContain("续期主机已就绪");
    // 全部放行时没有任何计数项，浮层不塞空表。
    expect(model.counts).toEqual([]);
  });

  it("只读副机 → muted，结论写明「不会发出续期请求」", () => {
    const model = renewalClusterModel({
      snapshot: snapshot([entry("a", "shift", false), entry("b", "unknown", false)], "readonly"),
      error: null,
      actionable: 0,
    });
    expect(model.tone).toBe("muted");
    expect(model.summary).toBe("只读副机：不会发出续期请求");
    expect(model.detail).toContain("只读副机");
    expect(model.counts.some((item) => item.label.includes("本机只读"))).toBe(true);
  });

  it("待确认（迁移期）→ warning，数量是全档位的待确认数", () => {
    const model = renewalClusterModel({
      snapshot: snapshot([entry("a", "unknown", false), entry("b", "shift", true)]),
      error: null,
      actionable: 0,
    });
    expect(model.tone).toBe("warning");
    expect(model.summary).toBe("1 个账号不会自动续期");
    expect(model.counts.find((item) => item.label.includes("所有权待确认"))?.count).toBe(1);
  });

  it("当前档位需处理 → warning，且结论说的是「当前档位」，计数仍是全档位", () => {
    // 全库 1 个官方客户端持有（切号后的正常状态）+ 当前档位 2 个账号要动手。
    const model = renewalClusterModel({
      snapshot: snapshot([
        entry("a", "official_client", false, { live: true }),
        entry("b", "unknown", false),
        entry("c", "handoff_pending", false),
      ]),
      error: null,
      actionable: 2,
    });
    expect(model.tone).toBe("warning");
    expect(model.summary).toBe("当前档位 2 个账号需处理");
    // 作用域没混：计数里仍是全库的三个账号，不是「当前档位 2 个」被当成全库。
    expect(model.counts.find((item) => item.label === "官方客户端持有")?.count).toBe(1);
    expect(model.counts.find((item) => item.label.includes("交接处理中"))?.count).toBe(1);
  });

  it("结论本身是危险态时，当前档位队列不把颜色降级成 warning", () => {
    const model = renewalClusterModel({
      snapshot: snapshot([entry("a", "revoked", false)], "primary", 0),
      error: null,
      actionable: 1,
    });
    expect(model.tone).toBe("danger");
    expect(model.summary).toBe("当前档位 1 个账号需处理");
  });

  it("上次续期结果未知（inflight）→ danger", () => {
    const model = renewalClusterModel({
      snapshot: snapshot([entry("a", "shift", true)], "primary", 2),
      error: null,
      actionable: 0,
    });
    expect(model.tone).toBe("danger");
    expect(model.summary).toBe("2 个账号续期结果未知");
    expect(model.counts[0]).toEqual({ label: "上次续期结果未知", count: 2 });
  });

  it("需重新登录（revoked / response_unknown）→ danger，数量是两者之和", () => {
    const model = renewalClusterModel({
      snapshot: snapshot([entry("a", "revoked", false), entry("b", "response_unknown", false)]),
      error: null,
      actionable: 0,
    });
    expect(model.tone).toBe("danger");
    expect(model.summary).toBe("2 个账号需重新登录");
  });

  it("只有官方客户端持有（无待处理）→ muted，明确不是迁移期", () => {
    const model = renewalClusterModel({
      snapshot: snapshot([entry("a", "official_client", false), entry("b", "official_client", false)]),
      error: null,
      actionable: 0,
    });
    expect(model.tone).toBe("muted");
    expect(model.summary).toBe("2 个账号由官方客户端持有");
    expect(model.detail).not.toContain("迁移期");
  });

  it("交接处理中（handoff_pending）不得说成「续期状态正常」", () => {
    const model = renewalClusterModel({
      snapshot: snapshot([entry("a", "handoff_pending", false)]),
      error: null,
      actionable: 0,
    });
    expect(model.tone).toBe("warning");
    expect(model.summary).toBe("1 个账号不会自动续期");
    expect(model.summary).not.toContain("正常");
  });

  it("作用域不混：全库有 2 个待确认但当前档位没有要动手的 → 报全库数，不冒充当前档位", () => {
    const model = renewalClusterModel({
      snapshot: snapshot([entry("a", "unknown", false), entry("b", "unknown", false)]),
      error: null,
      actionable: 0,
    });
    expect(model.summary).toBe("2 个账号不会自动续期");
    expect(model.summary).not.toContain("当前档位");
    expect(model.note).toContain("另一个档位");
  });
});

describe("formatRenewalCheckedAt / 设置深链", () => {
  it("上次成功检查时刻格式化为本地 HH:mm:ss；没有就读过时返回 null（不编造）", () => {
    const at = new Date(2026, 0, 2, 9, 5, 7).getTime();
    expect(formatRenewalCheckedAt(at)).toBe("09:05:07");
    expect(formatRenewalCheckedAt(null)).toBeNull();
    expect(formatRenewalCheckedAt(0)).toBeNull();
    expect(formatRenewalCheckedAt(Number.NaN)).toBeNull();
  });

  it("设置入口深链保持 003 的锚点", () => {
    expect(RENEWAL_SETTINGS_HREF).toBe("/settings#settings-renewal-role");
  });
});

describe("renewalRefreshFeedback：只报真实变化", () => {
  const base = snapshot([entry("a", "shift", true), entry("b", "official_client", false)]);

  it("与上次成功状态无变化 → 「已刷新，状态无变化」", () => {
    const feedback = renewalRefreshFeedback(base, snapshot([...base.accounts]));
    expect(feedback).toEqual({ text: RENEWAL_REFRESH_UNCHANGED_TEXT, changed: false });
    expect(RENEWAL_REFRESH_UNCHANGED_TEXT).toBe("已刷新，状态无变化");
  });

  it("待确认 1 → 0：真实变化摘要（带箭头与前后值）", () => {
    const before = snapshot([entry("a", "unknown", false), entry("b", "shift", true)]);
    const after = snapshot([entry("a", "shift", true), entry("b", "shift", true)]);
    const feedback = renewalRefreshFeedback(before, after);
    expect(feedback.changed).toBe(true);
    expect(feedback.text).toContain("待确认 1 → 0");
  });

  it("角色变化（主机 → 只读副机）单独说清", () => {
    const feedback = renewalRefreshFeedback(base, snapshot(base.accounts, "readonly"));
    expect(feedback.changed).toBe(true);
    expect(feedback.text).toContain("已切换为只读副机");
  });

  it("结果未知 / 官方客户端持有 / 账号数变化都进摘要", () => {
    const inflight = renewalRefreshFeedback(base, snapshot(base.accounts, "primary", 1));
    expect(inflight.text).toContain("结果未知 0 → 1");

    const client = renewalRefreshFeedback(
      base,
      snapshot([...base.accounts, entry("c", "official_client", false)]),
    );
    expect(client.text).toContain("官方客户端持有 1 → 2");
    expect(client.text).toContain("账号数 2 → 3");
  });

  it("上一条是读取失败、这次读到了 → 「已恢复读取续期状态」", () => {
    const recovered = renewalRefreshFeedback(null, base, { recoveredFromError: true });
    expect(recovered.changed).toBe(true);
    expect(recovered.text).toContain("已恢复读取");
  });

  it("从未成功读过、也不是从失败中恢复 → 不谎称有变化", () => {
    expect(renewalRefreshFeedback(null, base)).toEqual({
      text: RENEWAL_REFRESH_UNCHANGED_TEXT,
      changed: false,
    });
  });
});

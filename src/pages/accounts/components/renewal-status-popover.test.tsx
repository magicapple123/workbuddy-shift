import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";

import type {
  RenewalAccountOwnership,
  RenewalOwner,
  RenewalOwnershipSnapshot,
  RenewalRole,
} from "@/lib/types";

import { renewalClusterModel } from "../renewal-cluster";
import { RENEWAL_STATUS_PANEL_ID, RenewalStatusPopover } from "./renewal-status-popover";

/**
 * 002｜续期状态详情浮层。
 *
 * 走 `renderToStaticMarkup`（仓库既有约定，不引 jsdom）。浮层的开关状态由调用方持有，
 * 所以这里能直接把「打开时用户看到什么」渲染出来逐句核对：
 * 1. 本机角色（续期主机 / 只读副机，快照没读到时如实说「尚未读取到」）；
 * 2. 全档位计数与结论；
 * 3. **当前档位**的逐个处理入口（作用域不能和全档位计数混）；
 * 4. 上次成功检查时间（没读过就写「尚未成功读取过」，不编造时刻）；
 * 5. 设置入口的深链保持 `/settings#settings-renewal-role`。
 */
const DEFAULTS: RenewalOwnershipSnapshot["defaults"] = {
  role: "primary",
  readonlyBlocksRefresh: true,
  readonlyBlocksCredentialWrites: true,
  unknownOwnerBlocksRefresh: true,
  manualBypass: false,
};

function entry(id: string, owner: RenewalOwner, allowed: boolean): RenewalAccountOwnership {
  return {
    accountId: id,
    owner,
    generation: 1,
    allowed,
    reason: allowed ? null : "owner_unknown",
    recovery: allowed ? null : "请重新登录。",
    updatedAt: null,
    updatedBy: null,
    rtJtiPrefix: null,
  };
}

function snapshot(
  accounts: RenewalAccountOwnership[],
  role: RenewalRole = "primary",
  inflightCount = 0,
): RenewalOwnershipSnapshot {
  return { role, roleSource: "file", accounts, inflightCount, defaults: { ...DEFAULTS, role } };
}

function render(options: {
  snapshot: RenewalOwnershipSnapshot | null;
  error?: string | null;
  actionable?: number;
  lastCheckedAt?: number | null;
  guide?: { remaining: number; open: boolean; onToggle: () => void };
}): string {
  const model = renewalClusterModel({
    snapshot: options.snapshot,
    error: options.error ?? null,
    actionable: options.actionable ?? 0,
  });
  return renderToStaticMarkup(
    createElement(MemoryRouter, {
      children: createElement(RenewalStatusPopover, {
        model,
        snapshot: options.snapshot,
        error: options.error ?? null,
        lastCheckedAt: options.lastCheckedAt ?? null,
        variant: "cn",
        guide: options.guide,
        onClose: vi.fn(),
      }),
    }),
  );
}

describe("RenewalStatusPopover：角色、计数与作用域", () => {
  it("续期主机：角色、全档位计数（含另一档）与结论都在，并标明统计范围", () => {
    const html = render({
      snapshot: snapshot([
        entry("a", "official_client", false),
        entry("b", "unknown", false),
        entry("c", "shift", true),
      ]),
      lastCheckedAt: new Date(2026, 0, 2, 9, 5, 7).getTime(),
    });
    expect(html).toContain("本机为续期主机 · 全部档位");
    expect(html).toContain("全部档位统计（含另一档，不代表当前档位）");
    expect(html).toContain("官方客户端持有");
    expect(html).toContain("所有权待确认（迁移期）");
    expect(html).toContain("上次成功检查 09:05:07");
    expect(html).toContain("续期主机与只读设置");
    expect(html).toContain(`id="${RENEWAL_STATUS_PANEL_ID}"`);
  });

  it("只读副机：角色写「只读副机」，结论写明不会发出续期请求", () => {
    const html = render({ snapshot: snapshot([entry("a", "shift", false)], "readonly") });
    expect(html).toContain("本机为只读副机 · 全部档位");
    expect(html).toContain("不会发出任何续期请求");
  });

  it("快照还没读到时如实说「本机角色尚未读取到」，不编造角色", () => {
    const html = render({ snapshot: null });
    expect(html).toContain("本机角色尚未读取到");
    expect(html).toContain("正在读取续期状态");
    expect(html).not.toContain("本机为续期主机");
  });

  it("当前档位有需处理账号：给「逐个处理（N）」按钮并标明是当前档位", () => {
    const html = render({
      snapshot: snapshot([entry("a", "unknown", false), entry("b", "official_client", false)]),
      actionable: 2,
      guide: { remaining: 2, open: false, onToggle: vi.fn() },
    });
    expect(html).toContain("当前档位（国内版）");
    expect(html).toContain("逐个处理（2）");
    expect(html).toContain('aria-expanded="false"');
    // 全档位计数仍然独立存在，没有被当前档位的队列顶掉。
    expect(html).toContain("官方客户端持有");
  });

  it("当前档位没有需处理账号：不给按钮，并说清「待处理的号可能在另一个档位」", () => {
    const html = render({
      snapshot: snapshot([entry("a", "unknown", false)]),
      actionable: 0,
      guide: { remaining: 0, open: false, onToggle: vi.fn() },
    });
    expect(html).not.toContain("逐个处理");
    expect(html).toContain("当前档位没有需要你动手的账号");
    expect(html).toContain("待处理的号可能在另一个档位");
    // 但全档位里那个待确认账号照样报出来（重要异常不能被折叠藏掉）。
    expect(html).toContain("所有权待确认（迁移期）");
  });

  it("已经展开迁移面板时按钮写「收起逐个处理」", () => {
    const html = render({
      snapshot: snapshot([entry("a", "unknown", false)]),
      actionable: 1,
      guide: { remaining: 1, open: true, onToggle: vi.fn() },
    });
    expect(html).toContain("收起逐个处理");
    expect(html).toContain('aria-expanded="true"');
  });

  it("从未成功读过快照：写「尚未成功读取过续期状态」，不编造时刻", () => {
    const html = render({ snapshot: snapshot([entry("a", "shift", true)]), lastCheckedAt: null });
    expect(html).toContain("尚未成功读取过续期状态");
    expect(html).not.toContain("上次成功检查");
  });
});

describe("RenewalStatusPopover：读取失败（fail closed 不静默）", () => {
  it("错误原因、已暂停的结论与危险色都在，重试入口由入口按钮提供", () => {
    const html = render({
      snapshot: null,
      error: "读取超时",
      lastCheckedAt: null,
    });
    expect(html).toContain("续期状态读取失败");
    expect(html).toContain("读取超时");
    expect(html).toContain("fail-closed");
    expect(html).toContain("text-danger");
    // 失败态不给任何计数（不能把上一份快照的数字当成当前结论）。
    expect(html).not.toContain("全部档位统计");
  });

  it("设置入口的深链保持 003 的锚点", () => {
    const html = render({ snapshot: snapshot([entry("a", "shift", true)]) });
    expect(html).toContain('href="/settings#settings-renewal-role"');
  });
});

import { describe, expect, it } from "vitest";

import { CLIENT_PATH_ROWS, clientPathRowId } from "@/lib/client-paths";

import {
  initialCategoryForHash,
  ROW_TARGET_CONTROLS,
  readHashAnchor,
  resolveHashAnchor,
  resolveSettingsAnchor,
  rowControlAnchors,
} from "./settings-deep-link";
import { buildPanels } from "./settings-panels";
import { SETTINGS_SECTIONS } from "./sections";

const panels = buildPanels(SETTINGS_SECTIONS);

/**
 * 深链解析（003 重排）。
 *
 * 重排后页面是「分类标签 + 可折叠面板」，深链必须额外完成：切到锚点所属的分类、
 * 展开目标面板、落到行。这些都不能靠 DOM 验证（测试跑在 node 环境），所以解析规则
 * 全部抽成纯函数，这里逐条锁住历史锚点的落点。
 */
describe("hash → 锚点", () => {
  it("去掉 # 与查询串，原样返回锚点", () => {
    expect(readHashAnchor("#settings-keepalive")).toBe("settings-keepalive");
    expect(readHashAnchor("settings-keepalive")).toBe("settings-keepalive");
    expect(readHashAnchor("#settings-keepalive?from=overview")).toBe("settings-keepalive");
    expect(readHashAnchor("#  settings-startup  ")).toBe("settings-startup");
  });

  it("HashRouter 的路由 hash（#/settings）不是锚点", () => {
    expect(readHashAnchor("#/settings")).toBe("");
    expect(readHashAnchor("#/settings/settings-startup")).toBe("");
    expect(readHashAnchor("")).toBe("");
    expect(readHashAnchor("#")).toBe("");
  });
});

describe("历史深链的落点（切类 + 展开 + 落到行）", () => {
  it("settings-keepalive 落到「续期间隔」那一行（ka-keep-idle）", () => {
    const resolved = resolveSettingsAnchor("settings-keepalive", panels);
    expect(resolved).toEqual({
      anchor: "settings-keepalive",
      controlId: "ka-keep-idle",
      panelId: "settings-keepalive",
      sectionId: "settings-keepalive",
      categoryId: "automation",
    });
    expect(ROW_TARGET_CONTROLS["settings-keepalive"]).toBe("ka-keep-idle");
  });

  it("settings-startup 切到通用并落到「开机时静默启动到托盘」那一行", () => {
    const resolved = resolveSettingsAnchor("settings-startup", panels);
    expect(resolved?.categoryId).toBe("general");
    expect(resolved?.panelId).toBe("settings-panel-startup");
    expect(resolved?.controlId).toBe("startup-silent");
  });

  it("settings-renewal-role 切到「账号与同步」并展开它自己的面板", () => {
    const resolved = resolveSettingsAnchor("settings-renewal-role", panels);
    expect(resolved).toEqual({
      anchor: "settings-renewal-role",
      controlId: undefined,
      panelId: "settings-renewal-role",
      sectionId: "settings-renewal-role",
      categoryId: "account",
    });
  });

  it("四个 client-paths-<slot> 子锚点都能定位到客户端路径卡的那一行", () => {
    for (const row of CLIENT_PATH_ROWS) {
      const anchor = clientPathRowId(row.slot);
      const resolved = resolveSettingsAnchor(anchor, panels);
      expect(resolved, `锚点 ${anchor} 解析不到`).toBeTruthy();
      expect(resolved?.categoryId).toBe("account");
      expect(resolved?.sectionId).toBe("settings-client-paths");
      expect(resolved?.panelId).toBe("settings-client-paths");
      expect(resolved?.controlId).toBe(anchor);
    }
  });

  it("行级控件 id 本身也能直接当锚点（ka-keep-idle / startup-silent / close-to-tray）", () => {
    expect(resolveSettingsAnchor("ka-keep-idle", panels)?.controlId).toBe("ka-keep-idle");
    expect(resolveSettingsAnchor("startup-silent", panels)?.controlId).toBe("startup-silent");
    expect(resolveSettingsAnchor("close-to-tray", panels)?.controlId).toBe("close-to-tray");
    expect(rowControlAnchors()).toContain("ka-keep-idle");
  });

  it("省掉 settings- 前缀的短写（原型里的 #startup / #keepalive / #reset-all）也认", () => {
    expect(resolveSettingsAnchor("keepalive", panels)?.anchor).toBe("settings-keepalive");
    expect(resolveSettingsAnchor("startup", panels)?.controlId).toBe("startup-silent");
    expect(resolveSettingsAnchor("reset-all", panels)?.panelId).toBe("settings-reset-all");
    expect(resolveSettingsAnchor("credential", panels)?.panelId).toBe("settings-credential-permission");
    expect(resolveSettingsAnchor("#keepalive", panels)?.anchor).toBe("settings-keepalive");
  });

  it("未登记的锚点与拼错的 id 一律解析不到（不静默跳到别处）", () => {
    expect(resolveSettingsAnchor("settings-does-not-exist", panels)).toBeNull();
    expect(resolveSettingsAnchor("", panels)).toBeNull();
    expect(resolveSettingsAnchor("#", panels)).toBeNull();
  });

  it("每个面板的每个锚点都能反查回它自己（锚点挂错了会立刻发现）", () => {
    for (const panel of panels) {
      for (const anchor of panel.anchors) {
        const resolved = resolveSettingsAnchor(anchor, panels);
        expect(resolved, `锚点 ${anchor} 解析不到`).toBeTruthy();
        expect(resolved?.panelId, `锚点 ${anchor} 反查到了别的面板`).toBe(panel.id);
        expect(resolved?.categoryId).toBe(panel.categoryId);
      }
    }
  });
});

describe("环境过滤后的深链", () => {
  it("目标节在当前环境不渲染时解析不到（不做无意义的切类）", () => {
    // 演示模式 / 网页版会把 not-demo 的节整节过滤掉：`#settings-auto-checkin` 不该有落点。
    const filtered = buildPanels(SETTINGS_SECTIONS.filter((section) => section.id !== "settings-auto-checkin"));
    expect(resolveSettingsAnchor("settings-auto-checkin", filtered)).toBeNull();
    // 同一份过滤后仍可见的锚点照常解析。
    expect(resolveSettingsAnchor("settings-rate-limit", filtered)?.panelId).toBe("settings-rate-limit");
  });
});

describe("首帧分类", () => {
  it("命中深链就切到锚点所在分类（避免先闪一下通用）", () => {
    expect(initialCategoryForHash("#settings-keepalive", panels)).toBe("automation");
    expect(initialCategoryForHash("#settings-renewal-role", panels)).toBe("account");
    expect(initialCategoryForHash("#client-paths-workbuddyAi", panels)).toBe("account");
    expect(initialCategoryForHash("#settings-startup", panels)).toBe("general");
    expect(initialCategoryForHash("#settings-about", panels)).toBe("system");
  });

  it("没有 hash、路由 hash 或未知锚点回落第一个分类", () => {
    expect(initialCategoryForHash("", panels)).toBe("general");
    expect(initialCategoryForHash("#/settings", panels)).toBe("general");
    expect(initialCategoryForHash("#settings-nope", panels)).toBe("general");
  });

  it("resolveHashAnchor 是 readHashAnchor + resolveSettingsAnchor 的组合", () => {
    expect(resolveHashAnchor("#settings-keepalive", panels)?.panelId).toBe("settings-keepalive");
    expect(resolveHashAnchor("#/settings", panels)).toBeNull();
  });
});

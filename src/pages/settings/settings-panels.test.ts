import { describe, expect, it } from "vitest";

import { CLIENT_PATH_ROWS, clientPathRowId } from "@/lib/client-paths";

import {
  buildPanels,
  defaultOpenPanelIds,
  groupPanelsByCategory,
  groupPanelsBySection,
  isCollapsiblePanel,
  PANEL_SUMMARIES,
  panelMatches,
  panelSummaryOf,
  panelToneOf,
  rowAnchorOf,
  SPLIT_PANELS,
  targetRowOfAnchor,
} from "./settings-panels";
import { SETTINGS_GROUPS, SETTINGS_SECTIONS } from "./sections";

const panels = buildPanels(SETTINGS_SECTIONS);
const panelOf = (id: string) => {
  const panel = panels.find((entry) => entry.id === id);
  expect(panel, `缺少面板 ${id}`).toBeTruthy();
  return panel!;
};

/**
 * 面板层（003 重排）的静态约束。
 *
 * 这一层是「注册表（搜索词 / 可见性 / 深链 id）」与「页面（分类标签 + 折叠组）」之间的
 * 唯一解释：面板拆错了、摘要漏了、锚点丢了，页面与搜索都会跟着错，所以在纯数据层就锁住。
 */
describe("设置面板：从注册表派生", () => {
  it("每个注册节都有面板；整节面板沿用节 id，通用那张卡摊成两块", () => {
    for (const section of SETTINGS_SECTIONS) {
      const own = panels.filter((panel) => panel.sectionId === section.id);
      expect(own.length, `${section.id} 没有面板`).toBeGreaterThan(0);
      if (section.id === "settings-desktop-behavior") {
        expect(own.map((panel) => panel.id)).toEqual(["settings-appearance", "settings-panel-startup"]);
      } else {
        expect(own.map((panel) => panel.id)).toEqual([section.id]);
        expect(own[0].title).toBe(section.title);
      }
    }
  });

  it("通用两块的行标题与原文案一致，合起来等于注册表 rows（一行不漏）", () => {
    const section = SETTINGS_SECTIONS.find((entry) => entry.id === "settings-desktop-behavior");
    expect(section).toBeTruthy();
    const appearance = panelOf("settings-appearance");
    const startup = panelOf("settings-panel-startup");
    expect(appearance.title).toBe("外观");
    expect(startup.title).toBe("桌面与启动");
    expect(appearance.rows).toEqual(["主题", "积分条状态色", "显示关联会话菜单"]);
    // 「关闭窗口时最小化到托盘」这张卡确实渲染，但**改前就不在注册表 rows 里**（既有索引缺口，
    // 本轮不改注册表）；它靠「关闭窗口 / 最小化 / 退出 / close to tray」这几个搜索词兜底命中。
    expect(startup.rows).toEqual(["启用会话悬浮窗", "开机时静默启动到托盘"]);
    expect([...appearance.rows, ...startup.rows]).toEqual(section!.rows);
  });

  it("通用两块的关键词并集覆盖注册表原词表（旧词索引不丢）", () => {
    const section = SETTINGS_SECTIONS.find((entry) => entry.id === "settings-desktop-behavior");
    const split = SPLIT_PANELS["settings-desktop-behavior"];
    expect(split).toHaveLength(2);
    const covered = new Set(split.flatMap((part) => part.keywords));
    for (const keyword of section!.keywords) {
      expect(covered.has(keyword), `通用拆分后丢了搜索词「${keyword}」`).toBe(true);
    }
  });

  it("可折叠有边界：通用两块不可折叠（原型是普通盒子），其余每个面板都有非空摘要", () => {
    for (const panel of panels) {
      if (panel.categoryId === "general") {
        expect(panel.summary, `${panel.id} 在通用里不该可折叠`).toBeUndefined();
        expect(isCollapsiblePanel(panel)).toBe(false);
        continue;
      }
      expect(panel.summary, `${panel.id} 缺少折叠摘要`).toBeTruthy();
      expect(isCollapsiblePanel(panel)).toBe(true);
    }
    // 摘要表里不留失效条目（写了摘要却没有任何面板用到）。
    const panelIds = new Set(panels.map((panel) => panel.id));
    for (const id of Object.keys(PANEL_SUMMARIES)) {
      expect(panelIds.has(id), `PANEL_SUMMARIES 里的 ${id} 不是任何面板的 id`).toBe(true);
      expect(panelSummaryOf(id)).toBeTruthy();
    }
  });

  it("原型里点名的摘要逐字保留（客户端与插件 / 安装位置 / 续期主机 / 频率与参与账号 / …）", () => {
    expect(panelSummaryOf("settings-tools")).toBe("客户端与插件");
    expect(panelSummaryOf("settings-client-paths")).toBe("安装位置");
    expect(panelSummaryOf("settings-renewal-role")).toBe("续期主机");
    expect(panelSummaryOf("settings-keepalive")).toBe("频率与参与账号");
    expect(panelSummaryOf("settings-auto-rotate")).toBe("轮换规则");
    expect(panelSummaryOf("settings-request-rhythm")).toBe("刷新与分页");
    expect(panelSummaryOf("settings-repair")).toBe("诊断与待写入记录");
    expect(panelSummaryOf("settings-reset-all")).toBe("需确认");
  });

  it("只有「恢复所有设置」是警示色面板", () => {
    expect(panelToneOf("settings-reset-all")).toBe("danger");
    for (const panel of panels) {
      if (panel.id === "settings-reset-all") continue;
      expect(panelToneOf(panel.id), `${panel.id} 不该带警示色`).toBeUndefined();
    }
  });

  it("锚点全局唯一，且注册表的全部节 / 段锚点都在某个面板的 anchors 里", () => {
    const all = panels.flatMap((panel) => panel.anchors);
    expect(new Set(all).size, "面板锚点重复").toBe(all.length);

    const anchors = new Set(all);
    for (const section of SETTINGS_SECTIONS) {
      expect(anchors.has(section.id), `锚点 ${section.id} 丢了`).toBe(true);
      for (const segment of section.segments ?? []) {
        expect(anchors.has(segment.id), `段锚点 ${segment.id} 丢了`).toBe(true);
      }
    }
    // 四类客户端路径的行级锚点（账号页「选择安装位置」直接跳这些 id）。
    for (const row of CLIENT_PATH_ROWS) {
      expect(anchors.has(clientPathRowId(row.slot)), `行级锚点 ${clientPathRowId(row.slot)} 丢了`).toBe(true);
    }
    // 行级落点：续期间隔 / 开机自启 / 关闭到托盘。
    for (const anchor of ["ka-keep-idle", "startup-silent", "close-to-tray"]) {
      expect(anchors.has(anchor), `行级锚点 ${anchor} 丢了`).toBe(true);
    }
  });

  it("行 → 落点锚点：归段的行落段锚点，其余落面板 id", () => {
    expect(rowAnchorOf(panelOf("settings-keepalive"), "续期间隔")).toBe("settings-keepalive");
    expect(rowAnchorOf(panelOf("settings-keepalive"), "保活频率")).toBe("settings-keepalive");
    expect(rowAnchorOf(panelOf("settings-update-bundle"), "导出设置包")).toBe("settings-bundle");
    expect(rowAnchorOf(panelOf("settings-update-bundle"), "当前版本")).toBe("settings-updates");
    expect(rowAnchorOf(panelOf("settings-logs"), "应用内提示存档")).toBe("settings-notifications");
    expect(rowAnchorOf(panelOf("settings-appearance"), "主题")).toBe("settings-appearance");
    expect(rowAnchorOf(panelOf("settings-panel-startup"), "开机时静默启动到托盘")).toBe("settings-startup");
  });

  it("默认只展开每个分类的第一块（原型 opened 集合口径）", () => {
    const open = defaultOpenPanelIds(panels);
    const views = groupPanelsByCategory(panels);
    expect(open).toEqual(views.map((view) => view.panels[0].id));
    expect(open).toEqual([
      "settings-appearance",
      "settings-tools",
      "settings-auto-checkin",
      "settings-logs",
      "settings-update-bundle",
    ]);
  });

  it("分类顺序与 SETTINGS_GROUPS 一致，空分类不返回", () => {
    const views = groupPanelsByCategory(panels);
    expect(views.map((view) => view.category.id)).toEqual(SETTINGS_GROUPS.map((group) => group.id));
    for (const view of views) {
      expect(view.panels.length).toBeGreaterThan(0);
      for (const panel of view.panels) expect(panel.categoryId).toBe(view.category.id);
    }
    // 环境过滤把某类全部隐藏时，该类连同标签一起不出现。
    const onlyAbout = panels.filter((panel) => panel.id === "settings-about");
    expect(groupPanelsByCategory(onlyAbout).map((view) => view.category.id)).toEqual(["system"]);
  });

  it("同节面板归到同一容器（通用两块一组），其余一节一组", () => {
    const grouped = groupPanelsBySection(panels);
    expect(grouped).toHaveLength(SETTINGS_SECTIONS.length);
    const general = grouped.find((group) => group.sectionId === "settings-desktop-behavior");
    expect(general?.panels.map((panel) => panel.id)).toEqual([
      "settings-appearance",
      "settings-panel-startup",
    ]);
    for (const group of grouped) {
      expect(group.panels.length, `${group.sectionId} 的面板不该跨容器`).toBeGreaterThan(0);
    }
  });

  it("面板匹配：搜「托盘」只命中桌面与启动，不命中外观", () => {
    expect(panelMatches(panelOf("settings-panel-startup"), "托盘")).toBe(true);
    expect(panelMatches(panelOf("settings-appearance"), "托盘")).toBe(false);
    expect(panelMatches(panelOf("settings-appearance"), "浅色")).toBe(true);
    expect(panelMatches(panelOf("settings-panel-startup"), "浅色")).toBe(false);
    // 空查询一律算命中（由调用方决定要不要展示）。
    expect(panelMatches(panelOf("settings-about"), "   ")).toBe(true);
  });

  it("锚点 → 要落到的那一行：面板锚点取首行，段锚点取该段首行，无行的段返回 undefined", () => {
    // 面板 / 节锚点 → 该面板第一行（深链「节级锚点落到首行」的唯一口径）。
    expect(targetRowOfAnchor(panelOf("settings-keepalive"), "settings-keepalive")).toBe("保活频率");
    expect(targetRowOfAnchor(panelOf("settings-tools"), "settings-tools")).toBe("WorkBuddy 国内版");
    expect(targetRowOfAnchor(panelOf("settings-appearance"), "settings-appearance")).toBe("主题");
    // 段锚点 → 该段的第一条行（不是整个面板的第一行）。
    expect(targetRowOfAnchor(panelOf("settings-update-bundle"), "settings-bundle")).toBe("导出设置包");
    expect(targetRowOfAnchor(panelOf("settings-logs"), "settings-notifications")).toBe("应用内提示存档");
    // 段里没有登记行（权限段 / 诊断段 / 待写入段）→ undefined，交给零高占位锚点的兜底。
    expect(targetRowOfAnchor(panelOf("settings-credential-permission"), "settings-permission")).toBeUndefined();
    expect(targetRowOfAnchor(panelOf("settings-repair"), "settings-diagnostics")).toBeUndefined();
    // 本来就没有行的面板（恢复所有设置 / 续期主机 / 从旧版导入 / 诊断与修复）→ undefined。
    for (const id of ["settings-reset-all", "settings-renewal-role", "settings-legacy-import", "settings-repair"]) {
      expect(targetRowOfAnchor(panelOf(id), id), `${id} 没有登记行`).toBeUndefined();
    }
    // 面板不存在（环境过滤掉了）→ undefined，不炸。
    expect(targetRowOfAnchor(undefined, "settings-keepalive")).toBeUndefined();
    // 未登记的锚点（拼错的深链）→ undefined。
    expect(targetRowOfAnchor(panelOf("settings-tools"), "settings-nope")).toBeUndefined();
  });
});

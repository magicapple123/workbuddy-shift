import { describe, expect, it } from "vitest";

import { nextTabIndex, resolveSearchKey } from "./settings-keys";
import { buildPanels, rowAnchorOf } from "./settings-panels";
import { computeSearchHits, firstSearchHit } from "./settings-search-hits";
import { SETTINGS_SECTIONS } from "./sections";

const hits = (query: string) => computeSearchHits(SETTINGS_SECTIONS, query);
const paths = (query: string) => hits(query).map((hit) => hit.path);

/**
 * 跨分类逐行搜索（003 重排）。
 *
 * 改前是「按节过滤」；现在每条结果是一行（或一块面板），带 `分类 / 组` 路径。
 * 这里锁三件事：**旧词一个不丢**（注册表 keywords 逐条可搜）、**路径正确**（跨类时
 * 用户知道要去哪一类）、**顺序稳定**（分类 → 面板 → 行，与页面自上而下一致）。
 */
describe("逐行搜索结果", () => {
  it("空查询返回空数组（页面据此回到分类视图）", () => {
    expect(hits("")).toEqual([]);
    expect(hits("   ")).toEqual([]);
    expect(firstSearchHit([])).toBeUndefined();
  });

  it("无命中返回空数组（页面显示「没有匹配的设置，请换个关键词」）", () => {
    expect(hits("这个词不该命中任何设置")).toEqual([]);
    expect(hits("active_guard_minutes")).toEqual([]);
  });

  it("行命中带所属路径：搜「续期间隔」落到「自动化 / 保活与续期」", () => {
    const found = hits("续期间隔");
    expect(found.length).toBeGreaterThan(0);
    const hit = found[0];
    expect(hit.label).toBe("续期间隔");
    expect(hit.kind).toBe("row");
    expect(hit.path).toBe("自动化 / 保活与续期");
    expect(hit.anchor).toBe("settings-keepalive");
    expect(hit.panelId).toBe("settings-keepalive");
    expect(hit.categoryId).toBe("automation");
    // 第一条就是 `Enter` 打开的那条。
    expect(firstSearchHit(found)?.key).toBe(hit.key);
  });

  it("跨类搜索：搜「托盘」只命中桌面与启动，不误伤外观", () => {
    const found = hits("托盘");
    expect(found.map((hit) => hit.label)).toEqual(["开机时静默启动到托盘"]);
    for (const hit of found) {
      expect(hit.path).toBe("通用 / 桌面与启动");
      expect(hit.anchor).toBe("settings-startup");
    }
    // 「关闭窗口时最小化到托盘」这类未进注册表 rows 的行，靠搜索词兜底到同一块面板。
    expect(paths("关闭窗口")).toEqual(["通用 / 桌面与启动"]);
  });

  it("只命中搜索词（没有行命中）时给一条面板级结果：搜「安装位置」→ 客户端路径", () => {
    const found = hits("安装位置");
    expect(found).toHaveLength(1);
    expect(found[0].kind).toBe("panel");
    expect(found[0].label).toBe("客户端路径");
    expect(found[0].path).toBe("账号与同步 / 客户端路径");
    expect(found[0].anchor).toBe("settings-client-paths");
  });

  it("结果顺序 = 分类 → 面板 → 行（搜「主题」先命中外观，再命中恢复所有设置的范围词）", () => {
    const found = paths("主题");
    expect(found[0]).toBe("通用 / 外观");
    expect(found).toContain("数据与日志 / 恢复所有设置");
    expect(new Set(found).size).toBe(found.length);
  });

  it("跨多个分类：「刷新」同时命中自动化（请求节奏 / 保活）与其它提到刷新的卡", () => {
    const found = paths("刷新");
    expect(found).toContain("自动化 / 请求节奏");
    expect(found).toContain("自动化 / 保活与续期");
    // 分类顺序：自动化的命中全部排在数据与日志之前。
    const firstData = found.findIndex((path) => path.startsWith("数据与日志"));
    const lastAutomation = found.map((path) => path.startsWith("自动化")).lastIndexOf(true);
    if (firstData >= 0) expect(lastAutomation).toBeLessThan(firstData);
  });

  it("大小写不敏感：搜「GITHUB」命中更新与设置包", () => {
    expect(paths("GITHUB")).toContain("更新与关于 / 更新与设置包");
  });

  it("通用两个盒子的关键词互不串台（搜「浅色」不会冒出桌面与启动）", () => {
    expect(paths("浅色")).toEqual(["通用 / 外观"]);
    expect(paths("悬浮窗设置")).toEqual(["通用 / 桌面与启动"]);
  });
});

describe("索引完整性门禁（改前能搜到的，改后一条都不能丢）", () => {
  it("注册表里每个节的每一条 rows 都能被搜到，且锚点是它自己的行锚点", () => {
    const panels = buildPanels(SETTINGS_SECTIONS);
    for (const panel of panels) {
      for (const row of panel.rows) {
        const found = computeSearchHits(SETTINGS_SECTIONS, row).filter((hit) => hit.kind === "row");
        const exact = found.find((hit) => hit.label === row && hit.panelId === panel.id);
        expect(exact, `行「${row}」在 ${panel.id} 里搜不到`).toBeTruthy();
        expect(exact?.anchor).toBe(rowAnchorOf(panel, row));
      }
    }
  });

  it("注册表里每个节的每个 keywords 词都至少有一条命中（旧词索引不退化）", () => {
    for (const section of SETTINGS_SECTIONS) {
      for (const keyword of section.keywords) {
        expect(
          computeSearchHits(SETTINGS_SECTIONS, keyword).length,
          `旧索引词「${keyword}」（${section.id}）搜不到了`,
        ).toBeGreaterThan(0);
      }
    }
  });
});

describe("搜索键盘判定", () => {
  const base = { hasQuery: false, inSearchInput: false, hasHits: false };

  it("Ctrl+K / ⌘K 聚焦搜索（带 Alt 的不抢）", () => {
    expect(resolveSearchKey({ ...base, key: "k", ctrlKey: true })).toBe("focus");
    expect(resolveSearchKey({ ...base, key: "K", metaKey: true })).toBe("focus");
    expect(resolveSearchKey({ ...base, key: "k", ctrlKey: true, altKey: true })).toBe("none");
    expect(resolveSearchKey({ ...base, key: "k" })).toBe("none");
  });

  it("Esc 只在有内容时清空", () => {
    expect(resolveSearchKey({ ...base, key: "Escape", hasQuery: true })).toBe("clear");
    expect(resolveSearchKey({ ...base, key: "Escape", hasQuery: false })).toBe("none");
  });

  it("Enter 只在搜索框内、有查询且有命中时打开第一条", () => {
    expect(
      resolveSearchKey({ ...base, key: "Enter", hasQuery: true, inSearchInput: true, hasHits: true }),
    ).toBe("submit");
    expect(
      resolveSearchKey({ ...base, key: "Enter", hasQuery: true, inSearchInput: true, hasHits: false }),
    ).toBe("none");
    expect(
      resolveSearchKey({ ...base, key: "Enter", hasQuery: true, inSearchInput: false, hasHits: true }),
    ).toBe("none");
    expect(resolveSearchKey({ ...base, key: "Enter", hasQuery: false, inSearchInput: true })).toBe("none");
  });

  it("分类标签的方向键首尾循环，其它键不拦截", () => {
    expect(nextTabIndex(0, 5, "ArrowRight")).toBe(1);
    expect(nextTabIndex(4, 5, "ArrowRight")).toBe(0);
    expect(nextTabIndex(0, 5, "ArrowLeft")).toBe(4);
    expect(nextTabIndex(2, 5, "Home")).toBe(0);
    expect(nextTabIndex(1, 5, "End")).toBe(4);
    expect(nextTabIndex(1, 5, "a")).toBeNull();
    expect(nextTabIndex(0, 0, "ArrowRight")).toBeNull();
  });
});

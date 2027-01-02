import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import SettingsPage from "./index";
import { PANEL_SUMMARIES } from "./settings-panels";
import { SETTINGS_GROUPS, visibleSettingsSections } from "./sections";

/**
 * 设置页 003 重排的**渲染**断言（node 环境，`renderToStaticMarkup`，不引 jsdom）。
 *
 * 这一层锁的是「重排后页面长什么样、结构还在不在」：
 * - 固定顶栏（标题 + 搜索 + 五分类标签）与「按类显示」；
 * - 五个分类容器**全部挂载**、非当前类 `hidden`（换类 / 搜索不卸载卡片 → 草稿与异步状态不丢）；
 * - 折叠面板的 `aria-expanded` / `aria-controls` 与默认展开口径（每个分类第一块）；
 * - 「恢复所有设置」仍在「数据与日志」**末尾**，风险说明与确认入口都在；
 * - 深链首帧就切到锚点所属分类并展开目标面板（`#settings-keepalive` / `#settings-renewal-role` / `#settings-startup`）。
 *
 * 事件驱动的部分（点击折叠、点搜索结果、`hashchange`）在 node 环境里没有 DOM 可派发，
 * 由 `settings-panels.test.ts` / `settings-deep-link.test.ts` / `settings-search-hits.test.ts`
 * 的纯函数用例覆盖；实机点击留待验收阶段。
 */

/** 渲染页面；给了 hash 就打桩 `window`（沿用既有设置页渲染测试的同一套路）。 */
function renderPage(hash?: string): string {
  if (hash !== undefined) {
    // 打桩要带 `__TAURI_INTERNALS__`：`api.isDesktop()` 靠它判定宿主，否则被判成网页版，
    // 「通用 / 更新与关于」等 desktop-or-demo 的节会整节消失，测的就不是重排了。
    vi.stubGlobal("window", { __TAURI_INTERNALS__: {}, location: { hash } });
  }
  return renderToStaticMarkup(createElement(SettingsPage));
}

/** 取包含 `id="<id>"` 的那个开始标签（用来查属性：hidden / aria-selected / class）。 */
function tagOf(html: string, id: string): string {
  const at = html.indexOf(`id="${id}"`);
  if (at < 0) return "";
  const open = html.lastIndexOf("<", at);
  const close = html.indexOf(">", at);
  return close < 0 ? "" : html.slice(open, close + 1);
}

/** 截出某一节渲染出来的整段 HTML（按 `data-settings-section` 边界）。 */
function sectionMarkup(html: string, id: string): string {
  const anchor = `data-settings-section="${id}"`;
  const start = html.indexOf(anchor);
  if (start < 0) return "";
  const next = html.indexOf('data-settings-section="', start + anchor.length);
  return html.slice(start, next < 0 ? html.length : next);
}

/**
 * 取面板的折叠按钮标签。
 *
 * `aria-expanded` 在 `<button>` 上（`<h2>` 里放按钮，标题锚点仍在 h2 上），
 * 所以按 `aria-controls="<id>-content"` 反查那一个按钮标签。
 */
function toggleOf(html: string, id: string): string {
  const at = html.indexOf(`aria-controls="${id}-content"`);
  if (at < 0) return "";
  const open = html.lastIndexOf("<", at);
  const close = html.indexOf(">", at);
  return close < 0 ? "" : html.slice(open, close + 1);
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("顶栏：标题 + 搜索 + 五分类标签", () => {
  it("有固定顶栏（sticky）、标题、搜索框与 Ctrl K 提示", () => {
    const html = renderPage();
    expect(html).toContain("sticky top-0");
    expect(html).toContain('aria-label="搜索设置项"');
    expect(html).toContain("搜索设置，如续期、签到、托盘");
    expect(html).toContain("Ctrl K");
  });

  it("五个分类标签按固定顺序出现，默认只有「通用」被选中", () => {
    const html = renderPage();
    expect(html).toContain('role="tablist"');
    expect(html).toContain('aria-label="设置分类"');

    const order = SETTINGS_GROUPS.map((group) => html.indexOf(`>${group.title}</button>`));
    for (const index of order) expect(index).toBeGreaterThan(-1);
    expect([...order].sort((a, b) => a - b)).toEqual(order);

    // 有且只有一个 aria-selected="true"，且就是「通用」那一项。
    expect(html.match(/aria-selected="true"/g) ?? []).toHaveLength(1);
    expect(tagOf(html, "settings-tab-general")).toContain('aria-selected="true"');
    for (const group of SETTINGS_GROUPS.filter((entry) => entry.id !== "general")) {
      expect(tagOf(html, `settings-tab-${group.id}`)).toContain('aria-selected="false"');
    }
  });

  it("标签带 aria-controls 指向自己的分类面板，且标签项都是原生 button", () => {
    const html = renderPage();
    for (const group of SETTINGS_GROUPS) {
      const tag = tagOf(html, `settings-tab-${group.id}`);
      expect(tag, `${group.id} 的标签不是 button`).toContain("<button");
      expect(tag).toContain(`aria-controls="settings-category-${group.id}"`);
      expect(html).toContain(`aria-labelledby="settings-tab-${group.id}"`);
    }
  });
});

describe("按分类显示：五类全部挂载，非当前类只 hidden（不卸载 → 草稿不丢）", () => {
  it("五个分类面板都在 DOM 里，只有「通用」可见", () => {
    const html = renderPage();
    expect(html.match(/role="tabpanel"/g) ?? []).toHaveLength(5);
    for (const group of SETTINGS_GROUPS) {
      const tag = tagOf(html, `settings-category-${group.id}`);
      expect(tag, `缺少分类面板 ${group.id}`).toContain('role="tabpanel"');
      if (group.id === "general") {
        expect(tag, "通用不该被隐藏").not.toContain("hidden");
      } else {
        expect(tag, `${group.id} 应被隐藏`).toContain("hidden");
      }
    }
  });

  it("所有设置项都真的渲染在 DOM 里（折叠 / 隐藏只是展示，不丢控件）", () => {
    const html = renderPage();
    // 关键控件的 DOM id：外观、桌面与启动、账号与同步、自动化、数据、更新、关于。
    const controlIds = [
      "appearance-credit-palette",
      "appearance-sessions-nav",
      "companion-enabled",
      "startup-silent",
      "close-to-tray",
      "sync-default-archive",
      "automation-sync-switch",
      "rl-enabled",
      "request-rhythm-credit-interval",
      "update-auto-check",
      "update-proxy",
      "about-version",
    ];
    for (const id of controlIds) {
      expect(html, `控件 ${id} 没渲染出来`).toContain(`id="${id}"`);
    }
    // 四类客户端路径行的行级锚点（账号页「选择安装位置」的落点）。
    for (const slot of ["workbuddyCn", "workbuddyAi", "codebuddyIde", "codebuddyIdeCn"]) {
      expect(html, `缺少行锚点 client-paths-${slot}`).toContain(`id="client-paths-${slot}"`);
    }
    // 说明：`ka-keep-idle`（续期间隔行）要等配置异步加载完才渲染，SSR 首帧不存在；
    // 它由 `settings-deep-link.test.ts` 的锚点账与实机深链验证覆盖。
    // 主题三张缩略图卡片都在（aria-pressed 由当前偏好决定，SSR 下默认「跟随系统」）。
    expect(html).toContain('aria-label="主题"');
    expect(html).toContain('aria-pressed="true"');
    for (const label of ["跟随系统", "浅色", "深色"]) expect(html).toContain(label);
  });
});

describe("面板折叠与摘要", () => {
  it("每个分类的第一块默认展开，其余折叠并带摘要", () => {
    const html = renderPage();
    // 账号与同步的第一块是「支持工具」（tools），默认展开。
    expect(toggleOf(html, "settings-tools")).toContain('aria-expanded="true"');
    expect(tagOf(html, "settings-tools-content")).not.toContain("hidden");
    // 其余块默认折叠；内容仍在 DOM 里（只是 hidden）。
    for (const id of ["settings-keepalive", "settings-repair", "settings-reset-all"]) {
      expect(toggleOf(html, id), `${id} 应可折叠`).toContain('aria-expanded="false"');
      expect(tagOf(html, `${id}-content`), `${id} 的内容应被隐藏`).toContain("hidden");
    }
    // 每块面板的折叠按钮都指向自己的内容容器。
    expect(toggleOf(html, "settings-tools")).toContain('aria-controls="settings-tools-content"');
    expect(toggleOf(html, "settings-keepalive")).toContain('aria-controls="settings-keepalive-content"');
  });

  it("所有折叠摘要都渲染出来（折叠时也看得出里面是什么）", () => {
    const html = renderPage();
    for (const [id, summary] of Object.entries(PANEL_SUMMARIES)) {
      expect(html, `面板 ${id} 的摘要「${summary}」没渲染`).toContain(summary);
    }
  });

  it("「通用」的两块是不可折叠的盒子（原型里没有折叠箭头）", () => {
    const html = renderPage();
    for (const id of ["settings-appearance", "settings-panel-startup"]) {
      const tag = tagOf(html, id);
      expect(tag, `${id} 不该渲染折叠按钮`).not.toContain("aria-expanded");
    }
    expect(html).toContain('<h2 id="settings-appearance"');
    expect(html).toContain('<h2 id="settings-panel-startup"');
  });
});

describe("行级落点标记（data-settings-row）", () => {
  /**
   * 需要「配置加载完」才渲染的行（与 `index.test.ts` 的 `LOADED_LATER_ROWS` 同一份口径）：
   * 它们首帧没有行标记，落点逻辑由 `settings-focus.test.ts` 覆盖。
   */
  const DEFERRED_ROWS = new Set([
    "启用自动签到",
    "签到时间段",
    "参与自动签到的账号",
    "签到日志",
    "保活频率",
    "续期间隔",
    "仅在临期时续期",
    "保活阈值",
    "分摊天数",
    "惰性刷新",
    "参与保活的账号",
    "启用自动轮换",
    "检查间隔",
    "切换冷却",
    "到期差异阈值",
    "到期紧迫阈值",
    "最小剩余积分",
    "轮换日志",
    "只读查询使用本机凭据",
    "写操作使用本机凭据",
    "本机客户端解密能力",
  ]);

  it("注册表里每条行标题都有唯一的 data-settings-row 标记（搜索/深链才能落到那一行）", () => {
    const html = renderPage("");
    const sections = visibleSettingsSections();
    for (const section of sections) {
      const markup = sectionMarkup(html, section.id);
      expect(markup, `页面里没有 ${section.id} 这一节`).not.toBe("");
      for (const row of section.rows) {
        if (DEFERRED_ROWS.has(row)) continue;
        expect(markup, `${section.id} 的行「${row}」没有行级标记`).toContain(
          `data-settings-row="${row}"`,
        );
      }
    }
  });

  it("同一节内的行标记不重复（同一面板里按标签定位不会撞车）", () => {
    const html = renderPage("");
    for (const section of visibleSettingsSections()) {
      const markup = sectionMarkup(html, section.id);
      const markers = [...markup.matchAll(/data-settings-row="([^"]*)"/g)].map((match) => match[1]);
      const duplicates = markers.filter((marker, index) => markers.indexOf(marker) !== index);
      expect(duplicates, `${section.id} 里有重复的行标记`).toEqual([]);
    }
  });
});

describe("锚点唯一性", () => {
  it("渲染结果里没有重复的 DOM id（拆面板后 `settings-appearance` 不能再挂两处）", () => {
    const html = renderPage();
    const ids = [...html.matchAll(/ id="([^"]+)"/g)].map((match) => match[1]);
    const seen = new Set<string>();
    const duplicated: string[] = [];
    for (const id of ids) {
      if (seen.has(id)) duplicated.push(id);
      else seen.add(id);
    }
    expect(duplicated).toEqual([]);
    // 顺带确认深链锚点真的都在（节 / 段 / 面板 / 行级）。
    for (const id of [
      "settings-desktop-behavior",
      "settings-appearance",
      "settings-panel-startup",
      "settings-companion",
      "settings-startup",
      "settings-tools",
      "settings-client-paths",
      "settings-account-sync",
      "settings-archive-sync",
      "settings-sync",
      "settings-renewal-role",
      "settings-credential",
      "settings-permission",
      "settings-auto-rotate",
      "settings-rate-limit",
      "settings-request-rhythm",
      "settings-logs",
      "settings-notifications",
      "settings-error-log",
      "settings-token-history",
      "settings-repair",
      "settings-diagnostics",
      "settings-pending-writes",
      "settings-legacy-import",
      "settings-reset-all",
      "settings-update-bundle",
      "settings-updates",
      "settings-bundle",
      "settings-about",
    ]) {
      expect(seen.has(id), `缺少锚点 ${id}`).toBe(true);
    }
  });
});

describe("「恢复所有设置」仍在「数据与日志」末尾", () => {
  it("位于该分类最后一块，标题带警示色并写明需确认", () => {
    const html = renderPage();
    const dataStart = html.indexOf('id="settings-category-data"');
    const systemStart = html.indexOf('id="settings-category-system"');
    expect(dataStart).toBeGreaterThan(-1);
    expect(systemStart).toBeGreaterThan(dataStart);
    const data = html.slice(dataStart, systemStart);

    const positions = ["日志与历史", "已删除会话的统计", "诊断与修复", "从旧版导入关联", "恢复所有设置"].map(
      (title) => data.indexOf(title),
    );
    for (const position of positions) expect(position).toBeGreaterThan(-1);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);

    // 警示色标题 + 摘要「需确认」。
    expect(tagOf(html, "settings-reset-all")).toContain("text-destructive");
    expect(data).toContain("需确认");
    // 风险说明与入口按钮仍在（确认框里的两栏在打开后才渲染，这里锁入口与提示文案）。
    expect(data).toContain("把四份自动化配置与 9 项前端偏好一次恢复为出厂默认");
    expect(data).toContain("先自动导出一份设置包备份");
    expect(data).toContain("恢复所有设置");
  });
});

describe("深链首帧：切类 + 展开", () => {
  it("#settings-keepalive → 切到自动化并展开「保活与续期」", () => {
    const html = renderPage("#settings-keepalive");
    expect(tagOf(html, "settings-tab-automation")).toContain('aria-selected="true"');
    expect(tagOf(html, "settings-tab-general")).toContain('aria-selected="false"');
    expect(tagOf(html, "settings-category-automation")).not.toContain("hidden");
    expect(tagOf(html, "settings-category-general")).toContain("hidden");
    // 目标面板（默认折叠的那一类）必须展开，否则落点没有布局。
    expect(toggleOf(html, "settings-keepalive")).toContain('aria-expanded="true"');
    expect(tagOf(html, "settings-keepalive-content")).not.toContain("hidden");
  });

  it("#settings-renewal-role → 切到账号与同步并展开「续期主机与只读」", () => {
    const html = renderPage("#settings-renewal-role");
    expect(tagOf(html, "settings-tab-account")).toContain('aria-selected="true"');
    expect(tagOf(html, "settings-category-account")).not.toContain("hidden");
    expect(toggleOf(html, "settings-renewal-role")).toContain('aria-expanded="true"');
    expect(tagOf(html, "settings-renewal-role-content")).not.toContain("hidden");
  });

  it("#settings-startup 与 #client-paths-<slot> 也按锚点定位到对应分类", () => {
    expect(tagOf(renderPage("#settings-startup"), "settings-tab-general")).toContain(
      'aria-selected="true"',
    );
    expect(tagOf(renderPage("#client-paths-codebuddyIde"), "settings-tab-account")).toContain(
      'aria-selected="true"',
    );
    expect(tagOf(renderPage("#ka-keep-idle"), "settings-tab-automation")).toContain(
      'aria-selected="true"',
    );
  });

  it("HashRouter 的路由 hash（#/settings）与未知锚点都停在默认分类，且不误展开", () => {
    for (const hash of ["#/settings", "#settings-does-not-exist"]) {
      const html = renderPage(hash);
      expect(tagOf(html, "settings-tab-general")).toContain('aria-selected="true"');
      // 默认展开口径不受影响：保活卡仍折叠。
      expect(toggleOf(html, "settings-keepalive")).toContain('aria-expanded="false"');
    }
  });
});

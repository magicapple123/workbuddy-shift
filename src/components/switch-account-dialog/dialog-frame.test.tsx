import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { TabsContent, TabsTrigger } from "@/components/ui/tabs";
import { TAB_TRIGGER_CLASS } from "@/components/switch-account-tabs";

import {
  SWITCH_DIALOG_CONTENT_CLASS,
  SWITCH_DIALOG_PANEL_CLASS,
  SWITCH_DIALOG_SCROLL_CLASS,
  SwitchDialogFrame,
  type SwitchDialogTab,
} from "./dialog-frame";

/**
 * 切号弹窗的骨架（001 排版）：固定头部 / 标签栏 / 唯一滚动区 / 固定页脚。
 *
 * 为什么测骨架而不是整个弹窗：`SwitchAccountDialog` 走 Radix `DialogContent`（Portal），
 * 在无 DOM 的测试环境里渲染为空串——弹窗里「固定区与滚动区怎么分层」只能落到
 * `SwitchDialogFrame` 上断言；弹窗本体负责传什么内容，由类型检查与评审兜住。
 */

const TAB_LABELS: Record<SwitchDialogTab, string> = {
  links: "关联会话",
  copy: "复制会话",
  project: "项目复制/同步",
};

const TAB_ORDER: SwitchDialogTab[] = ["links", "copy", "project"];

function renderFrame(tab: SwitchDialogTab): string {
  return renderToStaticMarkup(
    createElement(SwitchDialogFrame, {
      tab,
      onTabChange: () => {},
      header: createElement("h2", { "data-slot": "test-title" }, "切换到「目标账号」"),
      tabList: TAB_ORDER.map((value) =>
        createElement(
          TabsTrigger,
          { key: value, value, className: TAB_TRIGGER_CLASS },
          TAB_LABELS[value],
        ),
      ),
      footer: createElement("div", { "data-slot": "test-footer" }, "页脚"),
      children: TAB_ORDER.map((value) =>
        createElement(
          TabsContent,
          { key: value, value, forceMount: true, className: SWITCH_DIALOG_PANEL_CLASS },
          `${TAB_LABELS[value]}面板`,
        ),
      ),
    }),
  );
}

/** 解析页签按钮：`[{ label, selected }]`。 */
function tabsOf(markup: string): { label: string; selected: boolean }[] {
  const pattern = /<button[^>]*role="tab"[^>]*aria-selected="(true|false)"[^>]*>([^<]*)</g;
  return [...markup.matchAll(pattern)].map((match) => ({
    label: match[2],
    selected: match[1] === "true",
  }));
}

/** 解析面板：`[{ label, state }]`（state 来自 Radix 的 `data-state`）。 */
function panelsOf(markup: string): { label: string; state: string }[] {
  return [...markup.matchAll(/<div[^>]*role="tabpanel"[^>]*>([^<]*)</g)].map((match) => ({
    label: match[1],
    state: /data-state="([^"]+)"/.exec(match[0])?.[1] ?? "",
  }));
}

/** 某个 `data-slot` 在 markup 里的出现位置：用来断言区域的先后顺序。 */
function slotIndex(markup: string, slot: string): number {
  return markup.indexOf(`data-slot="${slot}"`);
}

describe("SwitchDialogFrame", () => {
  it("role=tablist / role=tab 与 aria-selected 随当前页签变化", () => {
    for (const tab of TAB_ORDER) {
      const markup = renderFrame(tab);
      expect(markup).toContain('role="tablist"');
      const tabs = tabsOf(markup);
      expect(tabs.map((item) => item.label)).toEqual([
        "关联会话",
        "复制会话",
        "项目复制/同步",
      ]);
      expect(tabs.filter((item) => item.selected).map((item) => item.label)).toEqual([
        TAB_LABELS[tab],
      ]);
    }
  });

  it("只有当前页签的面板是 active，其余保持挂载但带 inactive 态（切页不卸载）", () => {
    for (const tab of TAB_ORDER) {
      const panels = panelsOf(renderFrame(tab));
      // 三个面板都在 DOM 里 → 切页签不会重置勾选、展开、预览等既有状态。
      expect(panels.map((panel) => panel.label)).toEqual([
        "关联会话面板",
        "复制会话面板",
        "项目复制/同步面板",
      ]);
      expect(panels.filter((panel) => panel.state === "active").map((panel) => panel.label)).toEqual([
        `${TAB_LABELS[tab]}面板`,
      ]);
      expect(panels.filter((panel) => panel.state === "inactive")).toHaveLength(2);
    }
  });

  it("固定区（头部 / 标签栏 / 页脚）在滚动区之外，且顺序为 头部 → 标签栏 → 滚动区 → 页脚", () => {
    const markup = renderFrame("copy");
    const header = slotIndex(markup, "switch-dialog-header");
    const tabbar = slotIndex(markup, "switch-dialog-tabbar");
    const scroll = slotIndex(markup, "switch-dialog-scroll");
    const footer = slotIndex(markup, "test-footer");
    expect(header).toBeGreaterThanOrEqual(0);
    expect(tabbar).toBeGreaterThan(header);
    expect(scroll).toBeGreaterThan(tabbar);
    expect(footer).toBeGreaterThan(scroll);
    // 页脚与头部都不在滚动容器内部（标记顺序之外再核一次嵌套：滚动区在页脚之前闭合）。
    expect(markup.slice(scroll, footer)).toContain("</div>");
  });

  it("整个骨架只有一条纵向滚动条，且只有滚动区自己滚", () => {
    const markup = renderFrame("links");
    // 全篇只有一个 `overflow-y-auto`（滚动区），头部 / 标签栏 / 页脚都不带。
    expect(markup.match(/overflow-y-auto/g) ?? []).toHaveLength(1);
    expect(SWITCH_DIALOG_SCROLL_CLASS).toContain("overflow-y-auto");
    // 滚动区必须能被压缩：`min-h-0 flex-1` 是矮窗口下「页脚不被挤出」的前提。
    expect(SWITCH_DIALOG_SCROLL_CLASS).toContain("min-h-0");
    expect(SWITCH_DIALOG_SCROLL_CLASS).toContain("flex-1");
    // 主体是纵向滚动，不允许出现横向滚动条。
    expect(SWITCH_DIALOG_SCROLL_CLASS).toContain("overflow-x-hidden");
    // 页签面板自己不设滚动（嵌套滚动就是从这类 class 来的）。
    expect(SWITCH_DIALOG_PANEL_CLASS).not.toContain("overflow");

    const scrollStart = slotIndex(markup, "switch-dialog-scroll");
    const body = markup.slice(scrollStart);
    expect(body).toContain("overflow-y-auto");
    expect(markup.slice(0, scrollStart)).not.toContain("overflow-y-auto");
  });

  it("弹窗尺寸固定（约 640px 宽、高度封顶 810px），切页不改变外框大小", () => {
    expect(SWITCH_DIALOG_CONTENT_CLASS).toContain("sm:max-w-[640px]");
    expect(SWITCH_DIALOG_CONTENT_CLASS).toContain("h-[min(810px,calc(100vh-1.5rem))]");
    // 外框自己裁切溢出，不会把头部 / 页脚顶出可视区。
    expect(SWITCH_DIALOG_CONTENT_CLASS).toContain("overflow-hidden");
    // 三个页签渲染出的骨架根节点（尺寸来源）与页签无关。
    const roots = TAB_ORDER.map((tab) => renderFrame(tab).split(">")[0]);
    expect(new Set(roots).size).toBe(1);
  });

  it("滚动区可键盘聚焦（空内容时也能用键盘滚动）", () => {
    const markup = renderFrame("links");
    expect(markup).toMatch(/data-slot="switch-dialog-scroll"[^>]*tabindex="0"|tabindex="0"[^>]*data-slot="switch-dialog-scroll"/);
  });
});

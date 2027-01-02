import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { emphasizeCounts, summaryClauses, SwitchAccountFooter } from "./dialog-footer";
import { switchFooterSummary } from "./footer-summary";

/**
 * 页脚（001 排版）：摘要独占一行在上、左侧登录入口 + 右侧取消/确认在下。
 *
 * 断言的是页面结构与文案口径，不涉及任何真实切换动作：按钮回调这里只是空实现。
 */

const BASE_SUMMARY = switchFooterSummary({
  copyCount: 2,
  syncCount: 3,
  overwriteCount: 0,
  planItems: [],
  projectPending: false,
});

function renderFooter(props: Partial<Parameters<typeof SwitchAccountFooter>[0]> = {}): string {
  return renderToStaticMarkup(
    createElement(SwitchAccountFooter, {
      summary: BASE_SUMMARY,
      busy: false,
      loginPreparing: false,
      loginDisabled: false,
      confirmDisabled: false,
      onLogin: () => {},
      onCancel: () => {},
      onConfirm: () => {},
      ...props,
    }),
  );
}

interface ParsedButton {
  label: string;
  disabled: boolean;
  title: string;
}

function buttonsOf(markup: string): ParsedButton[] {
  return [...markup.matchAll(/<button([^>]*)>([\s\S]*?)<\/button>/g)].map((match) => ({
    label: match[2].replace(/<[^>]+>/g, "").trim(),
    disabled: /\sdisabled=""/.test(match[1]),
    title: /title="([^"]*)"/.exec(match[1])?.[1] ?? "",
  }));
}

/** 去掉标签后的纯文本：用来核对「加粗数字」没有改动原文。 */
function textOf(markup: string): string {
  return markup.replace(/<[^>]+>/g, "");
}

/** 取出摘要块的 HTML（`data-slot="switch-dialog-summary"` 那个 div）。 */
function summaryBlockOf(markup: string): string {
  return (
    markup.match(/<div data-slot="switch-dialog-summary"[\s\S]*?<\/div>/)?.[0] ??
    ""
  );
}

describe("SwitchAccountFooter", () => {
  it("摘要独占一行，位于动作行之上", () => {
    const markup = renderFooter();
    const summary = markup.indexOf('data-slot="switch-dialog-summary"');
    const actions = markup.indexOf('data-slot="switch-dialog-actions"');
    expect(summary).toBeGreaterThanOrEqual(0);
    expect(actions).toBeGreaterThan(summary);
    // 页脚是纵向两行（摘要在上、动作行在下），窄宽都不把摘要和按钮并排挤出换行。
    const footerClass = /<div data-slot="dialog-footer" class="([^"]*)"/.exec(markup)?.[1] ?? "";
    expect(footerClass).toContain("flex-col");
    expect(footerClass).not.toContain("sm:flex-row");
    expect(footerClass).not.toContain("flex-col-reverse");
    expect(footerClass).toContain("border-t");
    expect(footerClass).toContain("shrink-0");
  });

  it("左侧保留 WorkBuddy 登录入口，右侧保留取消与确认切换", () => {
    const markup = renderFooter();
    const buttons = buttonsOf(markup);
    expect(buttons.map((button) => button.label)).toEqual([
      "在 WorkBuddy 中登录该账号…",
      "取消",
      "确认切换",
    ]);
    // 登录入口是动作行里排在取消 / 确认之前的那个（左侧），其余两个在右侧按钮组里。
    const actions = markup.slice(markup.indexOf('data-slot="switch-dialog-actions"'));
    expect(actions.indexOf("在 WorkBuddy 中登录该账号…")).toBeLessThan(actions.indexOf("取消"));
    expect(actions.indexOf("ml-auto")).toBeGreaterThan(actions.indexOf("在 WorkBuddy 中登录该账号…"));
    expect(actions.indexOf("ml-auto")).toBeLessThan(actions.indexOf("取消"));
    // 登录入口的悬停说明（说明它不是免登切号）保持原样。
    expect(buttons[0].title).toContain("不是免登切号");
  });

  it("忙碌态：确认按钮变「切换中…」且取消与确认都禁用", () => {
    const buttons = buttonsOf(renderFooter({ busy: true, confirmDisabled: true }));
    const byLabel = new Map(buttons.map((button) => [button.label, button]));
    expect(byLabel.get("切换中…")?.disabled).toBe(true);
    expect(byLabel.get("确认切换")).toBeUndefined();
    expect(byLabel.get("取消")?.disabled).toBe(true);
  });

  it("登录准备中：登录入口文案与禁用状态随 props 变化", () => {
    const preparing = buttonsOf(renderFooter({ loginPreparing: true, loginDisabled: true }));
    expect(preparing[0].label).toBe("准备登录页…");
    expect(preparing[0].disabled).toBe(true);
  });

  it("确认按钮可被单独禁用（已选项目但未预览）", () => {
    const buttons = buttonsOf(renderFooter({ confirmDisabled: true }));
    const confirm = buttons.find((button) => button.label === "确认切换");
    expect(confirm?.disabled).toBe(true);
    expect(buttons.find((button) => button.label === "取消")?.disabled).toBe(false);
  });

  it("摘要句里的数量加粗突出，且原文逐字不变", () => {
    const markup = renderFooter();
    expect(markup).toContain("font-semibold text-primary tabular-nums");
    const summaryText = textOf(summaryBlockOf(markup));
    expect(summaryText).toContain("将复制 2 个、同步 3 个关联会话");
    // 数字被强调成独立元素（不是改文案）：原文拼回去与摘要主句逐字相等。
    expect(summaryText).toBe(BASE_SUMMARY.primary);
  });

  it("次摘要与待处理提示各占一行（覆盖风险 / 项目未预览）", () => {
    const summary = switchFooterSummary({
      copyCount: 1,
      syncCount: 1,
      overwriteCount: 1,
      planItems: [],
      projectPending: true,
    });
    const summaryHtml = summaryBlockOf(renderFooter({ summary }));
    expect(summaryHtml).not.toBe("");
    expect(textOf(summaryHtml)).toContain("其中 1 个会替换目标账号的完整内容");
    expect(summaryHtml).toContain("text-warning");
  });
});

describe("emphasizeCounts / summaryClauses", () => {
  it("emphasizeCounts 只把数字包一层，纯文本内容与入参一致", () => {
    const text = "将同步 12 个关联会话";
    const html = renderToStaticMarkup(createElement("p", null, emphasizeCounts(text)));
    expect(html).toContain(">12<");
    expect(html).toContain("font-semibold");
    expect(textOf(html)).toBe(text);
  });

  it("没有数字时不包任何 span", () => {
    const html = renderToStaticMarkup(createElement("p", null, emphasizeCounts("本次仅切换账号")));
    expect(html).toBe("<p>本次仅切换账号</p>");
  });

  it("summaryClauses 只在「、」后断句，拼回去仍是原句", () => {
    expect(summaryClauses("将复制 1 个、同步 2 个关联会话")).toEqual([
      "将复制 1 个、",
      "同步 2 个关联会话",
    ]);
    expect(summaryClauses("本次仅切换账号")).toEqual(["本次仅切换账号"]);
    expect(summaryClauses("")).toEqual([]);
    expect(summaryClauses("将复制 1 个、同步 2 个关联会话").join("")).toBe(
      "将复制 1 个、同步 2 个关联会话",
    );
  });
});

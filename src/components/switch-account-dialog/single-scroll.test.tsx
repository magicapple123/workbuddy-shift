import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import type { Session } from "@/lib/types";

import { CopyTab } from "./copy-tab";
import { SwitchProjectSelection, type SwitchProjectList } from "./project-selection";
import { SwitchProjectTab } from "./project-tab";

/**
 * 页签内容里的「嵌套滚动」必须消失：会话树、项目清单都交给弹窗中间那一条滚动条。
 *
 * 这里断言的是**渲染出来的 class**：只要子组件又带上 `overflow-y-auto` / `max-h-…`，
 * 就会出现「滚动条套滚动条」，矮窗口下滚到底也只能滚到内层的底。
 */

const SESSIONS: Session[] = [
  { id: "t1", title: "周报", cwd: "", updatedAt: 3, hasHistory: true, isPlayground: true },
  {
    id: "s1",
    title: "整理需求文档",
    cwd: "D:/work/demo",
    updatedAt: 2,
    hasHistory: true,
    spaceId: "sp1",
    spaceName: "示例空间",
  },
  {
    id: "s2",
    title: "排查登录问题",
    cwd: "D:/work/demo",
    updatedAt: 1,
    hasHistory: false,
    spaceId: "sp1",
    spaceName: "示例空间",
  },
];

function renderCopy(overrides: Partial<Parameters<typeof CopyTab>[0]> = {}): string {
  return renderToStaticMarkup(
    createElement(CopyTab, {
      loading: false,
      sessions: SESSIONS,
      empty: false,
      hint: "把当前账号勾选的会话复制给目标账号",
      currentUid: "uid-me",
      selected: new Set<string>(["s1"]),
      expanded: new Set<string>(["task", "space", "space:sp1"]),
      busy: false,
      archiveClaimed: false,
      onToggleSession: () => {},
      onToggleGroup: () => {},
      onToggleExpanded: () => {},
      onArchiveChange: () => {},
      ...overrides,
    }),
  );
}

describe("复制会话页签（CopyTab）", () => {
  it("会话树自身不再滚动（scrollable=false，没有 max-h / overflow-y-auto），长树跟随弹窗滚动区", () => {
    const markup = renderCopy();
    // `scrollable={false}` 是共享会话树新增的开关：树不再设 max-height / overflow-y。
    expect(markup).toContain('data-scrollable="false"');
    expect(markup).not.toContain("overflow-y-auto");
    expect(markup).not.toContain("max-h-");
    // 树本身仍然完整渲染：分组标题 + 会话行 + 已选计数都在。
    expect(markup).toContain("任务");
    expect(markup).toContain("示例空间");
    expect(markup).toContain("整理需求文档");
    expect(markup).toContain("排查登录问题");
  });

  it("归档勾选与「同时补齐归档」说明保持不变", () => {
    const markup = renderCopy({ archiveClaimed: true });
    expect(markup).toContain("同时补齐新认领会话的归档状态");
    expect(markup).toContain("仅对「本次新认领、且来源会话已归档」的那几条生效");
  });

  it("没有会话时保留空态文案（区分「没登录」与「暂无会话」）", () => {
    expect(
      renderCopy({ sessions: [], empty: true, currentUid: null, hint: "未检测到当前登录账号" }),
    ).toContain("未检测到当前登录账号，无法列出会话");
    expect(
      renderCopy({ sessions: [], empty: true, currentUid: "uid-me", hint: "当前账号暂无普通会话" }),
    ).toContain("当前账号暂无普通会话");
  });
});

function renderProjectTab(
  overrides: Partial<Parameters<typeof SwitchProjectTab>[0]> = {},
): string {
  return renderToStaticMarkup(
    createElement(SwitchProjectTab, {
      targetAccountId: "acc-target",
      sourceAccountId: "acc-source",
      currentUid: "uid-me",
      busy: false,
      loadingSessions: false,
      loading: false,
      error: "",
      data: null,
      selectionKey: 0,
      onRefresh: () => {},
      onChange: () => {},
      ...overrides,
    }),
  );
}

const PROJECTS: SwitchProjectList = {
  sourceAccountId: "acc-source",
  projects: [
    { projectId: "p1", name: "日报助手", role: "owner" },
    { projectId: "p2", name: "周报助手", role: "owner" },
  ],
};

describe("项目复制/同步页签（SwitchProjectTab）", () => {
  it("空项目态保留文案与「重新读取项目列表」入口，且不自带滚动", () => {
    const markup = renderProjectTab({ data: { sourceAccountId: "acc-source", projects: [] } });
    expect(markup).toContain("当前账号没有可复制或同步的原生项目。");
    expect(markup).toContain("重新读取项目列表");
    expect(markup).not.toContain("overflow-y-auto");
  });

  it("读取失败时保留错误提示与重新读取按钮", () => {
    const markup = renderProjectTab({ error: "读取项目失败" });
    expect(markup).toContain('role="alert"');
    expect(markup).toContain("读取项目失败");
    expect(markup).toContain("重新读取项目列表");
  });

  it("项目清单不再限高滚动（去掉 max-h / overflow-auto）", () => {
    const markup = renderProjectTab({ data: PROJECTS });
    expect(markup).toContain("日报助手");
    expect(markup).toContain("周报助手");
    expect(markup).not.toContain("overflow-auto");
    expect(markup).not.toContain("max-h-");
  });
});

describe("项目选择（SwitchProjectSelection）", () => {
  it("项目清单与批量上限行照旧，没有任何内部滚动容器", () => {
    const markup = renderToStaticMarkup(
      createElement(SwitchProjectSelection, {
        target: "acc-target",
        data: PROJECTS,
        busy: false,
        onChange: () => {},
      }),
    );
    expect(markup).toContain("同时复制或同步项目（可多选）");
    expect(markup).toContain("已选 0 /");
    expect(markup).not.toContain("overflow-auto");
    expect(markup).not.toContain("max-h-");
    // 没勾项目时不会出现预览按钮（预览要用户先选项目）。
    expect(markup).not.toContain("预览项目");
  });
});

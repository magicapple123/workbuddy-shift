import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { SessionTreeList } from "@/components/session-tree";
import type { AccountMeta, Session } from "@/lib/types";

import {
  LINKED_WIZARD_LAST_STEP,
  LINKED_WIZARD_STEPS,
  LinkedWizardBatchBar,
  LinkedWizardLayout,
  LinkedWizardSearch,
  LinkedWizardSteps,
  applyBatchSelection,
  canJumpToStep,
  createRequestSequencer,
  filterAccountsByQuery,
  filterSessionsByQuery,
  resolveWizardNavigation,
  sourcePickResetsSelection,
  treeGroupKeys,
  wizardStepState,
} from "./add-linked-wizard";

/**
 * 三步向导的纯逻辑与骨架（006）。
 *
 * 钉住四类容易退化的规则：
 * 1. 步骤模型：三步文案与顺序、状态（已走 / 当前 / 未到）、只能回看走过的步骤；
 * 2. 导航判定：忙碌时一律不切步；「下一步」要满足当前步的前置条件；「上一步」不清选择；
 * 3. 批量作用域：**只作用于当前筛选结果**，作用域外的勾选一条都不动；
 * 4. 请求代号：晚到的旧响应（旧代号）不得覆盖新结果。
 */

function account(id: string, note: string): AccountMeta {
  return {
    id,
    uid: `uid-${id}`,
    email: null,
    nickname: note,
    enterpriseName: null,
    expiresAt: null,
    refreshExpiresAt: null,
    refreshedAt: null,
    createdAt: null,
    needsRelogin: false,
    needsReloginReason: null,
  };
}

function session(overrides: Partial<Session> & { id: string }): Session {
  return {
    title: `会话 ${overrides.id}`,
    cwd: "/ws/a",
    updatedAt: 1_700_000_000_000,
    hasHistory: true,
    isPlayground: false,
    ...overrides,
  };
}

const ACCOUNTS = [account("a", "工作账号"), account("b", "设计工作室"), account("c", "开发账号")];
const SESSIONS: Session[] = [
  session({ id: "s1", title: "切换账号弹窗优化", cwd: "/repos/workbuddy-shift", spaceId: "space-1", spaceName: "workbuddy-shift" }),
  session({ id: "s2", title: "发布前回归测试", cwd: "/repos/other", spaceId: "space-2", spaceName: "other" }),
  session({ id: "s3", title: "需求整理", cwd: "/repos/workbuddy-shift/docs", spaceId: "space-1", spaceName: "workbuddy-shift" }),
];

/** 取某个 `data-slot` 所在标签的开头片段（到 `>` 为止），用来断言布局类名。 */
function tagOf(html: string, slot: string): string {
  const start = html.indexOf(`data-slot="${slot}"`);
  expect(start).toBeGreaterThanOrEqual(0);
  return html.slice(start, html.indexOf(">", start));
}

describe("向导步骤模型", () => {
  it("三步依次是来源会话 / 目标账号 / 确认关联，序号连续", () => {
    expect(LINKED_WIZARD_STEPS.map((item) => item.label)).toEqual(["来源会话", "目标账号", "确认关联"]);
    expect(LINKED_WIZARD_STEPS.map((item) => item.step)).toEqual([0, 1, 2]);
    expect(LINKED_WIZARD_STEPS.map((item) => item.key)).toEqual(["source", "targets", "confirm"]);
    expect(LINKED_WIZARD_LAST_STEP).toBe(LINKED_WIZARD_STEPS.length - 1);
  });

  it("步骤状态：走过的算 done、当前算 current、没到的算 todo", () => {
    expect(wizardStepState(0, 0)).toBe("current");
    expect(wizardStepState(1, 0)).toBe("todo");
    expect(wizardStepState(0, 1)).toBe("done");
    expect(wizardStepState(1, 1)).toBe("current");
    expect(wizardStepState(2, 1)).toBe("todo");
    expect(wizardStepState(2, 2)).toBe("current");
  });

  it("只能回看走过的步骤：往前必须走「下一步」（那一步有校验）", () => {
    expect(canJumpToStep(0, 0)).toBe(false);
    expect(canJumpToStep(0, 1)).toBe(true);
    expect(canJumpToStep(1, 1)).toBe(false);
    expect(canJumpToStep(0, 2)).toBe(true);
    expect(canJumpToStep(1, 2)).toBe(true);
    expect(canJumpToStep(2, 2)).toBe(false);
  });
});

describe("向导导航判定", () => {
  it("满足前置条件才允许前进：0→1、1→2", () => {
    expect(resolveWizardNavigation({ step: 0, action: "next", busy: false, canAdvance: true })).toBe(1);
    expect(resolveWizardNavigation({ step: 1, action: "next", busy: false, canAdvance: true })).toBe(2);
  });

  it("前置条件不满足时不前进（返回 null，状态不变）", () => {
    expect(resolveWizardNavigation({ step: 0, action: "next", busy: false, canAdvance: false })).toBeNull();
    expect(resolveWizardNavigation({ step: 1, action: "next", busy: false, canAdvance: false })).toBeNull();
  });

  it("最后一步没有「下一步」（提交由主按钮触发，不由步骤导航触发）", () => {
    expect(resolveWizardNavigation({ step: 2, action: "next", busy: false, canAdvance: true })).toBeNull();
  });

  it("上一步总是允许：2→1、1→0，第一步再往前没有去处", () => {
    expect(resolveWizardNavigation({ step: 2, action: "back", busy: false, canAdvance: true })).toBe(1);
    expect(resolveWizardNavigation({ step: 1, action: "back", busy: false, canAdvance: false })).toBe(0);
    expect(resolveWizardNavigation({ step: 0, action: "back", busy: false, canAdvance: true })).toBeNull();
  });

  it("忙碌时任何切步都被拒绝（含上一步）", () => {
    expect(resolveWizardNavigation({ step: 0, action: "next", busy: true, canAdvance: true })).toBeNull();
    expect(resolveWizardNavigation({ step: 2, action: "back", busy: true, canAdvance: true })).toBeNull();
  });

  it("选回同一个来源账号不作废选择，换账号才作废", () => {
    expect(sourcePickResetsSelection("a", "a")).toBe(false);
    expect(sourcePickResetsSelection("a", "b")).toBe(true);
    expect(sourcePickResetsSelection("", "a")).toBe(true);
  });
});

describe("请求代号守卫（竞态）", () => {
  it("晚到的旧响应被拒绝：只认最新一次请求的结果", () => {
    const seq = createRequestSequencer();
    const first = seq.start();
    const second = seq.start();
    expect(seq.isCurrent(first)).toBe(false);
    expect(seq.isCurrent(second)).toBe(true);
  });

  it("作废后所有在途请求的结果都被拒绝（关窗 / 换来源 / 新预填）", () => {
    const seq = createRequestSequencer();
    const token = seq.start();
    expect(seq.isCurrent(token)).toBe(true);
    seq.invalidate();
    expect(seq.isCurrent(token)).toBe(false);
  });

  it("每个守卫各自独立：预览失效不影响会话读取的代号", () => {
    const preview = createRequestSequencer();
    const sessions = createRequestSequencer();
    const previewToken = preview.start();
    const sessionsToken = sessions.start();
    preview.invalidate();
    expect(preview.isCurrent(previewToken)).toBe(false);
    expect(sessions.isCurrent(sessionsToken)).toBe(true);
  });
});

describe("候选筛选（搜索）", () => {
  it("账号按显示名匹配，大小写与首尾空白都不影响", () => {
    expect(filterAccountsByQuery(ACCOUNTS, "设计").map((item) => item.id)).toEqual(["b"]);
    expect(filterAccountsByQuery(ACCOUNTS, "  开发  ").map((item) => item.id)).toEqual(["c"]);
    expect(filterAccountsByQuery(ACCOUNTS, "WORK")).toEqual([]);
    expect(filterAccountsByQuery(ACCOUNTS, "")).toHaveLength(3);
    // 空查询保持原顺序（选择顺序/账号库顺序有意义）。
    expect(filterAccountsByQuery(ACCOUNTS, "   ").map((item) => item.id)).toEqual(["a", "b", "c"]);
  });

  it("会话按标题 / 工作目录 / 空间名匹配", () => {
    expect(filterSessionsByQuery(SESSIONS, "回归").map((item) => item.id)).toEqual(["s2"]);
    expect(filterSessionsByQuery(SESSIONS, "workbuddy-shift").map((item) => item.id)).toEqual(["s1", "s3"]);
    expect(filterSessionsByQuery(SESSIONS, "需求").map((item) => item.id)).toEqual(["s3"]);
    expect(filterSessionsByQuery(SESSIONS, "不存在的关键词")).toEqual([]);
    expect(filterSessionsByQuery(SESSIONS, "")).toHaveLength(3);
  });
});

describe("批量勾选只作用于当前筛选结果", () => {
  it("全选：只把筛选出来的 id 加进勾选，作用域外的勾选保留", () => {
    const current = new Set(["s2"]);
    const next = applyBatchSelection(["s1", "s3"], current, "all");
    expect([...next].sort()).toEqual(["s1", "s2", "s3"]);
  });

  it("反选：只翻转筛选出来的 id，作用域外原样保留", () => {
    const current = new Set(["s1", "s2"]);
    const next = applyBatchSelection(["s1", "s3"], current, "invert");
    // s1 在作用域内被翻掉，s3 被翻上；作用域外的 s2 保留。
    expect([...next].sort()).toEqual(["s2", "s3"]);
  });

  it("清空：只清筛选出来的 id（不是把全部勾选清空）", () => {
    const current = new Set(["s1", "s2", "s3"]);
    const next = applyBatchSelection(["s1", "s3"], current, "clear");
    expect([...next]).toEqual(["s2"]);
  });

  it("空查询（作用域 = 全部会话）时与全选 / 反选 / 清空全部一致", () => {
    const ids = SESSIONS.map((item) => item.id);
    expect(applyBatchSelection(ids, new Set(), "all").size).toBe(3);
    expect([...applyBatchSelection(ids, new Set(["s2"]), "invert")]).toEqual(["s1", "s3"]);
    expect(applyBatchSelection(ids, new Set(ids), "clear").size).toBe(0);
  });

  it("不修改传入的勾选集合（纯函数）", () => {
    const current = new Set(["s1"]);
    applyBatchSelection(["s1", "s2"], current, "invert");
    expect([...current]).toEqual(["s1"]);
  });
});

describe("treeGroupKeys（搜索时展开分组）", () => {
  it("给出任务 / 空间两个种类键与每个空间分组键", () => {
    const keys = treeGroupKeys([
      session({ id: "t1", isPlayground: true }),
      ...SESSIONS,
    ]);
    expect(keys).toContain("task");
    expect(keys).toContain("space");
    expect(keys).toContain("space:space-1");
    expect(keys).toContain("space:space-2");
  });

  it("没有会话时没有分组键", () => {
    expect(treeGroupKeys([])).toEqual([]);
  });
});

describe("头部步骤指示", () => {
  it("三个步骤都渲染，当前步有 aria-current，只有走过的步骤可点", () => {
    const html = renderToStaticMarkup(
      <LinkedWizardSteps step={1} onSelect={() => {}} />,
    );
    expect(html).toContain("来源会话");
    expect(html).toContain("目标账号");
    expect(html).toContain("确认关联");
    expect(html).toContain('aria-current="step"');
    expect(html).toContain('data-step="source" data-state="done"');
    expect(html).toContain('data-step="targets" data-state="current"');
    expect(html).toContain('data-step="confirm" data-state="todo"');
    // 第一步（走过的）是唯一可点的按钮；当前步与未到的步骤被禁用。
    const buttons = html.split("<button").slice(1);
    expect(buttons).toHaveLength(3);
    expect(buttons[0]).not.toContain('disabled=""');
    expect(buttons[1]).toContain('disabled=""');
    expect(buttons[2]).toContain('disabled=""');
  });

  it("忙碌时走过的步骤也点不了", () => {
    const html = renderToStaticMarkup(<LinkedWizardSteps step={2} onSelect={() => {}} disabled />);
    expect(html.split("<button").slice(1).every((item) => item.includes('disabled=""'))).toBe(true);
  });

  it("第一步（没有走过的步骤）三个按钮都是禁用态", () => {
    const html = renderToStaticMarkup(<LinkedWizardSteps step={0} onSelect={() => {}} />);
    expect(html).toContain('aria-current="step"');
    expect(html.split("<button").slice(1).every((item) => item.includes('disabled=""'))).toBe(true);
  });
});

describe("步骤内工具区（搜索 / 批量栏）", () => {
  it("搜索框带占位符、无障碍名与当前值", () => {
    const html = renderToStaticMarkup(
      <LinkedWizardSearch value="回归" onChange={() => {}} placeholder="搜索会话名称" label="搜索会话" />,
    );
    expect(html).toContain('placeholder="搜索会话名称"');
    expect(html).toContain('aria-label="搜索会话"');
    expect(html).toContain('value="回归"');
  });

  it("批量栏展示候选计数、动作与已选计数，并在筛选时写明作用范围", () => {
    const html = renderToStaticMarkup(
      <LinkedWizardBatchBar
        countText="匹配 2 个会话"
        selectedText="已选 3 个会话"
        scopeNote="批量操作只作用于当前筛选结果"
        actions={[
          { key: "all", label: "全选匹配项", onClick: () => {} },
          { key: "clear", label: "清空", onClick: () => {}, disabled: true },
        ]}
      />,
    );
    expect(html).toContain("匹配 2 个会话");
    expect(html).toContain("已选 3 个会话");
    expect(html).toContain("全选匹配项");
    expect(html).toContain("清空");
    expect(html).toContain("批量操作只作用于当前筛选结果");
    expect(html).toContain('data-slot="linked-wizard-batch-scope"');
  });

  it("没有筛选时不显示作用范围说明（避免整页啰嗦）", () => {
    const html = renderToStaticMarkup(
      <LinkedWizardBatchBar countText="共 3 个账号" selectedText="已选 1 个目标账号" scopeNote={null} />,
    );
    expect(html).not.toContain("linked-wizard-batch-scope");
  });
});

describe("三步向导骨架布局（固定头部底部 + 单一滚动区）", () => {
  const html = renderToStaticMarkup(
    <LinkedWizardLayout
      header={<p>头部</p>}
      toolbar={<p>工具区</p>}
      footer={<p>底部</p>}
    >
      <SessionTreeList
        sessions={SESSIONS}
        selected={new Set()}
        expanded={new Set(["space"])}
        onToggleSession={() => {}}
        onToggleGroup={() => {}}
        onToggleExpanded={() => {}}
        scrollable={false}
      />
    </LinkedWizardLayout>,
  );

  it("头部与底部是 shrink-0（不参与压缩，固定住）", () => {
    expect(tagOf(html, "linked-wizard-header")).toContain("shrink-0");
    expect(tagOf(html, "linked-wizard-footer")).toContain("shrink-0");
    expect(tagOf(html, "linked-wizard-toolbar")).toContain("shrink-0");
  });

  it("中间只有一个滚动容器：flex-1 + min-h-0 + overflow-y-auto", () => {
    const scroll = tagOf(html, "linked-wizard-scroll");
    expect(scroll).toContain("overflow-y-auto");
    expect(scroll).toContain("flex-1");
    expect(scroll).toContain("min-h-0");
  });

  it("整棵结构里只有一处 overflow-y-auto（会话树不再自带滚动，没有嵌套滚动条）", () => {
    expect(html.split("overflow-y-auto")).toHaveLength(2);
    expect(html.split("max-h-")).toHaveLength(1);
    expect(tagOf(html, "session-tree")).toContain('data-scrollable="false"');
  });
});

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { SESSION_USAGE_ATTRIBUTION_DETAIL } from "@/lib/session-usage-copy";
import type { SessionCopyPreview } from "@/lib/types";

import { LinkedReviewStep, SessionUsageAttributionNote } from "./add-linked-review-step";

/**
 * 向导第三步「确认关联」的内容区（006）。
 *
 * 钉住五件事：
 * 1. 摘要里的来源 / 目标 / 数量是**真实选择**（不是占位符）；
 * 2. 多选目标时必须写明「预览只对应首个目标」，并且迁移被禁用且给出原因；
 * 3. 单目标时只有后端判定可迁移的项才有迁移勾选框，迁移风险文案照旧出现；
 * 4. 工作记忆默认不勾、文案写明「只追加缺失行」；用量归属说明原样保留；
 * 5. 预览的三种非就绪态（不适用 / 核验中 / 拿不到）各有明确文案，不假装有判定。
 */

const PREVIEW: SessionCopyPreview = {
  supported: true,
  items: [
    {
      id: "s1",
      title: "切换账号弹窗优化",
      cwd: "/repos/workbuddy-shift",
      plan: "expected_new",
      reasonCode: "first_time",
      reason: "目标账号还没有这条会话",
      migration: { allowed: true, reasonCode: "ok", reason: "" },
    },
    {
      id: "s2",
      title: "发布前回归测试",
      cwd: "/repos/other",
      plan: "reuse",
      reasonCode: "exists",
      reason: "目标账号已有同一条会话",
      migration: { allowed: false, reasonCode: "not_eligible", reason: "目标已有副本，无需迁移" },
    },
    {
      id: "s3",
      title: "需求整理",
      cwd: "/repos/docs",
      plan: "needs_review",
      reasonCode: "diverged",
      reason: "需要核对目标中的已有会话",
      migration: { allowed: false, reasonCode: "needs_review", reason: "证据不足，执行时再判定" },
    },
  ],
  summary: { reuse: 1, expectedNew: 1, needsReview: 1, migratable: 1 },
};

const MIGRATE_LOCKED =
  "多选目标时不能迁移：迁移会把会话从来源账号移除，同一会话搬到多个目标在语义上不成立。";

function render(overrides: Partial<Parameters<typeof LinkedReviewStep>[0]> = {}): string {
  return renderToStaticMarkup(
    <LinkedReviewStep
      sourceName="工作账号"
      targetNames={["目标甲"]}
      sessionCount={3}
      preview={PREVIEW}
      previewLoading={false}
      previewAvailable
      migrateIds={new Set()}
      migrateLockedReason={null}
      onToggleMigrate={() => {}}
      disabled={false}
      copyMemory={false}
      onCopyMemoryChange={() => {}}
      memoryDisabled={false}
      {...overrides}
    />,
  );
}

/**
 * 取「带该 `aria-label` 的那个复选框按钮」的整段开标签。
 *
 * Radix 的 Checkbox 渲染成 `<button role="checkbox">`，属性顺序是 aria-checked /
 * data-state / disabled 在前、aria-label 在最后，所以必须回溯到 `aria-label` 之前的
 * 最近一个 `<button`，而不是只往左看固定长度。
 */
function checkboxTag(html: string, ariaLabel: string): string {
  const labelIndex = html.indexOf(`aria-label="${ariaLabel}"`);
  expect(labelIndex).toBeGreaterThanOrEqual(0);
  const start = html.lastIndexOf("<button", labelIndex);
  expect(start).toBeGreaterThanOrEqual(0);
  return html.slice(start, html.indexOf(">", start));
}

describe("第三步：真实来源 / 目标 / 数量", () => {
  it("摘要写清来源账号、目标账号与条数（单目标）", () => {
    const html = render();
    expect(html).toContain("来源「工作账号」");
    expect(html).toContain("目标 「目标甲」");
    expect(html).toContain("3 个会话 · 1 个目标账号");
    expect(html).toContain('data-slot="linked-review-summary"');
  });

  it("多目标时摘要改称「N 个目标账号」并把名单列出来", () => {
    const html = render({ targetNames: ["目标甲", "目标乙"] });
    expect(html).toContain("目标 2 个目标账号");
    expect(html).toContain("目标甲、目标乙");
    expect(html).toContain("3 个会话 · 2 个目标账号");
  });
});

describe("第三步：预览（新增 / 复用 / 待核验）", () => {
  it("逐条展示后端判定与原因，并给出汇总", () => {
    const html = render();
    expect(html).toContain("共 3 条：复用 1 · 新增 1 · 待核验 1");
    expect(html).toContain("新增");
    expect(html).toContain("复用");
    expect(html).toContain("待核验");
    expect(html).toContain("切换账号弹窗优化");
    expect(html).toContain("需要核对目标中的已有会话");
    expect(html).toContain('data-slot="linked-review-plan"');
  });

  it("只有后端判定可迁移的项才有迁移勾选框", () => {
    const html = render();
    expect(html).toContain('aria-label="迁移「切换账号弹窗优化」到目标账号"');
    expect(html).not.toContain('aria-label="迁移「发布前回归测试」到目标账号"');
    expect(html).not.toContain('aria-label="迁移「需求整理」到目标账号"');
  });

  it("单目标且有可迁移项时给出「迁移后原账号不再显示它」的提醒", () => {
    const html = render();
    expect(html).toContain("迁移后原账号不再显示它");
    expect(html).toContain("不勾则照旧复制，两边各留一份");
  });

  it("勾了迁移的条目处于选中态（勾选集合来自弹窗）", () => {
    const html = render({ migrateIds: new Set(["s1"]) });
    expect(checkboxTag(html, "迁移「切换账号弹窗优化」到目标账号")).toContain('aria-checked="true"');
    expect(checkboxTag(html, "迁移「切换账号弹窗优化」到目标账号")).not.toContain('disabled=""');
  });
});

describe("第三步：多目标（预览只覆盖首个目标 + 禁迁移）", () => {
  it("明确写出预览只对应首个目标，其余目标执行时各自校验", () => {
    const html = render({ targetNames: ["目标甲", "目标乙"], migrateLockedReason: MIGRATE_LOCKED });
    expect(html).toContain('data-slot="linked-review-preview-scope"');
    expect(html).toContain("以下预览只对应首个目标「目标甲」");
    expect(html).toContain("其余 1 个目标会在执行时各自校验");
  });

  it("多目标时展示禁迁移原因，迁移勾选框保留但被禁用", () => {
    const html = render({ targetNames: ["目标甲", "目标乙"], migrateLockedReason: MIGRATE_LOCKED });
    expect(html).toContain('data-slot="linked-review-migrate-locked"');
    expect(html).toContain("多选目标时不能迁移");
    expect(checkboxTag(html, "迁移「切换账号弹窗优化」到目标账号")).toContain('disabled=""');
    // 多目标下不再提示「勾选迁移会搬走会话」——迁移根本不可用。
    expect(html).not.toContain("迁移后原账号不再显示它");
  });
});

describe("第三步：附加内容与用量归属", () => {
  it("工作记忆默认不勾，且写明只追加缺失行", () => {
    const html = render();
    expect(checkboxTag(html, "同时复制工作记忆（MEMORY.md）")).toContain('aria-checked="false"');
    expect(html).toContain("只追加目标里没有的行，不覆盖目标已有内容");
    expect(html).toContain("默认不勾");
  });

  it("用量归属说明与独立渲染的说明组件同一份文案", () => {
    expect(render()).toContain(SESSION_USAGE_ATTRIBUTION_DETAIL);
    expect(renderToStaticMarkup(<SessionUsageAttributionNote />)).toContain(SESSION_USAGE_ATTRIBUTION_DETAIL);
  });

  it("忙碌或不允许时工作记忆勾选框禁用", () => {
    const html = render({ memoryDisabled: true });
    expect(checkboxTag(html, "同时复制工作记忆（MEMORY.md）")).toContain('disabled=""');
  });
});

describe("第三步：预览的三种非就绪态", () => {
  it("核验中：说明正在核验，不展示任何判定", () => {
    const html = render({ preview: null, previewLoading: true });
    expect(html).toContain("正在核验这次会怎样…");
    expect(html).not.toContain('data-slot="linked-review-plan"');
    // 即便有一份旧预览，核验中也不展示（避免旧判定被当成新结果）。
    const stale = render({ preview: PREVIEW, previewLoading: true });
    expect(stale).not.toContain('data-slot="linked-review-plan"');
  });

  it("该客户端不提供预览（插件 / IDE）：明确说明，不假装没有判定", () => {
    const html = render({ previewAvailable: false, preview: null });
    expect(html).toContain("该客户端不提供复制预览，执行时会逐条校验后写入");
    expect(html).not.toContain("共 3 条");
  });

  it("拿不到预览时不阻断：说明仍可继续、执行时才逐条校验", () => {
    const html = render({ preview: null, previewLoading: false });
    expect(html).toContain("暂时拿不到复制预览；仍可继续，执行时会逐条校验");
    expect(html).not.toContain('data-slot="linked-review-migrate-locked"');
  });
});

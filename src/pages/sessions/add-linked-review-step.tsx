import { Loader2 } from "lucide-react";

import { Checkbox } from "@/components/ui/checkbox";
import { SESSION_USAGE_ATTRIBUTION_DETAIL } from "@/lib/session-usage-copy";
import type { SessionCopyPlan, SessionCopyPreview } from "@/lib/types";

/**
 * 向导第三步「确认关联」的内容区（006）：真实来源 / 目标 / 数量 + 复制预览（新增 · 复用 ·
 * 待核验）+ 逐条迁移勾选 + 附加内容（工作记忆）+ 用量归属说明。
 *
 * 所有判定都来自后端预览（`previewSessionCopy`），前端只负责摊开展示、不改判定：
 * - 预览只覆盖**首个目标**：多选目标时必须在页面里说清，否则用户会以为每个目标都校验过了；
 * - 多选目标时不允许迁移：原文由 `migrateDisabledReason` 给出，这里原样展示；
 * - 只有后端判定 `migration.allowed` 的项才出迁移勾选框，绝不猜。
 *
 * 本文件同时是「用量归属说明」与「预览汇总」的唯一实现处；`add-linked-session-dialog`
 * 原样转出（`SessionUsageAttributionNote` / `copyPlanSummary`）以保留既有单测的导入路径。
 */

/**
 * 预览分类的中文标签。
 *
 * 后端只下发稳定枚举（`reuse` / `expected_new` / `needs_review`），文案与配色由前端决定：
 * 「待核验」一律用告警色，避免用户把它读成"没问题"。
 */
export const COPY_PLAN_LABEL: Record<SessionCopyPlan, string> = {
  reuse: "复用",
  expected_new: "新增",
  needs_review: "待核验",
};

/** 预览分类的配色（一律走主题变量，浅色 / 深色都可读）。 */
export const COPY_PLAN_CLASS: Record<SessionCopyPlan, string> = {
  reuse: "shrink-0 rounded border border-success-border bg-success-soft px-1.5 py-0.5 text-success-foreground",
  expected_new: "shrink-0 rounded border border-primary-border bg-primary-soft px-1.5 py-0.5 text-primary-soft-foreground",
  needs_review: "shrink-0 rounded border border-warning-border bg-warning-soft px-1.5 py-0.5 text-warning",
};

/**
 * 预览汇总的一句话摘要（页脚与预览区共用同一份口径）。
 *
 * 只列出非零项：三条全为 0 时返回空串，调用方据此不渲染这一行。
 */
export function copyPlanSummary(summary: SessionCopyPreview["summary"]): string {
  const total = summary.reuse + summary.expectedNew + summary.needsReview;
  if (total === 0) return "";
  const parts = [
    summary.reuse > 0 ? `复用 ${summary.reuse}` : "",
    summary.expectedNew > 0 ? `新增 ${summary.expectedNew}` : "",
    summary.needsReview > 0 ? `待核验 ${summary.needsReview}` : "",
  ].filter((part) => part !== "");
  return `共 ${total} 条：${parts.join(" · ")}`;
}

/**
 * 「共消耗」归属的静态说明（R6-08）：复制前就把口径说清，复制后用户看到副本的
 * 「共消耗」是 0 或偏少时才不会以为丢了数据。
 *
 * 单独导出是为了让单测能直接渲染这段文案（弹窗关闭状态下 `DialogContent` 不挂载，
 * 无法通过渲染整个弹窗来断言）。文案本体来自 `@/lib/session-usage-copy`。
 */
export function SessionUsageAttributionNote() {
  return <p className="text-xs text-muted-foreground">{SESSION_USAGE_ATTRIBUTION_DETAIL}</p>;
}

export interface LinkedReviewStepProps {
  /** 来源账号显示名（真实来源，不是占位）。 */
  sourceName: string;
  /** 目标账号显示名（按勾选顺序；首个目标即预览所对应的目标）。 */
  targetNames: readonly string[];
  /** 已勾选的会话数。 */
  sessionCount: number;
  /** 后端预览判定；`null` = 还没拿到（加载中 / 失败 / 不适用）。 */
  preview: SessionCopyPreview | null;
  /** 预览请求在途。 */
  previewLoading: boolean;
  /** 该客户端是否提供复制预览（只有 WorkBuddy 的 `copySessionsCross` 有）。 */
  previewAvailable: boolean;
  /** 用户勾了「迁移」的会话（只有 `migration.allowed` 的项能进来）。 */
  migrateIds: ReadonlySet<string>;
  /** 迁移被锁的原因（多选目标）；`null` = 可迁移。 */
  migrateLockedReason: string | null;
  onToggleMigrate: (id: string) => void;
  /** 执行中（忙碌）时全部控件禁用。 */
  disabled: boolean;
  copyMemory: boolean;
  onCopyMemoryChange: (on: boolean) => void;
  /** 工作记忆勾选框是否禁用（非 WorkBuddy / 未选来源 / 未选目标 / 忙碌）。 */
  memoryDisabled: boolean;
}

export function LinkedReviewStep({
  sourceName,
  targetNames,
  sessionCount,
  preview,
  previewLoading,
  previewAvailable,
  migrateIds,
  migrateLockedReason,
  onToggleMigrate,
  disabled,
  copyMemory,
  onCopyMemoryChange,
  memoryDisabled,
}: LinkedReviewStepProps) {
  const targetCount = targetNames.length;
  const multiTarget = targetCount > 1;
  const firstTarget = targetNames[0] ?? "";
  const targetsText = targetCount === 1 ? `「${firstTarget}」` : `${targetCount} 个目标账号`;
  return (
    <div data-slot="linked-review" className="min-w-0 space-y-3">
      <div data-slot="linked-review-summary" className="rounded-[10px] bg-primary/5 px-3.5 py-2.5">
        <p className="min-w-0 text-sm font-medium break-words">
          {sourceName ? `来源「${sourceName}」` : "来源账号"} → 目标 {targetsText}
        </p>
        <p className="mt-0.5 text-xs text-muted-foreground">
          {sessionCount} 个会话 · {targetCount} 个目标账号
        </p>
        {multiTarget && (
          <p className="mt-1 min-w-0 text-xs break-words text-muted-foreground">
            {targetNames.join("、")}
          </p>
        )}
      </div>
      {multiTarget && (
        <p
          data-slot="linked-review-preview-scope"
          className="rounded-[9px] bg-warning-soft px-3 py-2 text-xs text-warning"
        >
          以下预览只对应首个目标「{firstTarget}」；其余 {targetCount - 1} 个目标会在执行时各自校验。
        </p>
      )}
      {migrateLockedReason && (
        <p data-slot="linked-review-migrate-locked" className="text-xs text-warning">
          {migrateLockedReason}
        </p>
      )}
      {!previewAvailable ? (
        <p data-slot="linked-review-preview" className="text-xs text-muted-foreground">
          该客户端不提供复制预览，执行时会逐条校验后写入。
        </p>
      ) : previewLoading ? (
        <p data-slot="linked-review-preview" className="flex items-center gap-2 text-xs text-muted-foreground">
          <Loader2 className="size-3.5 animate-spin" aria-hidden />
          正在核验这次会怎样…
        </p>
      ) : preview && preview.supported && preview.items.length > 0 ? (
        <div data-slot="linked-review-plan" className="min-w-0 space-y-1.5">
          <p className="text-xs font-medium">这次会怎样</p>
          <p className="text-xs text-muted-foreground">{copyPlanSummary(preview.summary)}</p>
          <ul className="space-y-1">
            {preview.items.map((item) => (
              <li
                key={item.id}
                className="flex min-w-0 items-start gap-2 rounded-md border border-border/50 px-2 py-1.5 text-xs"
              >
                <span className={COPY_PLAN_CLASS[item.plan]}>{COPY_PLAN_LABEL[item.plan]}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium" title={item.title}>
                    {item.title}
                  </span>
                  <span className="block text-muted-foreground">{item.reason}</span>
                </span>
                {item.migration.allowed && (
                  <label className="flex shrink-0 items-center gap-1 text-xs">
                    <Checkbox
                      checked={migrateIds.has(item.id)}
                      disabled={disabled || migrateLockedReason !== null}
                      onCheckedChange={() => onToggleMigrate(item.id)}
                      aria-label={`迁移「${item.title}」到目标账号`}
                    />
                    <span>迁移</span>
                  </label>
                )}
              </li>
            ))}
          </ul>
          {!migrateLockedReason && preview.summary.migratable > 0 && (
            <p className="text-xs text-warning">
              勾选「迁移」的会话会搬到目标账号：
              <span className="font-medium">迁移后原账号不再显示它</span>
              （不勾则照旧复制，两边各留一份）。
            </p>
          )}
        </div>
      ) : (
        <p data-slot="linked-review-preview" className="text-xs text-muted-foreground">
          暂时拿不到复制预览；仍可继续，执行时会逐条校验。
        </p>
      )}
      <div className="min-w-0 space-y-1.5">
        <p className="text-xs font-medium">附加内容</p>
        <label className="flex min-w-0 items-start gap-2 text-xs">
          <Checkbox
            className="mt-0.5"
            checked={copyMemory}
            disabled={memoryDisabled}
            onCheckedChange={(state) => onCopyMemoryChange(state === true)}
            aria-label="同时复制工作记忆（MEMORY.md）"
          />
          <span className="min-w-0">
            <span className="font-medium">同时复制工作记忆（MEMORY.md）</span>
            <span className="mt-0.5 block text-muted-foreground">
              把来源账号积累的长期偏好搬到目标账号：
              <span className="font-medium text-foreground">只追加目标里没有的行，不覆盖目标已有内容</span>。默认不勾。
            </span>
          </span>
        </label>
      </div>
      {/* R6-08：用量归属是**静态说明**，不再给「连账本一起复制 / 不带用量」这类选项——
          后端复制路径已默认不搬 `session_usage`，让用户选只会造出与后端不一致的预期。 */}
      <div className="min-w-0 space-y-1.5">
        <p className="text-xs font-medium">用量与消耗</p>
        <SessionUsageAttributionNote />
      </div>
    </div>
  );
}

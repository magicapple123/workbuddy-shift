import type { AccountMeta, SessionCopyPreviewItem, SessionCopyReport } from "@/lib/types";

/**
 * 「新增关联会话」弹窗的**目标账号多选**纯逻辑（ISS-08）。
 *
 * 后端 `copySessionsCross` / `copyLinkedSessions` 仍是单目标接口，本轮不改契约：前端按
 * 所选目标顺序逐个调用现有接口，每个目标独立回执（成功 / 跳过 / 失败分开），某个目标
 * 失败不阻断其余目标。选择操作与回执判定抽到这里，是为了让「全选 / 反选 / 清空 / 计数 /
 * 多选禁用迁移 / 回执分类」被单测直接锁住，不必挂载整个弹窗（`DialogContent` 关闭时
 * 不渲染，端到端渲染代价大且脆弱）。
 */

/** 切换某个目标账号的勾选：已勾选则剔除，未勾选则追加到末尾（保持勾选顺序）。 */
export function toggleTarget(selected: readonly string[], targetId: string): string[] {
  const rest = selected.filter((id) => id !== targetId);
  return selected.includes(targetId) ? rest : [...rest, targetId];
}

/** 目标账号的批量动作：全选 / 反选 / 清空。 */
export type TargetBatchAction = "all" | "invert" | "clear";

/**
 * 目标账号的批量操作——**作用域是 `scope`**（界面传「当前筛选结果」）。
 *
 * 作用域外的已选项一条都不动：筛选后点「反选」不该把看不见的勾选也翻掉，「清空」也不该
 * 悄悄清掉筛选外的选择。空查询时 `scope` 就是全部候选，行为与「全部全选 / 全反选 / 清空」
 * 完全一致（既有单测锁的就是这个口径）。返回值保持勾选顺序，新增的按候选顺序追加。
 */
export function applyTargetBatch(
  scope: readonly AccountMeta[],
  selected: readonly string[],
  action: TargetBatchAction,
): string[] {
  const scopeIds = scope.map((account) => account.id);
  const inScope = new Set(scopeIds);
  if (action === "all") {
    const chosen = new Set(selected);
    return [...selected, ...scopeIds.filter((id) => !chosen.has(id))];
  }
  if (action === "clear") {
    return selected.filter((id) => !inScope.has(id));
  }
  const outside = selected.filter((id) => !inScope.has(id));
  const chosen = new Set(selected);
  return [...outside, ...scopeIds.filter((id) => !chosen.has(id))];
}

/**
 * 全选：候选账号按候选顺序全部纳入。
 *
 * 这三个（全选 / 反选 / 清空）是 `applyTargetBatch` 在**全量作用域**下的薄包装，保留导出是
 * 为了不改既有调用方与既有单测口径；弹窗里的批量按钮走 `applyTargetBatch` 并传入当前
 * 筛选结果，才能带上「只作用于筛选结果」的作用域。
 */
export function selectAllTargets(options: readonly AccountMeta[]): string[] {
  return applyTargetBatch(options, [], "all");
}

/** 反选：候选里未选的纳入、已选的剔除，保持候选顺序。 */
export function invertTargets(
  options: readonly AccountMeta[],
  selected: readonly string[],
): string[] {
  return applyTargetBatch(options, selected, "invert");
}

/** 清空选择。 */
export function clearTargets(): string[] {
  return [];
}

/**
 * 预览里可迁移的会话 id 集合（后端判定 `migration.allowed`，前端不猜）。
 *
 * 预览随勾选 / 目标变化重新拉取，用户此前勾过的迁移项必须按**最新判定**重建：
 * 已经变成「待核验」的会话不能继续留在迁移勾选里。
 */
export function migratableIds(items: readonly SessionCopyPreviewItem[]): Set<string> {
  return new Set(items.filter((item) => item.migration.allowed).map((item) => item.id));
}

/** 按最新判定裁剪迁移勾选（`pruneMigrateIds` 不会新增勾选，只会去掉不再允许的）。 */
export function pruneMigrateIds(
  prev: ReadonlySet<string>,
  allowed: ReadonlySet<string>,
): Set<string> {
  return new Set([...prev].filter((id) => allowed.has(id)));
}

/**
 * 多选时迁移被禁用的原因；单选（或未选）时返回 `null`。
 *
 * 迁移会把会话从来源账号移除（源账号不再显示）。搬到多个目标在语义上不成立：同一
 * 会话迁走后无法在每个目标各留一份，因此多选目标时一律只走复制。
 */
export function migrateDisabledReason(targetCount: number): string | null {
  if (targetCount <= 1) return null;
  return "多选目标时不能迁移：迁移会把会话从来源账号移除，同一会话搬到多个目标在语义上不成立。";
}

/** 逐目标回执状态：成功 / 跳过（目标已有副本，未重复复制）/ 失败。 */
export type TargetCopyStatus = "success" | "skipped" | "failed";

/** 单个目标的独立回执（前端聚合，不进后端契约）。 */
export interface TargetCopyResult {
  targetAccountId: string;
  status: TargetCopyStatus;
  copied: number;
  alreadyLinked: number;
  migrated: number;
  recovered: number;
  errors: { id: string; error: string }[];
  /** 整次失败的原因（catch 到异常，或后端回 `error`）。 */
  message?: string;
}

/**
 * 从单个 `copySessionsCross` 回执判定逐目标结果。
 *
 * 口径与既有单目标 toast 分支一致：
 * - copied / migrated / recovered > 0 → `success`；
 * - 只有 alreadyLinked（目标已有副本）且无错误 → `skipped`；
 * - 其余（errors 非空且没有任何落盘）→ `failed`。
 */
export function classifyWorkbuddyReport(
  report: SessionCopyReport,
): Omit<TargetCopyResult, "targetAccountId"> {
  const copied = report.copied?.length ?? 0;
  const alreadyLinked = report.alreadyLinked?.length ?? 0;
  const migrated = report.migrated?.length ?? 0;
  const recovered = report.recovered?.length ?? 0;
  const errors = report.errors ?? [];
  const landed = copied + migrated + recovered;
  const status: TargetCopyStatus =
    landed > 0
      ? "success"
      : alreadyLinked > 0 && errors.length === 0
        ? "skipped"
        : "failed";
  return { copied, alreadyLinked, migrated, recovered, errors, status, message: report.error };
}

/** 把 catch 到的整次失败收成一条失败回执（会话级 `errors` 为空，原因在 `message`）。 */
export function failedTargetResult(targetAccountId: string, message: string): TargetCopyResult {
  return {
    targetAccountId,
    status: "failed",
    copied: 0,
    alreadyLinked: 0,
    migrated: 0,
    recovered: 0,
    errors: [],
    message,
  };
}

/**
 * 新一轮逐目标回执并入既有回执：同目标覆盖，其余保留（失败项单独重试只替换那一条）。
 */
export function mergeTargetResults(
  prev: readonly TargetCopyResult[],
  next: readonly TargetCopyResult[],
): TargetCopyResult[] {
  const byId = new Map(prev.map((item) => [item.targetAccountId, item]));
  for (const item of next) byId.set(item.targetAccountId, item);
  return [...byId.values()];
}

/** 回执状态的界面标签。 */
export const TARGET_RESULT_STATUS_LABEL: Record<TargetCopyStatus, string> = {
  success: "成功",
  skipped: "已存在",
  failed: "失败",
};

/** 一条回执的人话摘要（回执列表直接展示）。 */
export function targetResultSummary(result: TargetCopyResult): string {
  switch (result.status) {
    case "success":
      return `已复制 ${result.copied} 个会话`;
    case "skipped":
      return `目标已有 ${result.alreadyLinked} 个会话的副本，未重复复制`;
    case "failed":
      return result.message ?? "复制失败";
  }
}

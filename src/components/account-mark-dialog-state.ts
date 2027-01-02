/**
 * 账号标记弹窗的**纯状态逻辑**：打开时应该进入「编辑」还是「新增」、表单初值是什么、
 * 时长档位与到期时刻怎么换算。
 *
 * 为什么单独一层（并且必须是纯函数）：008 的验收点几乎全在这里，而 Radix 弹窗在 node
 * 环境（本仓库不引 jsdom）里拿不到渲染结果 —— 只有把这层抽出来才测得动「过期后再次进入
 * 是空白新增态」「不预填旧文字 / 颜色 / 时长」「编辑中跨过到期不丢草稿」。
 *
 * 语义边界：
 * - **有效期判据只有一处**：`formatters.isMarkExpired`（`expiresAt <= now` 即过期，
 *   `expiresAt === null` 是永久标记，永不过期）；
 * - 底层记录不删：过期的 `mark` 仍留在账号库里，只是卡片上隐藏、再次进入弹窗是空白新增态，
 *   保存即「覆盖」这条旧记录（后端 `update_account_display_in` 允许过期记录被新值覆盖）；
 * - 「编辑态 / 新增态」在**打开那一刻**定下来就冻结（`MarkDialogSeed.mode`）：弹窗开着的时候
 *   标记跨过到期时刻，用户手里的草稿与标题都不变（不丢草稿、不把表单清空）。
 */

import type { AccountMark, AccountMarkColor } from "@/lib/types";

import { isMarkExpired } from "./account-card/formatters";

/** 标记文本上限：与后端 `MARK_TEXT_MAX_CHARS` 保持一致。 */
export const MARK_TEXT_MAX_LENGTH = 16;

/** 新标记的默认颜色（与改动前一致）。 */
export const DEFAULT_MARK_COLOR: AccountMarkColor = "warning";

/** 时长档位的默认值（「不自动过期」）。 */
export const DEFAULT_DURATION: DurationKey = "never";

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

/** 持续时间档位（默认「不自动过期」）。 */
export type DurationKey = "30m" | "2h" | "today" | "3d" | "custom" | "never";

export const DURATION_OPTIONS: ReadonlyArray<{ value: DurationKey; label: string }> = [
  { value: "30m", label: "30 分钟" },
  { value: "2h", label: "2 小时" },
  { value: "today", label: "今天结束" },
  { value: "3d", label: "3 天" },
  { value: "custom", label: "自定义…" },
  { value: "never", label: "不自动过期" },
];

/** 本地次日 00:00（「今天结束」，按本地时区计算）。 */
export function endOfToday(now: number): number {
  const date = new Date(now);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1).getTime();
}

/** `<input type="datetime-local">` 的取值格式（本地时区，精确到分钟）。 */
export function toDateTimeLocalValue(ms: number): string {
  const date = new Date(ms);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** `datetime-local` 文本 → 绝对毫秒；空/非法返回 `null`。 */
export function fromDateTimeLocalValue(value: string): number | null {
  if (!value) return null;
  const ms = new Date(value).getTime();
  return Number.isFinite(ms) ? ms : null;
}

/**
 * 由已有的 `expiresAt` 反推档位（编辑态回显）。
 *
 * 与预设差 90 秒以内即视为该预设（用户可能是在「今天结束」附近手动改过时间），
 * 否则落到「自定义…」并用真实时间预填。
 */
export function inferDuration(expiresAt: number | null, now: number): DurationKey {
  if (typeof expiresAt !== "number") return "never";
  const diff = expiresAt - now;
  const near = (ms: number) => Math.abs(diff - ms) < 90_000;
  if (near(30 * MINUTE)) return "30m";
  if (near(2 * HOUR)) return "2h";
  if (near(3 * DAY)) return "3d";
  if (Math.abs(expiresAt - endOfToday(now)) < 90_000) return "today";
  return "custom";
}

/** 按档位算绝对到期时刻；`never` 与「自定义未填」返回 `null`（不自动过期）。 */
export function resolveExpiry(
  duration: DurationKey,
  now: number,
  customMs: number | null,
): number | null {
  switch (duration) {
    case "30m":
      return now + 30 * MINUTE;
    case "2h":
      return now + 2 * HOUR;
    case "today":
      return endOfToday(now);
    case "3d":
      return now + 3 * DAY;
    case "custom":
      return customMs;
    case "never":
    default:
      return null;
  }
}

/** 打开弹窗时表单处于哪一态：`edit` = 编辑**仍有效**的标记；`create` = 空白新增（含覆盖过期记录）。 */
export type MarkDialogMode = "create" | "edit";

/** 弹窗打开那一刻的冻结初值（此后不随记录到期而变）。 */
export interface MarkDialogSeed {
  mode: MarkDialogMode;
  /** 标记内容；`create` 恒为空串（**不预填旧文字**）。 */
  text: string;
  /** 颜色；`create` 恒为默认色（不预填旧颜色）。 */
  color: AccountMarkColor;
  /** 时长档位；`create` 恒为默认值（不预填旧时长）。 */
  duration: DurationKey;
  /** 自定义时间输入框的初值（`datetime-local` 文本）。 */
  customValue: string;
  /** 是否有一条**已过期**的旧记录会被本次保存覆盖（只用于提示，不参与任何判定）。 */
  overwritesExpired: boolean;
}

/**
 * 打开弹窗时的表单初值。
 *
 * - 没有标记 → 空白新增态；
 * - **标记已过期**（`isMarkExpired`，含 `expiresAt === now`）→ 同样是**空白新增态**：
 *   不预填旧文字 / 颜色 / 时长。否则「打开看到的还是旧内容 → 顺手点保存」会把旧标记
 *   悄悄复活成一条永久标记，而卡片上它本来已经消失；
 * - 仍在有效期内 → 编辑态，回显原值（含时长反推）。
 *
 * @param mark 账号当前的标记（可能已过期，记录仍在）。
 * @param openedAt 打开弹窗的时刻（`Date.now()`）。
 */
export function markDialogSeed(mark: AccountMark | null, openedAt: number): MarkDialogSeed {
  const fallbackCustom = toDateTimeLocalValue(openedAt + 2 * HOUR);
  if (!mark) {
    return {
      mode: "create",
      text: "",
      color: DEFAULT_MARK_COLOR,
      duration: DEFAULT_DURATION,
      customValue: fallbackCustom,
      overwritesExpired: false,
    };
  }
  if (isMarkExpired(mark, openedAt)) {
    return {
      mode: "create",
      text: "",
      color: DEFAULT_MARK_COLOR,
      duration: DEFAULT_DURATION,
      customValue: fallbackCustom,
      overwritesExpired: true,
    };
  }
  const expiresAt = typeof mark.expiresAt === "number" ? mark.expiresAt : null;
  return {
    mode: "edit",
    text: mark.text,
    color: mark.color,
    duration: inferDuration(expiresAt, openedAt),
    customValue: toDateTimeLocalValue(expiresAt ?? openedAt + 2 * HOUR),
    overwritesExpired: false,
  };
}

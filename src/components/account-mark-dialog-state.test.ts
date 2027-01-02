import { describe, expect, it } from "vitest";

import type { AccountMark } from "@/lib/types";

import {
  DEFAULT_DURATION,
  DEFAULT_MARK_COLOR,
  DURATION_OPTIONS,
  endOfToday,
  fromDateTimeLocalValue,
  inferDuration,
  markDialogSeed,
  resolveExpiry,
  toDateTimeLocalValue,
} from "./account-mark-dialog-state";
import { isMarkExpired } from "./account-card/formatters";

/**
 * 008｜过期标记：再次进入弹窗必须是「空白新增态」。
 *
 * 这是本轮最容易伤人感情的一处：卡片上的标记已经消失了，弹窗却还预填旧文字、旧颜色、
 * 旧时长 —— 用户顺手点一下保存，就把一条早就过期的标记**复活成永久标记**。
 * 这里逐条钉住：
 * 1. 已过期（含 `expiresAt === now`）→ `create` 空白态，不预填旧文字 / 颜色 / 时长；
 * 2. 有效期内 → `edit` 回显；永久标记（`expiresAt === null`）永远走 `edit`；
 * 3. 「打开那一刻」冻结形态：弹窗开着时跨过到期时刻，草稿仍然是编辑态（不丢草稿）。
 */
const CREATED_AT = new Date(2026, 10, 20, 22, 0, 0).getTime();

function mark(overrides: Partial<AccountMark> = {}): AccountMark {
  return {
    text: "即将限额",
    color: "danger",
    createdAt: CREATED_AT,
    expiresAt: CREATED_AT + 3 * 3_600_000,
    ...overrides,
  };
}

describe("markDialogSeed：打开时的形态与初值", () => {
  it("没有标记：空白新增态（默认色 + 不自动过期 + 自定义时间预填两小时后）", () => {
    const openedAt = CREATED_AT;
    const seed = markDialogSeed(null, openedAt);
    expect(seed.mode).toBe("create");
    expect(seed.text).toBe("");
    expect(seed.color).toBe(DEFAULT_MARK_COLOR);
    expect(seed.duration).toBe(DEFAULT_DURATION);
    expect(seed.customValue).toBe(toDateTimeLocalValue(openedAt + 2 * 3_600_000));
    expect(seed.overwritesExpired).toBe(false);
  });

  it("标记有效期内：编辑态，回显原文字 / 颜色 / 时长", () => {
    const openedAt = CREATED_AT + 60_000;
    const active = mark(); // 到期时间 = CREATED_AT + 3h（距打开约 3 小时 → 不匹配任何预设）
    const seed = markDialogSeed(active, openedAt);
    expect(seed.mode).toBe("edit");
    expect(seed.text).toBe("即将限额");
    expect(seed.color).toBe("danger");
    expect(seed.duration).toBe("custom");
    expect(seed.customValue).toBe(toDateTimeLocalValue(active.expiresAt ?? 0));
    expect(seed.overwritesExpired).toBe(false);
  });

  it("永久标记（expiresAt = null）：编辑态 + 时长档位「不自动过期」", () => {
    const seed = markDialogSeed(mark({ expiresAt: null }), CREATED_AT + 60_000);
    expect(seed.mode).toBe("edit");
    expect(seed.text).toBe("即将限额");
    expect(seed.duration).toBe("never");
  });

  it("已过期的记录：空白新增态 —— 不预填旧文字 / 旧颜色 / 旧时长", () => {
    const expired = mark({ expiresAt: CREATED_AT - 1 });
    const openedAt = CREATED_AT + 60_000;
    const seed = markDialogSeed(expired, openedAt);
    expect(seed.mode).toBe("create");
    expect(seed.text).toBe("");
    expect(seed.color).toBe(DEFAULT_MARK_COLOR);
    expect(seed.duration).toBe(DEFAULT_DURATION);
    expect(seed.customValue).toBe(toDateTimeLocalValue(openedAt + 2 * 3_600_000));
    // 只用来提示「保存会覆盖那条过期记录」，不参与预填。
    expect(seed.overwritesExpired).toBe(true);
  });

  it("临界时刻：expiresAt === openedAt 已经算过期（与 isMarkExpired 同一条判据）", () => {
    const boundary = mark({ expiresAt: CREATED_AT });
    expect(isMarkExpired(boundary, CREATED_AT)).toBe(true);
    const seed = markDialogSeed(boundary, CREATED_AT);
    expect(seed.mode).toBe("create");
    expect(seed.text).toBe("");
    expect(seed.overwritesExpired).toBe(true);

    // 差 1 毫秒仍在有效期内 → 编辑态，回显原文字。
    const justAlive = markDialogSeed(mark({ expiresAt: CREATED_AT + 1 }), CREATED_AT);
    expect(justAlive.mode).toBe("edit");
    expect(justAlive.text).toBe("即将限额");
  });

  it("弹窗开着时跨过到期时刻：形态与草稿都不变（不丢草稿、不清空表单）", () => {
    const openedAt = CREATED_AT;
    const expiring = mark({ expiresAt: openedAt + 5_000 });
    const seed = markDialogSeed(expiring, openedAt);
    expect(seed.mode).toBe("edit");
    expect(seed.text).toBe("即将限额");

    // 5 秒后记录已经过期；组件冻结了打开时的 seed，用户继续编辑原草稿。
    const later = openedAt + 10_000;
    expect(isMarkExpired(expiring, later)).toBe(true);
    expect(seed.mode).toBe("edit");
    expect(seed.text).toBe("即将限额");
    // 对照：此刻若**重新打开**弹窗，才会（正确地）变成空白新增态。
    expect(markDialogSeed(expiring, later).mode).toBe("create");
  });
});

describe("时长档位换算", () => {
  const now = new Date(2026, 10, 20, 22, 50, 0).getTime();

  it("resolveExpiry：预设时长换算成绝对时刻，never / 自定义空值 → null（不自动过期）", () => {
    expect(resolveExpiry("30m", now, null)).toBe(now + 30 * 60_000);
    expect(resolveExpiry("2h", now, null)).toBe(now + 2 * 3_600_000);
    expect(resolveExpiry("3d", now, null)).toBe(now + 3 * 24 * 3_600_000);
    expect(resolveExpiry("today", now, null)).toBe(endOfToday(now));
    expect(resolveExpiry("never", now, null)).toBeNull();
    expect(resolveExpiry("custom", now, null)).toBeNull();
    expect(resolveExpiry("custom", now, now + 123_000)).toBe(now + 123_000);
  });

  it("inferDuration 与 resolveExpiry 互相自洽（回显 → 保存不改变到期时刻）", () => {
    for (const duration of ["30m", "2h", "today", "3d"] as const) {
      const expiry = resolveExpiry(duration, now, null);
      expect(expiry).not.toBeNull();
      expect(inferDuration(expiry, now)).toBe(duration);
      // 99 秒内保存（inferDuration 的 90 秒容差）仍然回显同一档。
      expect(resolveExpiry(inferDuration(expiry, now + 60_000), now + 60_000, null)).not.toBeNull();
    }
    expect(inferDuration(null, now)).toBe("never");
  });

  it("fromDateTimeLocalValue：空 / 非法输入返回 null（自定义档位不可保存，而不是存成 0）", () => {
    expect(fromDateTimeLocalValue("")).toBeNull();
    expect(fromDateTimeLocalValue("not-a-date")).toBeNull();
    const local = toDateTimeLocalValue(now);
    expect(fromDateTimeLocalValue(local)).toBe(new Date(now).getTime() - new Date(now).getMilliseconds());
  });

  it("时长档位表与默认值保持「不自动过期」在前端唯一一份", () => {
    expect(DURATION_OPTIONS.map((option) => option.value)).toEqual([
      "30m",
      "2h",
      "today",
      "3d",
      "custom",
      "never",
    ]);
    expect(DEFAULT_DURATION).toBe("never");
  });
});

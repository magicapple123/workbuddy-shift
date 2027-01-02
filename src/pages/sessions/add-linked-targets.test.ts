import { describe, expect, it } from "vitest";

import type { AccountMeta, SessionCopyPreviewItem, SessionCopyReport } from "@/lib/types";

import {
  TARGET_RESULT_STATUS_LABEL,
  applyTargetBatch,
  classifyWorkbuddyReport,
  clearTargets,
  failedTargetResult,
  invertTargets,
  mergeTargetResults,
  migratableIds,
  migrateDisabledReason,
  pruneMigrateIds,
  selectAllTargets,
  targetResultSummary,
  toggleTarget,
} from "./add-linked-targets";

function makeAccount(id: string): AccountMeta {
  return {
    id,
    uid: `uid-${id}`,
    email: null,
    nickname: null,
    enterpriseName: null,
    expiresAt: null,
    refreshExpiresAt: null,
    refreshedAt: null,
    createdAt: null,
    needsRelogin: false,
    needsReloginReason: null,
  };
}

const ACCOUNTS = [makeAccount("a"), makeAccount("b"), makeAccount("c")];

function report(overrides: Partial<SessionCopyReport> = {}): SessionCopyReport {
  return {
    copied: [],
    alreadyLinked: [],
    migrated: [],
    recovered: [],
    errors: [],
    ...overrides,
  };
}

describe("目标账号多选选择（ISS-08）", () => {
  it("勾选追加到末尾，再次勾选剔除，且保持既有顺序", () => {
    expect(toggleTarget([], "a")).toEqual(["a"]);
    expect(toggleTarget(["a", "b"], "a")).toEqual(["b"]);
    expect(toggleTarget(["a", "b"], "c")).toEqual(["a", "b", "c"]);
  });

  it("全选按候选顺序纳入全部目标", () => {
    expect(selectAllTargets(ACCOUNTS)).toEqual(["a", "b", "c"]);
  });

  it("反选：已选剔除、未选纳入，保持候选顺序", () => {
    expect(invertTargets(ACCOUNTS, ["a"])).toEqual(["b", "c"]);
    expect(invertTargets(ACCOUNTS, ["a", "c"])).toEqual(["b"]);
    expect(invertTargets(ACCOUNTS, [])).toEqual(["a", "b", "c"]);
  });

  it("清空返回空数组", () => {
    expect(clearTargets()).toEqual([]);
  });

  it("已选计数即选择数组长度（界面直接用 length 展示）", () => {
    expect(selectAllTargets(ACCOUNTS).length).toBe(3);
    expect(invertTargets(ACCOUNTS, ["a"]).length).toBe(2);
  });
});

describe("多选目标时禁用迁移（ISS-08）", () => {
  it("单选或未选时不禁用（返回 null）", () => {
    expect(migrateDisabledReason(0)).toBeNull();
    expect(migrateDisabledReason(1)).toBeNull();
  });

  it("多选时给出原因：迁移会把会话从来源移除，多目标语义不成立", () => {
    const reason = migrateDisabledReason(2);
    expect(reason).not.toBeNull();
    expect(reason).toContain("迁移");
    expect(reason).toContain("来源账号");
  });
});

/**
 * 筛选后的批量操作作用域（006）。
 *
 * 界面把「当前筛选结果」作为 `scope` 传进来，因此全选 / 反选 / 清空只动筛选出来的那批；
 * 作用域外的已选项必须原样保留——否则用户筛出 2 个账号点「清空」，看不见的 3 个勾选也会
 * 一起没了。空查询时 `scope` 就是全部候选，行为与改造前逐字一致（见上一组用例）。
 */
describe("批量操作只作用于当前筛选结果（006）", () => {
  const [a, b, c] = ACCOUNTS;

  it("全选：把筛选出来的账号补到末尾，筛选外的勾选保留", () => {
    expect(applyTargetBatch([b, c], ["a"], "all")).toEqual(["a", "b", "c"]);
    expect(applyTargetBatch([b, c], [], "all")).toEqual(["b", "c"]);
    // 已选的不会重复追加。
    expect(applyTargetBatch([b, c], ["b"], "all")).toEqual(["b", "c"]);
  });

  it("反选：只翻转筛选结果里的勾选，筛选外的勾选不动", () => {
    expect(applyTargetBatch([b, c], ["a", "b"], "invert")).toEqual(["a", "c"]);
    expect(applyTargetBatch([b, c], ["b"], "invert")).toEqual(["c"]);
    expect(applyTargetBatch([a], ["b", "c"], "invert")).toEqual(["b", "c", "a"]);
  });

  it("清空：只清筛选结果里的勾选（不能把看不见的勾选一起清掉）", () => {
    expect(applyTargetBatch([a], ["a", "b"], "clear")).toEqual(["b"]);
    expect(applyTargetBatch([a, b], ["a", "b"], "clear")).toEqual([]);
  });

  it("空查询（作用域 = 全部候选）时与全选 / 反选 / 清空全部一致", () => {
    expect(applyTargetBatch(ACCOUNTS, [], "all")).toEqual(["a", "b", "c"]);
    expect(applyTargetBatch(ACCOUNTS, ["b"], "invert")).toEqual(["a", "c"]);
    expect(applyTargetBatch(ACCOUNTS, ["a", "b"], "clear")).toEqual([]);
    expect(applyTargetBatch([], ["a", "b"], "clear")).toEqual(["a", "b"]);
  });

  it("不修改传入的勾选数组（纯函数）", () => {
    const selected = ["a", "b"];
    applyTargetBatch([b, c], selected, "invert");
    expect(selected).toEqual(["a", "b"]);
  });
});

/**
 * 迁移勾选随预览判定重建（006）。
 *
 * 只有后端判定 `migration.allowed` 的项才能进迁移集合；预览重新拉取后，已经不再允许的
 * 项必须被裁剪掉（绝不让一个变成「待核验」的会话继续留在迁移勾选里），而且裁剪不会
 * 反过来新增勾选。
 */
describe("迁移勾选随预览判定重建（006）", () => {
  function item(id: string, allowed: boolean): SessionCopyPreviewItem {
    return {
      id,
      title: `会话 ${id}`,
      cwd: "/repos/a",
      plan: allowed ? "expected_new" : "needs_review",
      reasonCode: allowed ? "first_time" : "diverged",
      reason: allowed ? "首次到该目标账号" : "证据不足",
      migration: { allowed, reasonCode: allowed ? "ok" : "needs_review", reason: allowed ? "" : "证据不足" },
    };
  }

  it("只收下后端判定 allowed 的项", () => {
    expect([...migratableIds([item("s1", true), item("s2", false), item("s3", true)])]).toEqual(["s1", "s3"]);
    expect(migratableIds([]).size).toBe(0);
  });

  it("裁剪：不再允许的勾选被去掉，仍然允许的保留，没勾过的不会被加上", () => {
    const allowed = migratableIds([item("s1", true), item("s3", true)]);
    expect([...pruneMigrateIds(new Set(["s1", "s2"]), allowed)]).toEqual(["s1"]);
    expect([...pruneMigrateIds(new Set(), allowed)]).toEqual([]);
  });

  it("裁剪返回新集合（不改原集合，React 状态才能识别出变化）", () => {
    const prev = new Set(["s1"]);
    const next = pruneMigrateIds(prev, new Set(["s1"]));
    expect(next).not.toBe(prev);
    expect([...next]).toEqual(["s1"]);
  });
});

describe("逐目标回执分类（ISS-08）", () => {
  it("有复制 / 迁移 / 补完落盘记为成功", () => {
    expect(classifyWorkbuddyReport(report({ copied: [{ id: "s1", newId: "n1", groupId: "g", backup: null }] })).status).toBe("success");
    expect(classifyWorkbuddyReport(report({ migrated: [{ id: "s2", sessionId: "s2", groupId: "g" }] })).status).toBe("success");
    expect(classifyWorkbuddyReport(report({ recovered: ["s3"] })).status).toBe("success");
  });

  it("只有已存在副本且无错误记为跳过", () => {
    const outcome = classifyWorkbuddyReport(
      report({ alreadyLinked: [{ id: "s1", sessionId: "s1", groupId: "g" }] }),
    );
    expect(outcome.status).toBe("skipped");
    expect(outcome.alreadyLinked).toBe(1);
  });

  it("没有任何落盘且带错误记为失败", () => {
    const outcome = classifyWorkbuddyReport(report({ errors: [{ id: "s1", error: "正文读不出来" }] }));
    expect(outcome.status).toBe("failed");
    expect(outcome.errors).toHaveLength(1);
  });

  it("失败回执由 catch 分支构造：计数全 0，原因保留在 message", () => {
    const failed = failedTargetResult("b", "网络超时");
    expect(failed.status).toBe("failed");
    expect(failed.copied).toBe(0);
    expect(failed.alreadyLinked).toBe(0);
    expect(failed.message).toBe("网络超时");
  });

  it("部分目标失败不影响其余目标的回执；重试只覆盖失败项", () => {
    const first = classifyWorkbuddyReport(report({ copied: [{ id: "s1", newId: "n1", groupId: "g", backup: null }] }));
    const second = failedTargetResult("b", "网络超时");
    let results = mergeTargetResults([], [
      { targetAccountId: "a", ...first },
      second,
    ]);
    expect(results).toHaveLength(2);
    expect(results.find((r) => r.targetAccountId === "a")?.status).toBe("success");
    expect(results.find((r) => r.targetAccountId === "b")?.status).toBe("failed");

    // 单独重试 b：a 的回执保留，b 被新结果覆盖。
    const retried = classifyWorkbuddyReport(report({ copied: [{ id: "s2", newId: "n2", groupId: "g", backup: null }] }));
    results = mergeTargetResults(results, [{ targetAccountId: "b", ...retried }]);
    expect(results).toHaveLength(2);
    expect(results.find((r) => r.targetAccountId === "a")?.status).toBe("success");
    expect(results.find((r) => r.targetAccountId === "b")?.status).toBe("success");
  });

  it("回执摘要按状态区分成功 / 跳过 / 失败", () => {
    const success = classifyWorkbuddyReport(report({ copied: [{ id: "s1", newId: "n1", groupId: "g", backup: null }] }));
    const skipped = classifyWorkbuddyReport(report({ alreadyLinked: [{ id: "s1", sessionId: "s1", groupId: "g" }] }));
    const failed = failedTargetResult("b", "网络超时");
    expect(targetResultSummary({ targetAccountId: "a", ...success })).toContain("已复制 1");
    expect(targetResultSummary({ targetAccountId: "a", ...skipped })).toContain("副本");
    expect(targetResultSummary(failed)).toBe("网络超时");
    expect(TARGET_RESULT_STATUS_LABEL.success).toBe("成功");
    expect(TARGET_RESULT_STATUS_LABEL.skipped).toBe("已存在");
    expect(TARGET_RESULT_STATUS_LABEL.failed).toBe("失败");
  });
});

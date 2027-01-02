import { describe, expect, it } from "vitest";

import { projectPlanSummary, switchFooterSummary } from "./footer-summary";

/** 页脚摘要的纯逻辑：数量随选择变化、项目计划与「项目已选未预览」的分工。 */

const IDLE = { planItems: [], projectPending: false };

describe("switchFooterSummary", () => {
  it("只有复制时主句是「将复制 N 个会话」，次句说明没选同步", () => {
    expect(switchFooterSummary({ copyCount: 2, syncCount: 0, overwriteCount: 0, ...IDLE })).toEqual({
      primary: "将复制 2 个会话",
      details: ["未选择同步会话"],
      warnings: [],
    });
  });

  it("只有同步时主句是「将同步 N 个关联会话」，次句说明没选复制", () => {
    expect(switchFooterSummary({ copyCount: 0, syncCount: 3, overwriteCount: 0, ...IDLE })).toEqual({
      primary: "将同步 3 个关联会话",
      details: ["未选择复制会话"],
      warnings: [],
    });
  });

  it("两项都选时合成一句，不再有次句", () => {
    expect(switchFooterSummary({ copyCount: 2, syncCount: 3, overwriteCount: 0, ...IDLE })).toEqual({
      primary: "将复制 2 个、同步 3 个关联会话",
      details: [],
      warnings: [],
    });
  });

  it("什么都没选时是「本次仅切换账号」", () => {
    expect(switchFooterSummary({ copyCount: 0, syncCount: 0, overwriteCount: 0, ...IDLE })).toEqual({
      primary: "本次仅切换账号",
      details: ["未选择复制或同步会话"],
      warnings: [],
    });
  });

  it("摘要里的数量跟着选择变化（同一函数、只改计数）", () => {
    const one = switchFooterSummary({ copyCount: 1, syncCount: 0, overwriteCount: 0, ...IDLE });
    const five = switchFooterSummary({ copyCount: 5, syncCount: 0, overwriteCount: 0, ...IDLE });
    expect(one.primary).toBe("将复制 1 个会话");
    expect(five.primary).toBe("将复制 5 个会话");
    expect(one.details).toEqual(five.details);
  });

  it("覆盖项数量进次句，提醒会替换目标全文", () => {
    const summary = switchFooterSummary({ copyCount: 1, syncCount: 2, overwriteCount: 1, ...IDLE });
    expect(summary.details).toEqual(["其中 1 个会替换目标账号的完整内容"]);
  });

  it("有项目计划时项目名当主句，会话摘要与风险退到次行", () => {
    const summary = switchFooterSummary({
      copyCount: 2,
      syncCount: 0,
      overwriteCount: 0,
      planItems: [{ projectName: "日报助手" }],
      projectPending: true,
    });
    expect(summary.primary).toBe("项目「日报助手」随本次切换处理");
    // 会话摘要 + 「未选择同步会话」都保留在次行，信息不丢。
    expect(summary.details).toEqual(["将复制 2 个会话", "未选择同步会话"]);
    // 项目已经有计划了，就不再提示「先预览」。
    expect(summary.warnings).toEqual([]);
  });

  it("有项目计划但一个会话都没选时，次行只留会话说明", () => {
    const summary = switchFooterSummary({
      copyCount: 0,
      syncCount: 0,
      overwriteCount: 0,
      planItems: [{ projectName: "日报助手" }],
      projectPending: false,
    });
    expect(summary.primary).toBe("项目「日报助手」随本次切换处理");
    expect(summary.details).toEqual(["未选择复制或同步会话"]);
  });

  it("勾了项目还没预览时给出待处理提示（文案与改造前一致）", () => {
    const summary = switchFooterSummary({
      copyCount: 0,
      syncCount: 0,
      overwriteCount: 0,
      planItems: [],
      projectPending: true,
    });
    expect(summary.warnings).toEqual([
      "项目已选择，请先在「项目复制/同步」里点「预览项目」",
    ]);
  });
});

describe("projectPlanSummary", () => {
  it("没有项目时返回空串", () => {
    expect(projectPlanSummary([])).toBe("");
  });

  it("单个项目直接点名", () => {
    expect(projectPlanSummary([{ projectName: "日报助手" }])).toBe(
      "项目「日报助手」随本次切换处理",
    );
  });

  it("多个项目：最多列前三个，超过三个补「等」", () => {
    expect(
      projectPlanSummary([{ projectName: "A" }, { projectName: "B" }]),
    ).toBe("2 个项目随本次切换处理（A、B）");
    expect(
      projectPlanSummary([
        { projectName: "A" },
        { projectName: "B" },
        { projectName: "C" },
        { projectName: "D" },
      ]),
    ).toBe("4 个项目随本次切换处理（A、B、C 等）");
  });
});

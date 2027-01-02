import { describe, expect, it } from "vitest";

import { formatDate, formatDateTime } from "@/lib/format";

import {
  LOCAL_SOURCE_LABEL,
  OFFICIAL_SOURCE_LABEL,
  TREND_STATE_COPY,
  deriveTrendState,
  trendDateText,
  trendSourceText,
  trendTitle,
  trendTotalText,
  type TrendStateFacts,
  type TrendViewState,
} from "./trend-empty";

/** 构造推导输入：默认是「官方 complete + 有点 + 全零 + 有快照」，逐条改需要的那一项。 */
function facts(patch: Partial<TrendStateFacts> = {}): TrendStateFacts {
  return {
    loading: false,
    error: null,
    officialStatus: "complete",
    hasSnapshot: true,
    pointCount: 3,
    hasUsage: false,
    ...patch,
  };
}

/** 固定时间戳（时间文案一律用同一个 `formatDateTime`/`formatDate` 断言，避开时区差异）。 */
const UPDATED_AT = 1_788_000_000_000;
const COLLECTED_AT = 1_787_000_000_000;
const GENERATED_AT = 1_786_000_000_000;
const COVERAGE_END_AT = 1_785_000_000_000;

describe("deriveTrendState：七种状态与优先级", () => {
  it("请求中（loading）压过一切：此时不判 0、不判空态、也不判失败", () => {
    // 手里可能有旧数字（全零）和上一轮的错误文案，两者都不得抢先变成结论。
    expect(
      deriveTrendState(facts({ loading: true, error: "网络错误", pointCount: 0, hasUsage: false })),
    ).toBe("loading");
    expect(
      deriveTrendState(
        facts({ loading: true, error: null, officialStatus: null, hasSnapshot: false, pointCount: 0 }),
      ),
    ).toBe("loading");
  });

  it("读取失败（error）压过零值与空态：失败不得写成 0 或「暂无消耗」", () => {
    expect(deriveTrendState(facts({ error: "账号列表读取失败", pointCount: 0 }))).toBe("error");
    expect(deriveTrendState(facts({ error: "超时" }))).toBe("error");
    // 本地回退场景同样：官方不可用 + 有快照 + 全零 + 有错误 → 失败态。
    expect(
      deriveTrendState(
        facts({ error: "超时", officialStatus: null, hasSnapshot: true, hasUsage: false }),
      ),
    ).toBe("error");
    // 空白错误文案不算失败（页面清空错误时写的是 null，这里只做防御）。
    expect(deriveTrendState(facts({ error: "   " }))).toBe("official-zero");
  });

  it("有消耗（usage）优先于任何「零消耗」分支，官方 / 本地 / 部分失败都画图", () => {
    expect(deriveTrendState(facts({ hasUsage: true }))).toBe("usage");
    expect(
      deriveTrendState(facts({ hasUsage: true, officialStatus: null, hasSnapshot: true })),
    ).toBe("usage");
    expect(deriveTrendState(facts({ hasUsage: true, officialStatus: "partial" }))).toBe("usage");
  });

  it("官方明细全零（complete）→ official-zero", () => {
    expect(deriveTrendState(facts({ officialStatus: "complete", hasUsage: false }))).toBe(
      "official-zero",
    );
  });

  it("官方部分失败（partial）全零 → official-partial-zero，不冒充官方全 0", () => {
    expect(deriveTrendState(facts({ officialStatus: "partial", hasUsage: false }))).toBe(
      "official-partial-zero",
    );
  });

  it("有数据源但当前范围没有任何逐日点 → no-detail（不是零消耗）", () => {
    // 官方可用但范围内无点。
    expect(deriveTrendState(facts({ pointCount: 0 }))).toBe("no-detail");
    // 只有本地快照、但范围内没有点。
    expect(
      deriveTrendState(facts({ officialStatus: null, hasSnapshot: true, pointCount: 0 })),
    ).toBe("no-detail");
  });

  it("只有本地快照且有点全零 → local-no-drop", () => {
    expect(deriveTrendState(facts({ officialStatus: null, hasSnapshot: true }))).toBe(
      "local-no-drop",
    );
  });

  it("既无官方可用数据也没有本地快照 → no-snapshot", () => {
    expect(
      deriveTrendState(facts({ officialStatus: null, hasSnapshot: false, pointCount: 0 })),
    ).toBe("no-snapshot");
    // 沿用改造前 `!hasDataSource` 的判定：手里即使还剩旧逐日点也不画图。
    expect(
      deriveTrendState(facts({ officialStatus: null, hasSnapshot: false, hasUsage: true })),
    ).toBe("no-snapshot");
    // `unavailable` 与「没有官方对象」等价：都不算可用官方口径。
    expect(
      deriveTrendState(facts({ officialStatus: "unavailable", hasSnapshot: true, hasUsage: false })),
    ).toBe("local-no-drop");
    expect(
      deriveTrendState(facts({ officialStatus: "unavailable", hasSnapshot: false, pointCount: 0 })),
    ).toBe("no-snapshot");
  });

  it("七种必需状态都能被推导出来（用例本身是穷举的）", () => {
    const states: TrendViewState[] = [
      deriveTrendState(facts({ loading: true })),
      deriveTrendState(facts({ error: "失败" })),
      deriveTrendState(facts({ hasUsage: true })),
      deriveTrendState(facts({ officialStatus: "complete", hasUsage: false })),
      deriveTrendState(facts({ officialStatus: null, hasSnapshot: true, hasUsage: false })),
      deriveTrendState(facts({ officialStatus: null, hasSnapshot: false, pointCount: 0 })),
      deriveTrendState(facts({ pointCount: 0 })),
    ];
    expect(new Set(states).size).toBe(7);
    expect(states).not.toContain("official-partial-zero");
  });
});

describe("TREND_STATE_COPY：文案边界", () => {
  it("只有官方全零才标「已加载」", () => {
    expect(TREND_STATE_COPY["official-zero"].statusLabel).toBe("已加载");
    const loaded = (Object.keys(TREND_STATE_COPY) as TrendViewState[]).filter(
      (state) => TREND_STATE_COPY[state].statusLabel === "已加载",
    );
    expect(loaded).toEqual(["official-zero"]);
  });

  it("官方全零的标题与说明按需求逐字给到", () => {
    const copy = TREND_STATE_COPY["official-zero"];
    expect(copy.title).toBe("当前范围暂无积分消耗");
    expect(copy.description).toBe("官方已返回明细，所选范围内的消耗合计为 0 积分。");
    expect(copy.tone).toBe("ok");
    expect(copy.icon).toBe(true);
    expect(copy.allowsResetFilter).toBe(true);
    expect(copy.retry).toBe(false);
  });

  it("本地无下降只写「暂未观察到」，不冒充官方零消耗", () => {
    const copy = TREND_STATE_COPY["local-no-drop"];
    expect(copy.title).toBe("暂未观察到积分消耗");
    expect(copy.description).toContain("连续快照之间未观察到余额下降");
    expect(copy.statusLabel).toBe("已采集快照");
    expect(copy.statusLabel).not.toBe("已加载");
    expect(copy.title).not.toContain("官方");
    expect(copy.description).not.toContain("官方");
    expect(copy.title).not.toContain("0 积分");
  });

  it("部分账号未同步时不写「合计为 0」，并说明失败账号未计入", () => {
    const copy = TREND_STATE_COPY["official-partial-zero"];
    expect(copy.title).not.toBe(TREND_STATE_COPY["official-zero"].title);
    expect(copy.description).not.toContain("合计为 0");
    expect(copy.description).toContain("失败账号未计入");
    expect(copy.statusLabel).not.toBe("已加载");
    expect(copy.tone).toBe("warning");
  });

  it("请求中不出现任何「0 / 暂无」结论，且带转圈", () => {
    const copy = TREND_STATE_COPY.loading;
    expect(copy.title).toBe("正在读取积分用量…");
    expect(copy.statusLabel).toBe("读取中");
    expect(copy.spinner).toBe(true);
    expect(copy.retry).toBe(false);
    expect(copy.allowsResetFilter).toBe(false);
    const text = `${copy.title}${copy.description}${copy.statusLabel}`;
    expect(text).not.toContain("0");
    expect(text).not.toContain("暂无");
  });

  it("读取失败不标已加载、不带 0，并提供重试", () => {
    const copy = TREND_STATE_COPY.error;
    expect(copy.title).toBe("暂时无法读取积分用量");
    expect(copy.statusLabel).toBe("读取失败");
    expect(copy.tone).toBe("danger");
    expect(copy.retry).toBe(true);
    expect(copy.allowsResetFilter).toBe(false);
    const text = `${copy.title}${copy.description}${copy.statusLabel}`;
    expect(text).not.toContain("已加载");
    expect(text).not.toContain("0 积分");
  });

  it("尚无快照与暂无明细各自独立成态", () => {
    expect(TREND_STATE_COPY["no-snapshot"].title).toBe("尚无积分快照");
    expect(TREND_STATE_COPY["no-snapshot"].statusLabel).toBe("等待首次采集");
    expect(TREND_STATE_COPY["no-snapshot"].allowsResetFilter).toBe(false);
    expect(TREND_STATE_COPY["no-detail"].title).toBe("暂无可用明细");
    expect(TREND_STATE_COPY["no-detail"].description).toBe("当前筛选范围内没有可展示的用量记录。");
    expect(TREND_STATE_COPY["no-detail"].statusLabel).toBe("暂无明细");
  });

  it("有消耗态由图表承载：空态体文案留空、语义色为成功", () => {
    const copy = TREND_STATE_COPY.usage;
    expect(copy.title).toBe("");
    expect(copy.description).toBe("");
    expect(copy.statusLabel).toBe("");
    expect(copy.tone).toBe("ok");
    expect(copy.icon).toBe(false);
    expect(copy.spinner).toBe(false);
  });

  it("没有任何状态伪造「刚刚」之类的相对时间", () => {
    for (const state of Object.keys(TREND_STATE_COPY) as TrendViewState[]) {
      const copy = TREND_STATE_COPY[state];
      const text = `${copy.title}${copy.description}${copy.statusLabel}`;
      expect(text).not.toContain("刚刚");
      expect(text).not.toContain("0 秒");
    }
  });
});

describe("trendDateText：只来自真实字段", () => {
  const sources = {
    official: true,
    updatedAt: UPDATED_AT,
    officialCollectedAt: COLLECTED_AT,
    generatedAt: GENERATED_AT,
    coverageEndAt: COVERAGE_END_AT,
  };

  it("请求中 / 读取失败 / 尚无快照一律不显示时间（哪怕字段齐全）", () => {
    expect(trendDateText("loading", sources)).toBeNull();
    expect(trendDateText("error", sources)).toBeNull();
    expect(trendDateText("no-snapshot", { ...sources, official: false })).toBeNull();
  });

  it("官方口径：优先页面唯一权威时间", () => {
    expect(trendDateText("official-zero", sources)).toBe(`数据更新于 ${formatDateTime(UPDATED_AT)}`);
    expect(trendDateText("usage", sources)).toBe(`数据更新于 ${formatDateTime(UPDATED_AT)}`);
    expect(trendDateText("no-detail", sources)).toBe(`数据更新于 ${formatDateTime(UPDATED_AT)}`);
    expect(trendDateText("official-partial-zero", sources)).toBe(
      `数据更新于 ${formatDateTime(UPDATED_AT)}`,
    );
  });

  it("官方口径：权威时间缺失时回退官方采集时刻，再退投影时刻", () => {
    expect(trendDateText("official-zero", { ...sources, updatedAt: null })).toBe(
      `数据更新于 ${formatDateTime(COLLECTED_AT)}`,
    );
    expect(
      trendDateText("official-zero", { ...sources, updatedAt: null, officialCollectedAt: null }),
    ).toBe(`数据更新于 ${formatDateTime(GENERATED_AT)}`);
  });

  it("官方口径：一个可信字段都没有就不显示（不补「刚刚」）", () => {
    expect(
      trendDateText("official-zero", {
        official: true,
        updatedAt: null,
        officialCollectedAt: null,
        generatedAt: null,
      }),
    ).toBeNull();
  });

  it("非法时间戳当缺失：0 / NaN 不参与比较、不渲染成 1970", () => {
    expect(
      trendDateText("official-zero", {
        official: true,
        updatedAt: 0,
        officialCollectedAt: Number.NaN,
        generatedAt: 0,
      }),
    ).toBeNull();
  });

  it("本地口径写「数据覆盖至」：优先快照覆盖终点，再退投影时刻", () => {
    expect(trendDateText("local-no-drop", { ...sources, official: false })).toBe(
      `数据覆盖至 ${formatDate(COVERAGE_END_AT)}`,
    );
    expect(
      trendDateText("local-no-drop", {
        official: false,
        coverageEndAt: null,
        generatedAt: GENERATED_AT,
      }),
    ).toBe(`数据覆盖至 ${formatDate(GENERATED_AT)}`);
    expect(
      trendDateText("local-no-drop", { official: false, coverageEndAt: null, generatedAt: null }),
    ).toBeNull();
  });

  it("本地口径的非零趋势也写「数据覆盖至」（与官方口径分开）", () => {
    expect(trendDateText("usage", { ...sources, official: false })).toBe(
      `数据覆盖至 ${formatDate(COVERAGE_END_AT)}`,
    );
  });
});

describe("trendSourceText / trendTitle / trendTotalText", () => {
  it("官方来源写「WorkBuddy 官方请求用量 · 起 至 止」", () => {
    expect(
      trendSourceText({
        official: true,
        rangeStart: "2026-12-04",
        rangeEnd: "2027-01-03",
      }),
    ).toBe(`${OFFICIAL_SOURCE_LABEL} · 2026-12-04 至 2027-01-03`);
  });

  it("官方窗口字段缺失时只写来源名，不编造范围", () => {
    expect(trendSourceText({ official: true })).toBe(OFFICIAL_SOURCE_LABEL);
    expect(trendSourceText({ official: true, rangeStart: "", rangeEnd: "  " })).toBe(
      OFFICIAL_SOURCE_LABEL,
    );
  });

  it("本地来源写「本地积分快照 · 起 至 止」，没有快照时只写来源名", () => {
    expect(
      trendSourceText({ official: false, coverageStartAt: 1_700_000_000_000, coverageEndAt: 1_710_000_000_000 }),
    ).toBe(
      `${LOCAL_SOURCE_LABEL} · ${formatDate(1_700_000_000_000)} 至 ${formatDate(1_710_000_000_000)}`,
    );
    expect(trendSourceText({ official: false })).toBe(LOCAL_SOURCE_LABEL);
    expect(trendSourceText({ official: false, coverageStartAt: null, coverageEndAt: null })).toBe(
      LOCAL_SOURCE_LABEL,
    );
  });

  it("来源文案互不串味：官方不含「本地」，本地不含「官方请求用量」", () => {
    expect(trendSourceText({ official: true, rangeStart: "2026-12-04", rangeEnd: "2027-01-03" })).not.toContain(
      "本地",
    );
    expect(
      trendSourceText({ official: false, coverageStartAt: COVERAGE_END_AT, coverageEndAt: COVERAGE_END_AT }),
    ).not.toContain("官方");
  });

  it("标题按口径区分；合计文案与既有实现一致", () => {
    expect(trendTitle(true)).toBe("官方积分消耗");
    expect(trendTitle(false)).toBe("本地观察积分消耗");
    expect(trendTotalText(1234.5)).toBe("当前口径合计 1,234.5 积分");
    expect(trendTotalText(0)).toBe("当前口径合计 0 积分");
  });
});

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { dateKey } from "@/lib/format";
import type { CreditOfficialUsage, CreditStatistics } from "@/lib/types";

import { TrendChart } from "./trend-chart";

/**
 * 趋势卡整卡的组件级断言（`renderToStaticMarkup`，node 环境）。
 *
 * 这里验证的是**接线**：页面喂进来的真实事实（`loading` / `error` / 官方状态 / 逐日点）
 * 到底落到哪个状态，以及整卡是否还保住了数据来源、日期范围、账号筛选与更新时间。
 * 状态的纯判定与文案边界在 `trend-empty.test.ts`，空态体在 `trend-state-view.test.tsx`。
 */

const TODAY = dateKey(new Date());
const UPDATED_AT = 1_788_000_000_000;

function stats(overrides: Partial<CreditStatistics> = {}): CreditStatistics {
  return {
    generatedAt: 1_787_000_000_000,
    retentionDays: 90,
    coverageStartAt: 1_700_000_000_000,
    coverageEndAt: 1_787_000_000_000,
    coverage: {
      startAt: 1_700_000_000_000,
      endAt: 1_787_000_000_000,
      days: 30,
      covers7Days: true,
      coversThisMonth: true,
    },
    summary: {
      currentRemaining: 35103.25,
      currentCapacity: 40000,
      usageToday: 0,
      usage7Days: 0,
      usageThisMonth: 0,
      todayCheckedInAccounts: 0,
      todaySuccess: 0,
      todayAlready: 0,
      todayFailed: 0,
    },
    daily: [{ date: TODAY, usage: 0 }],
    accounts: [],
    events: [],
    ...overrides,
  };
}

function officialUsage(overrides: Partial<CreditOfficialUsage> = {}): CreditOfficialUsage {
  return {
    status: "complete",
    rangeStart: "2026-12-04",
    rangeEnd: "2027-01-03",
    summary: { usageToday: 0, usage7Days: 0, usageThisMonth: 0 },
    daily: [{ date: TODAY, usage: 0 }],
    accounts: [],
    requests: [],
    detailLimitPerAccount: 1000,
    errors: [],
    ...overrides,
  };
}

function renderTrend(props: Partial<Parameters<typeof TrendChart>[0]> = {}) {
  return renderToStaticMarkup(
    <TrendChart stats={stats()} range="today" updatedAt={UPDATED_AT} {...props} />,
  );
}

describe("TrendChart：真实事实 → 状态", () => {
  it("加载中：显示读取中转圈，保留来源与账号筛选，不画图也不出 0 结论", () => {
    const html = renderTrend({
      stats: stats(),
      officialUsage: officialUsage(),
      loading: true,
    });
    expect(html).toContain("正在读取积分用量…");
    expect(html).toContain("animate-spin");
    expect(html).toContain("WorkBuddy 官方请求用量 · 2026-12-04 至 2027-01-03");
    expect(html).toContain("按账号筛选趋势");
    expect(html).not.toContain("暂无积分消耗");
    expect(html).not.toContain("recharts");
  });

  it("读取失败：明确原因 + 重新加载，不标已加载", () => {
    const html = renderTrend({
      officialUsage: officialUsage(),
      error: "官方用量读取超时",
      onRetry: vi.fn(),
    });
    expect(html).toContain("暂时无法读取积分用量");
    expect(html).toContain("官方用量读取超时");
    expect(html).toContain("重新加载");
    expect(html).toContain("读取失败");
    expect(html).not.toContain("已加载");
  });

  it("官方明细全零：不画空坐标轴，写「当前范围暂无积分消耗」+ 已加载 + 数据更新于", () => {
    const html = renderTrend({ officialUsage: officialUsage() });
    expect(html).toContain("当前范围暂无积分消耗");
    expect(html).toContain("官方已返回明细，所选范围内的消耗合计为 0 积分。");
    expect(html).toContain("已加载");
    expect(html).toContain("数据更新于 ");
    expect(html).not.toContain("recharts");
    expect(html).toContain("官方积分消耗");
  });

  it("本地快照无下降：只写「暂未观察到积分消耗」，不冒充官方", () => {
    const html = renderTrend({
      stats: stats({ daily: [{ date: TODAY, usage: 0 }] }),
      officialUsage: { ...officialUsage(), status: "unavailable", daily: [] },
    });
    expect(html).toContain("本地观察积分消耗");
    expect(html).toContain("暂未观察到积分消耗");
    expect(html).toContain("已采集快照");
    expect(html).toContain("本地积分快照 · ");
    expect(html).toContain("数据覆盖至 ");
    expect(html).not.toContain("WorkBuddy 官方请求用量");
    expect(html).not.toContain("已加载");
    expect(html).not.toContain("recharts");
  });

  it("尚无快照：等待首次采集，不显示 0 与时间", () => {
    const html = renderTrend({
      stats: stats({ coverageStartAt: null, coverageEndAt: null, coverage: undefined, daily: [] }),
      officialUsage: { ...officialUsage(), status: "unavailable", daily: [] },
      updatedAt: null,
    });
    expect(html).toContain("尚无积分快照");
    expect(html).toContain("等待首次采集");
    expect(html).not.toContain("数据更新于");
    expect(html).not.toContain("数据覆盖至");
  });

  it("非零消耗：照常渲染图表（不落进任何空态）", () => {
    const html = renderTrend({
      stats: stats({
        daily: [{ date: TODAY, usage: 12 }],
        summary: {
          currentRemaining: 1000,
          currentCapacity: 2000,
          usageToday: 12,
          usage7Days: 12,
          usageThisMonth: 12,
          todayCheckedInAccounts: 0,
          todaySuccess: 0,
          todayAlready: 0,
          todayFailed: 0,
        },
      }),
    });
    expect(html).toContain("当前口径合计");
    expect(html).toContain("recharts");
    expect(html).not.toContain("暂无积分消耗");
    expect(html).not.toContain("暂无可用明细");
  });

  it("部分账号未同步且全零：不写成官方全 0，也不标已加载", () => {
    const html = renderTrend({
      officialUsage: officialUsage({
        status: "partial",
        accounts: [
          {
            accountId: "a1",
            accountName: "one@example.com",
            ok: true,
            requestCount: 0,
            detailTruncated: false,
            usageToday: 0,
            usage7Days: 0,
            usageThisMonth: 0,
          },
          {
            accountId: "a2",
            accountName: "two@example.com",
            ok: false,
            requestCount: 0,
            detailTruncated: false,
            usageToday: null,
            usage7Days: null,
            usageThisMonth: null,
            error: "timeout",
          },
        ],
      }),
    });
    expect(html).toContain("部分账号的用量尚未同步");
    expect(html).toContain("失败账号未计入");
    expect(html).not.toContain("合计为 0 积分");
    expect(html).not.toContain("已加载");
    expect(html).not.toContain("recharts");
  });

  it("部分账号未同步但有消耗：仍然画图（部分失败不改非零行为）", () => {
    const html = renderTrend({
      officialUsage: officialUsage({
        status: "partial",
        summary: { usageToday: 18, usage7Days: 18, usageThisMonth: 18 },
        daily: [
          {
            date: TODAY,
            usage: 18,
            models: [{ model: "glm-4.6", requestCount: 3, credit: 18 }],
          },
        ],
      }),
    });
    expect(html).toContain("recharts");
    expect(html).toContain("当前口径合计");
    expect(html).toContain("glm-4.6");
    expect(html).not.toContain("部分账号的用量尚未同步");
  });

  it("官方可用但当前范围没有逐日点：写「暂无可用明细」，不写成零消耗", () => {
    const html = renderTrend({
      officialUsage: officialUsage({ daily: [{ date: "2020-01-01", usage: 50 }] }),
      range: "today",
    });
    expect(html).toContain("暂无可用明细");
    expect(html).toContain("暂无明细");
    expect(html).not.toContain("当前范围暂无积分消耗");
    expect(html).not.toContain("合计为 0");
    expect(html).not.toContain("recharts");
  });
});

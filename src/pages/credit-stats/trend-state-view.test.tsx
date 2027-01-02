import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { TREND_STATE_COPY, type TrendViewState } from "./trend-empty";
import { TrendCardFooter, TrendStateBody } from "./trend-state-view";

/**
 * 趋势卡空态体的组件级断言。
 *
 * 本仓 vitest 是 node 环境、没有 jsdom / testing-library，组件测试走
 * `renderToStaticMarkup`（与 `stats-caliber-line.test.tsx` 同一套路），所以只断言
 * 「渲染出了什么」——标题、说明、原因、按钮、图标、语义色——不去模拟点击。
 * 状态判定与文案在 `trend-empty.test.ts` 里单独覆盖。
 */
function renderBody(
  state: Exclude<TrendViewState, "usage">,
  props: Partial<Parameters<typeof TrendStateBody>[0]> = {},
) {
  return renderToStaticMarkup(<TrendStateBody copy={TREND_STATE_COPY[state]} {...props} />);
}

/** 空态线条图标的身份标记（`viewBox="0 0 80 60"`）；转圈那个 svg 不是它。 */
const EMPTY_ICON_MARK = 'viewBox="0 0 80 60"';

describe("TrendStateBody：七种状态各自渲染正确的内容", () => {
  it("加载中：转圈 + 读取中标题，不出现空态图标、结论与按钮", () => {
    const html = renderBody("loading");
    expect(html).toContain("正在读取积分用量…");
    expect(html).toContain("animate-spin");
    expect(html).not.toContain(EMPTY_ICON_MARK);
    // 标题是「读取中」而不是任何结论。
    expect(html).not.toContain("暂无积分消耗");
    expect(html).not.toContain("暂无快照");
    expect(html).not.toContain("<button");
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-live="polite"');
  });

  it("读取失败：标题 + 说明 + 真实错误原因 + 「重新加载」（传了 onRetry 才有）", () => {
    const withRetry = renderBody("error", {
      errorDetail: "官方用量读取超时（HTTP 504）",
      onRetry: vi.fn(),
    });
    expect(withRetry).toContain("暂时无法读取积分用量");
    expect(withRetry).toContain("请检查网络连接后重试。");
    expect(withRetry).toContain("官方用量读取超时（HTTP 504）");
    expect(withRetry).toContain("重新加载");
    expect(withRetry).toContain("<button");
    expect(withRetry).toContain("text-danger");
    expect(withRetry).not.toContain("已加载");
    expect(withRetry).not.toContain(EMPTY_ICON_MARK);

    const withoutRetry = renderBody("error", { errorDetail: "网络错误" });
    expect(withoutRetry).not.toContain("<button");
    // 原因仍要显示：失败原因不能因为没给重试就消失。
    expect(withoutRetry).toContain("网络错误");
  });

  it("官方全零：居中线条图标 + 标题 + 原因说明，不带任何按钮（未开筛选）", () => {
    const html = renderBody("official-zero");
    expect(html).toContain(EMPTY_ICON_MARK);
    expect(html).toContain("当前范围暂无积分消耗");
    expect(html).toContain("官方已返回明细，所选范围内的消耗合计为 0 积分。");
    expect(html).not.toContain("<button");
    expect(html).not.toContain("animate-spin");
  });

  it("账号筛选后无数据：出现「查看所有账号」，没有筛选时不出现", () => {
    const filtered = renderBody("official-zero", { onResetFilter: vi.fn() });
    expect(filtered).toContain("查看所有账号");
    expect(filtered).toContain("<button");

    // 本地口径的空态同样支持重置筛选。
    expect(renderBody("local-no-drop", { onResetFilter: vi.fn() })).toContain("查看所有账号");
    // 「尚无快照」不是筛选造成的：即使传了 handler 也不渲染这个按钮。
    expect(renderBody("no-snapshot", { onResetFilter: vi.fn() })).not.toContain("查看所有账号");
    // 读取失败优先解决失败，不给「查看所有账号」。
    expect(renderBody("error", { onRetry: vi.fn(), onResetFilter: vi.fn() })).not.toContain(
      "查看所有账号",
    );
  });

  it("本地快照无下降：措辞不冒充官方，也不出现「已加载」", () => {
    const html = renderBody("local-no-drop");
    expect(html).toContain("暂未观察到积分消耗");
    expect(html).toContain("已采集本地快照，连续快照之间未观察到余额下降。");
    expect(html).not.toContain("官方");
    expect(html).not.toContain("已加载");
  });

  it("部分账号未同步：单独一句，不写「合计为 0 积分」", () => {
    const html = renderBody("official-partial-zero");
    expect(html).toContain("部分账号的用量尚未同步");
    expect(html).toContain("失败账号未计入");
    expect(html).not.toContain("合计为 0");
    expect(html).not.toContain("已加载");
  });

  it("尚无快照：「等待首次采集」那一套文案", () => {
    const html = renderBody("no-snapshot");
    expect(html).toContain("尚无积分快照");
    expect(html).toContain("首次成功采集后，将从该时刻开始统计。");
    expect(html).not.toContain("暂无积分消耗");
  });

  it("暂无明细：「当前筛选范围内没有可展示的用量记录」", () => {
    const html = renderBody("no-detail");
    expect(html).toContain("暂无可用明细");
    expect(html).toContain("当前筛选范围内没有可展示的用量记录。");
    expect(html).not.toContain("暂无积分消耗");
  });

  it("说明为空的状态不会渲染空的说明节点", () => {
    const html = renderBody("loading");
    // 原型里「读取中」只有转圈 + 标题；说明为空的 copy 不应留下空 <p>。
    expect(html).not.toContain("<p class=");
  });
});

describe("TrendCardFooter：左状态右日期，语义色来自 token", () => {
  it("成功 / 危险 / 警告 / 中性各自对应语义色类（不写死色值）", () => {
    expect(renderToStaticMarkup(<TrendCardFooter label="已加载" tone="ok" />)).toContain(
      "text-success",
    );
    expect(renderToStaticMarkup(<TrendCardFooter label="读取失败" tone="danger" />)).toContain(
      "text-danger",
    );
    expect(
      renderToStaticMarkup(<TrendCardFooter label="部分未同步" tone="warning" />),
    ).toContain("text-warning");
    expect(renderToStaticMarkup(<TrendCardFooter label="暂无明细" tone="muted" />)).toContain(
      "text-muted-foreground",
    );
  });

  it("状态标签带圆点，有日期时渲染在右侧；没有可信时间就不渲染日期", () => {
    const withDate = renderToStaticMarkup(
      <TrendCardFooter label="已加载" tone="ok" dateText="数据更新于 01/03 00:51" />,
    );
    expect(withDate).toContain("rounded-full");
    expect(withDate).toContain("已加载");
    expect(withDate).toContain("数据更新于 01/03 00:51");

    const withoutDate = renderToStaticMarkup(
      <TrendCardFooter label="读取失败" tone="danger" dateText={null} />,
    );
    expect(withoutDate).toContain("读取失败");
    expect(withoutDate).not.toContain("数据更新于");
    expect(withoutDate).not.toContain("数据覆盖至");
  });
});

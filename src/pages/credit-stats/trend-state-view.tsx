/**
 * 趋势图空态/读取中/失败态的**纯展示**组件（无 hook、无 store、无副作用）。
 *
 * 单独成文件是为了能用 `renderToStaticMarkup` 直接断言（本仓 vitest 是 node 环境，
 * 没有 jsdom / testing-library；`TrendChart` 本体带状态与 recharts，挂不起来）。
 * 判定与文案在 `./trend-empty` 里，这里只负责把它们摆成原型确认过的样子：
 * 居中线条图标 / 转圈 → 标题 → 原因说明 → 动作按钮，底部左状态右日期。
 */

import { Loader2, RefreshCw } from "lucide-react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import type { TrendStateCopy, TrendStatusTone } from "./trend-empty";

/** 底部状态语义色（用项目 token：成功 / 危险 / 警告 / 中性；不写死色值）。 */
const TONE_CLASS: Record<TrendStatusTone, string> = {
  ok: "text-success",
  muted: "text-muted-foreground",
  danger: "text-danger",
  warning: "text-warning",
};

/**
 * 空态线条图标：一张「带勾的账单」。
 *
 * 几何取自确认原型（72×54），配色改用语义 token（`--primary*`），深浅主题与
 * 积分配色切换自动跟随；`aria-hidden`：旁边就有标题文案，图标不参与朗读。
 */
export function TrendEmptyIcon() {
  return (
    <svg
      viewBox="0 0 80 60"
      className="h-[54px] w-[72px] shrink-0"
      fill="none"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect
        x="9"
        y="7"
        width="55"
        height="44"
        rx="9"
        fill="var(--primary-soft)"
        stroke="var(--primary-border)"
        strokeWidth="1.8"
      />
      <path d="M19 39h31M20 18h12" stroke="var(--primary)" strokeOpacity="0.45" strokeWidth="2.3" />
      <path d="M23 32h4m6 0h4m6 0h4" stroke="var(--primary)" strokeWidth="3" />
      <circle cx="59" cy="42" r="13" fill="var(--card)" stroke="var(--primary)" strokeWidth="2" />
      <path d="M53 42l4 4 8-9" stroke="var(--primary)" strokeWidth="2.5" />
    </svg>
  );
}

/** 空态体的输入：状态文案 + 失败原因 + 两个既有动作。 */
export interface TrendStateBodyProps {
  copy: TrendStateCopy;
  /** 读取失败时的真实错误文案（渲染在说明下方）；空串/缺省不渲染。 */
  errorDetail?: string | null;
  /** 「重新加载」：沿用页面既有的重试入口；不传则不渲染按钮。 */
  onRetry?: () => void;
  /** 「查看所有账号」：重置本卡片的账号筛选；不传则不渲染按钮。 */
  onResetFilter?: () => void;
}

/**
 * 趋势卡主体（非图表状态）：图标/转圈 + 标题 + 说明 + 动作。
 *
 * 高度按原型压在 150px 上下（`min-h-[150px]`），避免全零时还占掉原来 224px 的画布，
 * 让下方「账号消耗构成」回到首屏。`role="status"` + `aria-live="polite"`：状态切换
 * （读取中 → 已加载 / 暂无明细 …）读屏能听到，但不会打断当前朗读。
 */
export function TrendStateBody({
  copy,
  errorDetail = null,
  onRetry,
  onResetFilter,
}: TrendStateBodyProps) {
  const reason = (errorDetail ?? "").trim();
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex min-h-[150px] min-w-0 flex-col items-center justify-center px-2 py-5 text-center"
    >
      {copy.spinner && <Loader2 className="size-7 shrink-0 animate-spin text-primary" aria-hidden="true" />}
      {copy.icon && <TrendEmptyIcon />}
      <h3 className="mt-2.5 max-w-full text-[17px] font-semibold leading-6 text-foreground">
        {copy.title}
      </h3>
      {copy.description && (
        <p className="mt-1 max-w-md text-sm leading-6 text-muted-foreground">{copy.description}</p>
      )}
      {reason && (
        <p className="mt-1 max-w-md break-words text-xs leading-5 text-danger">{reason}</p>
      )}
      {copy.retry && onRetry && (
        <Button variant="outline" size="sm" className="mt-3" onClick={onRetry}>
          <RefreshCw className="size-3.5" aria-hidden="true" />
          重新加载
        </Button>
      )}
      {copy.allowsResetFilter && onResetFilter && (
        <Button variant="outline" size="sm" className="mt-3" onClick={onResetFilter}>
          查看所有账号
        </Button>
      )}
    </div>
  );
}

/** 底部条：左状态（带语义色圆点），右日期（没有可信时间就不渲染）。 */
export interface TrendCardFooterProps {
  label: string;
  tone: TrendStatusTone;
  dateText?: string | null;
}

export function TrendCardFooter({ label, tone, dateText = null }: TrendCardFooterProps) {
  return (
    <div className="mt-3 flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs text-muted-foreground">
      <span className={cn("inline-flex min-w-0 items-center gap-1.5", TONE_CLASS[tone])}>
        <span className="size-[7px] shrink-0 rounded-full bg-current" aria-hidden="true" />
        <span className="min-w-0 break-words">{label}</span>
      </span>
      {dateText && <span className="min-w-0 tabular-nums">{dateText}</span>}
    </div>
  );
}

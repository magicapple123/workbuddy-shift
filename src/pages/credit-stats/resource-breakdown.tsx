import { CircleAlert, Loader2 } from "lucide-react";
import { creditResourceName } from "@/lib/credit-package-names";
import { type CreditBarTones, useCreditBarTones } from "@/lib/credit-bar-palette";
import { formatAmount, formatDateTime, formatFullDateTime, pad2 } from "@/lib/format";
import { cn } from "@/lib/utils";
import type {
  CreditExpiry,
  CreditResource,
} from "@/lib/types";

import { expiryClass } from "@/components/account-card/formatters";
import { sortResourcesByExpiry } from "./detail-filters";

/** `MM/DD HH:mm:ss`：获取与到期都要到秒，便于对齐「同一秒发放的包」和精确判断临期。 */
function shortMoment(value: number | null | undefined): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return `${pad2(date.getMonth() + 1)}/${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`;
}

/** 到期时刻；没有或无法解析的到期时间即长期。 */
function expiryMoment(expireAt: number | null): string {
  return shortMoment(expireAt) ?? "长期";
}

/** 未使用（剩余 === 总量）时的中性色：灰 = 还没动过，不是「已用完」。 */
const UNUSED_BAR = "bg-muted-foreground/35";

/**
 * 迷你条的配色：过期红 / 临期橙（已登记的例外）> 未使用灰 > 正常可用色。
 * 正常可用色跟随「设置 → 外观 → 积分条状态色」（默认主题蓝，可选绿橙红里的绿）。
 */
function barTone(resource: CreditResource, tones: CreditBarTones): string {
  if (resource.expired) return tones.expired;
  if (resource.expiringSoon) return tones.expiringSoon;
  if (resource.used <= 0) return UNUSED_BAR;
  return tones.normal;
}

/**
 * 列宽固定：名称自适应，其余五列定宽（资源包 / 获取 / 到期 / 已用 / 剩余 / 占比）。
 *
 * 「获取」「到期」两列放 `MM/DD HH:mm:ss`（14 字符），需 112px 才不换行挤在一起；
 * 窗口窄时靠名称列收缩让位（`minmax(0,1fr)`）。
 *
 * `grid` 与 `grid-cols-*` 必须写在同一个常量里：Tailwind 的 `grid-cols-*` 只输出
 * `grid-template-columns`，不负责 `display:grid`。少了 `grid`，六个 `span` 会按行内流
 * 排布，进度条被拉成整行宽（0.5.0 的用户可见错乱）。
 */
const GRID_COLUMNS = "grid grid-cols-[minmax(0,1fr)_112px_112px_64px_104px_64px]";

export function ResourceBreakdown({
  credit,
  loading,
}: {
  credit?: CreditExpiry;
  loading?: boolean;
}) {
  // hook 必须在任何提前 return 之前取：设置页改动后本表所有条形同步换色。
  const tones = useCreditBarTones();
  if (loading) {
    return (
      <div className="flex items-center gap-2 px-4 py-8 text-sm text-muted-foreground sm:px-5">
        <Loader2 className="size-4 animate-spin" />
        正在加载资源包…
      </div>
    );
  }
  if (!credit) {
    return <div className="px-4 py-8 text-center text-sm text-muted-foreground sm:px-5">尚未采集当前资源包。</div>;
  }
  if (!credit.ok) {
    return (
      <div className="flex items-start gap-2 px-4 py-8 text-sm text-destructive sm:px-5">
        <CircleAlert className="mt-0.5 size-4 shrink-0" />
        <span>{credit.error || "积分资源查询失败"}</span>
      </div>
    );
  }
  const allResources = credit.resources ?? [];
  if (allResources.length === 0) {
    return <div className="px-4 py-8 text-center text-sm text-muted-foreground sm:px-5">当前没有可展示的资源包。</div>;
  }
  // 已用完的资源包即使还没到期也不再占用明细列表（沿用既有口径）。
  const activeResources = allResources.filter((resource) => resource.remaining > 0);
  if (activeResources.length === 0) {
    return <div className="px-4 py-8 text-center text-sm text-muted-foreground sm:px-5">当前没有可用积分，已用完的资源包不展示。</div>;
  }
  // **不按页面顶部的统计范围筛选**（2026-11-30 用户实证）。
  //
  // 那个「统计范围」是给**请求用量**用的（按请求时间切片），套到资源包上会得到与
  // 「我想看剩余积分明细」相反的结果：近 7 天发的每日奖励积分早已用完，一筛就只剩
  // 昨天刚发、还没动过的那几个（100/100、已用 —），既看不到消耗也看不到其他积分包。
  // 资源包没有「时间段」语义——它的生命周期由获取日与到期日界定。
  //
  // 排序仍按到期时间升序：后端顺序没有时间语义，临期包需要优先露出。
  const resources = sortResourcesByExpiry(activeResources);
  const totalRemaining = resources.reduce((sum, resource) => sum + resource.remaining, 0);

  return (
    <div className="min-w-0">
      {/* 表头即结论：共几个包、还剩多少、什么时候采的 */}
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-border/60 px-4 py-2 text-[11px] leading-5 text-muted-foreground sm:px-5">
        <span className="min-w-0">
          共 {resources.length} 个资源包 · 合计剩余{" "}
          <span className="font-medium tabular-nums text-foreground">{formatAmount(totalRemaining)}</span>
        </span>
        <span className="min-w-0 tabular-nums">
          {credit.updatedAt ? `最近采集 ${formatDateTime(credit.updatedAt)}` : "最近采集 —"}
        </span>
      </div>
      {/* 行高 34px 换一屏能看 18 行以上 */}
      <div
        className={cn(
          GRID_COLUMNS,
          "items-center gap-3 border-b border-border/40 px-4 py-1 text-[10px] font-medium uppercase tracking-wide text-muted-foreground sm:px-5",
        )}
      >
        <span>资源包</span>
        <span className="ml-auto">获取</span>
        <span className="ml-auto">到期</span>
        <span className="text-right">已用</span>
        <span className="text-right">剩余 / 总量</span>
        <span className="text-right">占比</span>
      </div>
      <div className="divide-y divide-border/60">
        {resources.map((resource, index) => {
          const ratio =
            resource.total > 0
              ? Math.min(100, Math.max(0, (resource.remaining / resource.total) * 100))
              : 0;
          const unused = resource.used <= 0;
          const name = creditResourceName(resource, "未命名资源包");
          return (
            <div
              key={`${resource.packageCode || resource.packageName || "resource"}-${index}`}
              className={cn(GRID_COLUMNS, "h-[34px] min-w-0 items-center gap-3 px-4 text-xs sm:px-5")}
            >
              <span className="min-w-0 truncate font-medium" title={name}>
                {name}
              </span>
              <span
                className="ml-auto whitespace-nowrap tabular-nums"
                title={formatFullDateTime(resource.startAt)}
              >
                {shortMoment(resource.startAt) ?? "未知"}
              </span>
              <span
                className={cn(
                  "ml-auto whitespace-nowrap tabular-nums",
                  expiryClass(resource.expired, resource.expiringSoon),
                )}
                title={resource.expired ? "已到期" : formatFullDateTime(resource.expireAt)}
              >
                {expiryMoment(resource.expireAt)}
              </span>
              <span className="text-right tabular-nums text-muted-foreground">
                {unused ? "—" : formatAmount(resource.used)}
              </span>
              <span className="min-w-0 text-right tabular-nums">
                <span
                  className={cn(
                    "text-[15px] font-semibold leading-none",
                    unused ? "text-muted-foreground" : "text-foreground",
                  )}
                >
                  {formatAmount(resource.remaining)}
                </span>
                <span className="ml-1 text-[11px] font-normal text-muted-foreground">
                  / {formatAmount(resource.total)}
                </span>
              </span>
              <span
                className="ml-auto h-1.5 w-16 overflow-hidden rounded-full bg-muted"
                aria-hidden="true"
                title={`${ratio.toFixed(0)}%`}
              >
                <span
                  className={cn("block h-full rounded-full", barTone(resource, tones))}
                  style={{ width: `${ratio}%` }}
                />
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

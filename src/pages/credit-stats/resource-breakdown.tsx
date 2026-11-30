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

/** 24 小时内到期：即将失效，用危险红顶格提醒（已过期的包不展示，所以红色专门留给这一档）。 */
const URGENT_WINDOW_MS = 24 * 60 * 60 * 1000;

/** 距到期是否已进入最后 24 小时（含已到期）。到期时间缺失 = 长期包，永远不算紧急。 */
export function isUrgentExpiry(resource: CreditResource, now: number): boolean {
  const expireAt = resource.expireAt;
  if (typeof expireAt !== "number" || !Number.isFinite(expireAt)) return false;
  return expireAt - now <= URGENT_WINDOW_MS;
}

/**
 * 迷你条的配色，三档，优先级从高到低：
 *
 * 1. **24 小时内到期 → 红**。已过期的包在列表里已经不展示（`remaining > 0` 过滤 +
 *    到期即视作不可用），所以红色这一档专门表示「再不用就没了」。
 * 2. **7 天内到期（临近但还有一天以上）→ 橙**，即后端的 `expiringSoon`。
 * 3. **其余一律正常色**（跟随设置里的主题蓝 / 绿橙红）。**未使用的包也用正常色**，
 *    不再有灰色档：灰色会被读成「已用完/不可用」，而这批包恰恰是完整可用的。
 */
function barTone(resource: CreditResource, tones: CreditBarTones, now: number): string {
  if (isUrgentExpiry(resource, now)) return tones.expired;
  if (resource.expiringSoon) return tones.expiringSoon;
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
/**
 * 列宽：名称自适应（保底 96px，够放「平台奖励积分」这种 6 字名），时间列固定宽度，
 * 其余窄列 `auto` 按内容收紧。
 *
 * **不能把所有列都写成固定 px**：`120+112+112+64+104+64` 固定和已 576px，加上左右
 * padding 与列间距（6×12px）后接近 700px，窄窗口下 `minmax(0,1fr)` 被压成 0，
 * 「资源包」标题会竖排成一列字（2026-11-30 实证截图）。
 *
 * 时间列仍给足：`MM/DD HH:mm:ss` 一换行就会撑破固定行高 `h-[34px]`。
 */
const GRID_COLUMNS = "grid grid-cols-[minmax(96px,1fr)_auto_auto_auto_auto_auto]";

/**
 * 跨账号混排时多一列「账号」：选「所有账号」后各个包的来源必须一眼可见，
 * 否则混排后就分不清哪个包属于谁。账号列同样保底 72px，过长时省略号 + `title`。
 */
const GRID_COLUMNS_WITH_ACCOUNT =
  "grid grid-cols-[minmax(96px,1fr)_minmax(72px,auto)_auto_auto_auto_auto_auto]";

/** 一行待展示的资源包：`accountName` 只在跨账号混排时出现。 */
interface ResourceRow {
  resource: CreditResource;
  accountName?: string;
}

export function ResourceBreakdown({
  credit,
  loading,
  accountName,
}: {
  credit?: CreditExpiry;
  loading?: boolean;
  /** 跨账号混排时该包所属账号名；单一账号下传空，表格不出现「账号」列。 */
  accountName?: string;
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
  const rows: ResourceRow[] = sortResourcesByExpiry(activeResources).map((resource) => ({
    resource,
    accountName,
  }));
  return (
    <ResourceTable
      rows={rows}
      tones={tones}
      updatedAt={credit.updatedAt}
      showAccount={Boolean(accountName)}
    />
  );
}

/**
 * 资源包表格：单一账号与跨账号混排**共用同一套渲染**。
 *
 * 跨账号时多一列「账号」（`showAccount`），其余列与单账号完全一致——混排的价值就是
 * 让所有包按到期时间排成一条时间线，所以不能按账号分段（那样每段各自排序，
 * 「最快到期的包」就被埋在某一段里了）。
 */
export function ResourceTable({
  rows,
  tones,
  updatedAt,
  showAccount,
}: {
  rows: ResourceRow[];
  tones: CreditBarTones;
  /** 最新采集时间；跨账号混排时取各账号的最大值，由调用方算好传入。 */
  updatedAt?: number;
  showAccount: boolean;
}) {
  if (rows.length === 0) {
    return <div className="px-4 py-8 text-center text-sm text-muted-foreground sm:px-5">当前没有可展示的资源包。</div>;
  }
  const columns = showAccount ? GRID_COLUMNS_WITH_ACCOUNT : GRID_COLUMNS;
  const totalRemaining = rows.reduce((sum, row) => sum + row.resource.remaining, 0);
  // 「24 小时内到期」是相对当下判定的；渲染时取一次，避免每行各取一次时钟。
  const now = Date.now();

  return (
    <div className="min-w-0">
      {/* 表头即结论：共几个包、还剩多少、什么时候采的 */}
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-border/60 px-4 py-2 text-[11px] leading-5 text-muted-foreground sm:px-5">
        <span className="min-w-0">
          共 {rows.length} 个资源包 · 合计剩余{" "}
          <span className="font-medium tabular-nums text-foreground">{formatAmount(totalRemaining)}</span>
        </span>
        <span className="min-w-0 tabular-nums">
          {updatedAt ? `最近采集 ${formatDateTime(updatedAt)}` : "最近采集 —"}
        </span>
      </div>
      {/* 行高 34px 换一屏能看 18 行以上 */}
      <div
        className={cn(
          columns,
          "items-center gap-3 border-b border-border/40 px-4 py-1 text-[10px] font-medium uppercase tracking-wide text-muted-foreground sm:px-5",
        )}
      >
        <span>资源包</span>
        {showAccount && <span>账号</span>}
        <span className="ml-auto">获取</span>
        <span className="ml-auto">到期</span>
        <span className="text-right">已用</span>
        <span className="text-right">剩余 / 总量</span>
        <span className="text-right">占比</span>
      </div>
      <div className="divide-y divide-border/60">
        {rows.map(({ resource, accountName: rowAccount }, index) => {
          const ratio =
            resource.total > 0
              ? Math.min(100, Math.max(0, (resource.remaining / resource.total) * 100))
              : 0;
          const unused = resource.used <= 0;
          const urgent = isUrgentExpiry(resource, now);
          const name = creditResourceName(resource, "未命名资源包");
          return (
            <div
              key={`${rowAccount ?? ""}-${resource.packageCode || resource.packageName || "resource"}-${index}`}
              className={cn(columns, "h-[34px] min-w-0 items-center gap-3 px-4 text-xs sm:px-5")}
            >
              <span className="min-w-0 truncate font-medium" title={name}>
                {name}
              </span>
              {showAccount && (
                <span
                  className="min-w-0 truncate text-muted-foreground"
                  title={rowAccount || "未命名账号"}
                >
                  {rowAccount || "—"}
                </span>
              )}
              <span
                className="ml-auto whitespace-nowrap tabular-nums"
                title={formatFullDateTime(resource.startAt)}
              >
                {shortMoment(resource.startAt) ?? "未知"}
              </span>
              <span
                className={cn(
                  "ml-auto whitespace-nowrap tabular-nums",
                  // 文字颜色与条形同一套三档：24h 内红、临期橙、其余维持次要色。
                  urgent ? "text-danger" : expiryClass(resource.expired, resource.expiringSoon),
                )}
                title={
                  urgent
                    ? `24 小时内到期：${formatFullDateTime(resource.expireAt)}`
                    : formatFullDateTime(resource.expireAt)
                }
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
                  className={cn("block h-full rounded-full", barTone(resource, tones, now))}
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

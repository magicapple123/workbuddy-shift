/**
 * 「账号信息」弹窗 · 账号概览页签（007）。
 *
 * 顺序：异常健康提示（有则必显）→ 积分与积分包 → 快捷动作 → 续期状态三行（说明按需展开）
 * → 最近使用与今日状态。只做展示与受控交互，快捷动作继续复用账号页 handler。
 */
import { useState } from "react";
import { ChevronDown, Coins } from "lucide-react";

import {
  creditResources,
  formatCreditExpiry,
  formatCreditUpdatedAt,
} from "@/components/account-card/formatters";
import { Badge } from "@/components/ui/badge";
import { creditResourceName } from "@/lib/credit-package-names";
import { formatAmount } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { AccountMeta, CreditExpiry, TravelStatus } from "@/lib/types";

import type { AccountHealthSummary, RenewalStatusRow, StatusTone } from "./renewal-status";
import {
  AccountHealthSection,
  QuickActionsSection,
  RecentUsageSection,
  type QuickActionKey,
} from "./sections";

const TONE_TEXT: Record<StatusTone, string> = {
  neutral: "text-muted-foreground",
  warning: "text-warning",
  danger: "text-danger",
  success: "text-success",
};

export interface OverviewTabProps {
  account: AccountMeta;
  now: number;
  credit?: CreditExpiry;
  creditLoading?: boolean;
  creditUpdatedAt?: number;
  todayCheckedIn?: boolean;
  travelStatus?: TravelStatus;
  health: AccountHealthSummary | null;
  renewalRows: RenewalStatusRow[];
  renewalBlocked: boolean;
  riskNotes: string[];
  busyAction: QuickActionKey;
  onRefreshToken?: () => void;
  onRefreshCredits?: () => void;
  onRelogin?: () => void;
}

export function OverviewTab({
  account,
  now,
  credit,
  creditLoading,
  creditUpdatedAt,
  todayCheckedIn,
  travelStatus,
  health,
  renewalRows,
  renewalBlocked,
  riskNotes,
  busyAction,
  onRefreshToken,
  onRefreshCredits,
  onRelogin,
}: OverviewTabProps) {
  const [packsOpen, setPacksOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const resources = creditResources(credit);
  const creditFailed = credit?.ok === false;

  return (
    <div className="space-y-4">
      {/* 异常健康提示不得被隐藏：只要后端判定需要提醒就出现在最上方。 */}
      <AccountHealthSection summary={health} />

      {/* 可用积分 + 积分包 */}
      <section className="rounded-xl border border-border/80 bg-muted/20 px-4 py-3.5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="text-[11px] font-medium text-muted-foreground">可用积分</p>
            {creditFailed ? (
              <p className="mt-0.5 break-words text-sm font-medium text-danger" title={credit?.error}>
                {credit?.error || "积分查询失败"}
              </p>
            ) : credit ? (
              <p className="mt-0.5 flex flex-wrap items-baseline gap-2">
                <span className="text-2xl font-semibold tabular-nums leading-7">
                  {credit.unlimited ? "不限量" : formatAmount(credit.totalRemaining ?? 0)}
                </span>
                {credit.unlimited ? (
                  <span className="text-xs text-muted-foreground">企业配额</span>
                ) : (
                  <span className="text-xs text-muted-foreground">{resources.length} 个积分包</span>
                )}
              </p>
            ) : (
              <p className="mt-0.5 text-sm font-medium text-muted-foreground">
                {creditLoading ? "积分查询中…" : "积分未加载"}
              </p>
            )}
          </div>
          <div className="flex shrink-0 flex-col items-end gap-1">
            <button
              type="button"
              className="inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium text-primary transition-colors hover:bg-primary/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              aria-expanded={packsOpen}
              onClick={() => setPacksOpen((open) => !open)}
            >
              <Coins className="size-3.5" aria-hidden="true" />
              {packsOpen ? "收起积分包" : "查看积分包"}
              <ChevronDown className={cn("size-3.5 transition-transform", packsOpen && "rotate-180")} />
            </button>
            <span className="text-[11px] tabular-nums text-muted-foreground">
              {creditUpdatedAt ? `${formatCreditUpdatedAt(creditUpdatedAt)} 更新` : "—"}
            </span>
          </div>
        </div>
        {packsOpen && (
          <div className="mt-2.5 max-h-52 overflow-y-auto rounded-lg border border-border/70 bg-background">
            {resources.length === 0 ? (
              <p className="px-3 py-2.5 text-xs text-muted-foreground">
                {credit?.unlimited ? "企业配额不限量，没有可列出的积分包。" : "当前没有可展示的积分包。"}
              </p>
            ) : (
              <ul className="divide-y divide-border/60 text-xs">
                {resources.map((resource, index) => (
                  <li
                    key={`${resource.packageCode ?? "resource"}-${resource.expireAt ?? "none"}-${index}`}
                    className="flex items-baseline gap-3 px-3 py-2"
                  >
                    <span
                      className="min-w-0 flex-1 truncate"
                      title={creditResourceName(resource, "未命名资源包")}
                    >
                      {creditResourceName(resource, "未命名资源包")}
                    </span>
                    <span className="shrink-0 tabular-nums">{formatAmount(resource.remaining)}</span>
                    <span className="w-16 shrink-0 text-right text-[11px] tabular-nums text-muted-foreground">
                      {formatCreditExpiry(resource.expireAt)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </section>

      {/* 快捷动作：复用账号页 handler（演示模式由 DemoAction 置灰）。 */}
      <QuickActionsSection
        busy={busyAction}
        onRefreshToken={onRefreshToken}
        onRefreshCredits={onRefreshCredits}
        onRelogin={onRelogin}
      />

      {/* 续期状态：三行对齐，说明按需展开。 */}
      <section className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-medium text-muted-foreground">续期状态</span>
            {renewalBlocked && (
              <Badge variant="danger" className="h-5 px-1.5 text-[10px]">
                需重新登录
              </Badge>
            )}
          </div>
          <button
            type="button"
            className="inline-flex cursor-pointer items-center gap-1 rounded-md text-[11px] font-medium text-primary transition-colors hover:text-primary/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-expanded={helpOpen}
            onClick={() => setHelpOpen((open) => !open)}
          >
            {helpOpen ? "收起续期说明" : "续期说明"}
            <ChevronDown className={cn("size-3.5 transition-transform", helpOpen && "rotate-180")} />
          </button>
        </div>
        {helpOpen && (
          <div className="space-y-1 rounded-lg border border-border/70 bg-muted/30 px-3 py-2 text-[11px] leading-4 text-muted-foreground">
            {riskNotes.map((note) => (
              <p key={note}>{note}</p>
            ))}
            <p>第一行只记录本工具自己的刷新；官方客户端可能已单独续期，刷新凭据到期后需重新登录。</p>
          </div>
        )}
        <dl className="divide-y divide-border/70 rounded-lg border text-xs">
          {renewalRows.map((row) => {
            const tone: StatusTone = renewalBlocked ? "neutral" : row.tone;
            return (
              <div
                key={row.key}
                data-row={row.key}
                className="flex items-center justify-between gap-3 px-3 py-2.5"
              >
                <dt className="shrink-0 text-muted-foreground">{row.label}</dt>
                <dd className="flex min-w-0 flex-wrap items-baseline justify-end gap-x-1.5 text-right">
                  {row.clock ? (
                    <>
                      <span className="tabular-nums">{row.clock}</span>
                      {row.relative && (
                        <span className={cn("text-[11px] tabular-nums", TONE_TEXT[tone])}>
                          {row.relative}
                        </span>
                      )}
                    </>
                  ) : (
                    <span className="text-muted-foreground" title={row.missingHint}>
                      未知
                    </span>
                  )}
                </dd>
              </div>
            );
          })}
        </dl>
      </section>

      <RecentUsageSection
        account={account}
        now={now}
        todayCheckedIn={todayCheckedIn}
        travelStatus={travelStatus}
      />
    </div>
  );
}

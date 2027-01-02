import { X } from "lucide-react";
import { Link } from "react-router-dom";

import { Button } from "@/components/ui/button";
import type { RenewalOwnershipSnapshot, WbVariant } from "@/lib/types";
import { variantLabel } from "@/lib/variant";
import { cn } from "@/lib/utils";

import {
  formatRenewalCheckedAt,
  RENEWAL_SETTINGS_HREF,
  type RenewalClusterModel,
} from "../renewal-cluster";

/** 浮层与触发按钮之间的 `aria-controls` 约定 id（同一页面只可能有一个）。 */
export const RENEWAL_STATUS_PANEL_ID = "renewal-status-panel";

export interface RenewalStatusPopoverProps {
  model: RenewalClusterModel;
  /** 后端快照：只用来读本机角色（`primary` / `readonly`）。 */
  snapshot: RenewalOwnershipSnapshot | null;
  /** 读取失败原因；非空时详情里要能看到原因与重试入口。 */
  error: string | null;
  /** 上一次成功读到快照的本地时刻；`null` = 从未成功读取（写实话，不编造）。 */
  lastCheckedAt: number | null;
  /** 当前档位：只用于标注「当前档位」这个作用域。 */
  variant: WbVariant;
  /**
   * 当前档位的「逐个处理」入口（`renewalActionQueue(...).length` 决定的按钮）。
   *
   * 与上面那份**全档位**计数是两回事：队列只含当前档位需要动手的账号，`remaining === 0`
   * 时没有按钮可给。`open` 是迁移面板的推展状态。
   */
  guide?: { remaining: number; open: boolean; onToggle: () => void };
  /** 关闭浮层（焦点由调用方送回触发按钮）。 */
  onClose: () => void;
}

/**
 * 续期状态详情浮层（002）：紧凑状态入口点开后的内容。
 *
 * 结构固定五块，作用域不能混：
 * 1. 本机角色（续期主机 / 只读副机）—— 读的是后端快照的 `role`，不猜；
 * 2. 结论 + 说明（`renewalClusterModel` 的 detail / note）；
 * 3. **全部档位**的状态计数（官方客户端持有、所有权待确认、交接处理中、结果未知、已吊销）；
 * 4. **当前档位**的逐个处理入口（与上面的计数不同作用域）；
 * 5. 上次成功检查时间 + 设置入口（`/settings#settings-renewal-role` 深链）。
 *
 * 组件本身不持有开关状态也不发请求：关闭 / 重试都由调用方给（与 `RenewalStatusBanner`
 * 同一份控制器），所以能在 node 环境里直接 `renderToStaticMarkup` 断言。
 */
export function RenewalStatusPopover({
  model,
  snapshot,
  error,
  lastCheckedAt,
  variant,
  guide,
  onClose,
}: RenewalStatusPopoverProps) {
  const checkedAt = formatRenewalCheckedAt(lastCheckedAt);
  const roleLine =
    snapshot === null
      ? "本机角色尚未读取到"
      : snapshot.role === "readonly"
        ? "本机为只读副机 · 全部档位"
        : "本机为续期主机 · 全部档位";

  return (
    <div
      id={RENEWAL_STATUS_PANEL_ID}
      role="dialog"
      aria-label="续期状态详情"
      className={cn(
        "absolute right-0 top-[calc(100%+8px)] z-40 w-[min(415px,calc(100vw-32px))]",
        "max-h-[65vh] overflow-y-auto rounded-2xl border border-border bg-background",
        "px-5 py-4 text-left shadow-[0_10px_38px_rgba(19,41,75,0.13)]",
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-[13px] font-semibold leading-5 text-foreground">续期状态</h3>
          <p className="mt-0.5 text-[11px] leading-4 text-muted-foreground">{roleLine}</p>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-7 shrink-0 rounded-md text-muted-foreground"
          aria-label="关闭续期状态详情"
          title="关闭"
          onClick={onClose}
        >
          <X />
        </Button>
      </div>

      <p
        className={cn(
          "mt-2 text-xs font-medium leading-5",
          error ? "text-danger" : "text-foreground",
        )}
      >
        {model.detail}
      </p>
      <p className="mt-1 text-[11px] leading-4 break-words text-muted-foreground">{model.note}</p>

      {model.counts.length > 0 ? (
        <div className="mt-3 rounded-lg bg-muted/50 px-3 py-2">
          <p className="text-[11px] leading-4 text-muted-foreground">
            全部档位统计（含另一档，不代表当前档位）
          </p>
          <dl className="mt-1 space-y-0.5">
            {model.counts.map((item) => (
              <div key={item.label} className="flex items-center justify-between gap-3 text-[11px] leading-5">
                <dt className="min-w-0 truncate text-muted-foreground">{item.label}</dt>
                <dd className="shrink-0 font-medium tabular-nums text-foreground">{item.count}</dd>
              </div>
            ))}
          </dl>
        </div>
      ) : null}

      {/* 当前档位的处理队列：作用域与上面的全库计数分开写，避免把全库数读成这一档。 */}
      <div className="mt-3 border-t border-border pt-3">
        <p className="text-[11px] leading-4 text-muted-foreground">
          当前档位（{variantLabel(variant)}）
        </p>
        {guide && guide.remaining > 0 ? (
          <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
            <span className="min-w-0 text-xs leading-5 text-foreground">
              有 <span className="font-medium tabular-nums">{guide.remaining}</span>{" "}
              个账号需要你各登录一次
            </span>
            <Button
              type="button"
              size="sm"
              variant={guide.open ? "ghost" : "default"}
              className="h-7 shrink-0 px-2.5 text-[11px]"
              aria-expanded={guide.open}
              onClick={guide.onToggle}
            >
              {guide.open ? "收起逐个处理" : `逐个处理（${guide.remaining}）`}
            </Button>
          </div>
        ) : (
          <p className="mt-1 text-[11px] leading-4 text-muted-foreground">
            当前档位没有需要你动手的账号（待处理的号可能在另一个档位）。
          </p>
        )}
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-border pt-3 text-[11px] leading-4 text-muted-foreground">
        <span>
          {checkedAt ? `上次成功检查 ${checkedAt}` : "尚未成功读取过续期状态"}
        </span>
        <Link
          to={RENEWAL_SETTINGS_HREF}
          className="font-medium text-primary underline-offset-2 hover:underline"
        >
          续期主机与只读设置
        </Link>
      </div>
    </div>
  );
}

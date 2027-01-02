import { useEffect, useRef, useState, type ReactNode } from "react";
import { AlertTriangle, ChevronDown, Eye, Loader2, RotateCw, ShieldCheck } from "lucide-react";

import { Button } from "@/components/ui/button";
import * as api from "@/lib/api";
import type { WbVariant } from "@/lib/types";
import { cn } from "@/lib/utils";

import type { RenewalOwnershipController } from "../hooks/use-renewal-ownership";
import { renewalClusterModel } from "../renewal-cluster";
import type { RenewalTone } from "../renewal-ownership";
import { RENEWAL_STATUS_PANEL_ID, RenewalStatusPopover } from "./renewal-status-popover";

/** 状态语气 → 紧凑入口的容器类（语义 token，不写字面色值）。 */
const TONE_CHIP: Record<RenewalTone, string> = {
  success: "border-success-border bg-success-soft text-success",
  warning: "border-warning-border bg-warning-soft text-warning",
  danger: "border-danger-border bg-danger-soft text-danger",
  muted: "border-border bg-muted/40 text-muted-foreground",
};

const TONE_ICON: Record<RenewalTone, ReactNode> = {
  success: <ShieldCheck className="size-3.5 shrink-0" aria-hidden="true" />,
  warning: <AlertTriangle className="size-3.5 shrink-0" aria-hidden="true" />,
  danger: <AlertTriangle className="size-3.5 shrink-0" aria-hidden="true" />,
  muted: <Eye className="size-3.5 shrink-0" aria-hidden="true" />,
};

interface Props {
  controller: RenewalOwnershipController;
  /**
   * 当前档位的「逐个处理」入口（ISS-10）：只在**有账号需要用户动手**时由调用方传入；
   * 不传（或 remaining 为 0）时浮层里只说「当前档位没有需要你动手的账号」。
   */
  guide?: { remaining: number; open: boolean; onToggle: () => void };
  /** 当前档位（只用于浮层里标注「当前档位（国内版 / 国际版）」的作用域）。 */
  variant: WbVariant;
}

/**
 * 账号页的续期状态入口（002）：与「国内版 / 国际版」档位标签**同一排**的紧凑状态 chip
 * + 刷新按钮，详情收进一个浮层（`RenewalStatusPopover`）。
 *
 * 为什么不再用整块大状态条：它占掉首屏一整块高度，而 99% 的时间它只说一句「一切正常」；
 * 真正需要逐条核对的信息（角色、各状态计数、上次检查时间、设置入口）只有在用户想看的
 * 时候才值得展开。**折叠只是布局变化** —— 异常仍然由 chip 的颜色与一句话结论直接说出来，
 * 逐个处理入口仍然在浮层里（且只有当前档位有需处理账号时才出现）。
 *
 * 交互约定：
 * - chip 是 `aria-expanded` / `aria-controls` 的触发按钮，点开 / 点关；
 * - 点浮层外任意处、按 Esc、点关闭按钮都能关；Esc 与关闭按钮把焦点送回触发按钮；
 * - 刷新按钮**只读** `getRenewalOwnership()`（控制器内部走这条），
 *   **绝不触发续期**（`title` 也写明这一点）；
 * - 读取失败时保持原有 fail-closed：工具栏入口由 `variantRenewalGate` 禁用（本组件不改它），
 *   这里给出原因（浮层里）、重试（按钮文案变「重试」）与设置入口。
 */
export function RenewalStatusBanner({ controller, guide, variant }: Props) {
  const { snapshot, error, manualRefresh, manualRefreshing, lastCheckedAt, manualFeedback } =
    controller;
  const [open, setOpen] = useState(false);
  const clusterRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);

  const model = renewalClusterModel({
    snapshot,
    error,
    actionable: guide?.remaining ?? 0,
  });
  const reading = snapshot === null && error === null;

  // 浮层打开时才挂监听：关掉即摘，不在页面上留常驻监听。
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target && clusterRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      // Esc 之后焦点回到触发按钮（否则会掉到 body 上，键盘用户得从头 Tab）。
      triggerRef.current?.focus();
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  // 演示 / 截图模式没有后端：整块入口不渲染（避免显示成「读取失败」）。
  if (api.isDemoMode()) return null;

  const refreshLabel = manualRefreshing ? "刷新中…" : error ? "重试" : "刷新状态";

  return (
    <div
      ref={clusterRef}
      className="relative ml-auto flex min-w-0 max-w-full flex-wrap items-center justify-end gap-1.5"
    >
      {manualFeedback ? (
        <span
          role="status"
          aria-live="polite"
          className={cn(
            // 窄屏独占一行并靠右（否则会把状态 chip 挤成半句）。
            "order-last w-full text-right text-[11px] leading-4 sm:order-none sm:w-auto",
            manualFeedback.changed ? "text-success" : "text-muted-foreground",
          )}
        >
          {manualFeedback.text}
        </span>
      ) : null}

      <button
        ref={triggerRef}
        type="button"
        aria-expanded={open}
        aria-controls={RENEWAL_STATUS_PANEL_ID}
        aria-haspopup="dialog"
        title="查看续期状态详情（本机角色、各状态计数、上次检查时间）"
        onClick={() => setOpen((previous) => !previous)}
        className={cn(
          "inline-flex h-8 min-w-0 max-w-[min(100%,20rem)] shrink cursor-pointer items-center gap-1.5",
          "rounded-full border px-2.5 text-xs font-medium transition-colors",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          TONE_CHIP[model.tone],
        )}
      >
        {reading ? (
          <Loader2 className="size-3.5 shrink-0 animate-spin" aria-hidden="true" />
        ) : (
          TONE_ICON[model.tone]
        )}
        <span className="min-w-0 truncate">{model.summary}</span>
        <ChevronDown
          className={cn("size-3.5 shrink-0 transition-transform", open && "rotate-180")}
          aria-hidden="true"
        />
      </button>

      {/* 刷新只读快照：`controller.manualRefresh` 只调 `getRenewalOwnership`，不碰续期接口。 */}
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="h-8 shrink-0 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
        disabled={manualRefreshing}
        aria-busy={manualRefreshing || undefined}
        title="重新读取续期状态，不执行续期"
        onClick={manualRefresh}
      >
        <RotateCw
          className={cn(
            "size-3.5",
            manualRefreshing && "animate-spin motion-reduce:animate-none",
          )}
          aria-hidden="true"
        />
        {refreshLabel}
      </Button>

      {open ? (
        <RenewalStatusPopover
          model={model}
          snapshot={snapshot}
          error={error}
          lastCheckedAt={lastCheckedAt}
          variant={variant}
          guide={guide}
          onClose={() => {
            setOpen(false);
            triggerRef.current?.focus();
          }}
        />
      ) : null}
    </div>
  );
}

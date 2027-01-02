import { useMemo, type ReactNode } from "react";
import { AlertTriangle, Clock, SkipForward, Users } from "lucide-react";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import type { AccountMeta, WbVariant } from "@/lib/types";

import type { KeepaliveNowController } from "../hooks/use-keepalive-now";
import {
  createOnceGate,
  keepaliveNowConfirmModel,
  type KeepaliveNowConfirmLine,
  type KeepaliveNowConfirmModel,
} from "./keepalive-now-confirm-model";

interface Props {
  /** 账号库全量：本轮范围要在这里按档位筛出来。 */
  accounts: AccountMeta[];
  /** 当前档位（Q19）：本轮只续这一档，与用户看得见的列表同源。 */
  variant: WbVariant;
  controller: KeepaliveNowController;
}

/** 分行说明的图标：跳过 / 其他档位 / 时间。颜色由容器决定（语义 token，不写字面色值）。 */
const LINE_ICON: Record<KeepaliveNowConfirmLine["key"], ReactNode> = {
  skip: <SkipForward className="size-4" aria-hidden="true" />,
  others: <Users className="size-4" aria-hidden="true" />,
  time: <Clock className="size-4" aria-hidden="true" />,
};

/**
 * 账号页「续期当前档位」的二次确认框。
 *
 * 为什么必须有：这一轮会**串行打上游并回写账号库**——每个账号的 refresh token 都会
 * 轮换一次，旧凭据立刻作废。误点一次就是整库凭据集体轮换，且没有任何「撤销」手段，
 * 所以点工具栏按钮只开这个框，请求只挂在「开始续期」上。
 *
 * 文案全部来自 [`keepaliveNowConfirmModel`]（纯函数、有单测），这里只负责布局：
 * 1. 标题固定「确认批量续期？」；
 * 2. 蓝字强调**本档位名称与账号数**——那是本轮**检查范围**，不是成功数（仅符合条件者续期）；
 * 3. 橙色区域写清凭据更新 / 刷新令牌轮换 / 旧凭据立即失效 / 不可撤销；
 * 4. 分行交代自动跳过、其他档位（为 0 时整行隐藏）、处理时间；
 * 5. 底部取消说明靠左，取消与开始靠右；**默认焦点在取消**（Radix AlertDialog 会把焦点
 *    放回 `AlertDialogCancel`，Esc 同样走 `onOpenChange(false)` → 只调 `cancel()`）。
 *
 * 打开与取消都**不发请求、不改账号**：只有 `AlertDialogAction` 的 `onClick` 调
 * `controller.confirm()`，语义与原实现逐字一致。
 */
export function KeepaliveNowConfirm({ accounts, variant, controller }: Props) {
  const { confirmOpen, cancel, confirm } = controller;
  const model = useMemo(
    () => keepaliveNowConfirmModel(accounts, variant),
    [accounts, variant],
  );
  /**
   * 一次「打开 → 关闭」只分派一次：连点 / 连按回车不会发出第二轮续期请求。
   * 闸门绑在 `confirmOpen` 上，于是「取消后再打开」还能正常确认一次。
   */
  const gate = useMemo(() => (confirmOpen ? createOnceGate() : null), [confirmOpen]);

  return (
    <AlertDialog
      open={confirmOpen}
      onOpenChange={(open) => {
        // 关闭（Esc / 取消按钮 / 点遮罩）只走 cancel：不发请求、不改账号。
        if (!open) cancel();
      }}
    >
      <AlertDialogContent className="gap-0 p-0 sm:max-w-[610px]">
        <AlertDialogHeader className="gap-0 px-6 pt-5 pb-4 text-left">
          <AlertDialogTitle className="text-[22px] leading-snug">
            {model.title}
          </AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="min-w-0 text-left">
              <KeepaliveNowConfirmDetails model={model} />
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter className="flex-col gap-3 border-t border-border bg-muted/30 px-6 py-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-[13px] leading-5 text-muted-foreground">{model.cancelNote}</p>
          <div className="flex shrink-0 items-center gap-2">
            <AlertDialogCancel className="min-w-[76px]">{model.cancelLabel}</AlertDialogCancel>
            <AlertDialogAction
              className="min-w-[92px]"
              onClick={() => gate?.run(confirm)}
            >
              {model.confirmLabel}
            </AlertDialogAction>
          </div>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/**
 * 确认框正文（蓝字范围 + 橙色风险 + 三行说明）。
 *
 * 单独导出是为了让单测能在 node 环境里直接 `renderToStaticMarkup` 断言这几句文案
 * （Radix 的弹窗内容只在 Portal 里渲染，SSR 下拿不到），生产路径只有本文件自己用。
 */
export function KeepaliveNowConfirmDetails({ model }: { model: KeepaliveNowConfirmModel }) {
  return (
    <>
      <p className="mt-1.5 text-sm leading-6 text-muted-foreground">
        {model.scope.prefix}
        <span className="font-semibold text-primary">{model.scope.emphasis}</span>
        {model.scope.suffix}
      </p>

      <div className="mt-3 flex items-start gap-3 rounded-xl border border-warning-border bg-warning-soft px-3.5 py-3">
        <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
        <div className="min-w-0">
          <p className="text-[13px] font-semibold leading-5 text-foreground">{model.risk.title}</p>
          <p className="mt-0.5 text-xs leading-5 text-muted-foreground">{model.risk.body}</p>
        </div>
      </div>

      <ul className="mt-4 space-y-3">
        {model.lines.map((line) => (
          <li key={line.key} className="flex items-start gap-3">
            <span className="mt-0.5 shrink-0 text-muted-foreground">{LINE_ICON[line.key]}</span>
            <div className="min-w-0">
              <p className="text-xs font-semibold leading-5 text-foreground">{line.label}</p>
              <p className="text-xs leading-5 text-muted-foreground">{line.body}</p>
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}

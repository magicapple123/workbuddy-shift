import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { SESSION_USAGE_ATTRIBUTION } from "@/lib/session-usage-copy";

import {
  TARGET_RESULT_STATUS_LABEL,
  targetResultSummary,
  type TargetCopyResult,
} from "./add-linked-targets";

/**
 * 向导第三步下半段的「执行结果」区（006）：账本写入失败的显式忽略入口 + 逐目标回执。
 *
 * 两块都是**不可省略**的既有业务语义（ISS-08 / R6-08）：
 * - 账本兜底：用量记录写不进去时不能悄悄吞掉，也不做后台补写，必须用户显式点一次
 *   「仍然复制（不带用量与中断记录）」，并写明「之后不会自动补上」；
 * - 逐目标回执：多目标逐个调用后端接口，成功 / 已存在 / 失败各自记账；失败项可**单独重试**
 *   （其余目标的回执保留不动），所以重试按钮只挂在失败行上。
 *
 * 抽成组件而不是写在弹窗里：弹窗已超长（见 docs/ARCHITECTURE.md 的豁免表），且这样
 * 这两段文案与「重试只在失败行出现」能被单测直接渲染断言。
 */

/** 账本（用量记录）写入失败的兜底面板。 */
export function LinkedAuxBlocked({
  count,
  busy,
  onIgnore,
}: {
  /** 可忽略的会话数（副本永久不含用量与中断记录）。 */
  count: number;
  busy: boolean;
  onIgnore: () => void;
}) {
  return (
    <div role="alert" data-slot="linked-aux-blocked" className="rounded-md border border-danger/40 bg-danger/5 p-2.5 text-xs">
      <p className="font-medium text-danger">有 {count} 个会话的用量记录没能写入</p>
      <p className="mt-1 text-muted-foreground">
        可以仍然复制，但副本不带用量与中断记录：{SESSION_USAGE_ATTRIBUTION}，
        <span className="font-medium text-foreground">之后不会自动补上</span>。
      </p>
      <Button variant="outline" size="sm" className="mt-2" onClick={onIgnore} disabled={busy}>
        仍然复制（不带用量与中断记录）
      </Button>
    </div>
  );
}

/** 逐目标回执列表（失败项可单独重试）。 */
export function LinkedTargetResults({
  results,
  targetNameOf,
  sessionTitleOf,
  busy,
  onRetry,
}: {
  results: readonly TargetCopyResult[];
  /** 目标账号显示名（账号已不在列表里时由调用方兜底）。 */
  targetNameOf: (targetAccountId: string) => string;
  /** 会话标题（错误行要指名是哪个会话；找不到就退回会话 id）。 */
  sessionTitleOf: (sessionId: string) => string;
  busy: boolean;
  onRetry: (targetAccountId: string) => void;
}) {
  if (results.length === 0) return null;
  return (
    <div data-slot="linked-target-results" className="min-w-0 space-y-1.5">
      <p className="text-xs font-medium">逐目标回执</p>
      <ul className="space-y-1.5">
        {results.map((result) => (
          <li
            key={result.targetAccountId}
            data-slot="linked-target-result"
            className="flex items-start gap-2 rounded-md border border-border/50 p-2 text-xs"
          >
            <Badge variant="secondary">{TARGET_RESULT_STATUS_LABEL[result.status]}</Badge>
            <div className="min-w-0 flex-1">
              <div className="truncate font-medium">{targetNameOf(result.targetAccountId)}</div>
              <div className="text-muted-foreground">{targetResultSummary(result)}</div>
              {result.errors.length > 0 ? (
                <div className="text-danger">
                  {result.errors
                    .map((item) => `${sessionTitleOf(item.id)}：${item.error}`)
                    .join("；")}
                </div>
              ) : null}
            </div>
            {result.status === "failed" && (
              <Button size="sm" variant="outline" disabled={busy} onClick={() => onRetry(result.targetAccountId)}>
                重试
              </Button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

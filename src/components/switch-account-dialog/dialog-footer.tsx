import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { DialogFooter } from "@/components/ui/dialog";
import type { SwitchFooterSummary } from "./footer-summary";

/**
 * 页脚摘要句里把数字单独强调（原型里数字是主色加粗），文句本身逐字不变。
 *
 * 只切出纯数字片段，所以把返回值拼起来的文本永远等于入参文本——调用方与测试都可以按
 * 原文核对摘要，不会因为加粗而丢字或改词。
 */
export function emphasizeCounts(text: string): ReactNode {
  return text.split(/(\d+)/).map((part, index) =>
    /^\d+$/.test(part) ? (
      <span key={`count-${index}`} className="font-semibold text-primary tabular-nums">
        {part}
      </span>
    ) : (
      part
    ),
  );
}

/**
 * 按语义切成「不可再断」的小段：只在「、」之后允许换行。
 *
 * 摘要句是中文，浏览器默认可以在任意两字之间折行（窄窗口下会出现「将复制 1」/「个会话」
 * 这种断法）。切段后每段 `whitespace-nowrap`，窄窗口只会在「将复制 1 个、」/「同步 2 个
 * 关联会话」之间换行；各段按原文顺序拼接仍然等于原句（分隔符留在前一段末尾）。
 */
export function summaryClauses(text: string): string[] {
  const clauses: string[] = [];
  let rest = text;
  while (rest.length > 0) {
    const cut = rest.indexOf("、");
    if (cut < 0) {
      clauses.push(rest);
      break;
    }
    clauses.push(rest.slice(0, cut + 1));
    rest = rest.slice(cut + 1);
  }
  return clauses;
}

/** 一句摘要：按语义分段 + 数字强调，整段可换行（段内不断）。 */
function SummarySentence({ text, className }: { text: string; className?: string }) {
  return (
    <p className={className}>
      {summaryClauses(text).map((clause, index) => (
        <span key={`${index}-${clause}`} className="whitespace-nowrap">
          {emphasizeCounts(clause)}
        </span>
      ))}
    </p>
  );
}

/** 页脚摘要（独占一行）：主句 + 次句 + 待处理提示。 */
export function SwitchFooterSummaryBlock({ summary }: { summary: SwitchFooterSummary }) {
  return (
    <div data-slot="switch-dialog-summary" aria-live="polite" className="min-w-0 flex-1 space-y-0.5">
      <SummarySentence
        text={summary.primary}
        className="flex flex-wrap items-center gap-x-1 text-sm"
      />
      {summary.details.map((detail) => (
        <SummarySentence
          key={detail}
          text={detail}
          className="flex flex-wrap items-center gap-x-1 text-xs text-muted-foreground"
        />
      ))}
      {summary.warnings.map((warning) => (
        <p key={warning} className="text-xs text-warning">
          {warning}
        </p>
      ))}
    </div>
  );
}

interface SwitchAccountFooterProps {
  /** 页脚摘要（主句 / 次句 / 待处理提示），见 `switchFooterSummary`。 */
  summary: SwitchFooterSummary;
  /** 切换进行中：取消与确认都禁用，确认文案改成「切换中…」。 */
  busy: boolean;
  /** 正在准备 WorkBuddy 登录页：登录入口文案改成「准备登录页…」。 */
  loginPreparing: boolean;
  /** 登录入口禁用（忙碌 / 正在准备登录页 / 没有目标账号）。 */
  loginDisabled: boolean;
  /** 确认按钮禁用（忙碌 / 已选项目但未预览）。 */
  confirmDisabled: boolean;
  onLogin: () => void;
  onCancel: () => void;
  onConfirm: () => void;
}

/**
 * 切号弹窗的固定页脚。
 *
 * 两行：上行是摘要（`SwitchFooterSummaryBlock`，数量加粗、独占一行），下行左侧是
 * 「在 WorkBuddy 中登录该账号…」、右侧是「取消」「确认切换」。摘要始终独占一行，所以
 * 窄窗口下换行的是摘要句与按钮组，不是「摘要和按钮挤在同一行」。
 *
 * 文案、禁用与忙碌态与改造前逐字一致（`在 WorkBuddy 中登录该账号…` / `准备登录页…` /
 * `取消` / `确认切换` / `切换中…`）。
 */
export function SwitchAccountFooter({
  summary,
  busy,
  loginPreparing,
  loginDisabled,
  confirmDisabled,
  onLogin,
  onCancel,
  onConfirm,
}: SwitchAccountFooterProps) {
  return (
    <DialogFooter className="shrink-0 flex-col gap-2 border-t px-6 pt-3 pb-4 sm:flex-col sm:justify-start">
      <SwitchFooterSummaryBlock summary={summary} />
      <div data-slot="switch-dialog-actions" className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          className="min-w-0 max-w-full whitespace-normal text-left"
          disabled={loginDisabled}
          onClick={onLogin}
          title="切号被拦在「WorkBuddy 中尚未登录该账号」时使用：本地退出当前登录并打开登录页扫码一次（不吊销服务端会话；不是免登切号）"
        >
          {loginPreparing ? "准备登录页…" : "在 WorkBuddy 中登录该账号…"}
        </Button>
        <div className="ml-auto flex shrink-0 items-center gap-2">
          <Button variant="outline" onClick={onCancel} disabled={busy}>
            取消
          </Button>
          <Button onClick={onConfirm} disabled={confirmDisabled}>
            {busy ? "切换中…" : "确认切换"}
          </Button>
        </div>
      </div>
    </DialogFooter>
  );
}

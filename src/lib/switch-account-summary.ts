/**
 * 切号弹窗底部摘要的纯逻辑（WorkBuddy / VS Code 插件 / CodeBuddy IDE 共用）。
 *
 * 三个弹窗的「将复制 / 将同步 / 覆盖风险」文案完全一致，差异只有三处：未选择任何会话时的
 * 补充说明（CodeBuddy IDE 国际版要提示确认后会重启或打开 IDE），以及**会话动作的说法**
 * ——新版 CodeBuddy IDE 的会话其实是「迁移」（改归属，源账号立刻看不到），不能写「复制」。
 */

export interface SwitchAccountSummaryInput {
  /** 勾选要处理的会话数（复制 / 迁移开关打开时才 > 0）。 */
  copyCount: number;
  /** 勾选要同步的关联会话数。 */
  syncCount: number;
  /** 其中会覆盖目标账号完整内容的同步项数。 */
  overwriteCount: number;
  /**
   * 会话动作的说法：CodeBuddy IDE 传「迁移」（源账号不再显示这些会话），其余客户端用默认
   * 的「复制」（真复制，源会话保留）。
   */
  copyVerb?: string;
  /** 「未选择复制/迁移或同步会话」时的补充说明；缺省用通用文案。 */
  idleHint?: string;
}

export interface SwitchAccountSummary {
  /** 主摘要：将复制 / 将同步 / 本次仅切换账号。 */
  main: string;
  /** 次摘要：覆盖风险或未选择说明；无内容时为 null。 */
  sub: string | null;
}

export function switchAccountSummary({
  copyCount,
  syncCount,
  overwriteCount,
  copyVerb = "复制",
  idleHint,
}: SwitchAccountSummaryInput): SwitchAccountSummary {
  const main =
    copyCount > 0 && syncCount > 0
      ? `将${copyVerb} ${copyCount} 个、同步 ${syncCount} 个关联会话`
      : copyCount > 0
        ? `将${copyVerb} ${copyCount} 个会话`
        : syncCount > 0
          ? `将同步 ${syncCount} 个关联会话`
          : "本次仅切换账号";
  const sub =
    overwriteCount > 0
      ? `其中 ${overwriteCount} 个会替换目标账号的完整内容`
      : copyCount === 0 && syncCount === 0
        ? (idleHint ?? `未选择${copyVerb}或同步会话`)
        : copyCount === 0
          ? `未选择${copyVerb}会话`
          : syncCount === 0
            ? "未选择同步会话"
            : null;
  return { main, sub };
}

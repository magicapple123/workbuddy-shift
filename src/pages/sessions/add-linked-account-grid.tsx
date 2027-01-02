import { displayName } from "@/lib/account-display";
import type { AccountMeta } from "@/lib/types";
import { accountVariant, variantLabel } from "@/lib/variant";
import { cn } from "@/lib/utils";
import { Checkbox } from "@/components/ui/checkbox";

/**
 * 账号卡片网格（006 三步向导）：步骤一列来源账号，步骤二列目标账号。
 *
 * 双列、窄屏单列（`grid-cols-1 sm:grid-cols-2`）。两种模式只差「怎么表达选中」：
 * - `source`：整张卡片是一个按钮，`aria-pressed` 表达「这是当前来源」——选来源是**替换式**
 *   的单选，不是勾选（勾的语言会让用户以为可以多选来源）；
 * - `target`：卡片内是一个复选框（WorkBuddy 可多选；其余客户端仍单选，多选开关在弹窗侧）。
 *
 * 账号名一律用 `displayName`（备注优先，全局唯一口径），第二行是档位标签，与既有下拉项
 * 「名 · 档位」等价。
 */

export type AccountGridMode = "source" | "target";

const ACCOUNT_CARD =
  "flex w-full min-w-0 items-center gap-2 rounded-[11px] border border-border bg-background p-2.5 text-left transition-colors hover:border-primary/50 disabled:cursor-default disabled:opacity-60";

/** 头像里的首字符：取显示名第一个字符（大写），空名兜底问号。 */
export function accountInitial(name: string): string {
  const trimmed = name.trim();
  return trimmed ? Array.from(trimmed)[0].toUpperCase() : "?";
}

export function LinkedAccountGrid({
  accounts,
  selectedIds,
  mode,
  disabled = false,
  onPick,
}: {
  accounts: readonly AccountMeta[];
  selectedIds: readonly string[];
  mode: AccountGridMode;
  disabled?: boolean;
  onPick: (accountId: string) => void;
}) {
  return (
    <ul
      data-slot="linked-account-grid"
      data-mode={mode}
      className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2"
    >
      {accounts.map((account) => {
        const checked = selectedIds.includes(account.id);
        const name = displayName(account);
        const cardClass = cn(ACCOUNT_CARD, checked && "border-primary/60 bg-primary/5");
        const body = (
          <>
            <span
              aria-hidden
              className="grid size-8 shrink-0 place-items-center rounded-[10px] bg-primary/10 text-xs font-semibold text-primary"
            >
              {accountInitial(name)}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-xs font-medium sm:text-sm" title={name}>
                {name}
              </span>
              <span className="block truncate text-[11px] text-muted-foreground">
                {variantLabel(accountVariant(account))}
              </span>
            </span>
          </>
        );
        return (
          <li key={account.id} className="min-w-0">
            {mode === "source" ? (
              <button
                type="button"
                data-account-id={account.id}
                aria-pressed={checked}
                disabled={disabled}
                className={cn(cardClass, "cursor-pointer")}
                onClick={() => onPick(account.id)}
              >
                {body}
              </button>
            ) : (
              <label
                className={cn(cardClass, disabled ? "cursor-default" : "cursor-pointer")}
              >
                <Checkbox
                  checked={checked}
                  disabled={disabled}
                  onCheckedChange={() => onPick(account.id)}
                  aria-label={`选择目标 ${name}`}
                />
                {body}
              </label>
            )}
          </li>
        );
      })}
    </ul>
  );
}

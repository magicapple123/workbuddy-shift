import type { RefObject } from "react";
import { Search, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

interface Props {
  value: string;
  onChange: (next: string) => void;
  /** 命中数 / 总节数：搜索时显示「匹配 N / M 项」，清空后不显示。 */
  matched: number;
  total: number;
  /** 页面持有的输入框引用：`Ctrl+K` 聚焦、`Enter` 判焦点都在它身上。 */
  inputRef?: RefObject<HTMLInputElement | null>;
  className?: string;
}

/**
 * 设置搜索框（受控）。
 *
 * 索引来自 `sections.ts` 的静态注册表（逐行展开见 `settings-search-hits.ts`），
 * 不是 DOM 文本：折叠着的行、加载失败的行也能被搜到，且搜索不会因为某张卡当前
 * 渲染成空态而漏掉整节。
 *
 * 键盘约定见 `settings-keys.ts`：`Ctrl+K` 聚焦并全选、`Esc` 清空、`Enter` 打开第一条结果。
 */
export function SettingsSearch({ value, onChange, matched, total, inputRef, className }: Props) {
  const searching = value.trim().length > 0;

  return (
    <div className={cn("w-full sm:max-w-sm", className)}>
      {/* 定位锚点只包输入框：外层还带「匹配 N / M 项」提示行，若把 absolute 放在外层，
          `top-1/2` 会按整个容器（输入框 + 提示行）居中，图标实测比输入框中心低 10px。 */}
      <div className="relative">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          ref={inputRef}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder="搜索设置，如续期、签到、托盘"
          aria-label="搜索设置项"
          className="h-9 pl-8 pr-14"
          spellCheck={false}
          autoComplete="off"
        />
        {searching ? (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="absolute right-1 top-1/2 size-7 -translate-y-1/2"
            onClick={() => onChange("")}
            aria-label="清空搜索"
            title="清空搜索"
          >
            <X />
          </Button>
        ) : (
          // 快捷键提示只在非搜索态出现：搜索时同位置让给「清空」按钮。
          <kbd className="pointer-events-none absolute right-2 top-1/2 hidden -translate-y-1/2 rounded border border-border/60 bg-muted/40 px-1.5 py-0.5 font-sans text-[10px] leading-4 text-muted-foreground sm:block">
            Ctrl K
          </kbd>
        )}
      </div>
      <p className="mt-1 min-h-4 text-[11px] leading-4 text-muted-foreground" aria-live="polite">
        {searching ? `匹配 ${matched} / ${total} 项` : ""}
      </p>
    </div>
  );
}

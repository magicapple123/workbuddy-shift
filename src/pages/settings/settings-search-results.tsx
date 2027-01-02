import { ChevronRight } from "lucide-react";

import { Button } from "@/components/ui/button";

import type { SettingsSearchHit } from "./settings-search-hits";

interface Props {
  /** 跨分类逐行命中（顺序 = 分类 → 面板 → 行）。 */
  hits: readonly SettingsSearchHit[];
  /** 选中一条：页面负责清空搜索、切类、展开、滚动与高亮。 */
  onSelect: (hit: SettingsSearchHit) => void;
  onClear: () => void;
}

/**
 * 搜索结果列表（原型里的「找到 N 项设置」+ 逐行结果）。
 *
 * 每条结果带**所属路径**（`分类 / 组`）：跨分类搜索时，只给行标题用户不知道它在哪一类。
 * 无命中时只留一句「没有匹配的设置，请换个关键词」与「清空搜索」——不渲染空卡片。
 */
export function SettingsSearchResults({ hits, onSelect, onClear }: Props) {
  return (
    <div className="space-y-3 pt-6">
      <div className="flex items-center justify-between gap-3 px-1">
        <h2 className="text-sm font-medium" aria-live="polite">
          {hits.length > 0 ? `找到 ${hits.length} 项设置` : "没有匹配的设置，请换个关键词"}
        </h2>
        <Button type="button" size="sm" variant="ghost" onClick={onClear}>
          清空搜索
        </Button>
      </div>
      {hits.length > 0 ? (
        <div className="overflow-hidden rounded-xl border border-border/60 bg-card">
          {hits.map((hit) => (
            <button
              key={hit.key}
              type="button"
              onClick={() => onSelect(hit)}
              className="flex w-full cursor-pointer items-center justify-between gap-3 border-b border-border/50 px-4 py-3 text-left outline-none transition-colors last:border-b-0 hover:bg-foreground/[0.03] focus-visible:ring-2 focus-visible:ring-ring/50"
            >
              <span className="min-w-0">
                <span className="block truncate text-[13px] leading-5">{hit.label}</span>
                <span className="mt-0.5 block truncate text-xs leading-4 text-muted-foreground">
                  {hit.path}
                </span>
              </span>
              <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

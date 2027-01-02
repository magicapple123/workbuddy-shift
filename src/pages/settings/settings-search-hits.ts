/**
 * 设置搜索的**逐行结果**（跨分类）。
 *
 * 改前的搜索是「按节过滤」：命中节就整张卡留下，用户还得自己在卡里找是哪一行。
 * 原型改成「逐行结果 + 所属路径」：每条结果是一行（或一块面板），下面写
 * `分类 / 组`（例：`通用 / 桌面与启动`），点一下直接切类、展开、落到那一行。
 *
 * 索引仍来自注册表（`rows` / `keywords` / 标题），不读 DOM：折叠着的面板、加载失败的行
 * 依然能被搜到。顺序 = 面板顺序（分类 → 节 → 行），与页面自上而下的阅读顺序一致。
 */

import type { SettingsGroupId, SettingsSectionSpec } from "./sections";
import { buildPanels, panelMatches, rowAnchorOf, type SettingsPanelSpec } from "./settings-panels";

export interface SettingsSearchHit {
  /** React key（面板 id + 行下标 / 面板级）。 */
  key: string;
  /** 主文案：行标题，或面板级命中时的面板标题。 */
  label: string;
  /** 所属路径：`分类 / 组`。 */
  path: string;
  kind: "row" | "panel";
  /** 落点锚点（归段的行落段锚点，其余落面板 id）。 */
  anchor: string;
  panelId: string;
  sectionId: string;
  categoryId: SettingsGroupId;
}

function hitOf(
  panel: SettingsPanelSpec,
  kind: SettingsSearchHit["kind"],
  label: string,
  anchor: string,
  key: string,
): SettingsSearchHit {
  return {
    key,
    label,
    path: `${panel.categoryTitle} / ${panel.title}`,
    kind,
    anchor,
    panelId: panel.id,
    sectionId: panel.sectionId,
    categoryId: panel.categoryId,
  };
}

/** 跨分类逐行搜索；空查询返回空数组（页面据此回到分类视图）。 */
export function computeSearchHits(
  sections: readonly SettingsSectionSpec[],
  query: string,
): SettingsSearchHit[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];

  const hits: SettingsSearchHit[] = [];
  for (const panel of buildPanels(sections)) {
    const rows = panel.rows.filter((row) => row.toLowerCase().includes(needle));
    if (rows.length > 0) {
      rows.forEach((row, index) => {
        hits.push(
          hitOf(panel, "row", row, rowAnchorOf(panel, row), `${panel.id}:row:${index}`),
        );
      });
      continue;
    }
    // 没有任何行命中，但标题 / 摘要 / 搜索词命中：给一条面板级结果（否则「安装位置」
    // 「续期主机」这类只有搜索词的入口会 0 命中，看起来像设置项被删了）。
    if (panelMatches(panel, needle)) {
      hits.push(hitOf(panel, "panel", panel.title, panel.id, `${panel.id}:panel`));
    }
  }
  return hits;
}

/** 第一条结果（`Enter` 直接打开它；没有命中时为 `undefined`）。 */
export function firstSearchHit(hits: readonly SettingsSearchHit[]): SettingsSearchHit | undefined {
  return hits[0];
}

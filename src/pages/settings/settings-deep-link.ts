/**
 * 设置页深链解析：`#<锚点>` → 「切到哪个分类、展开哪个面板、滚到哪个元素」。
 *
 * 改前只有两条路径：`SettingsToc` 负责节级落点（`#settings-xxx`），`index.tsx` 的
 * `DEEP_LINK_ROW_TARGETS` 只登记了 `settings-keepalive → ka-keep-idle` 一行。
 * 重排之后页面改成「固定顶部分类标签 + 可折叠面板」，深链要额外做三件事：
 *
 * 1. **切类**：锚点可能落在另一个分类（`#settings-renewal-role` 在「账号与同步」，
 *    而首屏默认停在「通用」）；
 * 2. **展开**：目标面板可能默认折叠着（折叠只隐藏、不卸载内容，但 `hidden` 的元素
 *    没有布局，滚动前必须先展开）；
 * 3. **落到行**：`#settings-keepalive` 要落到 `ka-keep-idle` 那一行、
 *    `#settings-startup` 要落到 `startup-silent` 那一行、`#client-paths-<slot>` 落到对应行。
 *
 * 全部解析都基于 `settings-panels` 生成的静态面板表，不读 DOM：这样
 * 「哪个锚点落到哪一行」可以在 node 环境直接断言，不依赖浏览器（见同名测试）。
 */

import { CLIENT_PATH_ROWS, clientPathRowId } from "@/lib/client-paths";

import { PANEL_ROW_ANCHORS, type SettingsPanelSpec } from "./settings-panels";
import type { SettingsGroupId } from "./sections";

/** hash → 锚点 id；HashRouter 的路由 hash（`#/settings`）不是锚点，返回空串。 */
export function readHashAnchor(hash: string): string {
  if (!hash) return "";
  const raw = hash.replace(/^#/, "").split("?")[0].trim();
  if (!raw || raw.startsWith("/")) return "";
  return raw;
}

/**
 * 节 / 段锚点 → **行级落点控件 id**（没有登记就落到锚点本身）。
 *
 * 与改前 `DEEP_LINK_ROW_TARGETS` 的关系：`settings-keepalive → ka-keep-idle` 原样保留
 * （总览页「改频率 →」就靠它）；新增 `settings-startup → startup-silent`，让
 * `/settings#settings-startup` 落到「开机时静默启动到托盘」那一行，而不是只停在段标题。
 */
export const ROW_TARGET_CONTROLS: Readonly<Record<string, string>> = {
  "settings-keepalive": "ka-keep-idle",
  "settings-startup": "startup-silent",
  "settings-companion": "companion-enabled",
};

/** 本身就是控件 id 的行级锚点（`client-paths-<slot>`、`ka-keep-idle`、`startup-silent` 等）。 */
export function rowControlAnchors(): string[] {
  const anchors = new Set<string>([
    ...CLIENT_PATH_ROWS.map((row) => clientPathRowId(row.slot)),
    ...Object.values(PANEL_ROW_ANCHORS).flat(),
  ]);
  return [...anchors];
}

export interface SettingsAnchorResolution {
  /** 规范化后的锚点 id（在 DOM 里要定位的元素）。 */
  anchor: string;
  /** 行级落点控件 id：有值就滚到该控件所在的行并高亮（没有则落到锚点本身）。 */
  controlId?: string;
  /** 要展开的面板 id。 */
  panelId: string;
  sectionId: string;
  categoryId: SettingsGroupId;
}

/**
 * 锚点 → 落点。解析不到返回 `null`（未知锚点、或目标节在当前环境不渲染）。
 *
 * 兼容两种写法：完整写法（`settings-keepalive`）与原型里的短写（`keepalive`）——
 * 短写会自动补 `settings-` 前缀再试一次。
 */
export function resolveSettingsAnchor(
  rawAnchor: string,
  panels: readonly SettingsPanelSpec[],
): SettingsAnchorResolution | null {
  const anchor = rawAnchor.trim().replace(/^#/, "");
  if (!anchor) return null;
  const candidates = anchor.startsWith("settings-") ? [anchor] : [anchor, `settings-${anchor}`];
  const controls = new Set(rowControlAnchors());
  for (const candidate of candidates) {
    const panel = panels.find((entry) => entry.anchors.includes(candidate));
    if (!panel) continue;
    const controlId = ROW_TARGET_CONTROLS[candidate] ?? (controls.has(candidate) ? candidate : undefined);
    return {
      anchor: candidate,
      controlId,
      panelId: panel.id,
      sectionId: panel.sectionId,
      categoryId: panel.categoryId,
    };
  }
  return null;
}

/** 首屏（或 `hashchange`）解析：hash → 落点；不是锚点 / 解析不到则 `null`。 */
export function resolveHashAnchor(
  hash: string,
  panels: readonly SettingsPanelSpec[],
): SettingsAnchorResolution | null {
  return resolveSettingsAnchor(readHashAnchor(hash), panels);
}

/**
 * 首帧的分类：命中深链就落到锚点所在分类，否则停在第一个分类（「通用」）。
 *
 * 放首帧算而不是等 effect，是为了避免「先闪一下通用，再跳到账号与同步」。
 */
export function initialCategoryForHash(
  hash: string,
  panels: readonly SettingsPanelSpec[],
): SettingsGroupId {
  const resolved = resolveHashAnchor(hash, panels);
  if (resolved) return resolved.categoryId;
  return panels[0]?.categoryId ?? "general";
}

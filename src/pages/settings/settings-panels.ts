/**
 * 设置页的**展示面板层**：分类 → 面板（可折叠组） → 行。
 *
 * 为什么不直接改 `sections.ts` 的注册表：`id` 是已发布深链契约，`rows` / `keywords`
 * 又被搜索与渲染门禁共用；而展示层要做的事是**重新分组**——
 * - 五分类标签就是 `SETTINGS_GROUPS`（↔ 原分组，一一对应）；
 * - 「通用」按原型拆成两个盒子：「外观」（主题 / 积分配色 / 关联会话菜单）与
 *   「桌面与启动」（悬浮窗 / 开机自启 / 关闭到托盘）——它们在注册表里仍是同一张
 *   合并卡 `settings-desktop-behavior`（三段的锚点与搜索词不变），只是渲染成两块；
 * - 其余分类的每个节各占一个可折叠面板，标题 + 一行**摘要**（折叠时也能看出里面是什么）；
 * - 摘要与面板拆分只写在这里，注册表继续是搜索词与可见性的唯一来源。
 *
 * 面板 `id` 同时是 DOM 锚点：整节面板沿用节 id（`settings-keepalive` 等），
 * 「通用」的两个盒子用 `settings-appearance`（原段 id，继续是「外观」段的落点）与
 * `settings-panel-startup`（新 id；原段锚点 `settings-startup` 仍挂在其内部）。
 *
 * 行级控件锚点（`client-paths-<slot>`、`ka-keep-idle`、`startup-silent`、`close-to-tray`）
 * 也登记在面板的 `anchors` 里：深链解析靠它反查「该切到哪个分类、展开哪个面板」。
 */

import { CLIENT_PATH_ROWS, clientPathRowId } from "@/lib/client-paths";

import {
  SETTINGS_GROUPS,
  type SettingsGroupId,
  type SettingsGroupSpec,
  type SettingsSectionSpec,
} from "./sections";

/** 面板里的一行到它所属段锚点的映射（没有归段的行回落到面板 id）。 */
export type RowAnchorMap = Readonly<Record<string, string>>;

export interface SettingsPanelSpec {
  /** 面板锚点 id，同时是面板标题 `<h2 id>` 的 id。 */
  id: string;
  title: string;
  /** 折叠摘要；**有摘要 = 可折叠**（`通用` 的两个盒子按原型不可折叠，故无摘要）。 */
  summary?: string;
  /** 危险动作面板（只有「恢复所有设置」）用警示色标题。 */
  tone?: "danger";
  /** 所属注册节（可见性、重挂载 key 都按它算）。 */
  sectionId: string;
  categoryId: SettingsGroupId;
  categoryTitle: string;
  /** 只包含这些段（合并卡按段拆成两块时用）；`undefined` = 整节。 */
  segments?: readonly string[];
  /** 面板内的行标题（顺序同卡片渲染顺序）。 */
  rows: readonly string[];
  /** 面板级搜索词：命中它但不命中任何行时，出一条「面板级」结果。 */
  keywords: readonly string[];
  rowAnchors: RowAnchorMap;
  /** 可深链的全部锚点（面板 id、节 id、段 id、行级控件 id），已去重。 */
  anchors: readonly string[];
}

/**
 * 折叠摘要（按面板 id）。`通用` 的两个盒子没有条目 → 不可折叠（与原型一致）。
 *
 * 文案取自原型 `summary` 映射（「客户端与插件」「安装位置」「续期主机」「频率与参与账号」
 * 「轮换规则」「刷新与分页」「诊断与待写入记录」「导入与导出」对应设置包一段，
 * 「需确认」对应恢复所有设置）；原型没有条目的节按同一口径补一句能概括内容的短话。
 */
export const PANEL_SUMMARIES: Readonly<Record<string, string>> = {
  "settings-tools": "客户端与插件",
  "settings-client-paths": "安装位置",
  "settings-account-sync": "切号、归档与设置同步",
  "settings-automation-sync": "切号时搬运定时任务",
  "settings-credential-permission": "解密开关与权限检测",
  "settings-renewal-role": "续期主机",
  "settings-auto-checkin": "时间段与参与账号",
  "settings-keepalive": "频率与参与账号",
  "settings-auto-rotate": "轮换规则",
  "settings-rate-limit": "限额监听与 hook",
  "settings-request-rhythm": "刷新与分页",
  "settings-logs": "提示存档与错误日志",
  "settings-token-history": "历史库保留与清空",
  "settings-repair": "诊断与待写入记录",
  "settings-legacy-import": "旧版关联的预览与导入",
  "settings-reset-all": "需确认",
  "settings-update-bundle": "检查更新与设置包",
  "settings-about": "版本、数据目录与反馈",
};

/** 警示色标题的面板（只有破坏性动作那一张）。 */
export const PANEL_TONES: Readonly<Record<string, "danger">> = {
  "settings-reset-all": "danger",
};

/** 「通用」的两个盒子的定义（`sectionId` 在 `SPLIT_PANELS` 的键上）。 */
export interface SettingsSplitPanelSpec {
  id: string;
  title: string;
  /** 只渲染这些段（每段仍有自己的锚点）。 */
  segments: readonly string[];
  /**
   * 该盒子的搜索词。
   *
   * 注册表里整张合并卡的 `keywords` 是「外观 + 悬浮窗 + 启动」合在一起的，直接共用会让
   * 搜「托盘」也命中「外观」盒子。这里按盒子拆开；`sections` 的整份词表仍要能被覆盖
   * （`settings-panels.test.ts` 有「并集覆盖」断言，漏词会立刻失败）。
   */
  keywords: readonly string[];
}

/**
 * 「通用」按原型拆成「外观」与「桌面与启动」两块。
 *
 * 为什么排「外观」在前：原型与 2026-12-01 的用户反馈（「第一个是外观」）一致，
 * 主题 / 配色是最高频的外观设置。
 */
export const SPLIT_PANELS: Readonly<Record<string, readonly SettingsSplitPanelSpec[]>> = {
  "settings-desktop-behavior": [
    {
      id: "settings-appearance",
      title: "外观",
      segments: ["settings-appearance"],
      keywords: [
        "外观", "主题", "浅色", "深色", "夜间", "跟随系统", "系统",
        "积分条", "积分条状态色", "配色", "颜色", "theme",
        "关联会话", "关联会话菜单", "菜单",
      ],
    },
    {
      id: "settings-panel-startup",
      title: "桌面与启动",
      segments: ["settings-companion", "settings-startup"],
      keywords: [
        "启动设置", "桌面", "桌面与启动",
        "悬浮窗", "悬浮栏", "悬浮窗设置", "companion",
        "开机", "启动", "开机自启", "自启", "登录项", "静默",
        "托盘", "关闭窗口", "最小化", "退出", "close to tray",
      ],
    },
  ],
};

/**
 * 行级控件锚点 → 它所在的面板。
 *
 * 这些 id 不是节 / 段，但都是**已发布的落点**：账号页「选择安装位置」直接跳
 * `#client-paths-<slot>`；总览跳 `#settings-keepalive`（行级落点 `ka-keep-idle`）。
 * 深链解析要据此反查分类与面板。
 */
export const PANEL_ROW_ANCHORS: Readonly<Record<string, readonly string[]>> = {
  "settings-client-paths": CLIENT_PATH_ROWS.map((row) => clientPathRowId(row.slot)),
  "settings-keepalive": ["ka-keep-idle"],
  "settings-panel-startup": ["companion-enabled", "startup-silent", "close-to-tray"],
};

/** 面板的折叠摘要（`undefined` = 不可折叠）。渲染层与测试共用这一处。 */
export function panelSummaryOf(panelId: string): string | undefined {
  return PANEL_SUMMARIES[panelId];
}

/** 面板标题的警示色（只有「恢复所有设置」）。 */
export function panelToneOf(panelId: string): "danger" | undefined {
  return PANEL_TONES[panelId];
}

/** 某一组段的行标题（顺序按注册表里的段顺序，去重）。 */
function segmentRows(section: SettingsSectionSpec, segments: readonly string[]): string[] {
  const rows: string[] = [];
  for (const segment of section.segments ?? []) {
    if (!segments.includes(segment.id)) continue;
    for (const row of segment.rows) {
      if (!rows.includes(row)) rows.push(row);
    }
  }
  return rows;
}

/** 行 → 段锚点映射；`segments` 为 `undefined` 时取整节的所有段。 */
function rowAnchorMap(section: SettingsSectionSpec, segments?: readonly string[]): RowAnchorMap {
  const map: Record<string, string> = {};
  for (const segment of section.segments ?? []) {
    if (segments && !segments.includes(segment.id)) continue;
    for (const row of segment.rows) {
      if (map[row] === undefined) map[row] = segment.id;
    }
  }
  return map;
}

/** 锚点串去重（保序）：同一个 id 出现在多个来源时只留第一次。 */
function uniqueAnchors(entries: ReadonlyArray<string | null | undefined>): string[] {
  const seen = new Set<string>();
  const anchors: string[] = [];
  for (const entry of entries) {
    if (!entry || seen.has(entry)) continue;
    seen.add(entry);
    anchors.push(entry);
  }
  return anchors;
}

function anchorsOf(panelId: string, entries: ReadonlyArray<string | null | undefined>): string[] {
  return uniqueAnchors([panelId, ...entries, ...(PANEL_ROW_ANCHORS[panelId] ?? [])]);
}

/**
 * 把可见的注册节摊成面板列表（**顺序 = 分类顺序 → 分类内注册表顺序**；「通用」那张卡摊成两块）。
 *
 * 为什么按分类重排而不是照抄注册表顺序：注册表按「哪一轮追加的」排列（`settings-tools`
 * 在 `settings-desktop-behavior` 之前），而页面是「按分类显示」。搜索结果、默认展开项与
 * 面板顺序都读这一份，若顺序还散着，搜索结果就会先把「账号与同步」的行吐在「通用」前面。
 *
 * 纯函数：渲染、搜索、深链解析与测试都调它，不读 DOM、不读状态。
 */
export function buildPanels(sections: readonly SettingsSectionSpec[]): SettingsPanelSpec[] {
  const panels: SettingsPanelSpec[] = [];
  for (const group of SETTINGS_GROUPS) {
    for (const section of sections) {
      if (section.group !== group.id) continue;
      const categoryTitle = group.title;
      const split = SPLIT_PANELS[section.id];
      if (split) {
        split.forEach((part, index) => {
          panels.push({
            id: part.id,
            title: part.title,
            sectionId: section.id,
            categoryId: section.group,
            categoryTitle,
            segments: part.segments,
            rows: segmentRows(section, part.segments),
            keywords: part.keywords,
            rowAnchors: rowAnchorMap(section, part.segments),
            // 节 id 挂在第一块上：`#settings-desktop-behavior` 仍落在整块的开头。
            anchors: anchorsOf(part.id, [
              index === 0 ? section.id : null,
              ...part.segments,
            ]),
          });
        });
        continue;
      }
      panels.push({
        id: section.id,
        title: section.title,
        summary: PANEL_SUMMARIES[section.id],
        tone: PANEL_TONES[section.id],
        sectionId: section.id,
        categoryId: section.group,
        categoryTitle,
        rows: section.rows,
        keywords: section.keywords,
        rowAnchors: rowAnchorMap(section),
        anchors: anchorsOf(section.id, (section.segments ?? []).map((segment) => segment.id)),
      });
    }
  }
  return panels;
}

/** 一个分类下的面板视图（空分类不返回：搜索 / 环境过滤后整类没内容时不留空标签）。 */
export interface SettingsCategoryView {
  category: SettingsGroupSpec;
  panels: SettingsPanelSpec[];
}

export function groupPanelsByCategory(panels: readonly SettingsPanelSpec[]): SettingsCategoryView[] {
  const views: SettingsCategoryView[] = [];
  for (const group of SETTINGS_GROUPS) {
    const own = panels.filter((panel) => panel.categoryId === group.id);
    if (own.length > 0) views.push({ category: group, panels: own });
  }
  return views;
}

/**
 * 首屏默认展开的面板：**每个分类的第一块**（原型 `opened` 集合的同一条口径）。
 *
 * 其余面板折叠并显示摘要——「复杂组可折叠」要的是首屏能扫完一页，而不是把
 * 二十张卡全摊开。折叠只影响展示：内容保持挂载，草稿与异步状态不丢。
 */
export function defaultOpenPanelIds(panels: readonly SettingsPanelSpec[]): string[] {
  const seen = new Set<SettingsGroupId>();
  const open: string[] = [];
  for (const panel of panels) {
    if (seen.has(panel.categoryId)) continue;
    seen.add(panel.categoryId);
    open.push(panel.id);
  }
  return open;
}

/** 行标题在该面板里的落点锚点（归段的行落到段锚点，其余落到面板 id）。 */
export function rowAnchorOf(panel: SettingsPanelSpec, row: string): string {
  return panel.rowAnchors[row] ?? panel.id;
}

/** 面板是否可以折叠（有摘要即可折叠）。 */
export function isCollapsiblePanel(panel: Pick<SettingsPanelSpec, "summary">): boolean {
  return panel.summary !== undefined;
}

/**
 * 面板级搜索命中：标题、行标题、搜索词、摘要四处同权（与 `sectionMatches` 口径一致）。
 *
 * 抽成纯函数是为了让「搜『托盘』只命中桌面与启动」这类断言能直接测。
 */
export function panelMatches(panel: SettingsPanelSpec, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  const haystack = [panel.title, panel.summary ?? "", ...panel.rows, ...panel.keywords]
    .join("\n")
    .toLowerCase();
  return haystack.includes(needle);
}

/**
 * 把面板按所属节归并（保持顺序）：同一节的多个面板（「通用」那块拆成两块）落在同一个
 * 容器里，容器带 `data-settings-section`，导入设置包 / 恢复默认后按 `reloadKey` 整节重挂。
 */
export function groupPanelsBySection(
  panels: readonly SettingsPanelSpec[],
): Array<{ sectionId: string; panels: SettingsPanelSpec[] }> {
  const groups: Array<{ sectionId: string; panels: SettingsPanelSpec[] }> = [];
  for (const panel of panels) {
    const last = groups[groups.length - 1];
    if (last && last.sectionId === panel.sectionId) last.panels.push(panel);
    else groups.push({ sectionId: panel.sectionId, panels: [panel] });
  }
  return groups;
}

/**
 * 该锚点要落到的那**一行**的行标题（`settings-focus` 据此按行标记定位整行）。
 *
 * - 面板 / 节锚点（`settings-keepalive` / `settings-logs` …）→ 该面板第一行；
 * - 段锚点（`settings-error-log` / `settings-notifications` …）→ 该段的第一条行；
 * - 段里没有行（权限段、诊断段、待写入段…）或面板本来就是空行 → `undefined`，
 *   交给 `settings-focus` 走「零高占位锚点 → 后面第一行」的兜底。
 *
 * 为什么不让调用方自己猜：搜索命中带的是 `panelId + 行标题`，深链带的是锚点 id，
 * 两者都要落到「行」，换算规则只该有这一处。
 */
export function targetRowOfAnchor(
  panel: SettingsPanelSpec | undefined,
  anchor: string,
): string | undefined {
  if (!panel) return undefined;
  if (anchor === panel.id) return panel.rows[0];
  for (const row of panel.rows) {
    if (panel.rowAnchors[row] === anchor) return row;
  }
  return undefined;
}

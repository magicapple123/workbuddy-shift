import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from "react";

import * as api from "@/lib/api";
import { cn } from "@/lib/utils";
import { AboutCard } from "./about-card";
import { AppearanceContent } from "./appearance-card";
import { ArchiveSyncContent } from "./archive-sync-card";
import { AutoCheckinCard, CheckinConfigScope } from "./auto-checkin-card";
import { AutoRotateCard } from "./auto-rotate-card";
import { AutomationSyncCard } from "./automation-sync-card";
import { CompanionContent } from "./companion-card";
import { ClientPathsCard } from "./client-paths-card";
import { CredentialContent } from "./credential-card";
import { DiagnosticsContent } from "./diagnostics-card";
import { KeepaliveCard } from "./keepalive-card";
import { LegacyImportContent } from "./legacy-import-card";
import { PendingWritesContent } from "./pending-writes-card";
import { ErrorLogContent } from "./error-log-card";
import { NotificationHistoryContent } from "./notification-history-card";
import { PermissionCheckContent } from "./permission-check-card";
import { RateLimitCard } from "./rate-limit-card";
import { RenewalRoleCard } from "./renewal-role-card";
import { RequestRhythmCard } from "./request-rhythm-card";
import { SettingsResetAllCard } from "./restore-defaults";
import { SettingsBundleContent } from "./settings-bundle-card";
import { SettingsSearch } from "./settings-search";
import { SettingsSearchResults } from "./settings-search-results";
import { SettingsCategoryTabs, settingsCategoryPanelId, settingsTabId } from "./settings-category-tabs";
import { SettingsSyncContent } from "./settings-sync-card";
import { StartupContent } from "./startup-card";
import { SupportedToolsCard } from "./supported-tools-card";
import { TokenHistoryCard } from "./token-history-card";
import { UpdateContent } from "./update-card";
import { SettingsMergedCard } from "./rows";
import { SettingsPanelShell, SettingsPanelsContext, type SettingsPanelsControl } from "./settings-panel-shell";
import {
  buildPanels,
  defaultOpenPanelIds,
  groupPanelsByCategory,
  groupPanelsBySection,
  targetRowOfAnchor,
  type SettingsPanelSpec,
} from "./settings-panels";
import { initialCategoryForHash, readHashAnchor, resolveHashAnchor, resolveSettingsAnchor } from "./settings-deep-link";
import {
  flashSettingsAnchor,
  SETTINGS_FOCUS_EVENT,
  type SettingsFocusEventDetail,
  type SettingsFocusRequest,
} from "./settings-focus";
import { computeSearchHits, firstSearchHit, type SettingsSearchHit } from "./settings-search-hits";
import { resolveSearchKey } from "./settings-keys";
import { visibleSettingsSections, type SettingsGroupId } from "./sections";

/**
 * 设置页（003 重排）。
 *
 * 信息架构：
 * - **固定顶栏**：标题 + 搜索框（`Ctrl+K` 聚焦 / `Esc` 清空 / `Enter` 打开第一条）+ 五分类标签
 *   （通用 / 账号与同步 / 自动化 / 数据与日志 / 更新与关于，`role="tablist"`）；
 * - **按分类显示**：五个分类的容器**全部挂载**，非当前分类用 `hidden` 隐藏——
 *   切换分类、搜索都不卸载卡片，草稿与异步状态（配置、备份预览、客户端路径草稿）不丢，
 *   也不会因为重挂载再读一次配置 / 再写一次盘；
 * - **面板**（`settings-panels.ts`）：每个分类下若干块，标题 + 折叠摘要；「通用」按原型拆成
 *   「外观」与「桌面与启动」两块；默认只展开每个分类的第一块；
 * - **跨类逐行搜索**（`settings-search-hits.ts`）：结果带 `分类 / 组` 路径，选中后清空搜索、
 *   切到所属分类、展开目标面板、滚到那一行并高亮 2 秒；
 * - **深链兼容**（`settings-deep-link.ts`）：旧节 / 段 / 行级锚点（`#settings-startup`、
 *   `#settings-keepalive` → `ka-keep-idle`、`#client-paths-<slot>`）都会切类 + 展开 + 落位；
 *   `hashchange`（浏览器前进 / 后退）同样生效，异步内容由 `flashSettingsAnchor` 轮询等待。
 *
 * 环境可见性仍只在 `sections.ts` 的 `availability` 写一次：分类为空就不显示该标签。
 */

/** macOS 桌面壳顶部 32px 的拖拽带（`App.tsx` 的同一个判断）：sticky 顶栏要把它让出来。 */
function hasMacTitleBar(): boolean {
  return api.isDesktop() && typeof navigator !== "undefined" && navigator.userAgent.includes("Macintosh");
}

/** 首帧读一次 hash（SSR / 无 window 时为空串）。 */
function currentHash(): string {
  return typeof window === "undefined" ? "" : window.location.hash;
}

export default function SettingsPage() {
  const [query, setQuery] = useState("");
  /** 导入设置包 / 恢复所有设置后 +1：用它给各节的容器换 key，强制重挂载并重读配置。 */
  const [reloadKey, setReloadKey] = useState(0);
  const searchRef = useRef<HTMLInputElement | null>(null);
  /** 落点请求的序号：同一个锚点连点两次也要重新滚一次（对象换新才会重跑 effect）。 */
  const focusNonceRef = useRef(0);

  const allSections = useMemo(() => visibleSettingsSections(), []);
  const panels = useMemo(() => buildPanels(allSections), [allSections]);
  const categories = useMemo(() => groupPanelsByCategory(panels), [panels]);
  const hits = useMemo(() => computeSearchHits(allSections, query), [allSections, query]);
  const searching = query.trim().length > 0;

  // 首帧就按 hash 定分类与展开态，避免「先闪一下通用、再跳到目标分类」。
  const [activeCategory, setActiveCategory] = useState<SettingsGroupId>(() =>
    initialCategoryForHash(currentHash(), panels),
  );
  const [openIds, setOpenIds] = useState<ReadonlySet<string>>(() => {
    const open = new Set(defaultOpenPanelIds(panels));
    const resolved = resolveHashAnchor(currentHash(), panels);
    if (resolved) open.add(resolved.panelId);
    return open;
  });
  const [focusRequest, setFocusRequest] = useState<SettingsFocusRequest | null>(null);

  const openPanel = useCallback((panelId: string) => {
    setOpenIds((prev) => (prev.has(panelId) ? prev : new Set(prev).add(panelId)));
  }, []);

  const togglePanel = useCallback((panelId: string) => {
    setOpenIds((prev) => {
      const next = new Set(prev);
      if (next.has(panelId)) next.delete(panelId);
      else next.add(panelId);
      return next;
    });
  }, []);

  const panelControl = useMemo<SettingsPanelsControl>(
    () => ({ isOpen: (panelId) => openIds.has(panelId), toggle: togglePanel }),
    [openIds, togglePanel],
  );

  /**
   * 落到一个锚点：**唯一**的「切类 + 展开 + 滚到 + 高亮」入口。
   *
   * 深链、搜索结果、卡片内部的「去开启」全走这里，三条路径的落点行为因此完全一致。
   * 落点目标是**整行**（`settings-focus` 按行标记定位），所以这里除了锚点还要给出行：
   * - 有行级控件（`ka-keep-idle` / `startup-silent` / `client-paths-<slot>` …）→ 控件所在行；
   * - 搜索结果命中某一行 → 把命中的行标题原样传下去（`options.row`），不再按锚点换算；
   * - 其余（节 / 段锚点）→ `targetRowOfAnchor` 换算成该面板 / 该段的第一行。
   */
  const landOnAnchor = useCallback(
    (rawAnchor: string, options?: { controlId?: string; row?: string }): boolean => {
      const resolved = resolveSettingsAnchor(rawAnchor, panels);
      if (!resolved) return false;
      const panel = panels.find((entry) => entry.id === resolved.panelId);
      const controlId = options?.controlId ?? resolved.controlId;
      const row =
        options?.row ?? (controlId ? undefined : targetRowOfAnchor(panel, resolved.anchor));
      setQuery("");
      setActiveCategory(resolved.categoryId);
      openPanel(resolved.panelId);
      focusNonceRef.current += 1;
      setFocusRequest({
        anchor: resolved.anchor,
        controlId,
        panelId: resolved.panelId,
        row,
        nonce: focusNonceRef.current,
      });
      return true;
    },
    [panels, openPanel],
  );

  /** 点搜索结果（含 `Enter` 打开第一条）：按**命中的那一行**落点。 */
  const landOnHit = useCallback(
    (hit: SettingsSearchHit) => {
      landOnAnchor(hit.anchor, { row: hit.kind === "row" ? hit.label : undefined });
    },
    [landOnAnchor],
  );

  /** 深链：挂载时落一次位，之后跟随 `hashchange`（浏览器前进 / 后退）。 */
  useEffect(() => {
    if (typeof window === "undefined") return;
    const apply = () => {
      if (!readHashAnchor(window.location.hash)) return;
      landOnAnchor(window.location.hash);
    };
    apply();
    window.addEventListener("hashchange", apply);
    return () => window.removeEventListener("hashchange", apply);
  }, [landOnAnchor]);

  /** 卡片内部的页内跳转（如保活卡「去开启」→ 开机自启行）：走同一条落点链。 */
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onFocusRequest = (event: Event) => {
      const detail = (event as CustomEvent<SettingsFocusEventDetail>).detail;
      if (!detail?.anchor) return;
      landOnAnchor(detail.anchor, { controlId: detail.controlId });
    };
    window.addEventListener(SETTINGS_FOCUS_EVENT, onFocusRequest);
    return () => window.removeEventListener(SETTINGS_FOCUS_EVENT, onFocusRequest);
  }, [landOnAnchor]);

  /** 滚动 + 高亮（目标还没渲染时轮询等待，超时安静放弃）。 */
  useEffect(() => {
    if (!focusRequest) return;
    return flashSettingsAnchor(focusRequest);
  }, [focusRequest]);

  /** 键盘：`Ctrl+K` 聚焦搜索、`Esc` 清空、`Enter` 打开第一条命中。 */
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onKeyDown = (event: KeyboardEvent) => {
      const action = resolveSearchKey({
        key: event.key,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        altKey: event.altKey,
        hasQuery: query.trim().length > 0,
        hasHits: hits.length > 0,
        inSearchInput: typeof document !== "undefined" && document.activeElement === searchRef.current,
      });
      if (action === "focus") {
        event.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
        return;
      }
      if (action === "clear") {
        setQuery("");
        return;
      }
      if (action === "submit") {
        const hit = firstSearchHit(hits);
        if (!hit) return;
        event.preventDefault();
        landOnHit(hit);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [query, hits, landOnHit]);

  /** 点分类标签：退出搜索并切类（正在搜索时点标签 = 一次「清空 + 换类」）。 */
  function selectCategory(id: SettingsGroupId) {
    setQuery("");
    setActiveCategory(id);
  }

  /** 点搜索结果：落在命中的那一行并高亮（面板级命中落该面板第一行）。 */
  const selectHit = landOnHit;

  /**
   * 注册表 id → 卡片。用 `Record` 而不是 switch：漏写一节时这里为 undefined，
   * `sections.test.ts` 会断言「每个注册节都有渲染器」，不会静默渲染出一片空白。
   *
   * 合并卡的键是合并后的节 id，值里按 `segments` 顺序拼出各段内容——
   * 段标题由 `SettingsMergedCard` 统一渲染，所以这里只给内容组件。
   *
   * 例外：`settings-desktop-behavior` 不在这里——它按原型拆成「外观」与「桌面与启动」
   * 两块（见 `splitPanelChildren`）。
   */
  const renderers = useMemo<Record<string, () => ReactElement>>(
    () => ({
      "settings-tools": () => <SupportedToolsCard />,
      // issue #74 / T12：四类客户端的安装位置。行级锚点由卡片自己渲染
      // （`client-paths-<slot>`），账号页「打开失败 → 选择安装位置」直接落到那一行。
      "settings-client-paths": () => <ClientPathsCard />,
      "settings-account-sync": () => (
        <SettingsMergedCard
          id="settings-account-sync"
          title="切号与同步"
          sections={[
            { id: "settings-archive-sync", title: "", children: <ArchiveSyncContent /> },
            { id: "settings-sync", title: "", children: <SettingsSyncContent /> },
          ]}
        />
      ),
      "settings-automation-sync": () => <AutomationSyncCard />,
      // 凭据与权限合并：两者都在回答「能不能读到（并解密）账号数据」。
      "settings-credential-permission": () => (
        <SettingsMergedCard
          id="settings-credential-permission"
          title="凭据与权限"
          sections={[
            { id: "settings-credential", title: "", children: <CredentialContent /> },
            { id: "settings-permission", title: "", children: <PermissionCheckContent /> },
          ]}
        />
      ),
      // T08/T09/T10：本机是唯一续期主机还是只读副机（设备级角色，不是账号所有权）。
      "settings-renewal-role": () => <RenewalRoleCard />,
      "settings-auto-checkin": () => <AutoCheckinCard />,
      // 保活与续期：Q2 从「自动签到」卡拆出的独立卡。两张卡**必须**共用同一个
      // `CheckinConfigScope` 提供的 autosave（整份配置写回，两个实例会互相覆盖）。
      "settings-keepalive": () => <KeepaliveCard />,
      "settings-auto-rotate": () => <AutoRotateCard />,
      "settings-rate-limit": () => <RateLimitCard />,
      // R14 T24：五项「请求节奏」偏好独立成节（从「外观与交互」迁出，非合并卡）。
      "settings-request-rhythm": () => <RequestRhythmCard />,
      "settings-logs": () => (
        <SettingsMergedCard
          id="settings-logs"
          title="日志与历史"
          sections={[
            { id: "settings-notifications", title: "", children: <NotificationHistoryContent /> },
            { id: "settings-error-log", title: "", children: <ErrorLogContent /> },
          ]}
        />
      ),
      "settings-token-history": () => <TokenHistoryCard />,
      // issue #58：旧版关联的一次性迁移入口（有损分类必须在动手前看清楚）。
      "settings-legacy-import": () => <LegacyImportContent />,
      // Q22 全局恢复：成功后 `reloadKey + 1` 重挂各配置卡（它们只在挂载时读一次配置）。
      "settings-reset-all": () => <SettingsResetAllCard onRestored={() => setReloadKey((current) => current + 1)} />,
      "settings-repair": () => (
        <SettingsMergedCard
          id="settings-repair"
          title="诊断与修复"
          sections={[
            { id: "settings-diagnostics", title: "", children: <DiagnosticsContent /> },
            { id: "settings-pending-writes", title: "", children: <PendingWritesContent /> },
          ]}
        />
      ),
      "settings-update-bundle": () => (
        <SettingsMergedCard
          id="settings-update-bundle"
          title="更新与设置包"
          sections={[
            { id: "settings-updates", title: "", children: <UpdateContent /> },
            {
              id: "settings-bundle",
              title: "",
              children: <SettingsBundleContent onImported={() => setReloadKey((current) => current + 1)} />,
            },
          ]}
        />
      ),
      "settings-about": () => <AboutCard />,
    }),
    [],
  );

  /**
   * 「通用」按原型拆成两块的内容（按面板 id 取）。
   *
   * 两块**都只是展示分组**：主题 / 配色 / 关联会话菜单与悬浮窗 / 开机自启 / 关闭到托盘
   * 仍分别是 `AppearanceContent` / `CompanionContent` / `StartupContent`，注册表里的
   * `settings-desktop-behavior` 节、三段锚点与搜索词一个都没动。
   * 段锚点（`settings-companion` / `settings-startup`）用零高占位 span 挂在这里，
   * 旧深链继续落到同一位置。
   */
  const splitPanelChildren = useMemo<Record<string, () => ReactElement>>(
    () => ({
      "settings-appearance": () => <AppearanceContent />,
      "settings-panel-startup": () => (
        <>
          <span id="settings-companion" className="block scroll-mt-24" aria-hidden="true" />
          <CompanionContent />
          <div className="border-t border-border/50">
            <span id="settings-startup" className="block scroll-mt-24" aria-hidden="true" />
            <StartupContent />
          </div>
        </>
      ),
    }),
    [],
  );

  /** 渲染一块面板：拆开的两块用页面外框，其余走各自卡片（卡片自己包 `SettingsGroup`）。 */
  function renderPanel(panel: SettingsPanelSpec): ReactElement | null {
    const split = splitPanelChildren[panel.id];
    if (split) {
      return (
        <SettingsPanelShell key={panel.id} id={panel.id} title={panel.title}>
          {split()}
        </SettingsPanelShell>
      );
    }
    const render = renderers[panel.sectionId];
    return render ? <Fragment key={panel.id}>{render()}</Fragment> : null;
  }

  /** 网页版（非演示）缺少桌面专属能力：页头写一行说明，避免用户找不到入口以为是缺陷。 */
  const webuiLimited = api.isWebui() && !api.isDemoMode();
  const macTitleBar = hasMacTitleBar();

  return (
    /*
     * `CheckinConfigScope`：「自动签到」与「保活与续期」两卡共用一份配置控制器。
     * 提升到页面主体而不是各自持有，是因为 `saveAutoCheckinConfig` 是整份配置写回，
     * 两个 autosave 实例各持旧快照会互相覆盖（详见 `auto-checkin-card.tsx` 的注释）。
     * 它只提供状态，不改变渲染结构——每张卡的锚点与顺序仍由注册表决定。
     *
     * `SettingsPanelsContext`：折叠态的唯一来源。五个分类全部挂载、非当前分类 `hidden`，
     * 折叠同理（内容 `hidden` 不卸载），因此切类 / 搜索 / 折叠都不会丢草稿或重挂载。
     */
    <CheckinConfigScope>
      <SettingsPanelsContext.Provider value={panelControl}>
        <div className="mx-auto min-w-0 w-full max-w-5xl px-4 py-6 sm:px-6 sm:py-8">
          <header
            className={cn(
              "sticky top-0 z-20 -mx-4 mb-2 border-b border-border/60 bg-background/95 px-4 pt-4 backdrop-blur sm:-mx-6 sm:px-6",
              macTitleBar && "pt-9",
            )}
          >
            <div className="flex flex-col gap-3 pb-3 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0">
                <h1 className="text-2xl font-semibold tracking-tight">设置</h1>
                <p className="mt-1 text-xs leading-5 text-muted-foreground sm:mt-2 sm:text-sm">
                  自动化、账号同步、桌面行为与本机维护的配置都在这里。
                </p>
              </div>
              <SettingsSearch
                value={query}
                onChange={setQuery}
                matched={hits.length}
                total={allSections.length}
                inputRef={searchRef}
              />
            </div>
            <SettingsCategoryTabs
              categories={categories}
              activeId={searching ? null : activeCategory}
              onSelect={selectCategory}
            />
          </header>

          {webuiLimited ? (
            <p className="mb-4 rounded-lg border border-border/60 bg-muted/30 px-3 py-2 text-xs leading-5 text-muted-foreground">
              会话悬浮窗、开机自启和自动更新由桌面端提供。服务进程常驻时，后台保活、自动签到、派猫猫旅行和自动轮换可无人值守运行。
            </p>
          ) : null}

          {searching ? (
            <SettingsSearchResults hits={hits} onSelect={selectHit} onClear={() => setQuery("")} />
          ) : null}

          <div hidden={searching} className="min-w-0">
            {categories.map((entry) => (
              <div
                key={entry.category.id}
                id={settingsCategoryPanelId(entry.category.id)}
                role="tabpanel"
                aria-labelledby={settingsTabId(entry.category.id)}
                hidden={entry.category.id !== activeCategory}
                className="min-w-0 space-y-8 pt-6"
              >
                {groupPanelsBySection(entry.panels).map((group) => (
                  <div
                    key={`${group.sectionId}-${reloadKey}`}
                    data-settings-section={group.sectionId}
                    /*
                     * 同一节摊成多块时（「通用」），节锚点挂在整块的容器上：
                     * 单块时节 id 已在卡片标题 `<h2>` 上，再挂一次就是重复 id。
                     */
                    id={group.panels.length > 1 ? group.sectionId : undefined}
                    className={cn(
                      "min-w-0 space-y-8",
                      group.panels.length > 1 && "scroll-mt-24",
                    )}
                  >
                    {group.panels.map((panel) => renderPanel(panel))}
                  </div>
                ))}
              </div>
            ))}
          </div>
        </div>
      </SettingsPanelsContext.Provider>
    </CheckinConfigScope>
  );
}

/**
 * 设置页的**落点与高亮**（DOM 时序，纯副作用，无 React 依赖）。
 *
 * 三条入口都走这里：
 * 1. 深链（挂载时的 `#hash` 与浏览器前进 / 后退的 `hashchange`）；
 * 2. 搜索结果（切类 + 展开 + 落到命中的**那一行**）；
 * 3. 卡片内部的「去开启」这类页内跳转（`keepalive-card` → 开机自启行）。
 *
 * # 落点优先级（003 收尾修订）
 *
 * 落点目标是**整行**（`SettingsRow` 的 `div.mx-4`，带 `data-settings-row` 行标记），
 * 不是面板标题 `<h2>`、也不是合并卡的零高段锚点 `<span>`：
 * 1. `controlId`（`ka-keep-idle` / `startup-silent` / `companion-enabled` /
 *    `client-paths-<slot>`）→ 该控件所在的整行（`client-paths-<slot>` 自身就是整行）；
 * 2. `row`（搜索命中行 / 节锚点算出的首行）→ 面板内容里 `data-settings-row` 等于它的那一行；
 * 3. 面板 / 节锚点本身 → 该面板第一行（没有行才亮标题）；
 * 4. 合并卡的段锚点（零高占位 span）→ 它后面的第一行；
 * 5. 连锚点都不在 DOM 里 → 继续轮询，超时后安静放弃。
 *
 * 配置是异步读的、行可能晚几百毫秒才出现（`#settings-auto-checkin` 这类整卡等配置）：
 * 拿到退路目标（标题 / 首行）时不立刻收工，继续轮询到 4 秒上限，等目标行渲染出来再覆盖。
 *
 * # 高亮
 *
 * 只有一个落点被点亮：每次加高亮前先摘掉页面上所有 `[data-settings-deeplink-highlight="true"]`，
 * 请求被取消（新落点 / 卸载）时也把自己那份摘掉——否则连续落点时上一次的 2 秒移除
 * 定时器会被 cleanup 取消，高亮就永久留在旧行上（003 复核 A1）。
 */

/** 行级落点标记：`SettingsRow` / `AccordionSettingsRow` / 自成一行的自定义行都会挂它。 */
export const SETTINGS_ROW_ATTR = "data-settings-row";

/** 一次落点请求；`nonce` 让「同一个锚点连点两次」也能触发一次新的滚动与高亮。 */
export interface SettingsFocusRequest {
  /** 锚点 id（要定位的元素；找不到时按 `panelId` / `row` 退路）。 */
  anchor: string;
  /** 行级落点控件 id（`ka-keep-idle` / `startup-silent` / `client-paths-<slot>` …）。 */
  controlId?: string;
  /** 面板 id：按行标记定位时的查找范围（`<panelId>-content`）。 */
  panelId?: string;
  /** 行标题：搜索命中的那一行，或节锚点算出的首行。 */
  row?: string;
  nonce: number;
}

/** 卡片 → 页面：请求「展开并落到这个锚点」。 */
export const SETTINGS_FOCUS_EVENT = "workbuddy-shift:settings-focus";

export interface SettingsFocusEventDetail {
  anchor: string;
  controlId?: string;
}

/** 行级高亮的时长（与账号页 `?focus=` 的高亮同款 2 秒）。 */
export const DEEP_LINK_HIGHLIGHT_MS = 2_000;
/** 高亮用的类名：淡底 + 主色描边，2 秒后自动摘掉。 */
export const DEEP_LINK_HIGHLIGHT_CLASS = "bg-primary-soft ring-1 ring-primary/30";
/** 高亮标记属性（QA 按它取落点证据）。 */
export const DEEP_LINK_HIGHLIGHT_ATTR = "data-settings-deeplink-highlight";
/** 目标行可能还没渲染（配置是异步读的）：这段时间内反复找，超时则安静放弃。 */
export const DEEP_LINK_FIND_TIMEOUT_MS = 4_000;
/** 轮询间隔：配置加载通常在 200ms 内完成，80ms 足够细。 */
export const DEEP_LINK_FIND_POLL_MS = 80;
/**
 * 拿到**退路目标**（面板标题 / 首行）后再等目标行多久（ms）。
 *
 * 只覆盖「整卡等配置」的异步渲染（通常 < 200ms）：超过这个窗口还等不到目标行就用退路落位，
 * 不让「搜索命中手风琴折叠里的行」这类永远等不到的情形卡住 4 秒。
 */
export const DEEP_LINK_PROVISIONAL_WAIT_MS = 800;

/** 请求页面把某个锚点展开并落到位（卡片内部跳转用；没有 window 时安静跳过）。 */
export function requestSettingsFocus(anchor: string, controlId?: string): void {
  if (typeof window === "undefined" || typeof CustomEvent === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<SettingsFocusEventDetail>(SETTINGS_FOCUS_EVENT, {
      detail: { anchor, controlId },
    }),
  );
}

/** 摘掉一个元素上的高亮（类 + 标记属性）。 */
function removeHighlight(element: HTMLElement): void {
  element.classList.remove(...DEEP_LINK_HIGHLIGHT_CLASS.split(" "));
  element.removeAttribute(DEEP_LINK_HIGHLIGHT_ATTR);
}

/** 摘掉页面上所有高亮（一次只允许一个落点被点亮）。 */
function clearHighlights(): void {
  const marked = document.querySelectorAll<HTMLElement>(`[${DEEP_LINK_HIGHLIGHT_ATTR}="true"]`);
  marked.forEach((element) => removeHighlight(element));
}

/** 这一行是否「整行」：带行标记，或沿用历史上 `mx-4` 的 `SettingsRow`。 */
function isRow(element: Element): boolean {
  return element.hasAttribute(SETTINGS_ROW_ATTR) || element.classList.contains("mx-4");
}

/**
 * 元素所在的整行：自己就是行 → 自己；在行内（开关 / 输入框 / 标签）→ 最近的整行祖先。
 * 都不匹配返回 `null`（面板标题这类不在行里的元素）。
 */
function rowOf(element: Element): HTMLElement | null {
  let node: Element | null = element;
  while (node) {
    if (isRow(node)) return node as HTMLElement;
    node = node.parentElement;
  }
  return null;
}

/** 面板内容容器（折叠外壳里的 `<div id="<panelId>-content">`）。 */
function panelContent(panelId: string | undefined): HTMLElement | null {
  if (!panelId) return null;
  return document.getElementById(`${panelId}-content`);
}

/** 面板内容里按行标记找那一行；找不到返回 `null`（行还在等配置 / 在手风琴折叠里）。 */
function findRowInPanel(panelId: string | undefined, row: string): HTMLElement | null {
  const scope: ParentNode = panelContent(panelId) ?? document;
  const candidates = scope.querySelectorAll<HTMLElement>(`[${SETTINGS_ROW_ATTR}]`);
  for (const candidate of candidates) {
    if (candidate.getAttribute(SETTINGS_ROW_ATTR) === row) return candidate;
  }
  return null;
}

/** 面板的第一行（没有行返回 `null`）。 */
function firstRowInPanel(panelId: string | undefined): HTMLElement | null {
  const scope = panelContent(panelId);
  if (!scope) return null;
  const rows = scope.querySelectorAll<HTMLElement>(`[${SETTINGS_ROW_ATTR}]`);
  if (rows.length > 0) return rows[0];
  return scope.querySelector<HTMLElement>("div.mx-4");
}

/** 零高占位锚点（合并卡的段锚点是空 `<span>`）：后面紧跟的就是那一段的内容。 */
function isPlaceholderAnchor(element: HTMLElement): boolean {
  return element.childElementCount === 0 && (element.textContent ?? "").trim() === "";
}

/** 占位锚点后面的第一行（走几个兄弟节点，够跨过描述文案与容器）。 */
function rowAfterAnchor(anchor: HTMLElement): HTMLElement | null {
  let sibling = anchor.nextElementSibling;
  for (let hop = 0; sibling && hop < 4; hop += 1) {
    const element = sibling as HTMLElement;
    if (isRow(element)) return element;
    const inner = element.querySelector<HTMLElement>(`[${SETTINGS_ROW_ATTR}], div.mx-4`);
    if (inner) return inner;
    sibling = sibling.nextElementSibling;
  }
  return null;
}

interface TargetProbe {
  target: HTMLElement;
  /** `false` = 这只是退路（真正的目标行还没渲染，值得再等一会儿）。 */
  final: boolean;
}

/**
 * 探一次落点（优先级见文件头）。
 *
 * 返回 `null` 表示「连锚点都还没进 DOM」（继续轮询）；
 * `final: false` 表示拿到的是退路目标（面板标题 / 首行），请求的那一行还没渲染出来——
 * 在 `DEEP_LINK_PROVISIONAL_WAIT_MS` 窗口内继续等它，超时才用退路落位。
 */
function probeTarget(request: SettingsFocusRequest): TargetProbe | null {
  // ① 行级控件 → 它所在的整行
  if (request.controlId) {
    const control = document.getElementById(request.controlId);
    if (!control) return null;
    return { target: rowOf(control) ?? control, final: true };
  }

  // ② 指定的行（搜索命中 / 节锚点算出的首行）
  if (request.row) {
    const row = findRowInPanel(request.panelId, request.row);
    if (row) return { target: row, final: true };
  }

  const anchor = document.getElementById(request.anchor);
  if (!anchor) return null;

  // ③ 锚点就在某一行里（行内控件 / 行容器本身）
  const enclosing = rowOf(anchor);
  if (enclosing) return { target: enclosing, final: true };

  // ④ 面板 / 节锚点（标题 h2）→ 面板第一行。
  //    请求过「某一行」却没找到（整卡等配置）时先退到标题/首行，并在窗口内继续等。
  if (request.panelId && request.anchor === request.panelId) {
    const first = firstRowInPanel(request.panelId);
    const final = request.row === undefined;
    return { target: first ?? anchor, final: final && first !== null };
  }

  // ⑤ 段锚点（零高占位 span）→ 段里第一行。
  //    请求过「某一行」却没找到（配置还没回来）时同样在窗口内再等一会儿。
  if (isPlaceholderAnchor(anchor)) {
    return { target: rowAfterAnchor(anchor) ?? anchor, final: request.row === undefined };
  }

  return { target: anchor, final: true };
}

/**
 * 滚动并高亮一次落点；返回取消函数（新落点 / 卸载时调用）。
 *
 * 时序：`requestAnimationFrame` 后再找元素（让「切类 / 展开」的状态更新先落到 DOM），
 * 没找到或只有退路就每 80ms 再试，最多 4 秒（配置异步加载）；拿到最终目标后
 * `scrollIntoView` 居中并挂 2 秒高亮；取消时立刻摘掉自己加的那一份高亮。
 */
export function flashSettingsAnchor(request: SettingsFocusRequest): () => void {
  if (typeof window === "undefined") return () => {};

  let cancelled = false;
  let findTimer = 0;
  let highlightTimer = 0;
  /** 本次请求点亮过的元素（取消时只摘自己那一份）。 */
  let highlighted: HTMLElement | null = null;
  /** 连锚点都还没进 DOM 时的等待上限。 */
  const deadline = Date.now() + DEEP_LINK_FIND_TIMEOUT_MS;
  /** 退路目标已拿到后再等目标行的窗口（见 `DEEP_LINK_PROVISIONAL_WAIT_MS`）。 */
  const provisionalDeadline = Date.now() + DEEP_LINK_PROVISIONAL_WAIT_MS;

  const place = () => {
    if (cancelled) return;
    const probe = probeTarget(request);
    const now = Date.now();
    const waitForTarget =
      probe === null ? now < deadline : !probe.final && now < provisionalDeadline;
    if (waitForTarget) {
      findTimer = window.setTimeout(place, DEEP_LINK_FIND_POLL_MS);
      return;
    }
    // 锚点（连退路都没有）等超了：安静放弃，不滚动也不点亮任何东西。
    if (probe === null) return;
    const target = probe.target;
    target.scrollIntoView({ block: "center" });
    // 先摘掉页面上所有旧高亮再点亮这一处：连续落点时旧目标不该留着（A1）。
    clearHighlights();
    target.classList.add(...DEEP_LINK_HIGHLIGHT_CLASS.split(" "));
    target.setAttribute(DEEP_LINK_HIGHLIGHT_ATTR, "true");
    highlighted = target;
    highlightTimer = window.setTimeout(() => {
      removeHighlight(target);
      if (highlighted === target) highlighted = null;
    }, DEEP_LINK_HIGHLIGHT_MS);
  };

  const frame = window.requestAnimationFrame(place);

  return () => {
    cancelled = true;
    window.cancelAnimationFrame(frame);
    window.clearTimeout(findTimer);
    window.clearTimeout(highlightTimer);
    if (highlighted) {
      removeHighlight(highlighted);
      highlighted = null;
    }
  };
}

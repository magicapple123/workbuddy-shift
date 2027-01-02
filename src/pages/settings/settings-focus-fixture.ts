/**
 * `settings-focus` 的测试夹具：**最小假 DOM**（不依赖 vitest / jsdom）。
 *
 * 本仓库 `src/` 的测试跑在 node 环境（没有 jsdom / happy-dom），而 `settings-focus`
 * 是 DOM 时序代码；这里只实现它真正用到的那几个 API：
 * `getElementById` / `querySelectorAll` / `querySelector` / `closest` / `classList` /
 * `get|set|removeAttribute` / `nextElementSibling` / `scrollIntoView`。
 * 只有 `settings-focus.test.ts` 用它（文件名不是 `*.test.ts`，vitest 不会把它当用例收集）。
 */

import { DEEP_LINK_HIGHLIGHT_ATTR, DEEP_LINK_HIGHLIGHT_CLASS, SETTINGS_ROW_ATTR } from "./settings-focus";
// ---------------------------------------------------------------------------
// 最小假 DOM
// ---------------------------------------------------------------------------

export interface Spec {
  tag?: string;
  attrs?: Record<string, string>;
  classes?: string[];
  text?: string;
  children?: Spec[];
}

export class FakeElement {
  readonly tagName: string;
  parentElement: FakeElement | null = null;
  children: FakeElement[] = [];
  /** `scrollIntoView` 被调用的记录（只在被选为落点时才有一条）。 */
  readonly scrolls: string[] = [];
  private readonly ownText: string;
  private readonly attrs = new Map<string, string>();
  private readonly classes: Set<string>;

  readonly classList = {
    add: (...names: string[]) => {
      for (const name of names) this.classes.add(name);
    },
    remove: (...names: string[]) => {
      for (const name of names) this.classes.delete(name);
    },
    contains: (name: string) => this.classes.has(name),
  };

  constructor(spec: Spec, all: FakeElement[]) {
    this.tagName = (spec.tag ?? "div").toUpperCase();
    this.ownText = spec.text ?? "";
    this.classes = new Set(spec.classes ?? []);
    for (const [name, value] of Object.entries(spec.attrs ?? {})) this.attrs.set(name, value);
    all.push(this);
    for (const child of spec.children ?? []) {
      const element = new FakeElement(child, all);
      element.parentElement = this;
      this.children.push(element);
    }
  }

  get textContent(): string {
    return this.ownText + this.children.map((child) => child.textContent).join("");
  }

  get childElementCount(): number {
    return this.children.length;
  }

  get nextElementSibling(): FakeElement | null {
    const parent = this.parentElement;
    if (!parent) return null;
    const index = parent.children.indexOf(this);
    return parent.children[index + 1] ?? null;
  }

  get id(): string {
    return this.attrs.get("id") ?? "";
  }

  getAttribute(name: string): string | null {
    return this.attrs.get(name) ?? null;
  }

  setAttribute(name: string, value: string): void {
    this.attrs.set(name, value);
  }

  removeAttribute(name: string): void {
    this.attrs.delete(name);
  }

  hasAttribute(name: string): boolean {
    return this.attrs.has(name);
  }

  scrollIntoView(options?: { block?: string }): void {
    this.scrolls.push(options?.block ?? "start");
  }

  /** 挂上高亮（与生产代码同款类名 + 属性），供用例模拟「页面上已存在的旧高亮」。 */
  markHighlighted(): void {
    this.classList.add(...DEEP_LINK_HIGHLIGHT_CLASS.split(" "));
    this.setAttribute(DEEP_LINK_HIGHLIGHT_ATTR, "true");
  }

  get highlighted(): boolean {
    return this.getAttribute(DEEP_LINK_HIGHLIGHT_ATTR) === "true";
  }

  querySelectorAll(selector: string): FakeElement[] {
    const found: FakeElement[] = [];
    const visit = (element: FakeElement) => {
      for (const child of element.children) {
        if (matches(child, selector)) found.push(child);
        visit(child);
      }
    };
    visit(this);
    return found;
  }

  querySelector(selector: string): FakeElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  closest(selector: string): FakeElement | null {
    // 递归向父链找（不别名 `this`：`@typescript-eslint/no-this-alias`）。
    if (matches(this, selector)) return this;
    return this.parentElement?.closest(selector) ?? null;
  }
}

/** 只支持本项目用到的那几类简单选择器：`tag` / `.cls` / `tag.cls` / `[attr]` / `[attr="v"]` 及其逗号组合。 */
function parseSelectorPart(part: string): {
  tag?: string;
  classes: string[];
  attrs: Array<[string, string | null]>;
} {
  let rest = part.trim();
  const attrs: Array<[string, string | null]> = [];
  rest = rest.replace(/\[([A-Za-z0-9_-]+)(?:="([^"]*)")?\]/g, (_all, name: string, value?: string) => {
    attrs.push([name, value ?? null]);
    return "";
  });
  const classes: string[] = [];
  rest = rest.replace(/\.([A-Za-z0-9_-]+)/g, (_all, name: string) => {
    classes.push(name);
    return "";
  });
  const tag = rest.trim() ? rest.trim().toUpperCase() : undefined;
  return { tag, classes, attrs };
}

function matches(element: FakeElement, selector: string): boolean {
  return selector.split(",").some((part) => {
    const { tag, classes, attrs } = parseSelectorPart(part);
    if (tag && element.tagName !== tag) return false;
    if (!classes.every((name) => element.classList.contains(name))) return false;
    return attrs.every(([name, value]) => {
      const actual = element.getAttribute(name);
      return value === null ? actual !== null : actual === value;
    });
  });
}

export interface FakeDocument {
  document: {
    getElementById: (id: string) => FakeElement | null;
    querySelectorAll: (selector: string) => FakeElement[];
    querySelector: (selector: string) => FakeElement | null;
  };
  byId: (id: string) => FakeElement;
  all: FakeElement[];
}

/** 建一份假文档：`spec` 是根节点（其子孙才是「文档里的元素」）。 */
export function makeDocument(spec: Spec): FakeDocument {
  const all: FakeElement[] = [];
  const root = new FakeElement(spec, all);
  const elements = all.filter((element) => element !== root);
  const find = (id: string): FakeElement | null =>
    elements.find((element) => element.id === id) ?? null;
  return {
    all: elements,
    byId: (id: string) => {
      const element = find(id);
      if (!element) throw new Error(`假文档里没有 #${id}`);
      return element;
    },
    document: {
      getElementById: find,
      querySelectorAll: (selector: string) => elements.filter((element) => matches(element, selector)),
      querySelector: (selector: string) =>
        elements.find((element) => matches(element, selector)) ?? null,
    },
  };
}

/** 把假文档与假 `window` 装到全局；`requestAnimationFrame` 用 16ms 定时器模拟。 */
export function installDocument(spec: Spec): FakeDocument {
  const fake = makeDocument(spec);
  const globals = globalThis as { document?: unknown; window?: unknown };
  globals.document = fake.document;
  globals.window = {
    requestAnimationFrame: (callback: (time: number) => void) => setTimeout(() => callback(0), 16),
    cancelAnimationFrame: (handle: number) => clearTimeout(handle),
    setTimeout: (callback: () => void, ms?: number) => setTimeout(callback, ms),
    clearTimeout: (handle: number) => clearTimeout(handle),
  };
  return fake;
}

/** 卸载假文档 / 假 `window`（用例 `afterEach` 调）。 */
export function uninstallDocument(): void {
  const globals = globalThis as { document?: unknown; window?: unknown };
  delete globals.document;
  delete globals.window;
}

/** 用例里也要用的常量（从实现透出，避免测试与实现各写一份）。 */
export { DEEP_LINK_HIGHLIGHT_ATTR, DEEP_LINK_HIGHLIGHT_CLASS, SETTINGS_ROW_ATTR };


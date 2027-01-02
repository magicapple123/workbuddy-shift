import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  DEEP_LINK_HIGHLIGHT_MS,
  DEEP_LINK_PROVISIONAL_WAIT_MS,
  flashSettingsAnchor,
  type SettingsFocusRequest,
} from "./settings-focus";
import {
  FakeElement,
  installDocument,
  SETTINGS_ROW_ATTR,
  uninstallDocument,
  type Spec,
} from "./settings-focus-fixture";

/**
 * 落点与高亮（`settings-focus`）的行为测试。
 *
 * 搭在 `settings-focus-fixture.ts` 的最小假 DOM 上（`src/` 的测试跑在 node 环境，没有
 * jsdom / happy-dom），配合 `vi.useFakeTimers()`，钉住两类只有真实 DOM 才能暴露的问题：
 *
 * 1. **高亮残留（003 复核 A1）**：连续两次落点 / 新请求取消旧请求后，旧目标必须不再带高亮；
 * 2. **落点必须落在整行（003 复核 A2）**：节锚点 → 面板首行、命中行 → 该行、
 *    行级控件 → 它所在的整行、`client-paths-*` → 自身整行、段锚点（零高 span）→ 段内首行；
 *    目标行还没渲染时先等一小会儿（`DEEP_LINK_PROVISIONAL_WAIT_MS`），超时才用退路。
 */
// ---------------------------------------------------------------------------
// 用例
// ---------------------------------------------------------------------------

/** 一份「通用 / 外观」面板：两个面板标题 + 两行 + 一个行内控件 + 一个零高段锚点。 */
const PANEL_SPEC: Spec = {
  tag: "main",
  children: [
    {
      tag: "div",
      attrs: { id: "settings-appearance" },
      children: [
        { tag: "h2", attrs: { id: "settings-appearance" }, text: "外观" },
        {
          tag: "div",
          attrs: { id: "settings-appearance-content" },
          children: [
            { tag: "div", classes: ["mx-4"], attrs: { [SETTINGS_ROW_ATTR]: "主题" }, text: "主题" },
            {
              tag: "div",
              classes: ["mx-4"],
              attrs: { [SETTINGS_ROW_ATTR]: "积分条状态色" },
              text: "积分条状态色",
            },
          ],
        },
      ],
    },
    {
      tag: "div",
      attrs: { id: "settings-keepalive" },
      children: [
        { tag: "h2", attrs: { id: "settings-keepalive" }, text: "保活与续期" },
        {
          tag: "div",
          attrs: { id: "settings-keepalive-content" },
          children: [
            {
              tag: "div",
              classes: ["mx-4"],
              attrs: { [SETTINGS_ROW_ATTR]: "续期间隔" },
              children: [{ tag: "input", attrs: { id: "ka-keep-idle" } }],
            },
            {
              tag: "div",
              classes: ["mx-4"],
              attrs: { [SETTINGS_ROW_ATTR]: "保活阈值" },
              children: [{ tag: "input", attrs: { id: "ka-keep" } }],
            },
          ],
        },
      ],
    },
    {
      tag: "div",
      attrs: { id: "settings-logs" },
      children: [
        { tag: "h2", attrs: { id: "settings-logs" }, text: "日志与历史" },
        {
          tag: "div",
          attrs: { id: "settings-logs-content" },
          children: [
            {
              tag: "div",
              classes: ["mx-4"],
              attrs: { [SETTINGS_ROW_ATTR]: "应用内提示存档" },
              text: "应用内提示存档",
            },
            { tag: "span", attrs: { id: "settings-error-log" } },
            {
              tag: "div",
              children: [
                { tag: "div", classes: ["mx-4"], text: "错误日志" },
                { tag: "button", text: "打开日志位置" },
              ],
            },
          ],
        },
      ],
    },
    {
      tag: "div",
      attrs: { id: "settings-client-paths" },
      children: [
        { tag: "h2", attrs: { id: "settings-client-paths" }, text: "客户端路径" },
        {
          tag: "div",
          attrs: { id: "settings-client-paths-content" },
          children: [
            {
              tag: "div",
              attrs: { id: "client-paths-workbuddyCn", [SETTINGS_ROW_ATTR]: "WorkBuddy 国内版" },
              classes: ["scroll-mt-24"],
            },
            {
              tag: "div",
              attrs: { id: "client-paths-workbuddyAi", [SETTINGS_ROW_ATTR]: "WorkBuddy 国际版" },
              classes: ["scroll-mt-24"],
            },
          ],
        },
      ],
    },
  ],
};

let nonce = 0;
function request(partial: Omit<SettingsFocusRequest, "nonce">): SettingsFocusRequest {
  nonce += 1;
  return { ...partial, nonce };
}

beforeEach(() => {
  vi.useFakeTimers();
  nonce = 0;
});

afterEach(() => {
  vi.useRealTimers();
  uninstallDocument();
});

describe("落点：目标是整行（A2）", () => {
  it("节锚点（面板标题）→ 该面板第一行，而不是 <h2>", () => {
    const fake = installDocument(PANEL_SPEC);
    flashSettingsAnchor(request({ anchor: "settings-appearance", panelId: "settings-appearance" }));
    vi.advanceTimersByTime(16);
    const firstRow = fake.byId("settings-appearance-content").children[0];
    expect(firstRow.scrolls).toEqual(["center"]);
    expect(firstRow.highlighted).toBe(true);
    expect(fake.byId("settings-appearance").scrolls).toEqual([]); // 标题不该被滚/点亮
  });

  it("指定行（搜索结果）→ 命中的那一行，不是首行", () => {
    const fake = installDocument(PANEL_SPEC);
    flashSettingsAnchor(
      request({
        anchor: "settings-appearance",
        panelId: "settings-appearance",
        row: "积分条状态色",
      }),
    );
    vi.advanceTimersByTime(16);
    const [firstRow, secondRow] = fake.byId("settings-appearance-content").children;
    expect(secondRow.scrolls).toEqual(["center"]);
    expect(secondRow.highlighted).toBe(true);
    expect(firstRow.scrolls).toEqual([]);
    expect(firstRow.highlighted).toBe(false);
  });

  it("行级控件（ka-keep-idle）→ 它所在的整行，控件本身不被滚", () => {
    const fake = installDocument(PANEL_SPEC);
    flashSettingsAnchor(
      request({ anchor: "settings-keepalive", controlId: "ka-keep-idle", panelId: "settings-keepalive" }),
    );
    vi.advanceTimersByTime(16);
    const row = fake.byId("settings-keepalive-content").children[0];
    expect(row.scrolls).toEqual(["center"]);
    expect(row.highlighted).toBe(true);
    expect(fake.byId("ka-keep-idle").scrolls).toEqual([]);
    // 同一面板里的另一行不受影响
    expect(fake.byId("settings-keepalive-content").children[1].highlighted).toBe(false);
  });

  it("client-paths-<slot>（行容器自己就是整行）→ 落到该行自身", () => {
    const fake = installDocument(PANEL_SPEC);
    flashSettingsAnchor(
      request({
        anchor: "client-paths-workbuddyAi",
        controlId: "client-paths-workbuddyAi",
        panelId: "settings-client-paths",
      }),
    );
    vi.advanceTimersByTime(16);
    const row = fake.byId("client-paths-workbuddyAi");
    expect(row.scrolls).toEqual(["center"]);
    expect(row.highlighted).toBe(true);
    expect(fake.byId("client-paths-workbuddyCn").highlighted).toBe(false);
  });

  it("段锚点（零高占位 span）→ 段里第一行，而不是那个 span", () => {
    const fake = installDocument(PANEL_SPEC);
    flashSettingsAnchor(request({ anchor: "settings-error-log", panelId: "settings-logs" }));
    vi.advanceTimersByTime(16);
    const container = fake.byId("settings-logs-content");
    const errorLogRow = container.children[2].children[0];
    expect(errorLogRow.scrolls).toEqual(["center"]);
    expect(errorLogRow.highlighted).toBe(true);
    expect(fake.byId("settings-error-log").scrolls).toEqual([]);
    expect(fake.byId("settings-error-log").highlighted).toBe(false);
  });

  it("目标行还没渲染（整卡等配置）→ 先不落位，行出现后落到那一行", () => {
    const spec: Spec = {
      tag: "main",
      children: [
        { tag: "h2", attrs: { id: "settings-auto-checkin" }, text: "自动签到" },
        { tag: "div", attrs: { id: "settings-auto-checkin-content" } },
      ],
    };
    const fake = installDocument(spec);
    flashSettingsAnchor(
      request({
        anchor: "settings-auto-checkin",
        panelId: "settings-auto-checkin",
        row: "启用自动签到",
      }),
    );
    vi.advanceTimersByTime(200);
    // 只有标题，退路还没落位（在窗口内等行）
    expect(fake.byId("settings-auto-checkin").scrolls).toEqual([]);

    // 配置读回来了：行渲染出来
    const content = fake.byId("settings-auto-checkin-content");
    const row = new FakeElement(
      { tag: "div", classes: ["mx-4"], attrs: { [SETTINGS_ROW_ATTR]: "启用自动签到" } },
      fake.all,
    );
    row.parentElement = content;
    content.children.push(row);
    vi.advanceTimersByTime(80);
    expect(row.scrolls).toEqual(["center"]);
    expect(row.highlighted).toBe(true);
  });

  it("目标行一直不出现（例如在手风琴折叠里）→ 等过一个窗口后退到首行", () => {
    const fake = installDocument(PANEL_SPEC);
    flashSettingsAnchor(
      request({
        anchor: "settings-appearance",
        panelId: "settings-appearance",
        row: "不存在的行",
      }),
    );
    vi.advanceTimersByTime(DEEP_LINK_PROVISIONAL_WAIT_MS - 80);
    expect(fake.byId("settings-appearance-content").children[0].scrolls).toEqual([]);
    vi.advanceTimersByTime(DEEP_LINK_PROVISIONAL_WAIT_MS);
    expect(fake.byId("settings-appearance-content").children[0].scrolls).toEqual(["center"]);
  });

  it("锚点完全不在 DOM 里 → 轮询到上限后安静放弃（不滚、不点亮）", () => {
    const fake = installDocument(PANEL_SPEC);
    flashSettingsAnchor(request({ anchor: "settings-does-not-exist", panelId: "settings-missing" }));
    vi.advanceTimersByTime(10_000);
    expect(fake.all.every((element) => element.scrolls.length === 0)).toBe(true);
    expect(fake.all.every((element) => !element.highlighted)).toBe(true);
  });
});

describe("高亮：2 秒自动摘掉，且一次只亮一个（A1）", () => {
  it("落位后高亮，2 秒后自动摘掉", () => {
    const fake = installDocument(PANEL_SPEC);
    flashSettingsAnchor(request({ anchor: "settings-appearance", panelId: "settings-appearance" }));
    vi.advanceTimersByTime(16);
    const row = fake.byId("settings-appearance-content").children[0];
    expect(row.highlighted).toBe(true);
    // 高亮定时器是在落位（rAF 后）才挂上的，所以从落位时刻算满 2 秒。
    vi.advanceTimersByTime(DEEP_LINK_HIGHLIGHT_MS - 1);
    expect(row.highlighted).toBe(true);
    vi.advanceTimersByTime(1);
    expect(row.highlighted).toBe(false);
    expect(row.classList.contains("bg-primary-soft")).toBe(false);
  });

  it("连续两次落点：旧请求被取消后，旧目标不残留高亮", () => {
    const fake = installDocument(PANEL_SPEC);
    const cancelFirst = flashSettingsAnchor(
      request({ anchor: "settings-keepalive", controlId: "ka-keep-idle", panelId: "settings-keepalive" }),
    );
    vi.advanceTimersByTime(16);
    const firstRow = fake.byId("settings-keepalive-content").children[0];
    expect(firstRow.highlighted).toBe(true);

    // 新落点：effect 会先跑上一次的 cleanup，再起新的
    cancelFirst();
    flashSettingsAnchor(
      request({ anchor: "settings-appearance", panelId: "settings-appearance", row: "主题" }),
    );
    vi.advanceTimersByTime(16);
    const secondRow = fake.byId("settings-appearance-content").children[0];
    expect(secondRow.highlighted).toBe(true);
    // 旧目标必须已经摘掉（改前会永久留着：cleanup 只清了定时器）
    expect(firstRow.highlighted).toBe(false);
    expect(firstRow.classList.contains("bg-primary-soft")).toBe(false);
    expect(fake.all.filter((element) => element.highlighted)).toHaveLength(1);
  });

  it("页面上残留的旧高亮（未走 cleanup 的场景）在新落点后也会被清掉", () => {
    const fake = installDocument(PANEL_SPEC);
    // 模拟「之前某次落点留下的高亮」：没有任何定时器在管它
    fake.byId("settings-keepalive-content").children[1].markHighlighted();
    fake.byId("settings-logs-content").children[0].markHighlighted();

    flashSettingsAnchor(
      request({ anchor: "settings-appearance", panelId: "settings-appearance", row: "主题" }),
    );
    vi.advanceTimersByTime(16);
    expect(fake.all.filter((element) => element.highlighted)).toHaveLength(1);
    expect(fake.byId("settings-appearance-content").children[0].highlighted).toBe(true);
  });

  it("取消（切走 / 卸载）时立刻摘掉高亮，不等 2 秒", () => {
    const fake = installDocument(PANEL_SPEC);
    const cancel = flashSettingsAnchor(
      request({ anchor: "settings-appearance", panelId: "settings-appearance" }),
    );
    vi.advanceTimersByTime(16);
    const row = fake.byId("settings-appearance-content").children[0];
    expect(row.highlighted).toBe(true);

    cancel();
    expect(row.highlighted).toBe(false);
    expect(row.classList.contains("bg-primary-soft")).toBe(false);
    // 取消后再走时间也不会重新点亮
    vi.advanceTimersByTime(3_000);
    expect(row.highlighted).toBe(false);
  });

  it("rAF 之前就取消 → 一次都不滚、不点亮", () => {
    const fake = installDocument(PANEL_SPEC);
    const cancel = flashSettingsAnchor(
      request({ anchor: "settings-appearance", panelId: "settings-appearance" }),
    );
    cancel();
    vi.advanceTimersByTime(2_000);
    expect(fake.all.every((element) => element.scrolls.length === 0)).toBe(true);
    expect(fake.all.every((element) => !element.highlighted)).toBe(true);
  });
});

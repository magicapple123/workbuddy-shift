import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { SESSION_USAGE_ATTRIBUTION } from "@/lib/session-usage-copy";

import type { TargetCopyResult } from "./add-linked-targets";
import { LinkedAuxBlocked, LinkedTargetResults } from "./add-linked-target-results";

/**
 * 第三步的「执行结果」区（006）：逐目标回执与账本（用量记录）写入失败的兜底。
 *
 * 两块都是既有业务语义，不能因为改版丢掉：
 * - 逐目标回执把成功 / 已存在 / 失败分开记账，**只有失败行**给「重试」（单个目标失败重试）；
 * - 账本写不进去时必须显式让用户选「仍然复制（不带用量与中断记录）」，并写明不可逆。
 */

const RESULTS: TargetCopyResult[] = [
  { targetAccountId: "a", status: "success", copied: 3, alreadyLinked: 0, migrated: 0, recovered: 0, errors: [] },
  { targetAccountId: "b", status: "skipped", copied: 0, alreadyLinked: 2, migrated: 0, recovered: 0, errors: [] },
  {
    targetAccountId: "c",
    status: "failed",
    copied: 0,
    alreadyLinked: 0,
    migrated: 0,
    recovered: 0,
    errors: [{ id: "s9", error: "正文读不出来" }],
  },
];

function renderResults(overrides: Partial<Parameters<typeof LinkedTargetResults>[0]> = {}): string {
  return renderToStaticMarkup(
    <LinkedTargetResults
      results={RESULTS}
      targetNameOf={(id) => `账号-${id}`}
      sessionTitleOf={(id) => (id === "s9" ? "坏掉的会话" : id)}
      busy={false}
      onRetry={() => {}}
      {...overrides}
    />,
  );
}

describe("逐目标回执", () => {
  it("每个目标一行：状态标签 + 账号名 + 结果摘要", () => {
    const html = renderResults();
    expect(html).toContain('data-slot="linked-target-results"');
    expect(html.split('data-slot="linked-target-result"')).toHaveLength(4);
    expect(html).toContain("成功");
    expect(html).toContain("已存在");
    expect(html).toContain("失败");
    expect(html).toContain("账号-a");
    expect(html).toContain("已复制 3 个会话");
    expect(html).toContain("目标已有 2 个会话的副本，未重复复制");
  });

  it("失败行指名是哪个会话失败、原因是什么", () => {
    const html = renderResults();
    expect(html).toContain("坏掉的会话：正文读不出来");
  });

  it("只有失败行给「重试」按钮（单目标失败重试，成功行不给）", () => {
    const html = renderResults();
    const rows = html.split('data-slot="linked-target-result"').slice(1);
    expect(rows).toHaveLength(3);
    expect(rows[0]).not.toContain("重试");
    expect(rows[1]).not.toContain("重试");
    expect(rows[2]).toContain("重试");
  });

  it("忙碌时重试按钮禁用（拦重复提交）", () => {
    const html = renderResults({ busy: true });
    expect(html).toContain('disabled=""');
  });

  it("没有回执时不渲染空列表", () => {
    expect(renderResults({ results: [] })).toBe("");
  });
});

describe("账本写入失败的兜底面板", () => {
  const html = renderToStaticMarkup(
    <LinkedAuxBlocked count={2} busy={false} onIgnore={() => {}} />,
  );

  it("写明有多少会话的用量没能写入，并说明可以仍然复制", () => {
    expect(html).toContain("有 2 个会话的用量记录没能写入");
    expect(html).toContain(SESSION_USAGE_ATTRIBUTION);
    expect(html).toContain('role="alert"');
  });

  it("明确「之后不会自动补上」，按钮给出不带用量的显式出口", () => {
    expect(html).toContain("之后不会自动补上");
    expect(html).toContain("仍然复制（不带用量与中断记录）");
  });

  it("忙碌时兜底按钮禁用", () => {
    const busy = renderToStaticMarkup(<LinkedAuxBlocked count={2} busy onIgnore={() => {}} />);
    expect(busy).toContain('disabled=""');
  });
});

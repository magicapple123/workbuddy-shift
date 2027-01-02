import { ExternalLink, QrCode } from "lucide-react";
import type { ReactNode } from "react";

import { DemoAction } from "@/components/demo-action";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { displayName } from "@/lib/account-display";
import type { ToolId } from "@/lib/supported-tools";
import type { AppStatus, OpenClientKind, WbVariant } from "@/lib/types";
import { normalizeVariant, variantLabel } from "@/lib/variant";
import type { ClientStatusSnapshot } from "@/stores/accounts";
import { ToolStatusMarks } from "../tool-status";
import { AccountBackupActions } from "./account-backup-actions";

interface Props {
  variant: WbVariant;
  /** 可切换的档位：来自「设置 → 支持工具」的两个 WorkBuddy 开关。 */
  availableVariants: WbVariant[];
  onVariantChange: (variant: WbVariant) => void;
  status: AppStatus | null;
  clientStatus: ClientStatusSnapshot;
  enabledTools: Record<ToolId, boolean>;
  accountCount: number;
  onAdd: () => void;
  onImport: () => void;
  onExport: () => void;
  onEncryptedImported?: () => void;
  /** 点击已安装的客户端：运行中聚焦、未运行启动、CLI 打开终端。 */
  onOpenClient: (kind: OpenClientKind) => void;
  /** 正在打开 / 聚焦的客户端；非空时三个图标都禁用。 */
  openingKinds: ReadonlySet<OpenClientKind>;
  /** 点击未安装的客户端：只重新探测。 */
  onRefreshClient: (kind: OpenClientKind) => void;
  /**
   * 与「国内版 / 国际版」档位标签**同一排**的右侧插槽（002）：续期状态入口 + 刷新按钮。
   *
   * 做成插槽而不是在这里 import 组件：状态入口要拿续期控制器与当前档位的处理队列，
   * 那些都在页面层（`accounts/index.tsx`）；页头只管布局 —— 档位标签在左、状态入口在右，
   * 窄屏换行时状态入口整块折到下一行（`flex-wrap`），不把标签挤成省略号。
   */
  statusCluster?: ReactNode;
}

/**
 * 账号页页头：标题、说明、档位切换、工具状态标记与「添加与迁移」动作组。
 *
 * 布局取舍（2026-11-28 改版）：原来「添加与迁移账号」是一块约 104px 的独立面板，标题与
 * 副标题本身不携带新信息（按钮文案已自解释），整块的首屏成本换来的是很低的利用率。现在
 * 三个动作与工具状态标记同排在标题右侧，列表起点上移约 144px（单档位约 196px）。
 *
 * 窄屏降级：`lg` 以下按钮组折到标题下方一行（按钮组内部仍不换行），不回到原来的面板；
 * 档位切换只在**有多个档位**时渲染 —— 只启用一个档位时切过去必然是空列表。
 *
 * 工具状态标记现在是**可点击的客户端入口**（上游 R7 起）：已安装点击聚焦/启动，未安装点击重探。
 */
export function AccountsHeader({
  variant,
  availableVariants,
  onVariantChange,
  status,
  clientStatus,
  enabledTools,
  accountCount,
  onAdd,
  onImport,
  onExport,
  onEncryptedImported,
  onOpenClient,
  openingKinds,
  onRefreshClient,
  statusCluster,
}: Props) {
  const current = status?.current;
  const workbuddyCurrentName = current ? displayName(current) : "未登录";

  return (
    <header className="mb-6">
      {/*
        两行结构（而不是「左标题+说明 / 右动作」的两列）：
        - 第一行：标题 + 工具标记 + 动作组，`justify-between` 让动作靠右；
        - 第二行：说明文字独占整行。

        这样动作组永远与标题同排（窗口非最大化时也是），说明也不会因为左列变窄而折成三行；
        两列式在 ≈1080 宽时说明会被挤成 3 行、把页头整体撑高，反而比面板更占地方。
      */}
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
          <h1 className="text-[28px] font-semibold tracking-tight">账号管理</h1>
          <div className="flex flex-wrap items-center gap-2 lg:shrink-0">
            <ToolStatusMarks
              variant={variant}
              enabledTools={enabledTools}
              status={status}
              clientStatus={clientStatus}
              workbuddyCurrentName={workbuddyCurrentName}
              onOpenClient={onOpenClient}
              openingKinds={openingKinds}
              onRefreshClient={onRefreshClient}
            />
            <HeaderActions
              variant={variant}
              accountCount={accountCount}
              onAdd={onAdd}
              onImport={onImport}
              onExport={onExport}
              onEncryptedImported={onEncryptedImported}
            />
          </div>
        </div>

        <p className="text-sm leading-6 text-muted-foreground">
          统一管理 WorkBuddy、CodeBuddy IDE、CodeBuddy CLI 与 VS Code CodeBuddy 插件账号、积分和签到状态。
        </p>

        {/*
          档位标签与续期状态入口同排（002）：原来状态是一整块大横幅，占掉首屏一块高度，
          99% 的时间只说一句「一切正常」。现在压成同一排右侧的紧凑状态 chip + 刷新按钮，
          详情收进浮层。只有一个档位时没有标签，状态入口仍靠右对齐（`ml-auto` 在它自己身上）。
        */}
        {availableVariants.length > 1 || statusCluster ? (
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
            {availableVariants.length > 1 ? (
              <Tabs
                className="gap-0"
                value={variant}
                onValueChange={(value) => onVariantChange(normalizeVariant(value))}
              >
                <TabsList aria-label="WorkBuddy 档位">
                  {availableVariants.map((item) => (
                    <TabsTrigger key={item} value={item}>
                      {variantLabel(item)}
                    </TabsTrigger>
                  ))}
                </TabsList>
              </Tabs>
            ) : null}
            {statusCluster}
          </div>
        ) : null}
      </div>
    </header>
  );
}

/** 页头动作组：OAuth 接入 + 备份动作。与工具标记之间用一条竖线分隔。 */
function HeaderActions({
  variant,
  accountCount,
  onAdd,
  onImport,
  onExport,
  onEncryptedImported,
}: {
  variant: WbVariant;
  accountCount: number;
  onAdd: () => void;
  onImport: () => void;
  onExport: () => void;
  onEncryptedImported?: () => void;
}): ReactNode {
  return (
    <div className="flex flex-wrap items-center gap-2">
      {/* 工具状态标记与动作组的分隔：窄屏不显示（此时两者已经换行）。 */}
      <span className="mx-1 hidden h-6 w-px bg-border lg:block" aria-hidden="true" />
      <DemoAction>
        {/* 全站唯一的 hero CTA：渐变 + 内侧高光只在这里出现。 */}
        <Button variant="brand" className="h-9 px-3.5" onClick={onAdd}>
          {variant === "ai" ? <ExternalLink /> : <QrCode />}
          {"OAuth 登录"}
        </Button>
      </DemoAction>
      <AccountBackupActions
        accountCount={accountCount}
        onImport={onImport}
        onExport={onExport}
        onImported={onEncryptedImported}
      />
    </div>
  );
}

/**
 * 积分加载态（卡片 / toolbar 上那圈转）的**持有计数**。
 *
 * ## 为什么不是「批次结束就熄灯」
 *
 * 加载态由「批次」点亮、由「批次」熄灭，但同一账号可能同时被多批覆盖：签到成功后的补刷
 * 撞上手动刷新、两处强制刷新撞在一起。若每批结束都无条件熄灯，先结束的那批会把后一批的
 * 转圈提前熄掉——数据仍随后落地，但界面在那一刻已经说「好了」。计数减到 0 才是真的没人在取数。
 *
 * ## 为什么不是「看还有没有在途请求」
 *
 * 一个诱人的省事写法是「`creditInflight` 里还有这个 id 就留着灯」，但 `creditInflight`
 * 也含**静默**请求，而静默请求按设计不点灯、也就不能替别人熄灯。历史上那盏常亮灯正是这么来的：
 * 静默请求抢占了序号 → 被抢占的响应整次丢弃（连熄灯一起丢） → 没人熄灯。用「还有在途请求」
 * 判断会把同一个 bug 原封不动放回来，所以这里只统计**非静默**持有者。
 *
 * ## 用法
 *
 * 点灯前 `acquire(ids)`，批次收尾（无论成功、失败、抛异常）`release(id)`；
 * `release` 返回 true 表示这是最后一个持有者，调用方才该真的把灯熄掉。
 * 计数缺省（账号被删 / 上一轮已归零）一律当「最后一个持有者」处理：宁可多熄一次灯，
 * 也不能让灯留着——常亮灯的代价远大于多写一次空 patch。
 */
export interface CreditLoadingHolders {
  /** 登记一批非静默持有者（与该批次的点灯动作配套）。 */
  acquire: (ids: readonly string[]) => void;
  /** 归还一次持有；返回 true 表示最后一个持有者已离开，可以熄灯。 */
  release: (id: string) => boolean;
}

/** 新建一份计数。store 在模块级持有一份；单测各造各的，互不串味。 */
export function createCreditLoadingHolders(): CreditLoadingHolders {
  const holders = new Map<string, number>();
  return {
    acquire(ids) {
      for (const id of ids) holders.set(id, (holders.get(id) ?? 0) + 1);
    },
    release(id) {
      const rest = (holders.get(id) ?? 1) - 1;
      if (rest > 0) {
        holders.set(id, rest);
        return false;
      }
      holders.delete(id);
      return true;
    },
  };
}

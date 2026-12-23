---
outline: [2, 3]
---

# PG MVCC、Vacuum 与核心优化原理

> 线上用 PG 踩过最大的坑——**“明明表里只有 10 万行数据，磁盘却占了 50GB，查询越来越慢！”**——根源全在 **PG 的 MVCC 实现方式与 Vacuum 机制**。理解这一篇，你就掌握了 PG 性能优化的一半精髓。

---

## 一、PG 与 MySQL 的 MVCC 本质区别

MVCC（多版本并发控制）的目标都是**“读不阻塞写，写不阻塞读”**，但两者的实现走了完全不同的路线：

| 对比项 | MySQL（InnoDB） | PostgreSQL |
|---|---|---|
| **旧版本存哪？** | **原地更新**主表行，把旧版本抽出来放到单独的 **Undo Log** 版本链中 | **多版本全直接存在堆表里！** 不单独存 Undo Log |
| **`UPDATE` 本质** | 原地改写 + 写 Undo Log | **逻辑标记旧行失效 + 在堆表插入一条全新行**（等价于 `DELETE + INSERT`） |
| **`ROLLBACK` 成本** | 慢：需要逆向回放 Undo Log 恢复数据 | **极快（O(1)）**：只需在 CLOG 里把该事务 ID 标记为 Aborted 即可，数据原封不动 |
| **空间回收机制** | Purge 后台线程清理不再需要的 Undo Log | **Vacuum / Autovacuum** 扫描堆表，把无人可见的“死元组”标记为可复用 |

### 堆表里的隐藏系统列（Tuple Header）

在 PG 里，你建的每一张表的每一行数据，底层都偷偷带了几个系统字段（可以直接 `SELECT ctid, xmin, xmax, * FROM users;` 查出来看！）：

- **`ctid`**：行在堆表里的物理位置 `(页号, 行偏移)`。
- **`xmin`**：创建（INSERT）这行数据的事务 ID（XID）。
- **`xmax`**：删除（DELETE）或更新（UPDATE）这行数据的事务 ID（刚插入时为 `0`）。

```mermaid
flowchart LR
    subgraph Before["事务 100 插入一行"]
        T1["ctid=(0,1)\nxmin=100, xmax=0\nname='Tom', age=20"]
    end

    subgraph After["事务 105 执行 UPDATE age=21"]
        T2Old["旧版本（死元组）\nctid=(0,1)\nxmin=100, xmax=105\nname='Tom', age=20"]
        T2New["新版本（活元组）\nctid=(0,2)\nxmin=105, xmax=0\nname='Tom', age=21"]
        T2Old -. "t_ctid 指向新版本" .-> T2New
    end

    Before --> After
```

当另一个并发事务（比如事务 102）来读数据时：
- 看到旧版本 `xmin=100 <= 102` 且 `xmax=105 > 102`，所以事务 102 依然读到 `age=20`（快照读）；
- 事务 105 提交后，新来的事务 106 看到旧版本 `xmax=105` 已提交，就会忽略旧版本，直接读 `ctid=(0,2)` 的 `age=21`。

---

## 二、由此引出的 4 个核心优化原理

### 原理 1：死元组（Dead Tuples）与表膨胀（Table Bloat）

从上面的图可以立刻看出问题：
如果一条记录被 `UPDATE` 了 100 次，堆表里就会残留 **99 条“死元组（Dead Tuples）”**！
- 如果不清理，表文件和索引文件会无限变大（**表膨胀**），查询时要扫大量无效数据页，缓存命中率暴跌，性能雪崩。

### 原理 2：Vacuum 与 Autovacuum（PG 的垃圾回收器）

为了清理死元组，PG 引入了 **`VACUUM`** 机制（默认由后台 `Autovacuum` 进程自动触发）：

| 命令 | 干了什么？ | 是否锁表？ | 磁盘空间是否归还给操作系统？ |
|---|---|---|---|
| **`VACUUM`**（普通清理） | 清理堆表和索引中的死元组，把空位登记到 FSM（空闲空间映射表）供后续新写入复用 | **不阻塞正常读写！** | 一般不缩减文件大小给 OS（复用内部空洞） |
| **`VACUUM FULL`** | 重建整张表，把活元组紧凑搬到新文件，彻底释放磁盘空间 | **加 `ACCESS EXCLUSIVE` 排他锁，完全阻塞读写！** | **归还给操作系统** |
| **`VACUUM ANALYZE`** | 清理死元组 + 重新采样更新表统计信息（让执行计划更准） | 不阻塞读写 | 同 `VACUUM` |

> **生产避坑**：
> 1. **千万不要全局关闭 `autovacuum`！**
> 2. 线上大表膨胀严重想缩容，**千万别直接跑 `VACUUM FULL`**（会锁死业务），应使用开源工具 **`pg_repack`** 在线无锁重组。
> 3. **警惕长事务（`idle in transaction`）**：只要有一个事务开着没提交，它之后产生的所有死元组，Autovacuum **全都不敢清理**（怕老事务还要读），极易导致高频更新表在几小时内膨胀几十 GB！

#### 高频更新大表的 Autovacuum 调优
默认触发条件：`死元组数 > autovacuum_vacuum_threshold(50) + autovacuum_vacuum_scale_factor(0.2) * 表总行数`。
试想一张 1 亿行的表，要攒够 **2000 万** 条死元组才触发一次清理，那时候早膨胀炸了！所以对超大高频更新表，要单独调低比例因子：
```sql
ALTER TABLE orders SET (
  autovacuum_vacuum_scale_factor = 0.02,   -- 死元组达到 2% 就触发清理
  autovacuum_analyze_scale_factor = 0.01   -- 变更 1% 就更新统计信息
);
```

### 原理 3：HOT 更新（Heap-Only Tuples）与 `fillfactor`

既然每次 `UPDATE` 都会生成一个新的 `ctid`，那如果这张表有 5 个索引，是不是每次 `UPDATE` 都要去改 5 个索引里存的 `ctid`？（这叫**写放大**！）

PG 为此设计了极其巧妙的 **HOT（Heap-Only Tuples）优化**：
- **触发条件（同时满足两个）**：
  1. 本次 `UPDATE` **没有修改任何索引列**；
  2. 新版本行能放进**同一个 8KB 数据页**里（页内还有空闲空间）。
- **效果**：**完全不用修改任何索引！** 索引依然指向旧行的 `ctid`，查的时候顺着页内指针一步跳到新行即可，写入性能直接翻倍，还能大幅减少索引膨胀！
- **配合优化参数 `fillfactor`（填充因子）**：默认一个数据页写满 100% 才换下一页，导致根本没空位触发 HOT。对于**高频 UPDATE 的表**，可以把 `fillfactor` 设为 `70`~`85`（每页留 15%~30% 空位专门给 HOT 更新用）：
```sql
ALTER TABLE account_balance SET (fillfactor = 80);
```

### 原理 4：事务 ID 回卷（Transaction ID Wraparound）与 Freeze

- PG 的事务 ID（`xmin`/`xmax`）是 **32 位无符号整数**（总共约 42 亿，分成过去 21 亿和未来 21 亿）。
- 如果一张表里有一条很老的数据（比如 20 亿个事务前插入的），当全局 XID 回卷一圈超过 21 亿后，这条老数据的 `xmin` 会突然显得比当前事务还大，导致**数据凭空“消失”**（为防数据损坏，PG 会在还剩几百万 XID 时直接强制拒绝所有写入！）。
- **解法**：`Autovacuum` 会定期执行 **`VACUUM FREEZE`**，把很久以前的稳定活元组的 `xmin` 标记为 **Frozen（冻结状态，对所有未来事务永远可见）**，从而彻底解除回卷风险。

---

## 三、隔离级别与锁机制（对比 MySQL）

| 维度 | MySQL（InnoDB） | PostgreSQL |
|---|---|---|
| **默认隔离级别** | **Repeatable Read（可重复读，RR）** | **Read Committed（读已提交，RC）** |
| **RC 下的表现** | 每条语句读最新已提交快照 | 每条语句读最新已提交快照（与 MySQL 一致） |
| **RR 下如何防幻读？** | 靠 **Next-Key Lock（行锁 + 间隙锁 Gap Lock）**，范围加锁容易引发死锁 | **没有间隙锁！** 靠事务级 MVCC 快照读天然防幻读；若两个并发事务修改同一行，后提交者直接报错 `could not serialize access due to concurrent update`（需业务重试） |
| **行锁存哪？** | 存在内存锁结构里，锁太多可能内存告警 | **直接写在堆表行的 `xmax` 和标志位里**，没有行锁数量上限，不会发生“锁升级成表锁”！ |
| **DDL 锁（在线加字段）** | 8.0 支持 `ALGORITHM=INSTANT` | PG 11+ `ADD COLUMN ... DEFAULT`（常量默认值）也是**毫秒级完成**，不重写表；但加索引必须用 `CONCURRENTLY`，否则锁写入！ |

### 日常排障：查看当前卡住的长事务和锁等待

```sql
-- 1. 查看正在执行或卡在 idle in transaction 超过 5 秒的会话
SELECT pid, usename, state, now() - xact_start AS duration, query
FROM pg_stat_activity
WHERE state <> 'idle'
  AND now() - xact_start > interval '5 seconds'
ORDER BY duration DESC;

-- 2. 查看某个表当前的活元组 / 死元组数量和上次 Vacuum 时间
SELECT relname, n_live_tup, n_dead_tup, last_autovacuum, last_autoanalyze
FROM pg_stat_user_tables
ORDER BY n_dead_tup DESC
LIMIT 10;
```

---
outline: [2, 3]
---

# PG 索引体系与执行计划调优

> 如果说 MySQL 的索引调优几乎全围绕 **B+ 树、最左前缀和回表**，那 PostgreSQL 在此基础上多出了**丰富的多类型索引（GIN / GiST / BRIN）、局部索引、表达式索引**，以及更详尽的 `EXPLAIN (ANALYZE, BUFFERS)` 诊断能力。

---

## 一、PG 索引与 MySQL 索引的 3 个核心差异

1. **没有聚簇索引**：PG 所有索引（含主键）叶子节点存的都是堆表物理位置 `ctid`，查任意二级索引回表只需直接定位堆表 1 次（而 MySQL 二级索引回表需再走一遍主键 B+ 树）。
2. **覆盖索引（Index-Only Scan）必须配合 Visibility Map（VM）**：
   - PG 的索引里**不存事务可见性信息（`xmin`/`xmax`）**！
   - 所以即使查询列全在索引里，PG 也要查一张极小的位图 **Visibility Map（VM）**，确认该页是否“所有行都对所有事务可见”（All-Visible）。
   - **优化关联**：VM 位图是由 **`VACUUM`** 维护的！如果表长期没做 Vacuum，VM 里标记不全，覆盖索引就会被迫大量回表检查可见性（在执行计划里表现为 `Heap Fetches` 数值极大）。
3. **无锁建索引必须加 `CONCURRENTLY`**：
   - 在 MySQL 8.0 里 `CREATE INDEX` 默认 Online DDL 不阻塞读写；
   - **在 PG 里，普通的 `CREATE INDEX` 会阻塞表的 `INSERT / UPDATE / DELETE`！** 生产环境建索引务必加 `CONCURRENTLY`：
   ```sql
   CREATE INDEX CONCURRENTLY idx_orders_user_id ON orders (user_id);
   ```

---

## 二、PG 强大的多类型索引家族

MySQL 几乎只有 B+ 树（和较弱的全文/空间索引），而 PG 针对不同数据场景提供了 5 种主力索引：

| 索引类型 | 底层结构 | 适用场景（什么时候用？） | 经典写法 |
|---|---|---|---|
| **B-Tree**（默认） | B+ 树变体 | 等值 `=`、范围 `< > BETWEEN`、`ORDER BY`、`LIKE 'abc%'`（注意非 C locale 需加 `varchar_pattern_ops`） | `CREATE INDEX idx_name ON users (name);` |
| **GIN**（倒排索引） | 倒排列表 | **JSONB 内部键值查询、Array 数组包含、全文检索、`pg_trgm` 任意 `%模糊%` 搜索** | `CREATE INDEX idx_meta ON products USING GIN (metadata);` |
| **GiST** | 广义搜索树 | 地理空间（PostGIS 附近的人）、时间/数值范围（`daterange` 重叠判断）、最近邻搜索 | `CREATE INDEX idx_loc ON shops USING GiST (location);` |
| **BRIN** | 块范围索引 | **按时间/ID 物理递增的超大日志/时序表**（只记录每个大块的最大/最小值），**体积只有 B-Tree 的千分之一**！ | `CREATE INDEX idx_log_time ON logs USING BRIN (created_at);` |
| **Hash** | 哈希表 | 极长字符串（如 URL）的纯等值 `=` 查询（不支持范围、排序、联合） | `CREATE INDEX idx_url ON links USING HASH (url);` |

---

## 三、PG 独有（或极好用）的 3 个索引优化大招

### 1. 局部索引（Partial Index）—— MySQL 不支持！
业务里 95% 的订单是 `completed`，你每天高频查询的只有 `status = 'pending'` 的 5% 未支付订单。建全表索引极其浪费空间，PG 可以**只给满足条件的行建索引**：
```sql
CREATE INDEX CONCURRENTLY idx_orders_pending_user
ON orders (user_id, created_at)
WHERE status = 'pending';
```
- **效果**：索引体积直接缩小 95%，常驻内存极快，且 `completed` 订单更新完全不触发该索引写入！
- **注意**：查询 `WHERE` 条件里必须包含 `status = 'pending'` 才能命中。

### 2. 表达式索引（Expression Index）
常见痛点：MySQL 对索引列做函数运算直接失效（如 `WHERE LOWER(email) = 'a@b.com'`）。PG 可以直接对表达式建索引：
```sql
CREATE INDEX CONCURRENTLY idx_users_lower_email ON users (LOWER(email));
-- 或者对 JSONB 里的某个高频字段建 B-Tree 索引（比整个字段建 GIN 更小更快）：
CREATE INDEX CONCURRENTLY idx_orders_channel ON orders ((extra->>'channel'));
```

### 3. 覆盖索引 `INCLUDE`（不参与排序，纯顺带返回）
想实现 `SELECT user_id, amount FROM orders WHERE user_id = 100` 走 `Index Only Scan` 不回表，但 `amount` 不需要参与 B-Tree 排序：
```sql
CREATE INDEX CONCURRENTLY idx_orders_uid_inc_amount
ON orders (user_id) INCLUDE (amount);
```
- `amount` 只存在叶子节点，非叶子节点依然保持紧凑，索引更小更高效。

---

## 四、执行计划实战：`EXPLAIN (ANALYZE, BUFFERS)`

在 PG 里排查慢 SQL，**不要只用 `EXPLAIN`**（那只是优化器瞎猜的估算值），最常用的黄金命令是：

```sql
EXPLAIN (ANALYZE, BUFFERS)
SELECT id, amount FROM orders WHERE user_id = 42 AND status = 'paid' ORDER BY created_at DESC LIMIT 20;
```

> 注意：`EXPLAIN ANALYZE` 会**真正执行这条 SQL**！如果是 `UPDATE / DELETE`，务必包在 `BEGIN; EXPLAIN ANALYZE ...; ROLLBACK;` 里测！

### 1. 看懂 4 种扫描方式（Scan）

| 扫描方式 | 含义 | 是否健康？ |
|---|---|---|
| **`Index Only Scan`** | 纯走索引覆盖，不回表（查 VM 确认可见） | **最优**（注意 `Heap Fetches` 越接近 0 越好） |
| **`Index Scan`** | 走索引拿到 `ctid` 后逐行回堆表取数据 | 适合返回少量行（高选择性） |
| **`Bitmap Index Scan` + `Bitmap Heap Scan`** | 先把索引命中的大量 `ctid` 在内存做成位图并按页号排序，再顺序批量扫堆表 | **返回中等行数（几千~几万行）时非常高效**，把随机 IO 转成了顺序 IO；也用于合并多个单列索引 |
| **`Seq Scan`** | 全表顺序扫描 | 小表（几千行内）正常；**大表出现就要警惕缺索引或统计信息过期** |

### 2. 看懂 3 种表连接方式（Join）

- **`Nested Loop`（嵌套循环）**：驱动表结果集很小 + 被驱动表连接列有索引时最快。
- **`Hash Join`（哈希连接）**：中大表等值连接主力，把小表建内存哈希表，大表扫一遍匹配（受 `work_mem` 影响，不够会溢写磁盘变慢）。
- **`Merge Join`（归并连接）**：两张表都已按连接键排好序时极快。

### 3. 读执行计划必看的 4 个关键信号

```text
Index Scan using idx_orders_uid on orders  (cost=0.43..125.60 rows=35 width=16) (actual time=0.052..1.420 rows=3800 loops=1)
  Index Cond: (user_id = 42)
  Filter: (status = 'paid')
  Rows Removed by Filter: 3420
  Buffers: shared hit=120 read=45
Planning Time: 0.215 ms
Execution Time: 1.850 ms
```

看到这份输出，立刻能抓出 4 个优化点：
1. **估算行数 vs 实际行数偏差极大**（`rows=35` vs `actual rows=3800`）：表统计信息严重过时，导致优化器选错执行计划 -> 立刻执行 `ANALYZE orders;`。
2. **`Rows Removed by Filter: 3420`**：走 `user_id` 查出几千行后再靠过滤扔掉绝大多数 -> 把 `status` 加进联合索引 `(user_id, status)` 或建局部索引。
3. **`Buffers: shared hit=120 read=45`**：`hit` 是命中共享缓存页（8KB/页），`read` 是从磁盘/OS 读的页。总页数乘以 8KB 就是本次查询真实读取的数据量，**压低 `Buffers` 总量才是调优本质**。
4. **`Sort Method: external merge Disk: 24576kB`**：说明排序内存不够溢写磁盘了 -> 用索引消除排序，或临时调大当前会话的 `SET work_mem = '64MB';`。

---

## 五、线上慢查询定位神器：`pg_stat_statements`

MySQL 靠 `slow_query_log` 文件，而 PG 线上调优标配是内置扩展 **`pg_stat_statements`**（实时统计所有归一化 SQL 的总耗时、平均耗时、调用次数、缓存命中率）：

```sql
-- 找出累计耗时最高的前 10 条 SQL（真正的数据库瓶颈！）
SELECT
  calls,
  round(total_exec_time::numeric, 2) AS total_ms,
  round(mean_exec_time::numeric, 2) AS avg_ms,
  rows,
  left(query, 100) AS short_query
FROM pg_stat_statements
ORDER BY total_exec_time DESC
LIMIT 10;
```

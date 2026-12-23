---
outline: [2, 3]
---

# PostgreSQL vs MySQL 深度对比与避坑指南

> 如果你熟悉 MySQL 准备切到 PostgreSQL，这篇帮你建立**全景对照表**，并提前排掉从 MySQL 迁移过来最容易踩的 8 个高频坑。

---

## 一、核心架构与特性全景对比

| 对比维度 | MySQL（InnoDB） | PostgreSQL |
|---|---|---|
| **进程/线程模型** | 单进程多线程（连接开销小） | 多进程（隔离性强，高并发需配 **PgBouncer** 连接池） |
| **物理存储结构** | **聚簇索引**（主键 B+ 树即表，二级索引存主键） | **堆表（Heap）**（所有索引均存物理坐标 `ctid`） |
| **MVCC 实现** | 原地更新 + **Undo Log** 版本链 | 堆表直接存多版本（`xmin`/`xmax`），靠 **Autovacuum** 回收死元组 |
| **写放大与优化** | 主键非自增（如 UUID）易引发页分裂 | 频繁 UPDATE 易产生表膨胀，靠 **HOT 更新 + `fillfactor` + Autovacuum** 优化 |
| **日志与主从** | `redo log` + `binlog` + 两阶段提交 | 单一 **WAL** 同时搞定崩溃恢复与物理流复制 |
| **默认隔离级别** | `Repeatable Read`（有间隙锁 Gap Lock） | `Read Committed`（无间隙锁，RR 下写冲突直接报序列化错误） |
| **索引类型** | B+ 树为主 | B-Tree、**GIN、GiST、BRIN**、Hash + **局部索引 / 表达式索引** |
| **数据类型与扩展** | 传统关系型为主，JSON 能力相对弱 | **JSONB、Array、Range、UUID、PostGIS、pgvector**，扩展生态极强 |
| **DDL 事务支持** | DDL 会隐式提交事务，**不能回滚** | **DDL 支持事务！** 可以在 `BEGIN ... ALTER TABLE ... ROLLBACK` 里安全回滚表结构变更 |
| **复杂查询优化器** | 对复杂多表 JOIN、子查询、分析型查询相对弱 | 工业级 CBO 优化器，支持 Hash Join / Merge Join / 并行查询，复杂查询极强 |

---

## 二、从 MySQL 切到 PG 最容易踩的 8 个坑

### 坑 1：标识符大小写与引号规则完全不同！
- **MySQL**：反引号 `` `user_name` `` 包裹字段名，单引号 `'abc'` 和双引号 `"abc"` 都可以表示字符串。
- **PG**：
  - **单引号 `'abc'` 只能表示字符串！**
  - **双引号 `"userName"` 表示表名/列名（且严格区分大小写）！**
  - **不加双引号的标识符会自动全部转成小写**！
  - **最佳实践**：建表和字段名**一律用 `snake_case` 小写下划线**（如 `user_id`），彻底告别大小写引号地狱。

### 坑 2：字符串比较默认区分大小写
- **MySQL**：默认排序规则（如 `utf8mb4_general_ci`）是不区分大小写的，`'abc' = 'ABC'` 为 `true`。
- **PG**：严格区分大小写，`'abc' = 'ABC'` 为 `false`！模糊查询不区分大小写要用 **`ILIKE`**，或者用表达式索引 `LOWER(email)`。

### 坑 3：隐式类型转换极其严格
- **MySQL**：`WHERE id = '123'` 会自动把字符串转成数字；甚至 `WHERE id = '123abc'` 都会静默截断成 `123`！
- **PG**：拒绝大多数隐式转换（尤其是数字和字符串直接比较、函数入参类型不匹配时直接报错），必须显式转换（如 `'123'::int`）或在代码里保证参数类型正确。

### 坑 4：事务里任意一条 SQL 报错，整个事务进入“中止状态”
- **MySQL**：事务里某条 SQL 报错（如唯一键冲突），捕获异常后还能继续执行下一条 SQL 并 `COMMIT`。
- **PG**：事务内只要有一条语句报错，后续所有语句都会直接报 `current transaction is aborted, commands ignored until end of transaction block`，**必须 `ROLLBACK`（或回滚到提前设置的 `SAVEPOINT`）**。

### 坑 5：直接建索引会锁表写入
- 生产环境给大表加索引，**千万别直接写 `CREATE INDEX`**，务必写 **`CREATE INDEX CONCURRENTLY`**。

### 坑 6：连接数直接硬怼，没上连接池
- MySQL 直连 500 个连接可能毫无压力；PG 如果不加 PgBouncer 放任微服务开 1000 个连接，光进程内存和上下文切换就能把 CPU 和内存打满。

### 坑 7：代码里留了未提交的长事务（`idle in transaction`）
- 在 PG 里，哪怕一个空转了 2 小时的未提交事务，也会卡住整张表的 Autovacuum 清理，导致高频更新表迅速膨胀。生产建议配置超时自动断连：
  ```sql
  -- 空闲事务超过 60 秒自动断开
  ALTER SYSTEM SET idle_in_transaction_session_timeout = '60s';
  ```

### 坑 8：用 `COUNT(*)` 以为会走缓存秒出
- 由于 MVCC 多版本机制，**PG 的 `SELECT COUNT(*) FROM big_table` 必须实时扫表或扫索引确认可见性**，大表上非常慢！如果只需要近似总数，直接查系统统计表：
  ```sql
  SELECT reltuples::bigint AS approx_rows FROM pg_class WHERE relname = 'orders';
  ```

---

## 三、技术选型建议：什么时候用 MySQL，什么时候用 PG？

- **优先选 PostgreSQL 的场景（新项目强烈推荐）**：
  - 业务包含复杂多表关联查询、报表统计、窗口分析、财务/ERP 等强一致性严谨业务；
  - 需要存半结构化数据（**JSONB + GIN 索引**）、原生数组、地理空间（**PostGIS**）；
  - **AI / RAG 应用**（直接用 **`pgvector`**，一个数据库搞定业务数据 + 向量检索，省一套基础设施）；
  - 追求严格 SQL 标准、可回滚的 DDL 迁移体验。
- **继续选 MySQL 的场景**：
  - 团队历史项目、DBA 运维体系、监控脚本全套深度绑定 MySQL；
  - 极其简单的高频点查 + 超高频率原地 UPDATE（且不想花精力调优 PG 的 Autovacuum/表膨胀）；
  - 需要对接某些只兼容 MySQL 协议的遗留系统或组件。

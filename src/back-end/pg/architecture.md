---
outline: [2, 3]
---

# PostgreSQL 架构与存储原理

> 如果你已经熟悉 MySQL（InnoDB），学 PostgreSQL 最快的方式就是**抓“底层差异”**：**多进程 vs 多线程、堆表 vs 聚簇索引、单 WAL vs Redo+Binlog**。搞懂架构，后面的优化和排障全都能顺理成章推出来。

---

## 一、PostgreSQL 整体架构总览

PostgreSQL 采用经典的 **多进程（Process-per-Connection）架构**，所有进程共享一块共享内存（Shared Memory），共同读写磁盘上的数据目录（`PGDATA`）。

```mermaid
flowchart TB
    Client1["客户端连接 1"] --> Postmaster["Postmaster\n(主守护进程，监听 5432)"]
    Client2["客户端连接 2"] --> Postmaster

    Postmaster -. fork .-> BE1["Backend Process 1\n(私有内存: work_mem)"]
    Postmaster -. fork .-> BE2["Backend Process 2\n(私有内存: work_mem)"]

    subgraph SharedMem["共享内存 (Shared Memory)"]
        SB["Shared Buffers\n(数据页缓存，默认8KB/页)"]
        WB["WAL Buffers\n(预写日志缓存)"]
        CLOG["CLOG / Commit Log\n(事务提交状态)"]
    end

    BE1 & BE2 <--> SharedMem

    subgraph BgProc["后台辅助进程"]
        BGW["Background Writer\n(定期刷脏页)"]
        CKP["Checkpointer\n(检查点批量刷盘)"]
        WALW["WAL Writer\n(刷 WAL 日志)"]
        AV["Autovacuum\n(清理死元组/防回卷)"]
        ARCH["Archiver / WAL Sender\n(归档与主从流复制)"]
    end

    BgProc <--> SharedMem

    subgraph Disk["磁盘存储 (PGDATA)"]
        OSCache["OS Page Cache\n(操作系统页缓存)"]
        Heap["堆表数据文件 + 索引文件\n(base/)"]
        WAL["WAL 日志文件\n(pg_wal/)"]
    end

    SharedMem <--> OSCache
    OSCache <--> Heap
    WB --> WALW --> WAL
```

---

## 二、核心架构对比：PG vs MySQL

### 1. 连接模型：多进程（PG） vs 多线程（MySQL）

| 维度 | PostgreSQL | MySQL |
|---|---|---|
| **模型** | **多进程**：每来一个客户端连接，`postmaster` fork 一个独立的 `backend` 进程 | **单进程多线程**：所有连接在一个 `mysqld` 进程内以线程方式运行 |
| **优点** | 进程间内存隔离强，单个查询崩了不易拖垮整个实例；充分利用多核 CPU | 创建和切换连接开销小，天生能抗更多直连数 |
| **痛点** | **每个连接约占 5~10MB 内存**，连接数上千时内存占用和上下文切换开销飙升 | 线程间共享地址空间，隔离性弱于进程 |
| **工程实践** | 生产环境高并发场景**强烈建议前置连接池（PgBouncer / Pgpool-II）**，把几千个应用连接复用成几十个数据库真实连接 | 应用层连接池（如 HikariCP / pg-pool）即可应对大多数场景 |

### 2. 内存架构：双缓冲（PG） vs 独揽缓存（MySQL）

- **MySQL（InnoDB）**：通常把 `innodb_buffer_pool_size` 配到物理内存的 **70%~80%**，开启 `O_DIRECT` 绕过操作系统缓存，自己全权管理数据页缓存。
- **PostgreSQL**：采用**“Shared Buffers + OS Page Cache”双缓冲机制**：
  - `shared_buffers`：PG 自己管理的共享缓冲池，生产一般只配到物理内存的 **25%~40%**（留出大量内存给 Linux OS Page Cache 缓存热点数据文件）。
  - `work_mem`：**每个连接的每个排序/哈希操作独占的内存**（比如一次查询里有 3 个 `ORDER BY` / `Hash Join`，就会申请 3 份 `work_mem`）。配太小会溢写磁盘临时文件变慢；配太大高并发下容易把机器内存吃爆 OOM。
  - `maintenance_work_mem`：用于 `VACUUM`、`CREATE INDEX`、`ALTER TABLE` 等运维操作，可以单独调大加速建索引和清理。
  - `effective_cache_size`：**不分配真实内存！** 只是告诉查询优化器“Shared Buffers + OS Cache 大概总共有多少可用内存”，让优化器更愿意走索引扫描。

---

## 三、物理存储原理：堆表（Heap Table） vs 聚簇索引

这是理解 PG 与 MySQL 性能差异的**第一把钥匙**！

### 1. MySQL InnoDB：索引组织表（IOT / 聚簇索引）
- 数据行直接挂在**主键 B+ 树的叶子节点**上。
- 二级索引叶子节点存的是**主键值**，回表需要拿主键再去查一遍主键 B+ 树。

### 2. PostgreSQL：堆表（Heap Table）
- **表数据是无序存放在一个个 8KB 的数据页（Page）里的**，叫**堆表**，没有“主键即表”的概念。
- **主键本质上就是一个普通的唯一非空 B-Tree 索引**！
- 每条记录在堆表里都有一个物理定位坐标叫 **`ctid`**（格式如 `(0, 1)`，表示第 0 个数据页里的第 1 条记录）。
- **所有索引（包括主键和二级索引）叶子节点存的都是 `ctid`**，拿到 `ctid` 后直接按页号+偏移量去堆表定位数据。

```mermaid
flowchart LR
    subgraph MySQL["MySQL InnoDB 查询二级索引"]
        M1["二级索引 B+ 树"] -->|"拿到主键值 id=10"| M2["主键 B+ 树（聚簇索引）"]
        M2 -->|"树查找"| M3["整行数据"]
    end

    subgraph PG["PostgreSQL 查询任意索引"]
        P1["任意索引（主键/二级）"] -->|"拿到物理坐标 ctid=(5,3)"| P2["堆表 Heap 第5页第3行"]
        P2 -->|"直接偏移读取"| P3["整行数据"]
    end
```

**堆表架构带来的直接影响**：
- **好处**：二级索引回表只需一次直接定位，性能极好；主键用 UUID 也不会像 MySQL 那样引发主键 B+ 树频繁页分裂导致严重写性能下降。
- **代价**：按主键做大范围扫描（`WHERE id BETWEEN 100 AND 10000`）时，因为堆表数据在磁盘上不是按主键物理连续存放的，可能会产生较多随机 IO（这也是为什么 PG 有 `Bitmap Heap Scan` 来把随机页号排序后再扫）。

### 3. TOAST 机制（超大字段存储）
PG 的单页大小固定为 **8KB**，且**不允许单条记录跨页存放**。那存一篇 50KB 的文章或大 JSONB 怎么办？
- PG 内置 **TOAST（The Oversized-Attribute Storage Technique）** 机制：
  - 当某行数据超过约 **2KB** 时，PG 会自动对大字段（`TEXT`、`JSONB`、`BYTEA`）先**压缩**；
  - 压缩后如果还是太大，就**切片存到一张隐藏的关联 TOAST 表**里，原堆表行里只留一个十几字节的指针。
- **优化启示**：主表如果有很多大 `TEXT`/`JSONB` 列，日常列表查询尽量**不要 `SELECT *`**，避免触发不必要的 TOAST 额外回表读取和解压开销！

---

## 四、日志与崩溃恢复：单一 WAL 机制

在 MySQL 中，因为 Server 层和 InnoDB 引擎层分离，需要同时维护 **`redo log`（崩溃恢复）** 和 **`binlog`（主从复制/归档）**，为了保证两者一致还得引入复杂的**两阶段提交（2PC）**。

而在 PostgreSQL 中，一切都归于一份日志——**WAL（Write-Ahead Logging，预写式日志，位于 `pg_wal/`）**：

1. **崩溃恢复**：任何数据修改必须先写进内存的 `WAL Buffers`，事务提交时 `WAL Writer` 顺序刷入磁盘 `pg_wal/` 后即可返回成功，数据页稍后由 `BGWriter` / `Checkpointer` 异步刷盘（把随机写转成顺序写）。
2. **物理流复制（主从同步）**：主库通过 `WAL Sender` 进程把 WAL 日志实时流式发给从库的 `WAL Receiver`，从库直接回放 WAL 字节流，**天然保证主从字节级强一致**，不需要额外的 binlog 和两阶段提交！
3. **逻辑复制**：PG 10+ 也支持基于 WAL 解析出的逻辑复制（类似 MySQL binlog 的行级复制），用于跨大版本升级、只同步部分表或对接数据仓库（CDC）。

---

## 五、关键后台进程速查

| 后台进程 | 作用（与优化的关联） |
|---|---|
| `Checkpointer` | 定期把内存脏页集中刷盘并推进检查点，缩短崩溃恢复时间。如果 `max_wal_size` 太小会导致频繁 Checkpoint 引发 IO 尖刺。 |
| `BGWriter` | 平滑地在后台把脏页刷盘，避免 Checkpointer 一次性刷太多造成卡顿。 |
| `WAL Writer` | 负责将 `WAL Buffers` 中的日志刷到磁盘。 |
| `Autovacuum` | **PG 运维灵魂进程**：自动清理 `UPDATE`/`DELETE` 留下的死元组、更新表统计信息（`ANALYZE`）、防止事务 ID 回卷。 |
| `Stats Collector` | 收集表访问频次、死元组数量等统计信息，供优化器生成执行计划和 Autovacuum 触发决策。 |

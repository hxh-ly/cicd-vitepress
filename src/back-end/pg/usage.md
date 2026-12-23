---
outline: [2, 3]
---

# PG 日常用法与特色能力

> 从 MySQL 转到 PostgreSQL，写业务 SQL 时最大的爽感在于：**JSONB + GIN、UPSERT、RETURNING、原生数组、CTE 递归、窗口函数**。掌握这些高频语法，开发效率直接起飞。

---

## 一、层级概念差异与 `psql` 高频命令

### 1. 层级区别（很容易混淆）
- **MySQL**：`Instance` → `Database（等价于 Schema）` → `Table`（可以随时 `USE db2; SELECT * FROM db1.users;` 跨库关联）。
- **PostgreSQL**：`Cluster（实例）` → `Database` → **`Schema（命名空间，默认叫 public）`** → `Table`。
  - **注意**：PG 默认**不能直接跨 Database 做 JOIN**，逻辑隔离多模块通常放在同一个 Database 下的不同 `Schema` 里！

### 2. `psql` 终端常用命令速查（对比 MySQL）

| 功能 | MySQL 客户端 | PostgreSQL (`psql`) |
|---|---|---|
| 列出所有数据库 | `SHOW DATABASES;` | `\l` |
| 切换数据库 | `USE mydb;` | `\c mydb` |
| 列出当前库所有表 | `SHOW TABLES;` | `\dt`（看所有 schema 用 `\dt *.*`） |
| 查看表结构与索引 | `DESC users;` / `SHOW CREATE TABLE` | `\d+ users` |
| 列出所有索引 | `SHOW INDEX FROM users;` | `\di` |
| 列出已安装插件扩展 | 无 | `\dx` |
| 纵向展开输出（字段多时好用） | 句尾加 `\G` | `\x`（切换开关） |
| 开启 SQL 执行耗时显示 | 默认显示 | `\timing` |
| 退出客户端 | `exit` | `\q` |

---

## 二、PG 杀手级数据类型与实战

### 1. `JSONB`（强烈推荐替代 `JSON`）
PG 有两种 JSON 类型：
- `JSON`：原样存纯文本，写入快但每次查询都要重新解析，**不支持 GIN 索引**。
- **`JSONB`（二进制 JSON）**：写入时解析为二进制存储，去重键、支持 **GIN 索引**，查询极快！

```sql
-- 建表 + GIN 索引
CREATE TABLE products (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name TEXT NOT NULL,
  attrs JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX idx_products_attrs ON products USING GIN (attrs);

-- 常用操作符：
-- ->  取子对象（返回 JSONB）
-- ->> 取文本值（返回 TEXT，方便比较）
-- @>  包含判断（能走 GIN 索引！强烈推荐）
-- ?   判断 key 是否存在（能走 GIN 索引）

SELECT name, attrs->>'brand' AS brand
FROM products
WHERE attrs @> '{"brand": "Apple", "inStock": true}'::jsonb;

-- 局部更新 JSONB 里的某个字段（不覆盖其他字段）
UPDATE products
SET attrs = jsonb_set(attrs, '{price}', '5999'::jsonb)
WHERE id = 1;
```

### 2. 原生数组 `Array`（告别拆关联表或逗号拼接！）
```sql
CREATE TABLE articles (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  title TEXT NOT NULL,
  tags TEXT[] NOT NULL DEFAULT '{}'
);
CREATE INDEX idx_articles_tags ON articles USING GIN (tags);

-- 插入数组
INSERT INTO articles (title, tags) VALUES ('PG入门', ARRAY['postgres', 'db', 'backend']);

-- 查询包含 'postgres' 标签的文章（走 GIN 索引！）
SELECT * FROM articles WHERE tags @> ARRAY['postgres'];
-- 或者：
SELECT * FROM articles WHERE 'postgres' = ANY(tags);
```

### 3. 主键与时间类型最佳实践

| 场景 | MySQL 常见写法 | PostgreSQL 推荐写法 |
|---|---|---|
| **自增主键** | `BIGINT AUTO_INCREMENT PRIMARY KEY` | **`BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY`**（SQL 标准，比老写法 `BIGSERIAL` 更严谨） |
| **UUID** | `CHAR(36)` 或 `BINARY(16)` | 原生 **`UUID`** 类型（16 字节存储），内置 `gen_random_uuid()` |
| **时间字段** | `DATETIME` / `TIMESTAMP` | **一律推荐 `TIMESTAMPTZ`（`TIMESTAMP WITH TIME ZONE`）**，底层存 UTC，按会话时区自动展示，彻底告别跨时区 Bug |
| **长短字符串** | 纠结 `VARCHAR(255)` 还是 `TEXT` | **直接用 `TEXT`！** 在 PG 里 `TEXT` 和 `VARCHAR(n)` 底层存储和性能完全一样（长度校验可按需用 `CHECK` 约束） |

---

## 三、高频实用 SQL 语法（对比 MySQL）

### 1. UPSERT（存在则更新，不存在则插入）
MySQL 用 `ON DUPLICATE KEY UPDATE`，PG 用更清晰、可精确指定冲突键的 **`ON CONFLICT`**：
```sql
INSERT INTO user_stats (user_id, login_count, last_login_at)
VALUES (1001, 1, NOW())
ON CONFLICT (user_id)
DO UPDATE SET
  login_count = user_stats.login_count + 1,
  last_login_at = EXCLUDED.last_login_at; -- EXCLUDED 代表本次想插入的新值

-- 如果冲突时什么都不做（类似 MySQL INSERT IGNORE）：
INSERT INTO tags (name) VALUES ('k8s') ON CONFLICT (name) DO NOTHING;
```

### 2. `RETURNING`（写入同时直接返回结果，省一次 SELECT！）
```sql
-- 插入后立刻拿到生成的 id 和创建时间
INSERT INTO orders (user_id, amount)
VALUES (42, 199.00)
RETURNING id, created_at;

-- 原子扣减库存并返回剩余库存
UPDATE products
SET stock = stock - 1
WHERE id = 10 AND stock > 0
RETURNING id, stock;
```

### 3. `DISTINCT ON`（分组取每组第一条，极其优雅！）
需求：查每个用户**最新的一笔订单**。在 MySQL 里通常要写子查询或 `ROW_NUMBER()` 窗口函数，PG 一句搞定：
```sql
SELECT DISTINCT ON (user_id)
  user_id, id AS order_id, amount, created_at
FROM orders
ORDER BY user_id, created_at DESC;
```

### 4. 其他日常写法小差异

```sql
-- 1. 字符串拼接用 ||（不用 CONCAT 也可以，但注意 NULL 拼接会变 NULL，或用 CONCAT_WS）
SELECT first_name || ' ' || last_name FROM users;

-- 2. 大小写不敏感模糊匹配用 ILIKE（PG 默认 LIKE 是区分大小写的！）
SELECT * FROM users WHERE email ILIKE '%gmail.com';

-- 3. 类型强制转换用 ::（非常简洁）
SELECT '2026-12-08'::date, '123'::int, NOW()::timestamptz;

-- 4. 分页（不支持 MySQL 的 LIMIT 20, 10，必须写 OFFSET）
SELECT * FROM orders ORDER BY id DESC LIMIT 10 OFFSET 20;
```

---

## 四、PG 生态最常用的 4 个扩展插件

PG 之所以被称为“全能型数据库”，很大程度靠极其丰富的 `CREATE EXTENSION` 插件体系：

| 插件 | 核心能力 | 典型场景 |
|---|---|---|
| **`pg_stat_statements`** | 统计所有 SQL 执行次数与耗时 | **所有生产库必装**，慢查询分析基石 |
| **`pgvector`** | 原生向量类型与 HNSW / IVFFlat 相似度索引 | **AI / RAG 应用**，无需额外维护独立向量库 |
| **`pg_trgm`** | 三元组分词 + GIN 索引 | 加速 `LIKE '%关键词%'` 前后模糊匹配（秒杀全表扫描） |
| **`PostGIS`** | 地理空间计算与索引 | 外卖/打车“附近 3 公里”、电子围栏判断 |

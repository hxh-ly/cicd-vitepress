# 进阶实战与生产最佳实践

> 掌握了前面 4 篇，日常 80% 的部署、更新、排障已经完全够用。本篇补充**生产环境稳定性、弹性伸缩、多环境管理与安全管控**的核心进阶知识。

---

## 一、其他常用工作负载（不只是 Deployment）

| 工作负载 | 核心特征 | 典型场景 |
|---|---|---|
| **StatefulSet** | Pod 有固定编号（`mysql-0`, `mysql-1`）、固定 DNS 域名、每个副本挂载独立 PVC，按顺序启停 | MySQL 主从、Redis 集群、Kafka、ZooKeeper（注：中小团队生产更推荐直接买云数据库 RDS，减少运维风险） |
| **DaemonSet** | 自动在**每一台节点**上只跑 1 个 Pod，新节点加入集群时自动补跑 | 日志采集（Fluent Bit / Filebeat）、监控指标采集（Node Exporter）、网络插件 |
| **Job** | 跑完即停止（状态 `Completed`），失败可自动重试 | 数据库 Schema Migration、一次性数据清洗脚本 |
| **CronJob** | 按 Cron 表达式定时创建 Job | 每日凌晨对账、定时清理过期数据、数据库定时备份 |

### CronJob 实用示例（每天凌晨 2 点执行）

```yaml
apiVersion: batch/v1
kind: CronJob
metadata:
  name: nightly-cleanup
  namespace: erp-prod
spec:
  schedule: "0 2 * * *"
  concurrencyPolicy: Forbid        # 上一次还没跑完时，禁止并发启动新的
  successfulJobsHistoryLimit: 3    # 保留最近 3 次成功记录
  failedJobsHistoryLimit: 3        # 保留最近 3 次失败记录方便排查
  jobTemplate:
    spec:
      backoffLimit: 2              # 失败最多重试 2 次
      template:
        spec:
          restartPolicy: OnFailure
          containers:
            - name: cleanup
              image: registry.cn-hangzhou.aliyuncs.com/my-org/erp-jobs:v1.0.0
              command: ["node", "scripts/cleanup.js"]
```

---

## 二、弹性伸缩与高可用保障

### 1. HPA（HorizontalPodAutoscaler：水平自动扩缩容）

根据 CPU/内存使用率自动增减 Deployment 副本数（前提：集群装了 `metrics-server`，且 Pod 配置了 `resources.requests`）：

```yaml
apiVersion: autoscaling/v2
kind: HorizontalPodAutoscaler
metadata:
  name: rule-engine-hpa
  namespace: erp-prod
spec:
  scaleTargetRef:
    apiVersion: apps/v1
    kind: Deployment
    name: rule-engine
  minReplicas: 2
  maxReplicas: 10
  metrics:
    - type: Resource
      resource:
        name: cpu
        target:
          type: Utilization
          averageUtilization: 70 # 平均 CPU 使用率超过 request 的 70% 时自动扩容
```

查看自动扩缩容状态：`kubectl get hpa -n erp-prod`。

### 2. Pod 反亲和性（避免所有副本挤在同一台机器）

如果你起了 2 个副本，但正好都调度到了 Node A，一旦 Node A 宕机服务依然全挂。通过 `podAntiAffinity` 让 K8s 尽量把同一应用的副本打散到不同节点：

```yaml
spec:
  template:
    spec:
      affinity:
        podAntiAffinity:
          preferredDuringSchedulingIgnoredDuringExecution: # 软约束：尽量打散，实在没节点也能调度
            - weight: 100
              podAffinityTerm:
                labelSelector:
                  matchLabels:
                    app: rule-engine
                topologyKey: kubernetes.io/hostname
```

### 3. PDB（PodDisruptionBudget：防误操作/节点维护中断）

做节点维护（`kubectl drain`）时，保证至少有指定数量的副本处于可用状态：

```yaml
apiVersion: policy/v1
kind: PodDisruptionBudget
metadata:
  name: rule-engine-pdb
  namespace: erp-prod
spec:
  minAvailable: 1 # 至少保留 1 个健康副本
  selector:
    matchLabels:
      app: rule-engine
```

---

## 三、调度控制（指定 Pod 跑在哪些节点）

生产中常有需求：比如把 AI 推理服务调度到带 GPU 的节点，把普通业务隔离开。常见三种手段：

1. **NodeSelector（最简单）**：先给节点打标签 `kubectl label nodes node-gpu gpu=true`，Pod 里写：
   ```yaml
   nodeSelector:
     gpu: "true"
   ```
2. **Taints & Tolerations（污点与容忍）**：给 GPU 节点打上污点，防止普通业务跑上来抢资源；只有声明了对应 `tolerations` 的 AI Pod 才能调度上去。
   ```bash
   # 给节点打污点
   kubectl taint nodes node-gpu dedicated=gpu:NoSchedule
   ```
3. **NodeAffinity（节点亲和性）**：NodeSelector 的增强版，支持“硬要求（required）”与“软偏好（preferred）”，支持 `In / NotIn / Exists` 等表达式。

---

## 四、多环境配置管理：Kustomize vs Helm

当你的项目有了 `dev`、`staging`、`prod` 三套环境，把同一份 YAML 复制三份改来改去很快会失控。K8s 生态有两大主流方案：

| 工具 | 核心理念 | 适用场景 |
|---|---|---|
| **Kustomize**（`kubectl` 原生内置） | **无模板、声明式覆盖（Base + Overlay）**。维护一份公共 `base/`，各环境只需写差异补丁 `overlays/prod/` | **自研业务微服务的多环境部署**（最推荐，无侵入、易读、直接 `kubectl apply -k overlays/prod`） |
| **Helm**（K8s 的 npm / apt） | **包管理 + Go Template 模板渲染**（Chart + `values.yaml`） | **安装第三方中间件**（如 Redis、Prometheus、Ingress-Nginx、Cert-Manager）或对外分发复杂应用 |

> 日常最佳实践：**装开源中间件用 Helm，发自己公司的业务代码用 Kustomize**。

### Kustomize 典型目录结构

```text
k8s/
├── base/                    # 公共基础配置
│   ├── kustomization.yaml
│   ├── deployment.yaml
│   └── service.yaml
└── overlays/
    ├── dev/                 # 开发环境差异（如 replicas: 1, dev 域名）
    │   ├── kustomization.yaml
    │   └── patch-replicas.yaml
    └── prod/                # 生产环境差异（如 replicas: 3, 更高内存 limit）
        ├── kustomization.yaml
        └── patch-replicas.yaml
```

一键部署生产环境：
```bash
kubectl apply -k k8s/overlays/prod
```

---

## 五、权限、配额与安全基础

### 1. RBAC 权限模型（最小权限原则）

核心四件套：`Subject`（谁：User / ServiceAccount） + `Role / ClusterRole`（能干什么：get/list/watch pods） + `RoleBinding / ClusterRoleBinding`（绑定关系）。

- 给 CI/CD 机器人账号分配权限时，**不要直接给集群最高管理员 `cluster-admin`**，而是只授予目标 Namespace 下的 `Deployment / Service / ConfigMap` 读写权限。

### 2. ResourceQuota & LimitRange（防止单个服务吃光集群）

- **`ResourceQuota`**：限制整个 Namespace 的总预算（例如 `erp-dev` 环境总共最多用 8 核 CPU、16Gi 内存、50 个 Pod）。
- **`LimitRange`**：给 Namespace 里**忘了写 `resources`** 的容器自动补上默认的 `requests` 和 `limits`。

---

## 六、生产上线前 Checklist（日常够用避坑清单）

每次新服务上线 K8s 前，花 1 分钟核对这 8 项，能避开 90% 的线上事故：

- [ ] **镜像版本固定**：使用具体版本号或 Commit SHA，不用 `:latest`。
- [ ] **配置了 `resources.requests` 和 `limits`**：防止单个服务内存泄漏拖垮整台宿主机。
- [ ] **配置了 `readinessProbe`（就绪探针）**：确保滚动发布时零 502。
- [ ] **配置了 `livenessProbe`（存活探针）**：且探针只检查自身进程存活，不强依赖外部 DB/Redis。
- [ ] **配置了优雅停机**：`preStop: sleep 5` + 代码监听 `SIGTERM` 停止接新请求并排空存量连接。
- [ ] **副本数 `replicas >= 2`**：并尽量配置 `podAntiAffinity` 打散到不同节点。
- [ ] **敏感信息走 Secret**：不把数据库密码、JWT Key 硬编码进镜像或 ConfigMap。
- [ ] **日志输出到 stdout/stderr**：不要往容器本地磁盘疯狂写文件（会撑爆磁盘触发 `DiskPressure`），统一由采集器收集标准输出。

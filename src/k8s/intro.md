# K8s 介绍与核心概念

> 一句话理解 Kubernetes（K8s）：**它是容器时代的“分布式操作系统”——你只管声明“应用应该长什么样”，K8s 负责自动调度、拉起、自愈、扩缩容和零停机发布。**

---

## 一、为什么需要 K8s？

从单机部署到云原生，应用部署大致经历了三个阶段：

| 阶段 | 代表方式 | 解决的问题 | 遇到的痛点 |
|---|---|---|---|
| **裸机 / 虚拟机** | 直接装环境 + PM2 / systemd | 能跑起来 | 环境不一致（“我本地明明好的”）、扩缩容慢、资源利用率低 |
| **单机容器** | Docker + Docker Compose | 打包与环境一致、启动快 | 跨多台机器编排困难、机器挂了不会自动漂移、零停机滚动更新麻烦 |
| **容器编排** | **Kubernetes (K8s)** | **多机集群统一调度、自愈、弹性伸缩、服务发现、声明式发布** | 学习曲线陡峭、概念多 |

在日常业务开发与运维中，K8s 真正帮我们解决的 5 个核心痛点：

1. **故障自愈（Self-healing）**：容器挂了自动重启；整台机器挂了，自动把上面的业务重新调度到其他健康节点。
2. **滚动发布与秒级回滚**：新版本逐步替换旧版本，结合健康检查确保零停机；发现线上 Bug 一条命令回滚。
3. **服务发现与负载均衡**：Pod 的 IP 会随时变，通过 `Service` 提供固定内网域名和负载均衡，调用方无需关心后端在哪台机器。
4. **配置与镜像解耦**：代码镜像只打一次，开发/测试/生产环境通过 `ConfigMap` 和 `Secret` 注入不同配置。
5. **弹性扩缩容**：大促或流量突增时，一条命令或根据 CPU/内存自动扩容副本数，高峰过后自动缩容省钱。

---

## 二、一张图建立心智模型

初学者最容易迷失在 K8s 的几十种资源对象里。其实日常开发部署 **80% 的场景只围着 6 个核心对象转**：

> **Deployment 管“生杀”（启停、副本数、滚动升级），Pod 管“干活”（跑业务容器），Service 管“找人”（内部稳定访问入口），Ingress 管“接客”（外部域名/路径路由），ConfigMap/Secret 管“参数”（配置与密钥）。**

```mermaid
flowchart LR
    User["用户浏览器 / 客户端"] --> Ingress["Ingress / Traefik\n(七层域名与路径路由)"]
    Ingress --> Service["Service\n(稳定虚拟 IP 与负载均衡)"]
    Service --> Pod1["Pod 1\n(业务容器)"]
    Service --> Pod2["Pod 2\n(业务容器)"]
    Deploy["Deployment\n(管副本数 / 滚动更新 / 自愈)"] -. 控制 .-> Pod1
    Deploy -. 控制 .-> Pod2
    CM["ConfigMap / Secret\n(环境变量 / 配置文件)"] -. 注入 .-> Pod1
    CM -. 注入 .-> Pod2
```

### 核心层级关系

```text
Cluster（集群：多台服务器组成的资源池）
 └── Namespace（命名空间：按环境或项目逻辑隔离，如 erp-dev / erp-prod）
      ├── Ingress（外部流量入口规则）
      ├── Service（内部统一访问入口与负载均衡）
      ├── ConfigMap / Secret（配置与密钥）
      └── Deployment（无状态应用控制器）
           └── ReplicaSet（副本集，Deployment 自动管理，一般不手写）
                └── Pod（最小调度单元，里面跑着 1 个或多个容器）
```

---

## 三、K8s 与 K3s 怎么选？

在实际项目中经常会遇到 **K8s** 和 **K3s**：

- **标准 K8s（kubeadm / 托管 ACK、EKS）**：功能完整，适合中大型集群或直接买云厂商托管版（阿里云 ACK、腾讯云 TKE、AWS EKS）。
- **K3s（轻量级 K8s）**：完全兼容标准 K8s API，但把所有控制面组件打包成一个极小的二进制文件（内存占用仅几百 MB），默认内置 **Traefik（Ingress Controller）**、**CoreDNS**、**Local Path 存储**，非常适合：
  - 个人/小团队 1~5 台云服务器的轻量生产环境；
  - 测试环境、边缘计算、本地开发机。

> 日常使用的 `kubectl` 命令、YAML 写法在 K8s 和 K3s 中 **99% 完全一致**，学会一套通吃两边。

---

## 四、日常够用的学习路线图

K8s 生态极其庞大，**千万不要一开始就啃底层源码、CNI 网络插件开发或写 Operator**。按照“二八定律”，分三阶段掌握最高效：

### 第一阶段：日常够用（必学，覆盖 80% 工作场景）
- **核心概念与架构**：看懂集群组件怎么协作、流量怎么进到 Pod（本篇 + [核心架构与运行原理](./system-architecture)）。
- **核心 YAML 编写**：能独立写出规范的 `Deployment`、`Service`、`Ingress`、`ConfigMap`、`Secret`（[核心配置与 YAML 实战](./config)）。
- **部署与发布更新**：会初始化集群、部署服务、滚动升级、回滚、扩缩容（[初始化、部署与发布更新](./deploy-init)）。
- **高频排障**：遇到 `Pending` / `ImagePullBackOff` / `CrashLoopBackOff` / `OOMKilled` / 访问不通时，知道怎么快速定位（[日常排障指南](./troubleshooting)）。

### 第二阶段：生产稳健（进阶，覆盖 15% 场景）
- **其他工作负载**：`StatefulSet`（有状态服务）、`DaemonSet`（节点守护）、`CronJob`（定时任务）。
- **高可用与弹性**：探针调优、优雅停机、`HPA` 自动扩缩容、`PDB` 与反亲和性调度。
- **多环境配置与包管理**：`Kustomize`、`Helm`。
- **安全与配额**：`RBAC`、`ResourceQuota`、`LimitRange`（[进阶实战与生产最佳实践](./advanced)）。

### 第三阶段：按需深入（遇到再学）
- 可观测性体系（Prometheus + Grafana + Loki/EFK）
- GitOps（ArgoCD）
- Service Mesh（Istio）
- 自定义控制器与 Operator 开发

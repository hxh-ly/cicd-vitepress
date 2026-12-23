# 核心架构与运行原理

> **Deployment 管“生杀”（管 Pod 启停升级），Pod 管“干活”（跑代码），Service 管“找人”（稳定访问）。**

---

## 一、K8s 集群架构总览

一个标准的 K8s 集群由两类节点组成：

- **Control Plane（控制平面 / Master 节点）**：集群的“大脑”，负责决策、调度、状态存储与对外提供 API。
- **Worker Node（工作节点）**：集群的“手脚”，负责真正运行业务容器（Pod）。

```mermaid
flowchart TB
    User["kubectl / CI-CD / Dashboard"] --> APIServer

    subgraph ControlPlane["Control Plane（控制平面）"]
        APIServer["kube-apiserver\n(唯一入口 / 认证鉴权)"]
        ETCD[("etcd\n(集群唯一持久化状态库)")]
        Scheduler["kube-scheduler\n(负责挑选把 Pod 放到哪个 Node)"]
        CM["kube-controller-manager\n(控制循环：维持期望状态)"]

        APIServer <--> ETCD
        Scheduler <--> APIServer
        CM <--> APIServer
    end

    subgraph Node1["Worker Node 1"]
        Kubelet1["kubelet\n(节点管家，启停容器与探针检查)"]
        KubeProxy1["kube-proxy\n(维护 Service 转发规则)"]
        CRI1["Container Runtime\n(containerd)"]
        Pod1A["Pod A"]
        Pod1B["Pod B"]

        Kubelet1 --> CRI1
        CRI1 --> Pod1A
        CRI1 --> Pod1B
    end

    subgraph Node2["Worker Node 2"]
        Kubelet2["kubelet"]
        KubeProxy2["kube-proxy"]
        CRI2["Container Runtime\n(containerd)"]
        Pod2A["Pod C"]

        Kubelet2 --> CRI2
        CRI2 --> Pod2A
    end

    APIServer <--> Kubelet1
    APIServer <--> Kubelet2
    APIServer <--> KubeProxy1
    APIServer <--> KubeProxy2
```

### 各组件职责速记

| 所在位置 | 组件名 | 核心职责（通俗理解） |
|---|---|---|
| Control Plane | `kube-apiserver` | **集群唯一入口**。所有 `kubectl` 命令和组件间通信都必须经过它，负责认证、鉴权、准入控制和读写 etcd。 |
| Control Plane | `etcd` | **集群数据库**。分布式键值存储，保存整个集群的所有配置与当前状态（k3s 默认用嵌入式 SQLite/etcd 替代）。 |
| Control Plane | `kube-scheduler` | **调度器**。盯着“还没分配节点的 Pod”，根据 CPU/内存剩余、亲和性、污点等打分，决定把 Pod 放到哪台 Worker Node。 |
| Control Plane | `kube-controller-manager` | **控制器大管家**。内置各种控制器（Deployment、Node、Endpoints 等），不断对比“期望状态”和“实际状态”，不一致就自动修复。 |
| Worker Node | `kubelet` | **节点包工头**。驻留在每台 Node 上，监听分配到本机的 Pod，调用 containerd 创建/销毁容器，执行健康检查探针，并定期上报节点与 Pod 状态。 |
| Worker Node | `kube-proxy` | **节点网络规则员**。监听 Service 和 Endpoints 变化，在宿主机上维护 iptables / IPVS 规则，实现 Service 的负载均衡转发。 |
| Worker Node | `containerd` | **容器运行时（CRI）**。真正负责拉取镜像、创建并运行 Linux 容器的底层引擎（K8s 1.24+ 已移除内置 dockershim，改用 containerd）。 |

---

## 二、核心设计思想：声明式 API 与控制循环

理解 K8s 最关键的一点，就是理解 **声明式（Declarative）** 和 **控制循环（Reconcile Loop）**：

- **命令式**：“请帮我启动 3 个容器，如果第 2 个挂了，我再手动写脚本拉一个。”
- **声明式**：“我期望 `rule-engine` 始终运行 **3 个副本**。”——你只需把期望写入 YAML 提交给 `kube-apiserver`，后续一切由控制器接管。

### 一次 `kubectl apply -f deploy.yaml` 背后发生了什么？

```mermaid
sequenceDiagram
    participant U as kubectl
    participant API as kube-apiserver
    participant ETCD as etcd
    participant CM as Controller Manager
    participant SCH as kube-scheduler
    participant KL as kubelet (Worker Node)
    participant CRI as containerd

    U->>API: 1. 提交 Deployment YAML（replicas: 2）
    API->>ETCD: 2. 校验通过，写入 Deployment 期望状态
    CM->>API: 3. Deployment Controller 监听到变更，创建 ReplicaSet
    CM->>API: 4. ReplicaSet Controller 创建 2 个 Pod 记录（此时 nodeName 为空）
    SCH->>API: 5. Scheduler 监听到未调度的 Pod，选定最合适的 Node 并回写 nodeName
    KL->>API: 6. 目标节点 kubelet 监听到有 Pod 分配给自己
    KL->>CRI: 7. 调用 containerd 拉取镜像并启动容器
    KL->>API: 8. 上报 Pod 状态为 Running & Ready
```

> 这条链路非常重要：**排障时几乎每一步异常都能对应到链路中的某个组件**（例如一直 `Pending` 多半卡在第 5 步调度器；一直 `ImagePullBackOff` 卡在第 7 步拉镜像）。

---

## 三、网络与流量链路详解

### 1. 集群内部访问（Service + CoreDNS）

Pod 销毁重建后 IP 会变，所以应用之间**不要写死 Pod IP**，而是通过 `Service` 访问：

- `Service` 通过 `selector`（标签选择器）动态维护一份健康 Pod IP 列表（叫做 `Endpoints` / `EndpointSlice`）。
- 集群内置 `CoreDNS`，自动为每个 Service 分配内部域名：
  - 同 Namespace 访问：`http://<service-name>:<port>`
  - 跨 Namespace 访问：`http://<service-name>.<namespace>.svc.cluster.local:<port>`

### 2. 外部流量如何进入集群？（Ingress + Traefik）

> `ingress.yaml` 只是一份存进 K8s 里的**“路由规则配置单”**（相当于 `nginx.conf` 里的 `server` / `location` 规则），真正干活监听 80/443 端口的是 **Ingress Controller**（如集群里的 `traefik` 或 `ingress-nginx` Pod）！

#### 以 K3s 默认自带的 Traefik 为例

**Traefik = Ingress Controller（入口控制器）**：云原生反向代理/负载均衡，**专门监听 K8s API，自动发现 Service 和 Ingress 规则，动态热更新路由**。

集群中真正干活的实体（`kubectl get pods -A` 可见）：
- `traefik-xxxxxxxxxx-xxxxx`（位于 `kube-system`）：真正跑着的七层反向代理网关（与 Nginx 同类）。
- `svclb-traefik-*`（K3s 的 Klipper LB）：把宿主机的 `80 / 443` 端口绑定并导流进 `traefik` Pod。

三者协作关系：**Ingress（规则单） + Ingress Controller（干活的网关 Traefik/Nginx） + Service（内部微服务的门牌号）**。

#### 完整流量链路

```mermaid
flowchart LR
    Client["用户浏览器\nhttp://domain/api/..."] --> HostPort["宿主机 80/443 端口\n(svclb-traefik / 云 LB)"]
    HostPort --> Traefik["Ingress Controller\n(traefik Pod, kube-system)"]
    Traefik -->|"查 Ingress 规则匹配域名/路径"| Svc["Service\n(gateway-svc:8000)"]
    Svc -->|"负载均衡转发到 Endpoints"| Pod["业务 Pod\n(gateway Pod IP:containerPort)"]
```

```text
浏览器访问 http://<机器公网IP或域名>/api/...
  ──▶ 宿主机 80/443 端口 (svclb-traefik)
  ──▶ traefik Pod（查 ingress.yaml / IngressRoute 路由规则）
  ──▶ gateway-svc:8000（Service，或直接转发到后端就绪的 gateway Pod IP）
```

---

## 四、K8s 常用 Kind（资源类型）速查表

日常开发与运维中会接触到的核心资源对象汇总：

| Kind | 中文名称 | 核心作用 | 归属大类 | 日常频率 |
|---|---|---|---|---|
| `Pod` | 容器组 | K8s 最小调度单元，跑一个或多个紧密耦合的容器（共享网络与存储） | 工作负载 | 极高 |
| `Deployment` | 部署 | 管理无状态应用，负责副本数维持、滚动更新、回滚（底层管理 ReplicaSet） | 工作负载 | 极高 |
| `StatefulSet` | 有状态集 | 管理有状态应用（数据库、MQ、Redis），提供稳定网络标识与独立持久存储 | 工作负载 | 中 |
| `DaemonSet` | 守护集 | 确保每个（或指定）节点都跑一个 Pod（日志采集 Fluentd、监控 NodeExporter） | 工作负载 | 中 |
| `Job` | 任务 | 一次性任务，跑完成功即结束（数据迁移、批处理） | 工作负载 | 中 |
| `CronJob` | 定时任务 | 按 Cron 表达式周期性创建 Job（类似 Linux crontab） | 工作负载 | 中 |
| `ReplicaSet` | 副本集 | 维持指定数量 Pod，Deployment 底层依赖，一般不直接手写 | 工作负载 | 低（自动管） |
| `Service` | 服务 | 一组 Pod 的统一访问入口与四层负载均衡 | 网络 | 极高 |
| `Ingress` | 入口 | 七层 HTTP/HTTPS 路由规则（按域名、路径转发到对应 Service） | 网络 | 极高 |
| `NetworkPolicy` | 网络策略 | Pod 之间的网络访问防火墙规则（白名单隔离） | 网络 | 低 |
| `ConfigMap` | 配置字典 | 存放非敏感配置（配置文件、环境变量） | 配置 & 密钥 | 极高 |
| `Secret` | 密钥 | 存放敏感数据（密码、Token、TLS 证书、镜像拉取密钥 `acr-secret`） | 配置 & 密钥 | 极高 |
| `PersistentVolume (PV)` | 持久卷 | 集群层面的实际存储资源（云盘、NFS、本地盘） | 存储 | 中 |
| `PersistentVolumeClaim (PVC)` | 持久卷声明 | Pod 申请存储的“申请单”，自动绑定合适的 PV | 存储 | 中 |
| `StorageClass` | 存储类 | 动态供给 PV 的模板（有了它只需写 PVC，不用手动提前建 PV） | 存储 | 中 |
| `HPA` | 水平自动扩缩容 | 根据 CPU / 内存 / 自定义指标自动调整 Deployment 副本数 | 弹性伸缩 | 中 |
| `Namespace` | 命名空间 | 逻辑资源隔离，用于区分多环境（dev/prod）或多项目 | 集群基础 | 极高 |
| `Node` | 节点 | 集群物理机/虚拟机（Control Plane / Worker），由集群管理，不能 apply 创建 | 集群基础 | 高 |
| `ServiceAccount` | 服务账号 | Pod 内部访问 K8s API Server 时使用的身份 | RBAC 权限 | 中 |
| `Role` / `RoleBinding` | 角色 / 绑定 | 单个 Namespace 内的权限规则及其绑定 | RBAC 权限 | 低 |
| `ClusterRole` / `ClusterRoleBinding` | 集群角色 / 绑定 | 跨 Namespace 的集群全局权限规则及其绑定 | RBAC 权限 | 低 |
| `LimitRange` | 资源限额 | 限制 Namespace 内单个 Pod/容器默认的 CPU/内存上下限 | 资源管控 | 低 |
| `ResourceQuota` | 资源配额 | 限制整个 Namespace 可使用的总 CPU、总内存、总 Pod 数量上限 | 资源管控 | 低 |


## 附
### ESSD云盘
> **高性能 SSD 类型的云硬盘，专门给数据库这种随机读写很重的业务用，K8s 里可以作为 PV 底层存储，PVC 来申请它**

和 K8s PVC/PV 的关系
```
ESSD云盘（阿里云底层资源） ← StorageClass自动创建PV ← PVC（你的申请单） ← Deployment挂载volume
```

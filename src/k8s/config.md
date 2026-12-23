# 核心配置与 YAML 实战

> 掌握 K8s 日常开发的秘诀：**不用死背 YAML，但要看懂四件套结构和 5 个高频资源的核心字段，手里有一套可直接复用的生产模板。**

---

## 一、所有 K8s YAML 的通用骨架（四件套）

无论写哪种资源，顶层永远是这 4 个字段：

```yaml
apiVersion: apps/v1     # 1. API 分组与版本（Pod/Service/ConfigMap 用 v1；Deployment 用 apps/v1；Ingress 用 networking.k8s.io/v1）
kind: Deployment        # 2. 资源类型
metadata:               # 3. 元数据：名字、命名空间、标签、注解
  name: rule-engine
  namespace: erp-prod
  labels:
    app: rule-engine
spec:                   # 4. 期望状态（核心配置区，每种 Kind 不同）
  ...
```

> 小技巧：记不住某个字段怎么写时，不用翻半天网页，直接用 `kubectl explain deployment.spec.strategy` 在终端看官方字段说明。

---

## 二、Deployment 完整实战模板与字段详解

### 1. 生产可用模板（带探针、资源限制、配置注入、优雅停机）

```yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: rule-engine
  namespace: erp-prod
  labels:
    app: rule-engine
spec:
  replicas: 2
  revisionHistoryLimit: 5 # 保留最近 5 个历史版本，供回滚使用
  strategy:
    type: RollingUpdate   # 滚动更新（默认）；另一种是 Recreate（先全删再建，会短暂中断）
    rollingUpdate:
      maxSurge: 1         # 升级时最多多起 1 个新 Pod
      maxUnavailable: 0   # 升级时保证 0 个不可用（零停机发布）
  selector:
    matchLabels:
      app: rule-engine    # 必须与下方 template.metadata.labels 完全匹配！
  template:
    metadata:
      labels:
        app: rule-engine  # 给 Pod 打标签，供 Deployment 和 Service 匹配
    spec:
      imagePullSecrets:
        - name: acr-secret # 私有镜像仓库（如阿里云 ACR）拉取凭证
      terminationGracePeriodSeconds: 30 # 优雅停机最大等待时间（秒）
      containers:
        - name: rule-engine
          image: registry.cn-hangzhou.aliyuncs.com/my-org/rule-engine:v1.2.0
          imagePullPolicy: IfNotPresent # 固定版本 tag 用 IfNotPresent；开发用 latest 时用 Always
          ports:
            - containerPort: 8002
          # 批量注入环境变量
          envFrom:
            - configMapRef:
                name: rule-engine-config
            - secretRef:
                name: rule-engine-secret
          # 单独注入单个环境变量（可覆盖 envFrom）
          env:
            - name: NODE_ENV
              value: "production"
          # 资源预留与上限（生产必配！）
          resources:
            requests:
              cpu: "100m"    # 0.1 核，调度器看这个值决定节点能不能放下
              memory: "256Mi"
            limits:
              cpu: "500m"    # 0.5 核，超了会被 CPU 限流（Throttling）
              memory: "512Mi" # 超了会被直接杀掉（OOMKilled）
          # 启动探针（可选，启动特别慢的应用如 Java 建议加，保护期间不触发 liveness）
          startupProbe:
            httpGet:
              path: /health
              port: 8002
            failureThreshold: 30
            periodSeconds: 5
          # 就绪探针：不通过时，从 Service 后端摘除流量（但不会重启 Pod）
          readinessProbe:
            httpGet:
              path: /health
              port: 8002
            initialDelaySeconds: 5
            periodSeconds: 10
            failureThreshold: 3
          # 存活探针：不通过时，kubelet 直接重启容器
          livenessProbe:
            httpGet:
              path: /health
              port: 8002
            initialDelaySeconds: 15
            periodSeconds: 20
            failureThreshold: 3
          # 优雅关闭钩子：收到删除信号先等几秒，等 Service/Ingress 流量切走再停进程
          lifecycle:
            preStop:
              exec:
                command: ["sh", "-c", "sleep 5"]
          # 容器内挂载路径
          volumeMounts:
            - name: jwt-keys
              mountPath: /app/keys
              readOnly: true
      # Pod 级别卷定义
      volumes:
        - name: jwt-keys
          secret:
            secretName: erp-jwt-keys
```

### 2. Deployment 核心字段速查

| 字段 | 含义与避坑要点 |
|---|---|
| `spec.replicas` | 副本数量。生产无状态服务建议至少 `2` 个，避免单点故障。 |
| `spec.strategy` | 更新策略：`RollingUpdate`（滚动更新） / `Recreate`（先删再建）。 |
| `spec.selector.matchLabels` | 选择器，必须和 `spec.template.metadata.labels` 对齐，且**创建后不可修改**。 |
| `imagePullSecrets` | 拉取私有镜像仓库的密钥（如阿里云 ACR 的 `acr-secret`）。 |
| `image` | 镜像地址 + tag。**生产严禁长期用 `:latest`**，推荐用 Git Commit SHA 或语义化版本号（如 `v1.2.3`）。 |
| `imagePullPolicy` | `Always`（每次拉取）、`IfNotPresent`（本地没有才拉）、`Never`。 |
| `resources.requests` | **调度依据**：决定 Pod 能放到哪台机器；写太大会导致一直 `Pending`。 |
| `resources.limits` | **硬上限**：CPU 超限会变慢（限流），内存超限会直接被杀（`OOMKilled`）。 |
| `readinessProbe` | **就绪探针**：判断能否接流量；失败会从 Service 摘流，**不重启**。 |
| `livenessProbe` | **存活探针**：判断进程死没死锁；失败直接**重启容器**。注意不要在 liveness 里检查下游数据库，否则 DB 抖动会导致全站 Pod 雪崩重启！ |
| `lifecycle.preStop` | 删除 Pod 前的钩子：先 `sleep 3~5s` 让 kube-proxy/Traefik 完成摘流，避免线上出现 502。 |

---

## 三、Service 配置与端口概念

Service 为一组动态变化的 Pod 提供固定的访问入口和负载均衡。

### 1. 通用模板

```yaml
apiVersion: v1
kind: Service
metadata:
  name: rule-engine-svc
  namespace: erp-prod
spec:
  type: ClusterIP       # 默认值，仅集群内部可访问
  selector:
    app: rule-engine    # 必须匹配目标 Pod 的 labels！
  ports:
    - name: http
      protocol: TCP
      port: 8002        # Service 自身暴露的端口
      targetPort: 8002  # 后端 Pod 容器实际监听的端口（对应 containerPort）
```

### 2. 端口概念区分（极易混淆）

| 端口字段 | 归属谁 | 说明 |
|---|---|---|
| `port` | Service 自身 | 集群内部其他服务调用时填的端口，例如 `http://rule-engine-svc.erp-prod.svc.cluster.local:8002` |
| `targetPort` | 后端 Pod 容器 | 流量最终转发到的容器监听端口（必须和代码里 `app.listen(port)` 一致） |
| `nodePort` | 宿主机节点 | 仅当 `type: NodePort` 时有效，范围默认 `30000-32767`，通过 `宿主机IP:nodePort` 访问 |

### 3. 四种 Service 类型选型

| 类型 | 适用场景 |
|---|---|
| `ClusterIP`（最常用） | **默认类型**，仅集群内访问。绝大多数业务微服务都用它，外部流量统一走 Ingress。 |
| `NodePort` | 在每台节点开一个 `30000-32767` 端口暴露服务。适合测试环境临时暴露，不建议生产直接暴露。 |
| `LoadBalancer` | 云厂商（阿里云/AWS）自动买一个公网 SLB 绑定到该 Service；K3s 下默认由 Klipper LB 绑定宿主机端口。 |
| `Headless` (`clusterIP: None`) | 不分配虚拟 IP，DNS 直接返回所有后端 Pod 的真实 IP，常配合 `StatefulSet` 使用。 |

---

## 四、Ingress 与 Traefik IngressRoute

### 1. 标准 K8s Ingress（通用，Nginx / Traefik 均支持）

```yaml
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: erp-ingress
  namespace: erp-prod
spec:
  ingressClassName: traefik # 如果是 Nginx Ingress 则填 nginx
  tls:
    - hosts:
        - api.example.com
      secretName: example-tls-secret # 存有 tls.crt 和 tls.key 的 Secret
  rules:
    - host: api.example.com
      http:
        paths:
          - path: /api
            pathType: Prefix
            backend:
              service:
                name: gateway-svc
                port:
                  number: 8000
```

### 2. Traefik 原生 IngressRoute（K3s 常用）

如果需要用到 Traefik 的高级特性（如 StripPrefix 路径重写、自动申请 Let's Encrypt 证书、中间件限流），可以使用 CRD `IngressRoute`：

```yaml
apiVersion: traefik.io/v1alpha1 # 老版本 Traefik v2 为 traefik.containo.us/v1alpha1
kind: IngressRoute
metadata:
  name: erp-ingressroute
  namespace: erp-prod
spec:
  entryPoints:
    - websecure
  routes:
    - match: Host(`api.example.com`)
      kind: Rule
      services:
        - name: erp-service
          port: 3001
  tls:
    certResolver: letsencrypt
```

---

## 五、ConfigMap 与 Secret（配置与密钥管理）

### 1. ConfigMap（非敏感配置）

```yaml
apiVersion: v1
kind: ConfigMap
metadata:
  name: rule-engine-config
  namespace: erp-prod
data:
  LOG_LEVEL: "info"
  API_TIMEOUT: "5000"
  # 也可以直接存整个配置文件，挂载成文件使用
  app.json: |
    {
      "featureFlag": true,
      "maxRetry": 3
    }
```

### 2. Secret（敏感配置）

> 注意：YAML 中的 `data` 字段需要 **Base64 编码**（不是加密！），为了手写方便可以用 `stringData` 写明文，K8s 会自动帮你转成 Base64。

```yaml
apiVersion: v1
kind: Secret
metadata:
  name: rule-engine-secret
  namespace: erp-prod
type: Opaque
stringData:
  DB_PASSWORD: "your-strong-password"
  JWT_SECRET: "your-jwt-secret"
```

### 3. 私有镜像拉取密钥（imagePullSecrets）

对接阿里云 ACR / Docker Hub / Harbor 私有仓库时，推荐直接用命令行创建，避免手算 Base64：

```bash
kubectl create secret docker-registry acr-secret \
  --namespace=erp-prod \
  --docker-server=registry.cn-hangzhou.aliyuncs.com \
  --docker-username=<你的用户名> \
  --docker-password=<你的密码或固定Token>
```

> **重要注意点（热更新行为）**：
> - 通过 **`env` / `envFrom` 环境变量** 注入的 ConfigMap/Secret，修改后**不会自动生效**，必须重启 Pod（`kubectl rollout restart deploy/xxx`）。
> - 通过 **`volumes` 挂载为文件** 的 ConfigMap/Secret（且未使用 `subPath`），修改后约 1 分钟内会自动同步到容器内文件（应用仍需自己重新加载文件）。

---

## 六、存储基础（Volume / PV / PVC / StorageClass）

容器的文件系统是临时的，Pod 重建后容器内写入的文件会全部丢失。需要持久化数据时，理解这几个概念即可：

| 方式 | 生命周期 | 适用场景 |
|---|---|---|
| `emptyDir` | 随 Pod 销毁而清空 | 临时缓存目录、同一个 Pod 内多容器共享临时文件 |
| `hostPath` | 绑定到宿主机某个目录 | 单节点测试、日志采集 Agent 读宿主机 `/var/log`（多节点漂移后数据不在新节点，业务慎用） |
| `PVC` + `StorageClass` | **独立于 Pod 持久存在** | **生产推荐**：文件上传目录、数据库、队列数据。写好 `PVC` 申请容量，`StorageClass` 自动动态创建并绑定 `PV` |

### PVC 申请示例

```yaml
apiVersion: v1
kind: PersistentVolumeClaim
metadata:
  name: app-uploads-pvc
  namespace: erp-prod
spec:
  accessModes:
    - ReadWriteOnce      # 单节点读写（块存储/local-path）；多 Pod 跨节点共享读写需 NFS/NAS 的 ReadWriteMany
  storageClassName: local-path # K3s 默认自带 local-path；云上可填云盘/NAS 的 StorageClass
  resources:
    requests:
      storage: 10Gi
```

在 Deployment 的 `volumes` 中引用该 PVC：

```yaml
volumes:
  - name: uploads
    persistentVolumeClaim:
      claimName: app-uploads-pvc
```

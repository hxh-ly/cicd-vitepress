# 日常排障指南（Troubleshooting）

> 线上出问题不要慌，K8s 排障 90% 的情况都能用**“黄金四步法”**在 3 分钟内定位根因。

---

## 一、黄金排障四步法

```mermaid
flowchart TD
    Start["发现服务异常"] --> Step1["1. kubectl get pods -n ns\n看 STATUS / READY / RESTARTS"]
    Step1 -->|"Pending / ImagePullBackOff\nCreateContainerConfigError"| Step2["2. kubectl describe pod <name>\n拉到最底部看 Events"]
    Step1 -->|"CrashLoopBackOff / Error\nOOMKilled"| Step3["3. kubectl logs <name> --previous\n看崩溃前的业务报错日志"]
    Step1 -->|"Running 且 READY=1/1\n但接口不通 / 502 / 超时"| Step4["4. 查网络链路\nEndpoints -> port-forward -> Ingress"]
    Step3 --> Step5["需要现场验证环境变量/网络?\nkubectl exec -it <name> -- sh"]
```

记住这四条命令的顺序：
1. **`kubectl get pods -n <ns> -o wide`**：先看 Pod 处于什么状态、重启次数、落在哪台节点。
2. **`kubectl describe pod <pod-name> -n <ns>`**：看最底部的 **`Events`**，K8s 几乎会把所有调度失败、拉镜像失败、探针失败、OOM 原因直接写在这里。
3. **`kubectl logs <pod-name> -n <ns>`**（重启过就加 `--previous`）：看容器内应用自己的 stdout/stderr 报错日志。
4. **`kubectl exec -it <pod-name> -n <ns> -- sh`**：进容器查环境变量 `env`、文件挂载、本地端口和连通性。

---

## 二、Pod 常见异常状态全解

### 1. `Pending`（一直卡在等待调度）

**含义**：Pod 还没找到合适的节点落地，根本还没开始拉镜像。

**排查命令**：`kubectl describe pod <pod-name> -n <ns>` 看 `FailedScheduling` 事件。

**常见原因与解法**：
- **节点资源不足**（`Insufficient cpu` / `Insufficient memory`）：检查节点剩余资源 `kubectl describe node <node>`，调小 Pod 的 `resources.requests` 或给集群加节点。
- **PVC 未绑定**（`pod has unbound immediate PersistentVolumeClaims`）：执行 `kubectl get pvc -n <ns>` 和 `kubectl describe pvc <pvc-name>` 检查 StorageClass 是否正常。
- **节点污点（Taints）或亲和性不匹配**：节点打了污点（比如 `node-role.kubernetes.io/control-plane:NoSchedule`）而 Pod 没配 `tolerations`，或者 `nodeSelector` 标签写错。

### 2. `ImagePullBackOff` / `ErrImagePull`（拉镜像失败）

**含义**：节点上 `containerd` 拉取镜像失败并进入退避重试。

**排查命令**：`kubectl describe pod <pod-name> -n <ns>` 看具体报错。

**常见原因与解法**：
- **镜像名或 Tag 拼写错误**：确认仓库里真的有这个 tag（常见于 CI 构建失败没推送成功）。
- **私有仓库鉴权失败**（`unauthorized` / `pull access denied`）：
  - 检查 Deployment 里有没有配 `imagePullSecrets`；
  - 检查 `acr-secret` 是否创建在**同一个 Namespace** 下（Secret 不能跨 Namespace 引用！）；
  - 阿里云 ACR 临时密码过期，重新创建 Secret。
- **网络/镜像源超时**（`i/o timeout` / `TLS handshake timeout`）：节点无法访问 Docker Hub，配置国内镜像加速或把基础镜像同步到阿里云 ACR 私有库。

### 3. `CrashLoopBackOff`（反复启动又崩溃）

**含义**：镜像拉下来了，容器也启动了，但进程很快异常退出，kubelet 不断重启它。

**排查命令**：
```bash
# 关键：加 --previous 看上一次挂掉前的遗言！
kubectl logs <pod-name> -n <ns> --previous --tail=200
```

**常见原因与解法**：
- **应用代码/启动命令报错**：缺少必需环境变量、数据库连不上、端口冲突、语法/依赖错误。
- **存活探针（`livenessProbe`）配太严格**：应用启动需要 30 秒，但 `livenessProbe` 第 10 秒就探测失败把它杀掉了 -> 增大 `initialDelaySeconds` 或加上 `startupProbe`。
- **容器主进程退出了**：容器必须有前台常驻进程（例如 Nginx 不能后台 daemon 运行，否则容器立刻退出）。

### 4. `OOMKilled`（Exit Code 137，内存超限被杀）

**含义**：容器使用的内存超过了 `resources.limits.memory`，被 Linux 内核 OOM Killer 直接强制杀掉。

**排查命令**：
```bash
kubectl describe pod <pod-name> -n <ns>
# 在 Last State 中会看到：Reason: OOMKilled, Exit Code: 137
```

**常见解法**：
- 确认是正常业务内存需求（适当调大 `limits.memory`）还是代码存在内存泄漏；
- Node.js 应用建议配合 `--max-old-space-size`（设置为 `limits.memory` 的 70%~80%），JVM 应用设置 `-XX:MaxRAMPercentage=75.0`，避免运行时不知道容器内存上限而撑爆。

### 5. `CreateContainerConfigError`（容器配置错误）

**含义**：Pod 引用的配置资源不存在或格式有误，容器根本没启动起来。

**排查命令**：`kubectl describe pod <pod-name> -n <ns>`。

**常见原因**：`envFrom` 或 `volumes` 引用的 `ConfigMap` 或 `Secret` 名字写错，或者忘在当前 Namespace 创建。

### 6. `Running` 但 `READY` 是 `0/1`（起起来了但不接流量）

**含义**：进程活着，但 `readinessProbe` 就绪探针没通过，所以 Service 不会把流量打给它。

**排查**：`kubectl describe pod` 看 `Readiness probe failed`，确认健康检查路径（如 `/health`）和端口是否写错，或者接口返回了非 2xx/3xx 状态码。

### 7. `Terminating` 一直卡死删不掉

**常见原因**：
- `preStop` 或进程不响应 `SIGTERM`，正在等 `terminationGracePeriodSeconds` 超时（默认 30s）；
- 节点失联（`NotReady`），控制面无法确认容器已停；
- 资源上挂了 `finalizers`（常见于删除 Namespace 或 PVC 时）。

强制删除 Pod（确认安全后使用）：
```bash
kubectl delete pod <pod-name> -n <ns> --grace-period=0 --force
```

---

## 三、网络连通性排障（访问不到 / 502 / 503）

当 Pod 已经是 `Running 1/1`，但浏览器访问返回 `404`、`502`、`503` 或连接超时，按**从里到外**逐层剥离排查最有效：

### 第 1 层：直接绕过 Ingress 和 Service，测试 Pod 本身是否正常
```bash
# 把 Pod 端口直接转发到本地，测试业务本身能不能通
kubectl port-forward pod/<pod-name> 8080:8002 -n <ns>
# 另开终端测试
curl -i http://127.0.0.1:8080/health
```
- 如果这步不通：说明是**容器内部应用的问题**（比如代码只监听了 `127.0.0.1` 而不是 `0.0.0.0`！容器内服务**必须监听 `0.0.0.0`**）。

### 第 2 层：检查 Service 是否正确关联到后端 Pod
```bash
kubectl get svc,ep <svc-name> -n <ns>
```
- **重点看 `ENDPOINTS` 列**：如果是 `<none>`，99% 是 **Service 的 `spec.selector` 和 Pod 的 `labels` 没对上**，或者 Pod 的 `readinessProbe` 没通过！
- 再用 `port-forward` 测 Service：`kubectl port-forward svc/<svc-name> 8080:8002 -n <ns>`，如果不通则检查 `targetPort` 是否等于容器真实监听端口。

### 第 3 层：从集群内临时起一个调试 Pod 测试 DNS 与内网连通性
```bash
kubectl run net-debug --rm -it --image=curlimages/curl -n <ns> -- sh
# 进入后测试：
curl -v http://<svc-name>:<port>/health
# 跨命名空间测试：
curl -v http://<svc-name>.<other-ns>.svc.cluster.local:<port>/health
```

### 第 4 层：检查 Ingress / Traefik 网关
```bash
# 1. 看 Ingress 规则配置
kubectl describe ingress <ingress-name> -n <ns>

# 2. 看 Traefik（或 ingress-nginx）网关自身日志（通常在 kube-system）
kubectl logs -n kube-system -l app.kubernetes.io/name=traefik --tail=100
```
常见 Ingress 坑：
- `ingressClassName` 写错（比如集群装的是 traefik，YAML 里写了 nginx）；
- `host` 域名不匹配或 Path 路径前缀规则不对（需要 StripPrefix 却没剥离前缀，导致后端收到 `/api/xxx` 报 404）；
- 云服务器安全组没放行 `80 / 443` 端口。

---

## 四、节点与集群级故障排查

当整个节点异常或 `kubectl get nodes` 出现 `NotReady` 时：

```bash
# 1. 查看节点详情，重点看 Conditions（MemoryPressure / DiskPressure / PIDPressure / Ready）
kubectl describe node <node-name>

# 2. 登录到出问题的宿主机排查磁盘与内存
df -h           # 磁盘超过 85% 会触发 DiskPressure，K8s 会驱逐 Pod 且拒绝调度！
free -h         # 内存是否耗尽

# 3. 查看节点核心服务日志
# K3s 主节点：
sudo journalctl -u k3s -n 100 --no-pager
# K3s 工作节点：
sudo journalctl -u k3s-agent -n 100 --no-pager
# 标准 K8s 节点：
sudo journalctl -u kubelet -n 100 --no-pager
```

> **最常见的节点故障是磁盘满（`DiskPressure`）**：通常是历史无用容器镜像或未轮转的日志文件撑爆了系统盘。可以清理无用镜像（如 `crictl rmi --prune`）并及时扩容数据盘。

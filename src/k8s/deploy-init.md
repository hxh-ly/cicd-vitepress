# 集群初始化、应用部署与发布更新

> 这一篇聚焦**动手落地**：从零搭建一套可用集群、上线第一个业务服务，到日常高频的更新、回滚、扩缩容与 `kubectl` 速查。

---

## 一、集群初始化指南

按场景选最省心的方案，**不要上来就手动折腾二进制部署 K8s**。

### 1. 本地学习环境（Mac / Windows）

| 工具 | 特点 | 推荐度 |
|---|---|---|
| **Docker Desktop 内置 K8s** | 勾选 "Enable Kubernetes" 即开即用，零配置 | 极高（本地最省事） |
| **OrbStack**（Mac 推荐） | 极轻量、启动秒级、自带单节点 K8s | 极高（Mac 首选） |
| **kind / k3d** | 在 Docker 容器里跑多节点集群，适合模拟多节点调度 | 高 |

### 2. 云服务器轻量部署（K3s，1~5 台机器首选）

K3s 安装极其简单，一条命令拉起完整控制面 + 工作节点 + Traefik + CoreDNS + 本地存储：

#### 初始化第一台主节点（Server / Master）
```bash
# 国内服务器可加镜像加速参数 INSTALL_K3S_MIRROR=cn
curl -sfL https://rancher-mirror.rancher.cn/k3s/k3s-install.sh | \
  INSTALL_K3S_MIRROR=cn sh -s - \
  --write-kubeconfig-mode 644
```

验证主节点是否就绪：
```bash
kubectl get nodes
kubectl get pods -A
```

查看主节点加入集群的 Token（供其他工作节点加入用）：
```bash
sudo cat /var/lib/rancher/k3s/server/node-token
```

#### 添加工作节点（Agent / Worker）
在第二台机器上执行：
```bash
curl -sfL https://rancher-mirror.rancher.cn/k3s/k3s-install.sh | \
  INSTALL_K3S_MIRROR=cn \
  K3S_URL=https://<主节点内网IP>:6443 \
  K3S_TOKEN=<上面拿到的node-token> \
  sh -
```

回到主节点执行 `kubectl get nodes`，看到新节点状态变为 `Ready` 即集群组网完成！

### 3. 本地电脑远程连接集群（kubeconfig 配置）

日常开发不需要每次 SSH 登录服务器敲 `kubectl`，把服务器的 kubeconfig 拷到本地 `~/.kube/config` 即可远程操作：

```bash
# 1. K3s 的配置文件在 /etc/rancher/k3s/k3s.yaml（标准 kubeadm 在 /etc/kubernetes/admin.conf）
# 2. 拷贝到本地 ~/.kube/config
# 3. 把文件里的 server: https://127.0.0.1:6443 改成 https://<服务器公网IP>:6443
#    （注意服务器安全组放行 6443 端口，或仅对办公网 IP 放行）

# 多集群管理（查看与切换上下文）
kubectl config get-contexts
kubectl config use-context <context-name>
```

---

## 二、从 0 到 1 部署一个应用的标准流程

假设我们要把一个 Node.js / Go 后端服务 `erp-api` 上线到 `erp-prod` 命名空间，标准 6 步如下：

### 第 1 步：创建命名空间（环境隔离）
```bash
kubectl create namespace erp-prod
```

### 第 2 步：准备镜像拉取密钥（私有仓库必做）
```bash
kubectl create secret docker-registry acr-secret \
  -n erp-prod \
  --docker-server=registry.cn-hangzhou.aliyuncs.com \
  --docker-username=your-user \
  --docker-password=your-pass
```

### 第 3 步：下发配置与密钥（ConfigMap / Secret）
```bash
kubectl apply -f k8s/configmap.yaml -n erp-prod
kubectl apply -f k8s/secret.yaml -n erp-prod
```

### 第 4 步：部署工作负载与内部服务（Deployment + Service）
```bash
kubectl apply -f k8s/deployment.yaml -n erp-prod
kubectl apply -f k8s/service.yaml -n erp-prod
```

### 第 5 步：配置外部路由入口（Ingress）
```bash
kubectl apply -f k8s/ingress.yaml -n erp-prod
```

> 小技巧：也可以把同一服务的多个 YAML 放在一个目录（如 `k8s/`），直接 `kubectl apply -f k8s/` 一次性全部下发！

### 第 6 步：验证上线状态
```bash
# 看 Pod 是否 Running 且 READY 为 1/1
kubectl get pods -n erp-prod -w

# 看 Service 是否已经关联到后端 Pod IP（Endpoints 不能为空！）
kubectl get svc,ep -n erp-prod

# 看 Ingress 规则和分配的入口地址
kubectl get ingress -n erp-prod
```

---

## 三、日常更新、回滚与扩缩容实战

### 1. 触发滚动更新（3 种常见方式）

#### 方式 A：修改 YAML 后重新 apply（最推荐，符合声明式管理）
修改 `deployment.yaml` 中的 `image` 版本号（如 `v1.0.0` -> `v1.0.1`），然后执行：
```bash
kubectl apply -f k8s/deployment.yaml
```

#### 方式 B：命令行直接替换镜像（CI/CD 流水线常用）
```bash
kubectl set image deployment/rule-engine \
  rule-engine=registry.cn-hangzhou.aliyuncs.com/my-org/rule-engine:v1.0.1 \
  -n erp-prod
```

#### 方式 C：强制重启滚动更新（改了 ConfigMap/Secret 或覆盖了 `:latest` 镜像时用）
```bash
kubectl rollout restart deployment/rule-engine -n erp-prod
```

### 2. 观察发布进度与秒级回滚

```bash
# 实时阻塞等待滚动更新完成（CI/CD 里用来判断发布是否成功）
kubectl rollout status deployment/rule-engine -n erp-prod --timeout=180s

# 查看历史发布版本记录
kubectl rollout history deployment/rule-engine -n erp-prod

# 线上出 Bug 了！立刻回滚到上一个稳定版本
kubectl rollout undo deployment/rule-engine -n erp-prod

# 或者回滚到指定的历史版本号
kubectl rollout undo deployment/rule-engine --to-revision=3 -n erp-prod
```

### 3. 零停机滚动更新是怎么做到的？

核心靠三个配置配合：
1. `maxUnavailable: 0, maxSurge: 1`：先起 1 个新版本 Pod，**绝不提前杀老 Pod**。
2. `readinessProbe`：等新 Pod 通过健康检查（Ready）后，才把它加入 Service 接流量。
3. `preStop: sleep 5`：开始销毁老 Pod 时，先从 Service 摘流，老 Pod 等 5 秒处理完手头请求再退出。

> 如果少了 `readinessProbe`，K8s 只要看到容器进程启动了就会立刻切流量，此时应用还在初始化端口，用户就会看到短暂的 `502 Bad Gateway`！

### 4. 手动扩缩容

```bash
# 临时把副本数扩到 4 个
kubectl scale deployment/rule-engine --replicas=4 -n erp-prod

# 下线维护时缩容到 0（保留配置不删 Deployment）
kubectl scale deployment/rule-engine --replicas=0 -n erp-prod
```

### 5. CI/CD 自动部署避坑建议

在 GitHub Actions / GitLab CI 中对接 K8s 发布时：
- **用不可变镜像 Tag**：推荐用 `${GITHUB_SHA::7}` 或 `v1.2.3`，而不是 `:latest`。这样每次 `set image` 都会稳定触发滚动更新，且随时能精准回滚。
- **加上 `rollout status --timeout=180s`**：如果新版本代码启动崩溃，CI 流水线能第一时间感知失败并报警，而不是盲目显示“部署成功”。

---

## 四、日常高频 `kubectl` 速查手册

### 效率神器：配置别名（写进 `~/.zshrc` 或 `~/.bashrc`）
```bash
alias k='kubectl'
alias kgp='kubectl get pods'
alias kgn='kubectl get nodes'
# 快速切换默认 namespace，省得每次敲 -n erp-prod
alias kns='kubectl config set-context --current --namespace'
```

### 常用命令分类表

| 场景 | 命令 | 说明 |
|---|---|---|
| **查看资源** | `kubectl get pods -n <ns> -o wide` | 查看 Pod 状态、IP、所在节点 |
| **查看全部** | `kubectl get all -n <ns>` | 一次性看 Pod / Service / Deployment / RS |
| **跨 NS 查看** | `kubectl get pods -A` | 查看所有命名空间的 Pod |
| **实时监听** | `kubectl get pods -n <ns> -w` | Watch 模式实时刷新状态变化 |
| **查看详情** | `kubectl describe pod <pod-name> -n <ns>` | **排障第一命令**，看最底下的 `Events` |
| **查看日志** | `kubectl logs -f <pod-name> -n <ns> --tail=200` | 实时滚动看最后 200 行日志 |
| **看崩溃遗言** | `kubectl logs <pod-name> -n <ns> --previous` | 容器重启后，看**上一次崩溃前**的日志 |
| **进入容器** | `kubectl exec -it <pod-name> -n <ns> -- sh` | 进容器排查（镜像有 bash 可用 `bash`） |
| **端口转发** | `kubectl port-forward svc/<svc-name> 8080:8002 -n <ns>` | 把集群内服务映射到本机 `localhost:8080` 调试 |
| **看资源占用** | `kubectl top nodes` / `kubectl top pods -n <ns>` | 查看 CPU / 内存实时使用量（需 metrics-server） |
| **在线微调** | `kubectl edit deploy/<name> -n <ns>` | 临时编辑线上资源（生产建议改 Git 里的 YAML） |
| **导出 YAML** | `kubectl get deploy <name> -n <ns> -o yaml` | 导出当前线上运行配置 |
| **删单个 Pod** | `kubectl delete pod <pod-name> -n <ns>` | 触发 Deployment 自动重建一个新 Pod |
| **看集群事件** | `kubectl get events -n <ns> --sort-by='.lastTimestamp'` | 按时间倒序看命名空间内所有告警事件 |

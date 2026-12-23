---
outline: [2, 3]
---

# 鸿蒙 HarmonyOS 7 面试速通：架构、功能边界、启动原理与 AMS/BMS

**版本基线：HarmonyOS 7（API 26），2026-09-07 正式发布。** 上一代是 HarmonyOS 6（API 20–24），开发工具对应 DevEco Studio 26.0.x。面试时如果还在讲「HarmonyOS NEXT / API 9 / FA 模型」，会被直接判定为脱离一线两年。

本篇按「能画图、能口述、能被追问」组织：先版本坐标，再四层架构与子系统边界，然后开机链路和「点击图标到首帧」，最后深入 AMS/BMS、十组易混概念、高频题与话术。

## 一、版本坐标：第一句话就要说对

| 时间 | 版本 | API | 关键变化（面试可提） |
| --- | --- | --- | --- |
| 2019.08 | HarmonyOS 1.0 | — | 智慧屏首发，早期走 AOSP 兼容路线，属于「双框架」时代。 |
| 2024.10 | HarmonyOS NEXT（后统一称 5） | 12 起 | 彻底去掉 AOSP，只跑鸿蒙原生 App；单框架、鸿蒙内核，俗称「纯血鸿蒙」。 |
| 2025.11 | HarmonyOS 6 | 20–24 | 星河互联（软总线 8ms）、方舟引擎重构、HMAF 智能体框架、星盾安全。 |
| 2026.09 | HarmonyOS 7 | 26 | Agent 亲和系统架构、HMAF 2.0（Skill + A2A）、3DGS 端侧重建、星盾 AI 安全底座、应用快启。 |

生态规模可以直接引用官方口径：截至 2026 年 11 月，HarmonyOS 5/6/7 设备破 1 亿，可获取的应用与服务超 46 万，注册开发者超 1200 万；HarmonyOS 7 开放 **102 个 Kit、8 万+ API**。这些数字说明鸿蒙已经过了「能不能用」的阶段，面试重点应放在「系统怎么组织、问题怎么定位」。

**一句话回答「鸿蒙现在是什么」：** 它是面向全场景的分布式操作系统，HarmonyOS 7 采用单框架 + 鸿蒙微内核，应用只有 `.app`/HAP 一种形态；上层用 ArkTS + ArkUI 做声明式开发，中间由 Ability Kit 和 100+ Kit 暴露能力，底层由 AMS、BMS、AppMS、WMS、SAMGR 等系统服务完成调度。

## 二、整体架构：四层 + 两底座

![Image](https://internal-api-drive-stream.feishu.cn/space/api/box/stream/download/authcode/?code=MjRmYjZmZTE5NjY5YWVlY2QzNWZkMTc4N2Q5NTQ3MzBfNWMyODRhZTc4ODk0NzhjMjMyYTFiOTFjOGIxOTUyMTBfSUQ6NzcyMjMzMTA5MjM1Njc0NjU0MV8xNzk3OTk4MDE5OjE3OTgwODQ0MTlfVjM)

官方一直讲「分层设计」，但面试只背四层名字不够，要能说清**每层负责什么、不负责什么**。这条边界意识是区分「用过鸿蒙」和「懂鸿蒙」的关键。

| 层 | 职责 | 不该做的事 | 代表组件 |
| --- | --- | --- | --- |
| 应用层 | 业务逻辑、UI 编排、服务封装；一个 bundleName 下多个 HAP/HSP。 | 不能直接调用系统服务或内核接口，必须走 Kit。 | 系统应用（桌面、设置、相机）、三方应用、元服务、卡片、Agent 与 Skill。 |
| 框架层 | 把系统能力包装成开发者 API；提供语言、UI、组件、Web 容器。 | 不做跨应用的系统级调度，也不持有全局状态。 | Ability Kit、ArkUI、ArkTS/方舟编译器、ArkWeb、102 个 Kit。 |
| 系统服务层 | 跨进程、跨应用的调度与状态管理；所有 App 共享。 | 不负责具体 UI 布局与业务逻辑。 | AMS、AppMS、BMS、WMS、RenderService、SAMGR、DSoftBus、HMAF、星盾。 |
| 内核层 | 进程/线程、内存、文件、网络、IPC、驱动与隔离。 | 不认识 Ability、Bundle 这些「上层概念」。 | 鸿蒙内核、KAL 内核抽象层、HDF 驱动框架、HDI。 |

另外两条「纵向底座」要单独提，因为它们贯穿所有层：

- **分布式底座：** DSoftBus 负责发现、连接、传输、组网，向上支撑跨端迁移（DMS）、分布式数据、硬件池化；HarmonyOS 6/7 的「星河互联 + 星闪」把时延压到 8ms 级，碰一碰、应用接续都跑在这上面。
- **安全底座：** REE 侧靠 AccessToken（ATM）做权限、HUKS 管密钥；TEE 侧放生物识别、支付、数字身份；HarmonyOS 7 的星盾机密风控引擎、数字盾把风控和可信签名做进 TEE。

**两个容易讲错的点：** 第一，HarmonyOS 5 起只有「单框架」，不再兼容 APK，别再说「鸿蒙能装安卓应用」；第二，OpenHarmony 仍保留 LiteOS/Linux 多内核适配，但华为商用 HarmonyOS 手机侧是鸿蒙微内核，KAL 负责屏蔽差异。

## 三、子系统功能边界速查

这张表建议直接背下来。面试官问「AMS 和 BMS 有什么区别」时，能顺带说出「谁不负责什么」，比只报职责更加分。

| 组件 | 一句话职责 | 不负责 | 面试落点 |
| --- | --- | --- | --- |
| **AMS** AbilityManagerService | 协调 Ability 运行关系、调度生命周期、维护任务栈与启动模式。 | 不创建进程（交给 AppMS/appspawn），不装包（交给 BMS）。 | startAbility 之后 AMS 做了什么；任务栈与最近任务。 |
| **AppMS** AppManagerService | 应用进程的创建、状态、优先级与回收；维护进程表。 | 不管 Ability 实例生命周期与页面。 | 冷启动为什么先建进程；后台为什么被杀。 |
| **BMS** BundleManagerService | 安装、卸载、升级、包信息查询、签名与权限校验。 | 不负责运行 Ability，不做 UI。 | HAP/HSP 关系；安装流程；跨应用可见性。 |
| **bundle_daemon** | 安装包解压、文件落盘、临时文件与残余目录清理。 | 不做签名校验与安装决策。 | 为什么安装要拆成两个进程（权限最小化）。 |
| **SAMGR** | 系统服务（SA）注册中心：分配 SA ID、发现、按需加载。 | 不是业务服务，不执行业务逻辑。 | App 怎么找到 AMS；SA 启动流程。 |
| **WMS** 窗口管理 | 窗口树、层级、焦点、分屏/悬浮窗/闪控窗、Surface 分配。 | 不做组件测量布局。 | Ability 前台 ≠ 窗口可见；多窗与 PC 形态。 |
| **RenderService** | 合成、脏区合并、VSync 分发、上屏。 | 不做 ArkUI 的布局与组件绘制。 | 首帧是谁画、谁合成、谁上屏。 |
| **ArkUI** | 声明式 UI、组件树、布局/绘制、动画与状态管理。 | 不管理窗口生命周期。 | 声明式与命令式差别；UI 线程模型。 |
| **ArkCompiler** | `.ets` 编译为 `.abc` 字节码；解释器 + JIT + AOT(PGO) 混合执行。 | 不负责 UI 框架。 | 启动优化为什么提 AOT、lazy import。 |
| **ArkWeb** | Chromium 144 内核的 Web 容器，支持同层渲染。 | 不是 ArkUI 组件本身。 | Web 与原生混合页面怎么渲染。 |
| **DSoftBus** | 设备发现、连接、传输、组网。 | 不做具体业务语义。 | 分布式最小可信闭环。 |
| **DMS** | 分布式任务调度：跨端迁移、接续、远程拉起。 | 不是软总线，跑在软总线之上。 | 应用接续怎么实现。 |
| **ATM** AccessToken | 权限校验：调用方 token、权限申请与授予状态。 | 不做身份认证（那是账号/生物识别）。 | startAbility 被拒的常见原因。 |
| **HUKS** | 密钥全生命周期管理，密钥不出 TEE/安全环境。 | 不决定业务用什么算法。 | 敏感数据怎么存。 |
| **HDF** | 硬件驱动框架：统一外设访问、驱动加载与管理。 | 不直接暴露给三方应用。 | 南向开发、外设接入。 |
| **init** | 1 号用户态进程，解析 `init.cfg`，拉起并设置各系统服务。 | 不解析应用包、不启动 Ability。 | 开机第一链路。 |
| **appspawn** | 应用孵化器：fork 新进程、设置 UID/GID/沙箱、进入 MainThread。 | 不加载业务代码、不跑生命周期。 | 冷启动第一大头；为什么比 zygote 轻。 |

## 四、系统怎么跑起来：从通电到桌面

面试问「整个系统怎么跑起来」，可以按下面 7 步讲，每步点到「谁拉起谁」即可，不要陷进驱动细节。

1. **Bootloader → Kernel：** 上电后 bootloader 加载内核与 ramdisk，通过 cmdline 指定 init 位置；内核完成初始化后启动第一个用户态进程 init。
2. **init stage0：** 挂载 tmpfs、procfs，创建设备节点，准备根文件系统，然后 exec 切换到 stage1。
3. **init stage1：** 挂载 system/vendor 分区，启动 ueventd 监听设备热插拔，读取 `/system/etc/init` 下的 cfg。
4. **拉起 SA：** 按 cfg 执行 `sa_main`，加载各 SA 的 so 与 `profile.xml`；每个 SA 向 SAMGR 注册并拿到 SA ID。
5. **foundation 就绪：** foundation 是一个特殊的 SA 进程，里面跑 AMS、BMS、AppMS 等应用框架核心服务，此后系统才具备「管理应用」的能力。
6. **appspawn 待命：** init 拉起 appspawn，它监听本地 socket，等待 AMS 的孵化请求；标准系统下只有 AMS 有权限向它发消息。
7. **桌面起来：** Launcher 本身也是应用，由 appspawn 孵化；SystemUI、设置等系统应用随后启动，桌面可交互。

**SA 的注册链路**（被追问「SA 怎么被找到」时用）：

```text
sa_main → DoStartSAProcess（解析 profile）→ AddSystemProcess 注册进程 → StartAbility 加载 so → SA::OnStart 初始化 → Publish → AddSystemAbility 注册到 SAMGR
```

之后任何调用方只要拿 SA ID 向 SAMGR 要代理对象，就能通过 Binder IPC 调用，不需要知道服务在哪个进程。

## 五、点击图标 → 拉起进程 → 首帧

![Image](https://internal-api-drive-stream.feishu.cn/space/api/box/stream/download/authcode/?code=ZjEwZTI3YTQwODc4OGU2Zjk2MjYzMDkwNjJhZTYzYjFfOTgwY2RiZWNhYmNkYjZhYWE4OGE3NjM1OGIwMDA2NDlfSUQ6NzcyMjMzMTA5MTUyMDI3NzczNl8xNzk3OTk4MDE5OjE3OTgwODQ0MTlfVjM)

这是鸿蒙面试的「必考题」，也是最能体现深度的一题。标准答法分三层：**进程启动 → AbilityStage 启动 → UIAbility 启动**，对应六个动作。

| 步骤 | 执行者 | 关键动作 | 典型失败点 |
| --- | --- | --- | --- |
| 1 点击图标 | Launcher | 拿到 bundleName/moduleName/abilityName，组装 Want（`action=ohos.want.action.home`，`entities=entity.system.home`），调用 startAbility。 | 图标未配置 skills，点不动。 |
| 2 查包与鉴权 | BMS、ATM | 查 AbilityInfo：是否已安装、是否 exported、skills 是否匹配；校验调用方权限与跨应用可见性。 | 未 export、权限不足，返回错误码。 |
| 3 调度决策 | AMS、AppMS | 按 launchType 决定复用还是新建；查询进程表判断冷/温/热启动。 | 实例仍在启动中，返回 16000082。 |
| 4 孵化进程 | appspawn | fork 子进程，设置 UID/GID、capability、沙箱；进入 MainThread。 | 沙箱/权限配置错误，进程起不来。 |
| 5 框架初始化 | 应用进程 | AttachApplication → 加载 HAP/HSP 与 `.abc` → 建 ArkTS 运行时 → `AbilityStage.onCreate` → `UIAbility.onCreate`。 | AbilityStage/Ability 里做重活，卡主线程。 |
| 6 窗口与首帧 | WMS、ArkUI、RS | `onWindowStageCreate` → `loadContent` → 建窗口与 Surface → VSync 触发测量/布局/绘制 → RS 合成上屏 → `onForeground`。 | 首页布局过重、图片过大，首帧慢。 |

**生命周期顺序（冷启动，必须背）：**

```text
AbilityStage.onCreate → UIAbility.onCreate → 系统创建 WindowStage → UIAbility.onWindowStageCreate（loadContent）→ 窗口 SHOWN / RESUMED → UIAbility.onForeground → 页面 aboutToAppear → onPageShow
```

切后台：窗口 PAUSED/HIDDEN → `onBackground`；切回前台：`onForeground` → 窗口 SHOWN/RESUMED。销毁：`onBackground` → `onWindowStageDestroy` → `onDestroy`。`onCreate`/`onDestroy` 一个实例只一次，`onForeground`/`onBackground` 可多次。

**冷、温、热的差别：**

| 类型 | 进程 | Ability 实例 | 走什么 |
| --- | --- | --- | --- |
| 冷启动 | 不存在，新建 | 新建 | 全链路：进程 → AbilityStage → UIAbility → 首帧 |
| 温启动 | 已存在 | 已销毁，需重建 | 不建进程，重建 AbilityStage/UIAbility 与页面 |
| 热启动 | 已存在 | 还在 | 只走 `onForeground` 与窗口恢复，最快 |

**官方把冷启动切成 5 段**，做性能优化就按这五段找：① 进程创建与初始化（含启动页图标解码）→ ② Application 和 Ability 初始化（资源、虚拟机、对象）→ ③ AbilityStage/UIAbility 生命周期 → ④ 首页加载与绘制 → ⑤ 网络数据二次刷新。冷启动超过 1100ms 会被认为偏慢。

可落地的优化点：启动页图标不超过 256×256；把非首屏逻辑后置或异步；用 lazy import 延迟加载模块；开 AppStartup 编排启动任务；减少 `onCreate`/`onWindowStageCreate` 的同步耗时；首帧前不要等网络。

## 六、AMS 深入：Ability 的「调度中枢」

**定位：** AMS 是运行在 foundation 进程里的系统服务（SA），对外通过 AbilityManagerClient / Proxy 暴露 `startAbility`、`stopAbility`、`connectAbility` 等接口。它管的是「Ability 实例的运行关系」，不是进程本身。

**核心对象模型：**

| 对象/模块 | 作用 |
| --- | --- |
| AbilityRecord | 一个 Ability 实例的运行记录：所属应用、状态、任务、连接关系。 |
| MissionRecord / MissionList | 任务与任务栈：决定最近任务列表、返回栈顺序、多实例如何排列。 |
| AbilityConnectManager | 管理 ServiceExtensionAbility 的连接、断连与客户端回调。 |
| AppScheduler | AMS 侧调用 AppMS 的通道：请求创建/回收进程、调整优先级。 |
| AbilityScheduler | 应用进程侧的被调端：把 AMS 的生命周期指令转成 AbilityThread 上的回调。 |
| LifecycleDeal | 生命周期事件队列与调度，保证状态迁移有序。 |

**一次 startAbility，AMS 内部大致做 8 件事：**

1. 校验 Want 合法性：`bundleName`、`abilityName`、`moduleName`、`action`/`entities`。
2. 向 BMS 查 AbilityInfo，确认组件存在、exported、可见性。
3. 通过 ATM 校验调用方权限与跨应用启动策略。
4. 判断调用方与目标是否同进程/同应用，决定本地还是跨进程。
5. 查 AbilityRecord 与 MissionList：按 `singleton`/`multiton`/`specified` 决定复用或新建。
6. 若需新进程，经 AppMS 请求 appspawn 孵化，并登记进程信息。
7. 向应用进程的 AbilityScheduler 下发 LoadAbility/LaunchAbility，触发 AbilityStage 与 UIAbility 回调。
8. 更新任务栈、最近任务、前台状态，并通知 WMS 处理窗口。

**三种启动模式：**

| 模式 | 行为 | 再次启动的回调 | 典型场景 |
| --- | --- | --- | --- |
| singleton（默认） | 全局唯一实例，复用已有实例 | `onNewWant` | 浏览器、新闻、设置 |
| multiton（原 standard） | 每次新建实例，任务栈多份 | `onCreate` → `onWindowStageCreate` | 分屏、多文档 |
| specified | 由应用返回 key 决定复用或新建 | 命中 key 走 `onNewWant`，否则全新建 | 文档应用：同一文档复用，新建文档新实例 |

**进程优先级与回收：** AMS/AppMS 会根据 Ability 状态给进程打分：前台 > 可见 > 服务/后台 > 挂起。内存紧张时从低优先级开始回收；被回收前会触发 `onBackground`，应用应在这里保存状态、释放资源。HarmonyOS 7 的性能模式支持指定应用保活（最多 16 个），这是系统侧策略，不是应用能自行绕过的。

## 七、BMS 深入：包管理与安装

**定位：** BMS 也是 foundation 里的 SA，负责「应用装没装、装的是哪个版本、能不能被拉起」。真正搬文件的是 init 拉起的 `bundle_daemon`，BMS 负责校验、解析与状态维护。

**职责清单：** 安装/卸载/更新、包信息查询（BundleInfo/ApplicationInfo/AbilityInfo）、签名与 Profile 校验、权限与 metadata 解析、多 HAP/HSP 一致性校验、应用分身、共享库管理、包扫描与开机恢复。

**包形态先分清：**

| 形态 | 后缀 | 能否独立安装 | 用途 |
| --- | --- | --- | --- |
| App Pack | `.app` | 上架单元，不直接装 | 包含全部 HAP/HSP 与 `pack.info`，提交应用市场 |
| HAP | `.hap` | 是，安装与运行的基本单元 | entry（主入口，一个设备类型一个）或 feature（可按需分发） |
| HSP | `.hsp` | 否，跟随宿主 HAP | 动态共享包，运行时一份，多 HAP 共享，减包体 |
| HAR | `.har` | 否，编译期静态打包 | 代码/资源复制进每个依赖方，适合对外发布的库 |

一个 HAP 里典型有：**`modules.abc`**（字节码）、**`resources.index`**（资源索引）、**`module.json`**（运行时配置）、**`pack.info`**、三方库与 so。注意 `resources.index` 与 `src/main/ets` 下非代码文件不会加密，敏感信息不要放在资源里。

**安装大致 8 步：**

1. 入口：应用市场/包安装器/bm 命令把 `.app` 或 `.hap` 交给 BMS。
2. 验签：校验证书链与 Profile，确认包名、设备类型、调试/发布类型匹配。
3. 解析：读取 `module.json`，校验 module 类型、依赖、权限、API 版本。
4. 一致性校验：多 HAP/HSP 的 `bundleName`、版本、签名必须一致。
5. 落盘：`bundle_daemon` 解压到临时目录，再拷贝到安装目录。
6. 建沙箱：创建应用数据目录与数据库目录，绑定 UID。
7. 写状态：BMS 更新已安装包信息、Ability/Extension 索引、权限授予记录。
8. 通知：向 AMS/AppMS 同步包变化；已运行的应用按需重启或失效。

**目录与沙箱：** 安装文件在 `/data/app/el1/bundle/public/<bundleName>/`；应用数据在 `/data/app/el2/<userId>/base/<bundleName>/` 与 `database/`。EL1/EL2 是不同等级的加密目录，应用只能访问自己 UID 对应的沙箱，跨应用访问必须走 FilePicker、DataShare 或权限授权。

**签名：** 本地调试用 `.p12` 密钥 + `.cer` 证书 + `.p7b` Profile，通过 `hap-sign-tool` 生成已签名包；上架由 AGC 重新签名分发。Profile 里会写允许的设备类型、受限权限、调试证书白名单，这也是「为什么同一个包在模拟器能装、真机不能装」的常见原因。

## 八、十组最容易答混的概念

| 概念 A | 概念 B | 一句话区分 |
| --- | --- | --- |
| AMS | AppMS | AMS 管 Ability 实例与生命周期；AppMS 管进程的创建、优先级与回收。 |
| BMS | bundle_daemon | BMS 做校验与决策；bundle_daemon 做解压、落盘、清理。 |
| HAP | HSP / HAR | HAP 能独立安装运行；HSP 运行时共享、跟随宿主；HAR 编译期静态复制。 |
| UIAbility | ExtensionAbility | UIAbility 有界面、进任务栈；ExtensionAbility 无界面，按场景扩展（服务、卡片、数据共享、输入法等）。 |
| Stage 模型 | FA 模型 | Stage 是 API 9 起的唯一现役模型（AbilityStage + UIAbility/Extension）；FA 已淘汰。 |
| Ability 生命周期 | 窗口生命周期 | Ability 的 `onForeground`/`onBackground` 与窗口的 SHOWN/HIDDEN/RESUMED 是两条线，多窗口设备不能强行一一对应。 |
| 应用 | 元服务 / 卡片 | 应用要安装、有完整任务栈；元服务免安装、可分发；卡片是桌面上的轻量入口，由 FormExtension 渲染。 |
| 冷启动 | 热启动 | 冷启动重建进程；热启动只切前后台，进程与实例都在。 |
| DSoftBus | 星闪 | 软总线是分布式通信的软件栈；星闪是近场无线通信技术，是它的一种底层承载。 |
| ArkUI | ArkWeb | ArkUI 是原生声明式 UI；ArkWeb 是 Chromium 容器，二者可同层混合渲染。 |
| ArkTS | TypeScript | ArkTS 基于 TS 但强制静态类型、禁止运行时改对象布局、限制部分运算符，为 AOT 与性能服务。 |

## 九、高频 15 问与答题骨架

| 问题 | 答题骨架 |
| --- | --- |
| 鸿蒙的分层架构讲一下 | 四层：应用/框架/系统服务/内核；两条底座：分布式与安全；补一句「越层调用即越权，必须走 Kit → SA → 内核」。 |
| AMS 和 BMS 的区别 | AMS 管 Ability 运行与生命周期；BMS 管包。二者都在 foundation，AMS 启动前要向 BMS 查 AbilityInfo。 |
| 点击图标到应用起来发生了什么 | Launcher 发 Want → BMS 查包/ATM 鉴权 → AMS 定实例 → AppMS/appspawn 建进程 → AbilityStage/UIAbility 生命周期 → WMS/ArkUI/RS 首帧。 |
| 冷启动为什么慢，怎么优化 | 按官方 5 段拆：进程创建、Application 初始化、生命周期、首页绘制、二次刷新；对应图标大小、懒加载、AppStartup、异步化、首帧前不等网络。 |
| UIAbility 的生命周期 | `onCreate` → `onWindowStageCreate` → `onForeground` → `onBackground` → `onWindowStageDestroy` → `onDestroy`；补 `onNewWant` 与页面 `onPageShow` 的区别。 |
| singleton 再启动走哪个回调 | `onNewWant`，不会重建实例；specified 先走 `AbilityStage.onAcceptWant` 拿 key。 |
| HAP、HSP、HAR 怎么选 | 能独立装/按需分发用 HAP；应用内多 HAP 共享、体积大用 HSP；对外发布或只被一个 HAP 依赖用 HAR。 |
| 为什么 HSP 不能单独安装 | 它没有独立入口与完整包信息，必须与宿主 HAP 同 bundleName、同签名、同版本，安装时做一致性校验。 |
| 应用进程是怎么创建的 | AMS 请求 AppMS，AppMS 通过 appspawn fork 子进程，设置 UID/GID、capability、沙箱后进入 MainThread；不是应用自己 fork。 |
| 两个应用怎么通信 | 同进程用 Context/EventHub；跨进程用 startAbility、connectServiceExtension、DataShare；底层都是 Binder IPC，经 SAMGR 拿代理。 |
| 系统服务怎么被找到 | SA 启动时向 SAMGR 注册拿 SA ID；调用方按 ID 取代理，SAMGR 支持按需加载，不需要知道服务进程。 |
| 应用沙箱是什么 | 每个应用独立 UID 与数据目录（`el2/userId/base`），默认互不可见；跨应用访问走权限、FilePicker 或 DataShare。 |
| 分布式软总线做了什么 | 发现、连接、传输、组网四件事；向上支撑迁移、接续、分布式数据与硬件池化，HarmonyOS 6/7 时延到 8ms 级。 |
| ArkTS 和 TS 的区别 | 强制静态类型、禁止运行时改对象布局、限制运算符、不支持结构化类型；换来更快的启动与可 AOT 编译。 |
| 鸿蒙 7 有什么新东西 | Agent 亲和架构、HMAF 2.0（Skill/A2A）、小艺系统智能体、3DGS、星盾 AI 安全、应用快启、ArkWeb 144。 |

## 十、两段可以直接背的口述稿

> **30 秒版：** 鸿蒙现在是 HarmonyOS 7、API 26，单框架、鸿蒙微内核，应用只有 HAP 一种形态。架构分四层：应用、框架、系统服务、内核；框架层用 ArkTS 和 ArkUI 把能力包装成 Kit，系统服务层由 AMS 管 Ability 生命周期、BMS 管包、AppMS 管进程、WMS 和 RS 管窗口与合成，内核层只做资源与隔离。所有跨进程调用都走 Binder，系统服务通过 SAMGR 注册和发现。

> **2 分钟版：** 我按「一次点击」讲。桌面是系统应用，点击图标后 Launcher 组装 Want 调 startAbility；AMS 先向 BMS 查 AbilityInfo，确认组件存在、exported、skills 匹配，再经 ATM 校验权限；然后 AMS 根据 launchType 和 MissionList 决定复用实例还是新建任务，同时让 AppMS 判断进程在不在。冷启动时 AppMS 请求 appspawn fork 出新进程，设置 UID、沙箱和 capability，进入 MainThread；应用进程加载 HAP/HSP 和字节码，建 ArkTS 运行时，先回调 `AbilityStage.onCreate` 做 Module 级初始化，再创建 UIAbility 并回调 `onCreate`。接着 `onWindowStageCreate` 里 `loadContent`，WMS 建窗口和 Surface，VSync 到来后 ArkUI 测量布局绘制，RS 合成上屏出首帧，最后 `onForeground`。整条链路官方切成五段，超过 1100ms 就算慢，优化一般从启动页图标、懒加载、AppStartup 和首帧前不等网络入手。

## 十一、源码与文档地图

| 想看什么 | 仓库/文档 |
| --- | --- |
| AMS、AppMS、Ability 生命周期 | OpenHarmony **`ability_ability_runtime`**（`services/abilitymgr`、`services/appmgr`） |
| BMS、安装与包解析 | **`bundlemanager_bundle_framework`**（`services/bundlemgr`、`tools/bm`） |
| 进程孵化 | **`startup_appspawn`**（`standard/appspawn_service.c`、`common/appspawn_server.c`） |
| 开机与 init | **`startup_init`**；文档「启动恢复子系统概述」 |
| 窗口与合成 | **`windowmanager_window_manager`**、**`graphic_graphic_2d`** |
| ArkUI 渲染 | **`arkui_ace_engine`** |
| 分布式 | **`communication_dsoftbus`**、**`distributedschedule_dms_fwk`** |
| 官方文档 | developer.huawei.com「应用启动流程」「应用冷启动时延优化」「应用程序包术语」「UIAbility 启动模式」；OpenHarmony docs 的 ability / bundle / startup 子系统 README |

看源码的顺序建议：先 **appspawn**（理解进程怎么来），再 **`ability_runtime/services/appmgr`**（进程管理），然后 **`abilitymgr`**（Ability 调度），最后 **`bundlemgr`**（包与安装）。这条顺序和冷启动链一致，不容易迷路。

## 十二、名词速查

| 名词 | 解释 |
| --- | --- |
| Want | 启动/通信的「意图」载体：bundleName、abilityName、action、entities、parameters。 |
| AbilityStage | Module 级组件管理器，每个 HAP 一个，首个组件创建前回调 `onCreate`。 |
| UIAbility | 带界面的应用组件，进任务栈、有窗口；三方应用至少一个。 |
| ExtensionAbility | 场景化扩展组件：Service、Form（卡片）、DataShare、InputMethod、WorkScheduler 等。 |
| SA / SAMGR | System Ability，系统服务；SAMGR 是其注册与发现中心。 |
| HDF / HDI | 硬件驱动框架 / 硬件接口抽象，南向开发用。 |
| TEE | 可信执行环境，与 REE 隔离，放密钥、生物识别、支付。 |
| HMAF | 鸿蒙智能体框架；2.0 支持 Skill 与 A2A，接入小艺系统入口。 |
| 元服务 | 免安装、可独立分发的原子化服务，有独立入口。 |
| 实况窗 / 闪控窗 | 实况窗展示进行中任务状态；闪控窗是 HarmonyOS 7 的标准悬浮窗能力。 |

最后提醒：面试里最容易被追问的不是名词，而是「为什么」。为什么进程要由 appspawn 建、为什么 Ability 前台和窗口可见是两条线、为什么 HSP 不能单独装、为什么冷启动要先跑 AbilityStage。把这篇里的「不负责」和「边界」讲出来，深度就出来了。

> （注：部分内容由豆包工作 AI 生成）

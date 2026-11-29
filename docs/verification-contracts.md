# 当前验证合同与证据

本入口维护当前实现的验证责任、场景与证据边界。具体交付进展和原始运行结果保留在对应 Issue/PR，不作为本合同的常量。
[skill-domains.json](../verification/skill-domains.json) 是合同、领域 owner 和场景的唯一索引；它不是运行成绩册。
先按改动读取对应合同及场景，再沿既有 Skill 执行最小完整范围。当前目标行为与实际实现结果分开，尚未运行的边界保持 not_run。

当前交付主线是 AH-1370：AH-1371（core/Store）、AH-1372（独立服务）、AH-1340（主文件 Default veto）、AH-1136（Default 分发）、AH-1373（Pi）、AH-1361（远端所有者）、AH-1374（引用/GC）、AH-1360（必要验证）和 AH-1375（合入/三机/退役）。本地消费语义以 [local distribution](local-distribution.md) 为准。既有 C/T 编号与历史问题链接用于定位风险和设施，不将已完成 Issue、旧设计或完整 Benchmark 矩阵重新变成本轮范围。

## 责任

| 合同 | 主要状态/验证 owner | 必须独立观察 |
| --- | --- | --- |
| C01–C04 | Broker consumer-state | 固定选择、准备、有效正文、provider 接受与后续 turn |
| C05 | CLI consumption | 服务观察、D/serving、V/S 与精确资格；Broker 独立输入接纳和旧完整任务 |
| C06 | CLI management | 内容 authority/readiness、完整树与独立阅读投影 |
| C07a | CLI consumption | Store generation、持久事实 epoch、最终全图读集、clear、迟到发布及新 deny |
| C07b | CLI operation-recovery | unknown/partial、原意图恢复及有限退役 |
| C07c | Broker consumer-state | scope/epoch、fork、取消与迟到交付 |
| C08 | Broker verify-notion-agent-workflows | 自然任务结果、实际正文、工具必要性 |
| C09 | CLI consumption | 共享获取、预算、取消、实际等待与完整性 |
| C10 | Broker integration | Pro/Mini/imile-win 源码→产物→普通入口→实际加载→会话/服务；旧架构退役 |
| C11 | CLI verify-ntn-skills | 合同→场景→运行→候选/加载→原件 |

C07 的总索引由 consumption 维护，三个状态子合同各有唯一 owner。
resource-lifecycle 拥有 CLI 当前生命周期模型；operation-recovery 拥有实际管理恢复回放，两者互相引用，不重复 writer。
请求引擎模型只拥有请求准入和 producer/waiter；Broker 模型只证明其明确假设下的消费者状态。形式化验证者不成为第二个产品状态 owner。

## 场景选择

索引保留审计 T01–T15 的危险时序，并增加 T16 主动采用、T17 查看不采用、T18 连续三轮恢复故障、
T19 开关四组合、T20 多根共享 Requires、T21 三机普通入口、T22 本地充分负例、T23 结果失败传播及 T24 双库选择、引用与原操作续接。
每行含前置状态、事件顺序、oracle、owner、入口、最低执行层及是否仍需 live 抽查。

每个入口同时列 command 和 required_inputs。命令里的 `/absolute/owned/` 是待替换的自有路径，
只有补齐配置、目标身份与环境后才可执行；列表本身不表示运行完成。
C10/T21 复用 Broker 的日用验证与 next 交付设施。现有 Pro/Mini worktree plan/run/aggregate 只证明其原两机启动/metadata切片；普通独立安装与 imile-win 各用户 profile 另留实际入口、加载、服务和 provider 回执。
plan 及 candidate-plan 只准备输入，帮助输出也不是场景成绩。
candidate 是项目级检查，不能替代三机普通日用入口；候选实现模块不能直接作为 CLI 调用。

T01 最低执行层是 host。Default 分发、启动或接纳变化使用 Broker 的 `notion-sdk-pi.mjs run --scenario local-distribution`：实际独立服务完成根与 Requires、发布 V/S，Pi 只在下一独立 input 接纳；核 off/on、迟到完成、停服固定读取和实际 provider 正文。完整的本地包不依赖服务 RPC，未就绪内容不得阻塞普通输入或进入目录。

既有 `http-warm-restart`、`http-warm-directory-expired`、`http-smart-revalidate` 和 `http-smart-current` 继续验证明确的非 Default 消费，夹具将全部 Default=false；按受影响边界选择并沿 `evidence` 重验。只有该受控服务窗口没有同期背景工作时，fresh 目录与正文的整个暖阶段才要求 HTTP 为 0。目录到期可有明确 list，metadata 续证不延长独立正文期限。Required 变化后的取消/429 不恢复旧 current，原已接纳 pin 仍固定。场景核新 PID/session、制品/证据时间和实际 provider 全文；这四项不能代替 Default 分发或普通生产服务总成本。

普通安装和真实 Notion 的明确缓存复验使用 daily 公开入口 `cache-plan` 与 `cache-run --live`，scope 为 `ordinary-pi-cache-reuse`；保留正常 HOME/agentDir/配置/Store。`consumerService.entry` 必须是普通配对 CLI 的规范绝对路径，观察一个完整服务窗口后恢复普通 supervisor。报告过期目录刷新、现场 Requires、服务后台 HTTP 与实际正文策略，物理请求只计一次。该动作使用受控 provider，不替代自然模型、Default 全覆盖、next 交付或三机日用；plan 不构成执行成绩。

自然用户旅程由 Broker 的 verify-notion-agent-workflows 负责，复用 candidate-plan/candidate-run。长期语料在 scripts/notion-agent-scenarios.json；本轮对象绑定和原件分别保存，T编号仍归本索引。日常主环境不带 -ns；对照仅关闭默认原生发现，Broker local仍可能存在。两者正式模型均为 magpie/group/worker。有限事件在同进程轮间等待真实写入与读回完成，恢复/分叉/compact使用Pi公开入口。

T24 分别运行双库管理与消费、跨库完整引用、原 Source 操作续接三条旅程。使用同一凭据下两个不同的 Library 根页，保留同名对象、原 Store 和操作身份；各旅程只证明其实际运行的切片。切换默认库不能改写已采用的任务或完整引用，控制端不能替模型恢复写入，也不能用 T22 的本地充分负例替代双库证明。

不要遍历全部笛卡尔积。精确当前正文期限、candidate 十分钟接纳期限、确认退出后一天恢复窗、publication/取消等使用受控时钟和 barrier；
真实 Pi 执行代表性时序并核实际 payload。增加失败缩减后，更新原场景和所属实现回归，不按 bug 新建 Skill。
已有命令是入口，不表示该场景已通过；新增合同的生产反例及当前修复需取得新结果。

- 固定 A 与 current B 分开。目录刷新和 TTL 不偷偷升级任务；明确采用 B 才提交新完整选择。
  仅修改名称、描述或 Default Context 时，内容 version 保持不变，opaque snapshot 身份绑定每次完整 record。
  A→B→C 后须跨独立进程和 cache clear 验证三个原绑定；伪造 record 仍拒绝，真实正文编辑才生成新内容 version。
- Default 根由 Enabled、Default Context 与 kind 决定，包含 router、排除 prompt；View 仅是明确远端查询。
  服务完成根与全部 Requires 的真实文件后，原子提交 D/serving，派生 V 并发布受管 S；未完成包不曝光。
  Default-off 立即撤下 V，unknown 不冒充空集合，迟到完成不能复活；普通更新可保留仍允许的完整旧 serving。
  目录撤下不 release 已接纳任务，授权拒绝另判。Broker 的原生目录、补全和命令共用一次接纳；continuation/steering/retry 保持原目录。
- 唯一正文位于 core 的 packages/ARTIFACT/tree，manifest 绑定完整文件；D/serving、派生 V、S、会话引用与有效上下文职责分开。清除观察不等于空 Store，不保留旧 objects/snapshots 或 Broker 正文副本 reader。
  Core 持久事实按 scope、完整依赖指纹和 epoch 判断 current；已知变化遇到 unknown/失败仍保持 dirty。重复 unchanged 不反复制造失效。
  最终 root 与全部 Requires 统一核事实、权限和退休记录；一页 unchanged 或根成功不能替代全图准入。旧 observation 缺 proof 必须补验，不由 schema 升级获得资格。真实 Store 的同协议旧库加表后，旧 pin/bytes 保留，current 经完整元数据补验；原网络观察时序不得由后到 caller 改写。
  Broker 保留原 ticket、scope、pin 与完整交付守卫，不镜像第二份持久证据。Git 60 秒共享 ref hint 只提示上游变化，不能替代 Notion declaration、授权或固定 plan。
  不能恢复的 mandatory closure 应降级该能力；后续普通聊天和刷新请求必须可达模型。
  真实 physical page 拒绝覆盖该页已知旧/新稳定身份；alias 丢失、改绑或读取失败不能抹去此事实。
  physical 授权观察不冒充第二份正文缓存；当前成功须经原 owner/fence，不能将新身份正文替换旧 pin。
  区分构造的 Store seam 与公开 SQLite：后者在 alias 退休后仍拒绝改绑另一个 stable identity。
  公开恢复用同 stable 的两个正文版本验 scalar/batch、clear 与 fresh 后各自 pin/hash；不能把改绑前提不成立的失败写成已复现。
- 精确 owner/Requires/Members 读取只观察所选 physical targets 与完整 stable claims，Disabled 重复声明仍参与。
  局部元数据不标 complete；catalog/name 与 native 外部引用的完整 inventory 保留独立义务。
  stable query 只选身份，正文前 exact owner GET 与正文后的 owner/Files/Source fence 都需真实当前观察。
  有界查询、物理 alias 和缓存授权的实现回放不能由不含这些变量的有限模型 PASS 代替。
- 当前 Source 声明与稀疏阅读投影分开；脚本、测试、二进制和 mode 仍属于完整消费树。
- 内容 Operation 与独立 projection intent 是两条状态轴。projection pending 不将内容 owner 改为 applying，
  也不能在结束时把另一个 writer 的 unready owner 改回 ready。
  Native inline 校正属于原内容 intent：先绑定完整 Markdown 与实际块，只修正原普通文本新增的链接或精确匹配的有效 Skill 超链接丢失，再做原严格全文比较。
  Skill 超链接的原生传输只允许可逆的中性路径对；完整 Skill、Library、路径和 snapshot 语义必须相同。默认入口不替换为 SKILL.md，代码/普通文字/图片目标不归一化。
  原输入与 Markdown 请求身份不变；校正 ACK 丢失后须先观察原精确块，不能盲目重放或用中间结构阶段标记 ready。

## 结果回执

复用现有 controller 的 commands、安装结果、模型 summary、SDK/host 日志及 Pi trace。
用一个薄回执引用它们；不要复制正文、建立永久结果数据库或新调度器。
[run-receipt.mjs](../verification/run-receipt.mjs) 只检查字段及证明层级，不执行或认证底层行为。

```sh
node --test verification/run-receipt.test.mjs
node verification/run-receipt.mjs /absolute/owned/run/receipt.json
```

回执 version 为 1，包含：

| 字段 | 必要事实 |
| --- | --- |
| run_id、contract_ids、scenario_id | 唯一实际运行、对应索引；多票引用同一 run 不重复计数 |
| status、reason、retest_of | passed/failed/blocked/not_run；非通过有原因；复验保留原失败关联 |
| command、started_at、finished_at | 实际 argv/cwd 与起止；not_run 不伪造执行时间 |
| source_tuple | repository、完整 commit、dirty、实际输入树 sha256 |
| loaded_artifacts | role、实际 path、sha256；分支名或版本字符串不能代替 |
| environment | 物理 machine、runtime、scope_fingerprint；不得包含凭据 |
| initial_state | cache/session、oracle 是否独立、初态原件 uri/hash；cold 不能由同一 Store 预读期望值 |
| evidence | layer、Notion/host/provider 来源与 prompt_kind |
| raw_evidence | 原件 uri/sha256；完整正文、provider payload 和网络日志按原件保存，不内嵌此回执 |

source_tuple 和 loaded_artifacts 记录实际输入与加载；脏树的 tree_sha256 必须覆盖所执行的受影响文件，
不能只写 HEAD。host/installed/live/natural 层要求完整 CLI/Broker 配对。
原件哈希必须从文件计算；校验器不凭格式检查证明文件存在或内容正确。

layer 分 static/model/unit/store/sdk/host/installed/live/natural。
live 要真实 Notion、Pi 和 provider；natural 还要求自然用户提示与真实模型，不能来自受控 provider 或预先指定工具/flag 的提示。
纯本地自然控制组可标 Notion not_used，但不能作为真实 Notion 通过。
模型配置突变、真实 guard mutation、生产代码+fixture、真实 SQLite 进程、安装态 HTTP 与自然模型各按实际范围记录。

passed 必须有真实命令、输入/加载身份、起止和原件。
blocked 是所需环境/权限/输入不可用；not_run 是未执行；观测到违约为 failed。
`summarizeRunReceipts` 对本次必需运行集合保留失败，空集合也不会通过。
原首次失败独立保留；复验不得覆盖它，选择新的最终候选结果时写清 retest_of 和影响面。
receipt-valid 只表示结构有效，不等于底层通过；缺字段、fixture 充 live 和机器不符须拒绝。

## 当前与历史

历史结果只覆盖其原始版本、输入、安装与实际观察层。复用证据时先核对候选和受影响边界；
不能由一次局部通过推导三机普通入口、长会话或未运行的宿主已通过。原失败、未知结果与
未执行项继续保留，后续修复通过另记新运行。OMP/Tern 等其他宿主各自验收。

accepted pin 在实例有效期间没有活动 TTL；candidate 取消/过期不释放先前 pin，只有明确关闭或首次确认进程退出才开始恢复窗。GC 与 V、实际 S、producer、实例引用及未结 OP 共用同一屏障。
当前已退役的 ACK/review/completion、永久历史 pin、旧工具和旧 reader 不恢复。
有限清退完成后删一次性运行入口，静态失败证据保留。当前精确恢复、有界重试和能力降级沿唯一实现继续验证。
形式工具版本、覆盖输入、实际 guard 和 CI 由对应领域维护；hash 变更先审代码，不自动刷新放行。

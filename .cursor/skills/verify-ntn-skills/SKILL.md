---
name: verify-ntn-skills
description: "定位 ntn-skills 当前实现、公共 CLI 与独立安装的验证责任。按 AH-1370 的单轨合同和实际影响范围选择独立领域；修改验证入口、回执或 CLI/SDK/Pi 交接时使用。"
---

# ntn-skills 验证路由

从 [当前合同索引](../../../docs/verification-contracts.md) 选择当前 C/T 验收项，再按 [current-convergence](features/current-convergence.md) 进入已有执行配方。本入口不负责替代管理或消费实现，也不负责用受控测试证明真实 Notion、安装包或 Pi 已完成。

当前合同以 Notion 为管理权威，CLI/core 持有唯一真实文件 Store、消费合同与独立用户消费服务。Default 完整根与 Requires 就绪后发布本地 V 和受管软链 S，Broker 在下一独立输入接纳 V；非 Default 保持明确远端发现和按需消费。Builtin 随包离线使用。git-only、mixed、native 保留严格 Content、revision/hash、权限、完整树、请求预算与必要在途状态。

| 改变的行为 | 主要入口 | 实际证明范围 |
| --- | --- | --- |
| 原生 CRUD、完整树、Trash 恢复、关系与清理 | [管理](../verify-notion-management/SKILL.md) | 作者命令、当前字段、同页恢复；全库治理单列 |
| 当前读取、选择、缓存、导出 | [消费](../verify-notion-consumption/SKILL.md) | 字节、目录、权限和成本 |
| 当前 Source、来源获取、首次引用物化和阅读投影 | [来源](../verify-notion-source-onboarding/SKILL.md) | [精确物化](features/source-materialization.md)、成员发布与独立投影 |
| 当前权威和资源状态 | [资源状态](../verify-notion-resource-lifecycle/SKILL.md) | 可执行当前不变量；旧模型不继承 |
| unknown、partial 和有限对账 | [操作恢复](../verify-notion-operation-recovery/SKILL.md) | Profile/resource 的当前边界；完整 writer 单列 |

Broker 的 verify-notion-agent-workflows 负责自然用户旅程、混合来源选路及真实模型管理闭环；验证指引与私有判据不得预加载给被测模型。
Broker 的 verify-notion-skills-integration 负责双仓开发隔离及 CLI→SDK→Pi 的实际交接；AH-1360 收敛必要验证，AH-1375 负责双仓 next、Pro/Mini/imile-win 普通入口、文档与最终残留审计。历史安装结果不代替本轮实际加载与会话接纳。OMP/Tern 扩展和空闲热接纳仍延期。

## Launch

并行开发先沿 Broker 的[隔离开发规范](https://github.com/yoyooyooo/pi-context-broker/blob/next/docs/isolated-development.md)
创建两个独立 clone 和任务分支，再选择明确的私有 build ID 运行。命令合同与隔离
验证由该仓库现有 integration Skill 持有，不在 CLI 新增一套环境入口。不得在日用
CLI/Pi 指向的 checkout 重建，不共享其他任务的依赖、构建或运行目录。隔离运行
不放宽正式 next、formal 或正常日用环境检查，也不替代下述领域验收。

从仓库根执行。复用 [harness Launch](references/harness.md#launch) 的运行目录、配置、状态、cache、data 隔离和凭据注入；不复制作者 Store。只补实际缺少的依赖/构建。controller 只负责 init/doctor/cli/empty/cleanup；安装直接运行现有 package:check，导入使用当前公开 CLI。

记录实际 checkout、候选包和范围。源码可运行不代表包已安装；分支更名不证明当前内容已转换。写入仅针对任务已授权的对象。

## Doctor

~~~sh
bun .cursor/skills/verify-ntn-skills/scripts/control.ts --help
bun test packages/cli/test/verification-skill-map.test.ts packages/cli/test/builtin-guidance.test.ts packages/cli/test/installed-package-ci.test.ts
~~~

这些检查只证明路由、包内说明、引用和 CI 接线。安装包门禁要求 CLI 与 SDK 使用同一 archive、失败不被忽略，并始终上传报告和请求日志，排除 node_modules。实际安装结果仍由 package:check 提供；正文、全库清理和 Pi 按各自入口验证。

## Drive

按 [current-convergence](features/current-convergence.md) 选必要组。领域内只跑对应当前回归。当前入口和实现已经移除的行为，不为旧测试补回兼容或历史证明。

安装检查复用 [portable-export-package-consumption](features/portable-export-package-consumption.md) 的当前 archive/bin/SDK 设施与全部当前用例。受控安装通过不能替代真实 Notion 清理或 Pi 日用。未执行的边界明确 blocked/not_run，只沿现有领域入口补必要检查。

随包产品指引沿 [skills 命令检查](features/builtin-management.md) 核目录、主文、支持文件和实际包路径。`skills list/get/path` 离线只读，指引随 CLI 更新；不建立独立 Skill 安装或 Notion 副本来验证该命令。

原生日常管理沿 [skill-maintenance](features/skill-maintenance.md#原生日常管理与实际-pi)
覆盖公开四动作、语义规范化、局部更新与自动清理。真实 magpie/group/worker
用自然任务验证维护和 Source sync 默认选择实际执行包的 Builtin，已连接库也不先搜
远端同名指引。用户日用复验使用普通 Pi、正常本地 Skills 和自动加载的 Broker，
并按场景补 `pi -ns` 对照；隔离 `-ne` 不替代日用范围。
显式选择 Notion／团队工作流另验：仅查看用 read，采用时沿同来源精确 ref 用
notion_use/CLI use 加载 Requires；失败、不完整发现和 pending 不改选 Builtin。
普通业务发现保持远端；被编辑目标仍只 inspect，已选任务内容保持。
Broker 无 enabled Notion source 时不注入目录／工具／系统指导，显式 setup 仍可读 CLI Builtin。
不在提示里预填字段或命令来替代指引发现。

[skill-domains.json](../../../verification/skill-domains.json) 记录当前 feature 的唯一主要 owner 与可执行回归。[feature map](features/README.md) 只路由现有能力及明确未实现边界，不保留已取消流程的执行说明。

## Evidence

沿 [结果回执](../../../docs/verification-contracts.md#结果回执) 将合同、场景、run、命令、源码/加载字节和原件 hash 连起来。复用现有输出，标 passed / failed / blocked / not_run、剩余缺口及复验关系。模型、真实 Store、受控服务、安装、live 和 natural 分层；partial 不算完整通过。

没有请求计数不报 0 HTTP；metadata 通过不报全文；目标通过不报全库清理。总成本包括独立服务的观察、安装、重试与恢复；记录真实制品和引用身份，不另建结果数据库或重复的产品状态。

Trash 恢复按 [单条命令验收](features/current-convergence.md#单条命令恢复已完成的投影)
执行：先清生成正文再 trash 整个已完成 Skill，靠一次公开 --restore 恢复并完整
对照，再同命令核零写。额外 Agent 写操作不能拼出通过；未实跑仍记 not_run。

## Cleanup

复用 [harness Cleanup](references/harness.md#cleanup) 的自有范围与系统 Trash。当前未完成操作所需状态暂留，完成或明确放弃后有界回收。保留当前唯一字节；历史 pin 不成为永久保留根。

各域按 AH-1370 的九项必做工作与实际影响范围停止，不把历史 Done 重计当前通过；历史结果保留原版本和范围。一次性转换先保全唯一作者内容、有效引用与未结管理意图，完成后删除转换器和旧运行入口。Skill 作者检查与独立冷启动使用分开，未执行后者记 instruction_evaluation:not_run。

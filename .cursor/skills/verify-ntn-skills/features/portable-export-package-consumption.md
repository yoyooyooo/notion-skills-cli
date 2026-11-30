# Current export and installed package consumption

主要入口：[verify-notion-consumption](../../verify-notion-consumption/SKILL.md)。只验证当前合同；旧 operator、迁移 cache、authoring/history 和 Pi maintenance 包门禁已移除。

## Launch

使用当前 checkout、受支持的 Node.js 与 npm。复用现有仓库构建和 package check；不复制作者 Store，也不预填消费者的 snapshot、object 或 receipt。

```sh
bun run package:check
```

该入口在新的外部目录构建 CLI、SDK 与实际声明闭包，再打 tarball 并通过 npm 独立安装。它检查包内文档链接、依赖、公开命令 schema，以及 `skills list/get/path` 的目录、完整主文和支持文件。检查默认 Markdown、JSON、`--full` 和实际目录路径，核对离线读取不依赖凭据或应用状态。退役命令及 `readOnly` 参数应明确拒绝。

CI 接线由 `packages/cli/test/installed-package-ci.test.ts` 检查：每条矩阵路径都执行现有 package check，CLI 与 SDK 使用同一 archive，失败不被忽略；报告和请求日志始终上传，排除 node_modules。该静态检查不代替实际 package:check，也不要求启动 Pi。

## Drive

同一次 package check 运行现有 `sdk-fixture.ts` 与 `sdk-package-smoke.mjs`，明确启动同一安装包的独立消费服务并在结束时关闭。fixture version 2 只提供当前 Notion 服务事实，不保留历史 cache。最终报告应为 `contract=current-only`、`selection=all`，所有当前用例全部通过：

- 安装 SDK 4、Consume 2、Resource Read 2 的导出、声明与退役输入拒绝。
- 完整 catalog 分页和 SDK limit/cursor。
- 主正文、完整 Files 分页、当前缓存命中。
- use 完整 manifest、选中资源 UTF-8/CRLF/二进制/空文件字节和子文档正文。
- 字节预算与 attention 明确拒绝。
- 已选 File 当前描述符变化后要求重新选择，不查历史。
- 安装 CLI 的 files/read 与完整目录导出，含可执行 mode。
- consume 与 readResources 各自的响应头前和正文中取消；等待实际 transport 关闭并成功重试。

读流程只允许 GET 和语义查询；所有会报告 effects 的消费结果必须为远端零语义写。完整文件目录不代表所有资源已下载。检查实际请求 ledger 和导出 bytes，不以 fixture 配置代替结果。

## Real Notion and Pi boundary

受控安装态通过，不证明真实 Notion 已完成字段迁移、全部正文投影、全库残留清理或 Pi 日用。必要的真实 export 使用授权的目标与当前安装包；读取实际产物并核对每条声明路径的完整 bytes/mode。完整导入已由 [当前 import](import-create-recovery-dry-run.md) 提供；本次消费包检查不替代在授权实库执行导出、修改与再次导入，未执行的部分记 not_run。

Broker 使用同一最终 CLI SDK 4 产物做交接，AH-1375 负责 Pro/Mini/imile-win 普通入口与实际 Pi 验收。HTTP 成本包含服务启动、后台安装、显式请求和恢复，不把客户端零请求解释成总成本为零。OMP/Tern 扩展延期；完成必要证明后停止扩大矩阵。

## Cleanup

报告实际 archive、installed bin、SDK path、命令和成功/失败边界。保留一份结果即可；清理范围限本次自有临时目录，并沿用系统 Trash。无需新建版本档案、证明链或 runner。

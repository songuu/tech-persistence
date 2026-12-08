---
title: "架构缺陷收敛与 Gemini（Gemini CLI + Antigravity）全栈完整适配"
type: sprint
status: completed
created: "2026-12-08"
updated: "2026-12-08"
tags: [sprint, architecture, gemini, antigravity, multi-runtime, self-learning, orchestrator]
---

# 架构缺陷收敛与 Gemini（Gemini CLI + Antigravity）全栈完整适配

> **Status:** `completed`
> **Created:** 2026-12-08
> **Updated:** 2026-12-08

---

## 需求分析

### 要做
- **修复现存 P0/P1 架构缺陷**：
  1. 修复 `scripts/lib/memory-tools.js` 中 `tp_memory_save` 将 `detectStableProjectIdentity()`（`project-<24-hex>`）误用作 Memory v5 存储目录（读者均为 `detectProjectIdentity()` 12 位 hex）的黑洞写入 bug，并在写入后刷新 `MEMORY.md` 轻量索引。
  2. 修复 `plugins/tech-persistence/scripts/build-codex-plugin.js` 生成的 `run-hook.js` 吞掉 `guard-handoff-path.js` 退出码 `2` 的问题（在不泄露子进程原始 `stderr` 的安全边界下透传 `exit 2` 与固定诊断码 `HANDOFF_PATH_BLOCKED`）。
  3. 修复 `scripts/smoke-cross-platform.js` 在 Windows 下硬编码 `C:\Apps\Git\bin\bash.exe` 导致误调 `System32\bash.exe`（WSL shim）失败的跨平台测试 bug。
  4. 收敛 3 套分裂的文本投影正则到单一词边界安全模块 `scripts/lib/runtime-text-projection.js`，修复 `.codex/commands/agent-loop.md` 的 `"Codex × Codex"` 伪造 provenance 腐蚀与 `install-codex-text-asset.js` 无词边界替换 bug。
  5. 清理仓库卫生与脑裂隐患：将 `.claude/settings.local.json`、`*.local.json`、`.ruff_cache/` 纳入 `.gitignore` 并从 Git 索引移除 `.claude/settings.local.json`（保留磁盘本地文件）；将 `.claude/settings.json` 改为跨机器安全的相对/容错协议；合并 `.claude/rules/architecture.md` 与 `.codex/rules/architecture.md` 的冲突 ADR 编号（消除双端规则脑裂）；让 `deepseek-harness-skill-projection.js` 忽略 `__pycache__` / `*.pyc` 运行态字节码缓存；增强 `pre-commit-check.js` 对共享 `lib/` 与 `schemas/` 漂移的感知。
- **全栈 6 层完整适配 Gemini（同时覆盖 Google Antigravity 与 Gemini CLI 双形态）**：
  1. **Runtime Registry & 治理账本层**：重构 `scripts/lib/runtime-paths.js` 支持 `claude | codex | gemini`（`~/.gemini/homunculus`、三端 `compatReadDirs`、`.gemini`、`GEMINI.md`、`GEMINI_SESSION_ID` / Antigravity 会话环境变量）；扩展 `behavior-events.js`、`self-learning-service.js`、`memory-tools.js` 与 `schemas/self-learning/*.json` 原生接纳 `gemini` 运行时与 `gemini_hook | gemini_cli | gemini_mcp` 权威源。
  2. **双清单插件/扩展投影层**：新增 `gemini-native/` 与事务化构建/投影器 `scripts/gemini-plugin-projection.js`，支持一键生成/安装/校验 **Antigravity 插件包**（`plugin.json`、`mcp_config.json`、根 `hooks.json`、`rules/AGENTS.md`、33 个带完整 `name`+`description` frontmatter 的 `skills/`）与 **Gemini CLI 扩展包**（`gemini-extension.json`、`GEMINI.md`、`hooks/hooks.json`、23 个 `commands/*.toml`、33 个 `skills/`），不在 Git 中新增数百份重复 `lib/*.js` 跟踪文件。
  3. **双协议生命周期 Hook 适配层**：新增 `scripts/lib/gemini-hook-registry.js` 与 `scripts/gemini-hook-adapter.js`，同时兼容 Antigravity（camelCase protojson、`injectSteps`、秒级超时）与 Gemini CLI（snake_case JSON、`BeforeAgent`/`BeforeTool`/`AfterTool`/`AfterAgent`/`SessionEnd`、毫秒级超时），覆盖有界 `<active-sprint>` + `promoted` 候选注入、`TP_SELF_LEARNING_CONTROL_V1:` 控制信封验签、按需记忆召回、顶层 handoff 写入阻断、受治理行为采集与 Transcript outbox 入队。
  4. **架构感知项目规范与安装/预检/校验闭环**：升级 `scripts/project-standards.js` 支持 `--runtime gemini` 与 `--runtime all`（产出 `.gemini/project-standards.json`、`GEMINI.md` 路由块与 `.gitattributes` LF 保护，更新本仓自举资产并替换 `.agents/` 旧残片）；新增 `install-gemini.ps1`、`install-gemini.sh`、`install-all.sh` 并扩展 `install-all.ps1`、`scripts/preflight.js --gemini`、`scripts/validate-gemini-install.js`。
  5. **`/agent-loop` 编排器 Provider 与 Goal Lease**：在 `provider-adapter-registry.js`、`runtime-adapters.js`、`provider-profiles.js`、`capability-router.js`、`runtime-capabilities.js`、`goal-lease.js`、`agent-orchestrator.js` 及 `schemas/agent-loop/*.json` 中新增 `gemini-print` 与 `gemini-exec` 原生适配器及 `--spec-provider/--implementation-provider/--review-provider gemini` 角色路由。
  6. **Transcript 同步与 `/sprint evidence`**：在 `scripts/lib/transcript-source-adapters.js` 新增 `gemini-jsonl-v1`（兼容 Gemini CLI 会话 JSONL 与 Antigravity `brain/<id>/.system_generated/logs/transcript.jsonl` 脱敏投影），并在 `scripts/sprint-evidence.js` 支持 Gemini/Antigravity 宿主 Transcript 发现与状态核证。

### 不做
- 不在未经用户额外指令的情况下强行覆写用户本机全局 `~/.gemini/settings.json` 或 `~/.gemini/config/config.json` 中的私有账号/权限状态（安装脚本通过独立临时沙箱完整回归测试，并提供显式安装命令）。
- 不破坏既有 Claude Code（`1.0.4`）与 Codex（`1.0.8`）插件包的向下兼容契约和既有单测。

### 成功标准
<!-- acceptance-contract:start -->
- [x] P0/P1 修复闭环：`tp_memory_save` 写入后可通过 `tp_memory_search` 真实检索命中；`run-hook.js` 在 `guard-handoff-path.js` 返回 `2` 时返回退出码 `2` 且不泄露原始 `stderr`；`node scripts/smoke-cross-platform.js` 在本机 Windows 环境 `0 fail`。
- [x] ADR 与投影防漂移闭环：`.claude/rules/architecture.md`、`.codex/rules/architecture.md`、`.gemini/rules/architecture.md` 共享无编号冲突的同一份 ADR 台账；`.codex/commands/agent-loop.md` 消除 `"Codex × Codex"` 伪造 provenance。
- [x] Gemini 双形态资产与安装闭环：`gemini-plugin-projection.js` 可在隔离目录完成 Antigravity 插件与 Gemini CLI 扩展的 `build/inspect/install/verify` 事务闭环，`validate-gemini-install.js` 与 `project-standards.js --check --runtime all` 全部通过。
- [x] 自学习、Hook、Orchestrator 与 Transcript 全链路闭环：新增离线单测覆盖 Gemini 双协议 Hook、自学习 `TP_SELF_LEARNING_CONTROL_V1:` + `tp_memory_save`、`gemini-print`/`gemini-exec` 编排适配与 Goal Lease、`gemini-jsonl-v1` Transcript 流式脱敏投影及 `sprint-evidence.js` 宿主发现；全量 `node scripts/run-tests.js` 与 `npm run site:test` 通过。
<!-- acceptance-contract:end -->

### 风险和假设

**关键假设验证**（兑现 ADR-012）：

| 假设 | 验证方式 | 实际 |
|------|---------|------|
| `run-hook.js` 不能直接转发子进程 `result.stderr`，否则会触发安全校验失败 | Read `scripts/validate-codex-plugin.js` L154-173 与 `scripts/test-run-hook-wrapper.js` | 已验证：`validateRunHookWrapper` 明确禁止出现 `result.stderr`，因此 `guard-handoff-path.js` 阻断必须通过固定诊断码 `HANDOFF_PATH_BLOCKED` + `process.exitCode = 2` 透传 |
| Antigravity 与 Gemini CLI 的插件/扩展清单和 Hook 协议存在结构差异 | Read 内置 `agy-customizations/docs/{plugins,hooks,mcp_servers,skills}.md` 及 `~/.gemini/config/plugins/figma/` | 已验证：Antigravity 读根 `plugin.json`、`mcp_config.json`、根 `hooks.json`（命名对象 + camelCase + `injectSteps`）且丢弃无 `name` frontmatter 的 `SKILL.md`；Gemini CLI 读 `gemini-extension.json`、`hooks/hooks.json`（`BeforeAgent`/`BeforeTool` + snake_case）和 `commands/*.toml` |
| `test-self-learning-mcp.js` 对未指定运行时的 MCP 调用默认断言 `codex_mcp` | Read `scripts/test-self-learning-mcp.js` L672-676, L780-784 | 已验证：未显式声明 `TECH_PERSISTENCE_RUNTIME=gemini\|claude` 时保持 `codex_mcp` 默认归因，显式运行时为 `gemini` 时归因为 `gemini_mcp`/`gemini-mcp`，兼顾兼容与准确归因 |
| `validate-claude-install.js --project` 会校验 `.claude/settings.json` 中的 5 个经典 Hook 及 `onFailure: block` | Read `scripts/validate-claude-install.js` L156-196 | 已验证：校验器按 `scriptPattern` 与 `timeout`、`onFailure` 匹配命令字符串，因此可将硬编码 `C:/Users/Administrator/...` 替换为仓库相对脚本路径 `node "./scripts/prompt-submit.js"`，既跨平台又 100% 通过校验 |

---

## 技术方案

### 方案概述
采用**“单一权威源 + 声明式运行时注册表 + 按需事务投影”**（用户明确要求全栈完整适配 Antigravity 与 Gemini CLI，且一并修复全部 P0/P1 架构问题）：
1. **底层注册表化**：把 `runtime-paths.js`、`project-standards.js`、`behavior-events.js`、`provider-adapter-registry.js`、`goal-lease.js` 中的 `claude|codex` 二元分支统一升级为包含 `gemini` 的三运行时契约，并用 `scripts/lib/runtime-text-projection.js` 收敛所有文本替换规则。
2. **双形态零膨胀构建**：通过 `gemini-native/` 保存精简的 Gemini/Antigravity 原生入口与规则模板，由 `scripts/gemini-plugin-projection.js` 在构建/安装期从 `user-level/`、`codex-native/`（渐进披露技能结构）和 `scripts/` 组装完整的 Antigravity 插件目录与 Gemini CLI 扩展目录（带整树 SHA-256 receipt 与 CAS 回滚），避免向 Git 提交第三套 `lib/*.js` 副本。
3. **双协议统一 Hook 处理器**：`scripts/gemini-hook-adapter.js` 在单入口内自动嗅探 Antigravity（camelCase protojson / `hookEventName` / `toolCall`）与 Gemini CLI（snake_case / `tool_name` / `tool_args`）输入，复用既有 `codex-active-sprint`、`memory-search`、`guard-handoff-path-codex`、`self-learning-store` 与 `runtime-transcript-outbox`。

### 契约接口

| 契约名 | Before | After | 影响副本 / 消费者 |
|--------|--------|-------|------------------|
| `runtime-paths` 运行时规范 | 仅 `claude \| codex` 二元三目分支 | `RUNTIME_SPECS` 支持 `claude \| codex \| gemini`（`~/.gemini/homunculus`, `.gemini`, `GEMINI.md`） | `scripts/lib/runtime-paths.js`, `plugins/tech-persistence/**/lib/runtime-paths.js` |
| `self-learning` 运行时与来源枚举 | `runtime: claude\|codex\|unknown`; `source: claude_hook\|codex_cli\|codex_mcp\|...` | 新增 `runtime: gemini` 与 `source: gemini_hook\|gemini_cli\|gemini_mcp` | `scripts/lib/behavior-events.js`, `self-learning-service.js`, `memory-tools.js`, `schemas/self-learning/*.json` |
| `run-hook.js` 阻断传播契约 | 仅 `prompt-submit.js` 非零退出返回 `1`，`guard-handoff-path.js` 被吞为 `0` | 新增 `guard-handoff-path*.js` `status === 2` 时输出 `HANDOFF_PATH_BLOCKED` 并设置 `process.exitCode = 2` | `build-codex-plugin.js`, `validate-codex-plugin.js`, `test-run-hook-wrapper.js` |
| `project-standards` 目标运行时 | `--runtime claude\|codex\|both` | `--runtime claude\|codex\|gemini\|both\|all`，新增 `.gemini/project-standards.json` 与 `GEMINI.md` 入口 | `scripts/project-standards.js`, `GEMINI.md`, `.gemini/*`, `.gitattributes` |
| `agent-orchestrator` Provider 与 Schema | `claude-print`, `claude-bare`, `codex-exec`, `codex-app-server`, `openai-compatible-chat` | 新增 `gemini-print`, `gemini-exec`, `gemini-host` owner 与 `--{spec,implementation,review}-provider gemini` | `scripts/agent-orchestrator.js`, `scripts/agent-orchestrator/*.js`, `schemas/agent-loop/*.json` |
| `transcript-source-adapters` | `codex-jsonl-v1`, `harness-events-jsonl-v1`, `external-jsonl-hash-v1` | 新增 `gemini-jsonl-v1`（兼容 Gemini CLI 与 Antigravity transcript JSONL） | `scripts/lib/transcript-source-adapters.js`, `scripts/sprint-evidence.js` |

### 任务拆解

- [x] **Task 1**: 修复 P0 缺陷与仓库卫生（`tp_memory_save` 双 ID 与索引同步、`run-hook.js` `PreToolUse` 阻断透传、`smoke-cross-platform.js` Git Bash 解析、`.claude/settings.json` 跨平台化、`.gitignore` 忽略 `*.local.json`/`.ruff_cache`、ADR 台账去冲突合并、`deepseek-harness-skill-projection.js` 忽略 `__pycache__`） — 文件: `scripts/lib/memory-tools.js`, `plugins/tech-persistence/scripts/build-codex-plugin.js`, `scripts/validate-codex-plugin.js`, `scripts/smoke-cross-platform.js`, `.claude/settings.json`, `.gitignore`, `.claude/rules/architecture.md`, `.codex/rules/architecture.md`, `scripts/deepseek-harness-skill-projection.js` — 风险: L3
- [x] **Task 2**: 统一多运行时注册表、安全文本投影器与自学习治理枚举（消除 `"Codex × Codex"` 腐蚀，打通 `gemini` 运行时路径、记忆互读与 `TP_SELF_LEARNING_CONTROL_V1` 权威验签） — 文件: `scripts/lib/runtime-paths.js`, `scripts/lib/runtime-text-projection.js`, `scripts/install-codex-text-asset.js`, `scripts/propagate-command-changes.js`, `.codex/commands/agent-loop.md`, `scripts/lib/behavior-events.js`, `scripts/lib/self-learning-service.js`, `schemas/self-learning/behavior-event.schema.json`, `schemas/self-learning/behavior-episode.schema.json` — 风险: L3
- [x] **Task 3**: 构建 Gemini 双形态（Google Antigravity + Gemini CLI）原生资产、双协议生命周期 Hook 适配器与事务投影器 — 文件: `gemini-native/GEMINI.user.md`, `gemini-native/GEMINI.project.md`, `gemini-native/rules/AGENTS.md`, `scripts/lib/gemini-hook-registry.js`, `scripts/gemini-hook-adapter.js`, `scripts/gemini-plugin-projection.js` — 风险: L3
- [x] **Task 4**: 升级架构感知项目规范、本仓自举配置与全平台 Gemini 安装/预检/校验脚本（清理 `.agents/` 旧残片并同步 `pre-commit-check.js`） — 文件: `scripts/project-standards.js`, `GEMINI.md`, `.gemini/project-standards.json`, `.gitattributes`, `scripts/preflight.js`, `scripts/validate-gemini-install.js`, `install-gemini.ps1`, `install-gemini.sh`, `install-all.ps1`, `install-all.sh`, `scripts/pre-commit-check.js` — 风险: L3
- [x] **Task 5**: 接入 `/agent-loop` 外部编排器 `gemini-print`/`gemini-exec` Provider、Goal Lease 与 `gemini-jsonl-v1` Transcript 同步及 `/sprint evidence` — 文件: `scripts/agent-orchestrator/provider-adapter-registry.js`, `scripts/agent-orchestrator/runtime-adapters.js`, `scripts/agent-orchestrator/provider-profiles.js`, `scripts/agent-orchestrator/runtime-capabilities.js`, `scripts/agent-orchestrator/capability-router.js`, `scripts/agent-orchestrator/goal-lease.js`, `scripts/agent-orchestrator.js`, `schemas/agent-loop/provider-adapter.schema.json`, `schemas/agent-loop/runtime-capability-snapshot.schema.json`, `schemas/agent-loop/route-decision.schema.json`, `schemas/agent-loop/task-envelope.schema.json`, `schemas/agent-loop/global-contract.schema.json`, `schemas/agent-loop/contract-revision.schema.json`, `schemas/agent-loop/review-result.schema.json`, `scripts/lib/transcript-source-adapters.js`, `scripts/sprint-evidence.js` — 风险: L3
- [x] **Task 6**: 编写回归与全栈集成测试、重新构建插件投影、同步 `README.md` 与站点模型并完成全套验证 — 文件: `scripts/test-run-hook-wrapper.js`, `scripts/test-self-learning-mcp.js`, `scripts/test-gemini-parity.js`, `README.md`, `site/lib/project-model.js` — 风险: L2

### Review Focus

| 输入 / 失败条件 | 已确认范围内的用户预期 | owning task / 测试 | 证据状态 / 残余风险 |
|-----------------|-------------------------|-------------------|---------------------|
| Antigravity 丢弃 frontmatter 缺少 `name` 的 `SKILL.md` | 全部 33 个投影 skill 在 Antigravity 中均能被正常发现和渐进加载 | Task 3 / `test-gemini-parity.js` frontmatter 全量断言 | 离线构建校验全覆盖 |
| Antigravity 插件 `mcp_config.json` 不自动展开任意 OS `${VAR}` | 安装后的 `tech-persistence-memory` MCP Server 无需手工填变量即可直接启动 | Task 3 / `gemini-plugin-projection.js` 写入安装目标绝对路径 + stdio JSON-RPC 握手测试 | 已覆盖 |
| Gemini CLI 与 Antigravity Hook stdin/stdout 字段大小写与结构不同 | 同一 `gemini-hook-adapter.js` 对两类宿主均返回合法 JSON，且非法输入 fail-open（写守卫除外） | Task 3 / `test-gemini-parity.js` 双协议载荷单测 | 已覆盖 |
| Python 技能（`caveman-compress`）运行产生 `__pycache__` | 不得导致 DeepSeek / Gemini 已安装技能目录被误判为外部篡改 `DRIFT` | Task 1 & 3 / 注入 `__pycache__/*.pyc` 后 `verify` 仍通过 | 已覆盖 |
| 外部编排器角色切换为 `gemini` 时发生部分文件副作用后失败 | 严格遵守 partial-effects 后禁止切换 writer 的安全不变量 | Task 5 / `runtime-adapters` + `agent-orchestrator` 单测 | 已覆盖 |

### 测试策略
- **单元测试（L3 严格覆盖）**：
  - `scripts/test-self-learning-mcp.js`：补充 `tp_memory_save` → `tp_memory_search` / `MEMORY.md` 往返回归，以及 `gemini_hook` `TP_SELF_LEARNING_CONTROL_V1` 记忆确认与候选提议测试。
  - `scripts/test-run-hook-wrapper.js`：补充 `guard-handoff-path.js` 退出码 `2` 阻断透传且不泄露原始 `stderr` 回归。
  - `scripts/test-gemini-parity.js`（新建全面单测）：覆盖 `runtime-paths`（Gemini 环境变量、路径、三端 `compatReadDirs`）、`runtime-text-projection`（词边界与 provenance 保护）、Antigravity + Gemini CLI 双形态投影 `build/inspect/install/verify` 与 `__pycache__` 免疫、双协议 `gemini-hook-adapter`（`SessionStart`、`PreInvocation`/`BeforeAgent`、`PreToolUse`/`BeforeTool` handoff 阻断、`PostToolUse`/`AfterTool`、`Stop`/`AfterAgent`/`SessionEnd`）、`project-standards --runtime gemini|all`、`agent-orchestrator` `gemini-print`/`gemini-exec` 调用与输出归一化、`goal-lease` `gemini` owner、`gemini-jsonl-v1` Transcript 脱敏流式读取与 `sprint-evidence` 宿主发现。
- **集成与仓库防线验证**：
  - `node plugins/tech-persistence/scripts/build-codex-plugin.js`
  - `node scripts/validate-codex-plugin.js`
  - `node scripts/project-standards.js --check --runtime all`
  - `node scripts/validate-claude-install.js --project`
  - `node scripts/validate-codex-install.js --project`
  - `node scripts/validate-gemini-install.js --project`
  - `node scripts/smoke-cross-platform.js`、`smoke-pre-commit.js`、`smoke-memory-parity.js`、`smoke-relevance.js`
  - `node scripts/agent-orchestrator.js self-test`
  - `npm test`（`node scripts/run-tests.js`）与 `npm run site:test`

### 风险评估

| 风险 | 概率 | 影响 | 缓解 |
|------|------|------|------|
| 修改 `run-hook.js` 或 `self-learning` 破坏既有安全校验器断言 | 中 | 高 | 已提前通读 `validate-codex-plugin.js` 与 `test-self-learning-mcp.js`，严格保持固定诊断码与默认归因兼容 |
| Windows CRLF 与 LF 导致跨平台 SHA-256 漂移 | 中 | 中 | 所有投影构建器统一 LF 归一化，并在 `.gitattributes` 扩展 `/.gemini/**` 与 `/gemini-native/**` LF 规则 |
| 本机未全局安装 `@google/gemini-cli` 二进制 | 确定 | 低 | `preflight.js --gemini` 与 `agent-orchestrator doctor` 按 capability 分级报告（Antigravity 可用 / Gemini CLI 未安装为 warn 而非阻塞项目级安装），单测用确定性 stub 覆盖 CLI 调用协议 |

### 涉及文件
- 核心库与脚本：`scripts/lib/runtime-paths.js`, `scripts/lib/runtime-text-projection.js`, `scripts/lib/memory-tools.js`, `scripts/lib/behavior-events.js`, `scripts/lib/self-learning-service.js`, `scripts/lib/gemini-hook-registry.js`, `scripts/lib/transcript-source-adapters.js`, `scripts/gemini-hook-adapter.js`, `scripts/gemini-plugin-projection.js`, `scripts/project-standards.js`, `scripts/preflight.js`, `scripts/validate-gemini-install.js`, `scripts/sprint-evidence.js`, `scripts/deepseek-harness-skill-projection.js`, `scripts/install-codex-text-asset.js`, `scripts/propagate-command-changes.js`, `scripts/pre-commit-check.js`, `scripts/validate-codex-plugin.js`, `scripts/smoke-cross-platform.js`
- 编排器与 Schema：`scripts/agent-orchestrator.js`, `scripts/agent-orchestrator/{provider-adapter-registry,runtime-adapters,provider-profiles,runtime-capabilities,capability-router,goal-lease}.js`, `schemas/self-learning/*.json`, `schemas/agent-loop/*.json`
- 原生模板与安装器：`gemini-native/**`, `GEMINI.md`, `.gemini/**`, `install-gemini.ps1`, `install-gemini.sh`, `install-all.ps1`, `install-all.sh`, `.claude/settings.json`, `.gitignore`, `.gitattributes`, `project-level/.claude/rules/architecture.md`, `.claude/rules/architecture.md`, `.codex/rules/architecture.md`
- 文档、站点与测试：`README.md`, `site/lib/project-model.js`, `scripts/test-run-hook-wrapper.js`, `scripts/test-self-learning-mcp.js`, `scripts/test-gemini-parity.js`

---

## 实现进度

### 变更日志

| 日期 | Task | 变更说明 |
|------|------|---------|
| 2026-12-08 | Plan | 完成全仓架构审计、关键假设验证与 Gemini 双形态 6 层完整适配方案设计 |
| 2026-12-08 | Task 1 | 修复 `tp_memory_save` 路径不一致与 `MEMORY.md` 刷新、`run-hook.js` `HANDOFF_PATH_BLOCKED` 退出码 `2` 透传、`smoke-cross-platform.js` Windows Git Bash 解析、`.claude/settings.json` 跨平台相对路径、`.gitignore` 隐私与缓存隔离、ADR 台账去冲突合并（`ADR-002..045`）及 `__pycache__` 漂移免疫 |
| 2026-12-08 | Task 2 | 新增 `runtime-text-projection.js` 并升级 `runtime-paths.js`、`behavior-events.js`、`self-learning-service.js` 与 `schemas/self-learning/*.json` 支持三运行时（`claude \| codex \| gemini`），修复 `.codex/commands/agent-loop.md` `"Codex × Codex"` provenance 腐蚀 |
| 2026-12-08 | Task 3 | 新增 `gemini-native/`、`gemini-hook-registry.js`、双协议 `gemini-hook-adapter.js` 与事务投影器 `gemini-plugin-projection.js`，支持 Google Antigravity 插件与 Gemini CLI 扩展双形态构建、安装、校验与回滚 |
| 2026-12-08 | Task 4 | 升级 `project-standards.js --runtime gemini\|all`，落地本仓 `GEMINI.md` 与 `.gemini/*`，新增 `preflight.js --gemini`、`validate-gemini-install.js`、`install-gemini.{ps1,sh}`、`install-all.{ps1,sh}`，增强 `pre-commit-check.js` 共享库与 Schema 同步校验 |
| 2026-12-08 | Task 5 | 在 `agent-orchestrator` 与 `schemas/agent-loop/*.json` 接入 `gemini-print` / `gemini-exec`、`gemini-host` 调度所有权与 `gemini` Goal Lease；在 `transcript-source-adapters.js` 与 `sprint-evidence.js` 接入 `gemini-jsonl-v1` 脱敏投影与 Antigravity / Gemini CLI 会话发现 |
| 2026-12-08 | Task 6 | 重建 `plugins/tech-persistence` 投影并同步 `scripts/fixtures/claude-surface-baseline.json`，新增 `test-gemini-parity.js`，扩展 `test-run-hook-wrapper.js`、`test-self-learning-mcp.js`、`test-inject-context-cost-summary.js`，修复存量测试在 Windows PowerShell 5.1 与跨日期时钟下的兼容性问题，同步 `README.md` 与 `site/lib/project-model.js` 并完成全套 162 项测试验证 |

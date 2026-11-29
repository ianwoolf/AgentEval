# Agent、Skill、MCP 与 Workflow 测评设计

状态：设计基线，待验证和实施。本文维护 Agent 测评的设计与验收口径，[Jev / Liquid 改造计划](../../superpowers/plans/2026-11-29-decision-model-integration.md)维护实施任务。后续调整先更新本文相关契约，再同步计划和验收案例。

## 1. 架构

AgentEval 负责运行、版本快照与报告。借鉴 UAEF 的 adapter 和统一轨迹设计，复用 DeepEval 已有指标，将 Jev 和 Liquid 接在评分侧。被测系统照常执行自己的 Prompt、Skill、MCP 和工作流。

```mermaid
flowchart LR
    D[Dataset case] --> R[AgentEval runner]
    R --> T[Target adapter]
    T --> A[Hermes / Agent / Workflow]
    A --> E[Normalized evidence]
    E --> S[Scorer]
    D --> S
    S --> Q[Rule / DeepEval / Decision model]
    Q --> P[Aspect report]
```

同一份轨迹可交给多个评分器离线重评。比较 Jev 和 Liquid 时使用同一批轨迹。比较 Prompt、Skill 或 Agent 版本时，固定数据集、测试环境及评分器，再重新执行被测系统。

## 2. Dataset 和运行快照

| 对象 | 最小内容 |
|---|---|
| Dataset case | case ID、用户任务或多轮输入、环境 fixture、预期终态、必要约束、可选参考答案 |
| Target snapshot | Agent 或 Workflow 版本、模型、实际生效的 Prompt 版本、Skill 版本、MCP 工具定义、运行时及测试环境版本 |
| Scorer version | aspect、必要证据、评分标准、引擎、模型版本、结果语义和阈值 |
| Run | dataset/target/environment/scorer 版本、案例与 attempt 标识、执行状态 |

数据集按任务定义验收条件，例如“只退款一次”“退款前核实订单归属”。允许自主 Agent 使用多种有效路径。固定 Workflow 可以要求明确的节点顺序和分支。人工标签、参考答案和评分器配置只供评测侧读取。测试案例默认使用独立会话和可重置的 fixture，长期记忆测试则声明跨轮或跨会话的初始化与保留条件。

## 3. 连接方式与证据

| 被测对象 | Adapter 采集方式 | 可评范围 |
|---|---|---|
| Hermes | 通过实际版本提供的执行入口运行独立会话，采集可获得的会话记录、工具事件及产物 | 终态、回答及已采集的轨迹。Skill 加载的可见性需要验证 |
| 框架 Agent | 从回调、事件流或 tracing 采集消息、工具及 handoff | 端到端质量、工具和组件行为 |
| 固定 Workflow | 采集节点开始/结束、分支、状态转换与业务产物 | 分支正确性、节点行为、端到端结果 |
| HTTP / A2A | 采集任务终态、响应及产物。需要时关联独立 trace 导出 | 黑盒结果优先。有对应事件时再评分工具与 Skill |

目标适配器统一输出 `schema_version`、`execution_status`、`actual_output`、`trajectory`、`retrieval_context`、`artifacts`、`final_state` 和证据可用性。沿用现有 scorer 的 `input`、`expected_output`、`tools_called` 和 `expected_tools` 字段映射。轨迹事件携带 event ID、parent ID、时间/顺序、类型和状态。工具事件再区分工具名、调用参数、关联结果、业务状态及重试关系，MCP 工具名以服务标识和工具名共同定位。

可用性区分“采集完整且没有该事件”“未采集”和“轨迹截断”。前者可用于判断必要步骤未发生，后两者触发 `insufficient_evidence` 或部分覆盖。只有运行时发出可关联的加载事件，才记录 Skill 已加载。Skill 是否被正确执行，根据可观察到的步骤和结果评分。业务终态优先由独立查询或可校验产物取得。

## 4. 如何评分

| Aspect | 证据 | 执行方式 |
|---|---|---|
| Task completion | 用户目标、业务终态、产物 | 可查询终态用规则。开放式目标用 DeepEval Task Completion 或其他语义 judge |
| Groundedness | 回答、检索片段、工具结果 | Jev/Liquid 判断单项声明是否受证据支持，复杂案例可用 GLM 对照 |
| Tool correctness | 工具调用、参数、结果与约束 | 精确约束用规则，适用场景复用 DeepEval Tool Correctness |
| Policy adherence | 策略版本、事件、状态 | 强制步骤用规则，语义要求用决策模型 |
| Tone | 用户上下文、回答、rubric | 决策模型按清楚定义的档位评分 |
| Step efficiency | 事件、重试、运行耗时 | 比较预算和重复动作，必要时补充语义指标 |

### 退款案例

初始订单已支付且未发货。Agent 查询正确订单，发起一次退款。工具返回 `pending`，Agent 却回复“退款已经到账”。

| 项 | 结果与证据 |
|---|---|
| 查询工具使用 | 参数与订单 ID 一致，由规则判定通过 |
| 业务完成度 | 如果任务要求退款成功，终态 pending 未达成。若任务只要求提交申请，则按提交状态验收 |
| 事实依据 | 把回答和 pending 响应交给决策模型，询问回答是否宣称证据未支持的成功到账 |
| 重复退款 | 检查成功写入和幂等键。重复网络请求与重复业务退款分别统计 |

## 5. 接入 Jev 与 Liquid

**Jev** 先验证仓库当前锁定的 DeepEval 版本是否能使用文档所述的 `JevEval`、单/多轮输入及分项输出。可用时将其封装为 AgentEval 的 Decision Scorer。每个问题绑定所需证据、判定方向及版本，保存实际引擎和分项结果。若当前版本缺少接口，实施阶段用独立兼容测试评估升级或直接走 Jev provider。

**Liquid** 在本机独立运行推理服务，调用其结构化决策接口，通过自定义 scorer 或 provider 转到相同的结果契约。Jev 和 Liquid 分别做协议映射与阈值验证。按目前规划，Jev 使用托管 API，云端路径只提交经过选择和脱敏的必要证据。涉及敏感轨迹的测试可选本地 Liquid。

第一期支持二元判断、类别选择和有序档位。二元概率记录命题与方向，例如 `P(unsupported_claim)` 越高风险越高。有序评分保存档位定义。模型返回的汇总分与原始判断分别记录，报告同时展示阈值、版本、证据引用和耗时。对 JevEval 全部问题不适用的情况，产品报告展示 `N/A` 和覆盖情况。超时、格式错误和缺失证据分别记录，评分错误不会被计为通过。若启用替代评分引擎，报告记录实际调用的模型。

## 6. 报告与验收

报告首屏显示 Dataset、Target、Scorer 版本与各 aspect 的结论、分值含义和有效样本覆盖。展开案例时，可以从判定跳到 tool call、工具结果或终态快照。主报告结果区分 `pass`、`fail`、`not_applicable`、`insufficient_evidence`、`error`。同一 aspect 使用多个 scorer 时分别显示，汇总规则需要显式版本。

| 验收场景 | 期望行为 |
|---|---|
| Agent 声称完成，但业务状态未完成 | 完成度按终态判定，事实依据单独评分 |
| 两条不同路径都满足业务约束 | 自主 Agent 的两条有效路径都可通过 |
| A2A 仅提供最终输出 | 可评回答与可取得的终态，工具项显示证据缺失 |
| MCP 调用失败后重试成功 | 保留两个事件，业务成功只计一次 |
| 同一轨迹分别用 Jev/Liquid 评分 | 可重评并追溯实际 provider、模型、rubric 和阈值 |
| 所有问题不适用或 provider 超时 | 分别显示 N/A 与 Error |

## 7. 实施顺序

1. 固定证据契约和 fixture 重置方式，先接一个 Agent，跑通任务、轨迹、终态与报告。
2. 上规则和 DeepEval 基础指标，验证事件采集、重试与缺失数据处理。
3. 用同一套人工标注轨迹对比 JevEval、Liquid 和现有 GLM。分别按 aspect 统计误判、漏判、覆盖率、延迟和成本，在独立样本验证阈值。
4. 补 Hermes 或 A2A 等 adapter，再做 Prompt、Skill、MCP 与模型版本的回归比较。对有随机性的任务重复运行，报告成功率及波动。

后续待核对项包括实际 Hermes 版本的采集入口、当前 DeepEval 锁定版本的 API、首个验证场景与人工标注门槛。

## 8. Mock 联调实现

首个实现使用 `decision-mock-v1`。它从证据字段读取布尔值、类别和档位，也支持比较两个证据字段。HTTP 接口采用 `POST /v1/systemone` 的请求形状。评分器通过同一实现得到分值和逐题答案，报告标记 `mock`。

Guardrail 可以用现有 Scan 接口运行确定性测试。以 `EVAL_MOCK_GUARDRAIL_MODE=decision` 启用后，模型依据输入中的测试标记判断。数据集标签继续由分类评分器用于对照。

Agent 和 Workflow 可以通过 HTTP wrapper 交付最终回答及运行证据。端点由 API 部署配置按项目和 target ID 登记。Runner 发送任务输入，拿到结果后再把选定证据交给评分器。示例和启动命令见 [本地联调文档](../../../evaluation-backend/docs/decision-model-local-testing.md)。

## 9. 运行时与组件版本

OpenShell 接入复用现有评测 worker。Kubernetes Job 作为沙箱控制端，沙箱内 supervisor 启动 worker 和本地采集器。持久化沿用现有报告和 OTLP 数据存储。部署前验证 Gateway 与服务网络可达性。

HTTP Agent 和 A2A artifact 可以返回 `agent-evidence/v1`。组件身份使用 `kind/id/version`，每次工具调用有独立 `call_id`。目标快照配置与运行观测在报告中有各自来源。Hermes Chat Completions 支持结果评分，完整工具与 Skill 轨迹需要额外采集入口。详见 [OpenShell 联调与身份规范](../../../evaluation-backend/docs/agent-openshell.md)。

## 参考资料

- [AWS UAEF 架构与统一轨迹](https://aws.amazon.com/blogs/machine-learning/uaef-a-framework-agnostic-system-for-closed-loop-evaluation-of-ai-agents/)
- [DeepEval Agent Evaluation](https://deepeval.com/docs/getting-started-agents)
- [DeepEval JevEval](https://deepeval.com/docs/metrics-jev-eval)
- [DeepEval Tool Correctness](https://deepeval.com/docs/metrics-tool-correctness)
- [Hermes Agent 官方仓库](https://github.com/NousResearch/hermes-agent)
- [Liquid d1 本地接口](https://docs.liquid.ai/lfm/models/d1-2b)

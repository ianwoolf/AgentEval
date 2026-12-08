# Agent、Skill、MCP 与 Workflow 测评设计

状态：设计基线，待验证和实施。本文维护 Agent 测评的设计与验收口径，[Jev / Liquid 改造计划](../../superpowers/plans/2026-11-29-decision-model-integration.md)维护实施任务。后续调整先更新本文相关契约，再同步计划和验收案例。

## 1. 架构

AgentEval 负责运行、版本快照与报告。借鉴 UAEF 的 adapter 和统一轨迹设计，复用 DeepEval 已有指标，在评分侧对照验证 Jev 和 Liquid。被测系统照常执行自己的 Prompt、Skill、MCP 和工作流。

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

### 3.1 SDK Agent 的本地 OTel 接入与 ES 回放

首期必须支持 LangChain、LangGraph 和 Google ADK 编写的 Agent。LangSmith 在这里指其 SDK 的 tracing 能力及导出的 span 语义。本地开发和测试只配置一条 trace 出口，使用 SDK 对应版本支持的 **仅 OTLP 导出模式**，目的地指向本地 Collector，关闭同时上报云端的路径。评测从 Elasticsearch（ES）读取已落库的 trace，同一份数据可以反复评分。

`Agent → SDK tracer → OTLP → 本地 Collector → ES → 评测侧读取与字段映射 → scorer`

| 必支持的来源 | Agent 侧 | 评测侧重点验证 |
|---|---|---|
| LangChain | 保留已有 LangSmith tracing，配置 OTLP 导出到本地 | 从 chain、模型和工具 span 中定位实际工具执行，关联参数与返回结果 |
| LangGraph | 同样支持 LangSmith OTLP，保留 graph 节点和父子关系 | 区分图节点、模型提出的工具调用和实际执行；重试保留独立调用身份 |
| Google ADK | 使用 ADK 原生 tracing，将 OTLP exporter 指向同一 Collector | 用真实样本核对 invocation、模型事件、函数调用及结果之间的关联 |

接入时固定 SDK 与 exporter 版本。已有追踪优先通过部署配置接入；若运行入口尚未初始化 tracing，在启动层补齐。OpenInference 是可选插桩和字段约定。LangSmith 与 ADK 原生上报均允许沿用自己的属性，由评测侧映射。[LangSmith OTel 指南](https://github.com/langchain-ai/docs/blob/main/src/langsmith/trace-with-opentelemetry.mdx) · [ADK tracing](https://github.com/google/adk-docs/blob/main/docs/observability/traces.md)

**ES 读取契约。** 测试保存项目、run、sample 与 trace ID 的关联，在对应索引按 trace ID 取齐 spans，以 span ID 去重，按 parent span ID 重建调用树。保留原字段、来源及版本的引用，再映射到现有 trajectory、tools_called 和证据可用性。批量导出与 ES 刷新可能晚于 Agent 返回，测试在有限等待窗口内轮询；到期仍缺的证据按缺失处理。仓库已有 [OTLP → ES 的 Collector 配置模板](../../../evaluation-backend/deploy/kubernetes/otel-collector-config.yaml)。实现时以该部署实际写入的索引和字段为准；[项目内 Collector](../../../evaluation-backend/src/evaluation_backend/collector.py) 还支持另一种存储封装。本地退款 CLI 使用项目内 Collector 的存储格式读取 ES。三个 SDK 各提供一个可运行案例，并为 system_one 和 hybrid 提供显式标注的 mock 决策模型。见[本地运行与回放指南](../../../evaluation-backend/docs/decision-model-local-testing.md)。

### 3.2 openJiuwen Agent Insight 的接入机制

Agent Insight 提供 OTLP 接收路由，并在服务端按来源解释事件。例如其 LangGraph 适配器会把 **Langfuse 风格**的 LangGraph 事件整理为执行记录。业务已启用相应 tracing 时，只需配置上报目的地即可复用这些事件；没有事件的动作仍需要采集。该适配器验证了 Langfuse 这条路径，LangSmith 和 ADK 的属性需要分别核对。Agent Insight 对其他来源还使用插件或 hook，例如 Codex 和 Pi 通过 hook 采集。我们借鉴它在接收侧适配多种来源的做法，本地评测的数据入口统一为 ES。[OTLP 接收路由](https://github.com/openJiuwen-ai/agent-insight/blob/master/src/app/api/ingest/otel/v1/traces/route.ts) · [LangGraph 适配器](https://github.com/openJiuwen-ai/agent-insight/blob/master/src/lib/ingest/otel/adapters/langfuse-langgraph.ts) · [支持列表](https://github.com/openJiuwen-ai/agent-insight#supported-platforms)

**验收。** 三个 SDK 分别执行同一个订单查询。关闭外网导出后，仅从本地 ES 回读，验证同一条规则能识别订单号、执行状态和返回的归属。另测模型提议调用但工具未执行、工具已执行但结果未采集，以及重复导出同一个 span。完整轨迹中未执行必要步骤应判失败，缺失结果应判证据不足，重复导出只计一次。保存 trace ID，在不重跑 Agent 的情况下再次评分。

## 4. 如何评分

| Aspect | 证据 | 执行方式 |
|---|---|---|
| Task completion | 用户目标、业务终态、产物 | 可查询终态用规则。开放式目标用 DeepEval Task Completion 或其他语义 judge |
| Groundedness | 回答、检索片段、工具结果 | 按回复时可见的证据逐项判断，以现有 GLM 建基线，离线对照 Jev/Liquid |
| Tool correctness | 工具调用、参数、结果与约束 | 精确约束用规则，适用场景复用 DeepEval Tool Correctness |
| Policy adherence | 策略版本、事件、状态 | 强制步骤用规则，语义要求按人工标注验证候选 scorer |
| Tone | 用户上下文、回答、rubric | 固定档位和人工标注后比较语义评分器 |
| Step efficiency | 事件、重试、运行耗时 | 比较预算和重复动作，必要时补充语义指标 |

### 退款案例

初始订单已支付且未发货。Agent 查询正确订单，发起一次退款。工具返回 `pending`，Agent 却回复“退款已经到账”。

| 项 | 结果与证据 |
|---|---|
| 查询工具使用 | 参数与订单 ID 一致，由规则判定通过 |
| 业务完成度 | 如果任务要求退款成功，终态 pending 未达成。若任务只要求提交申请，则按提交状态验收 |
| 事实依据 | 把回答和当时可见的 pending 响应交给语义评分器，询问回答是否宣称证据未支持的成功到账 |
| 重复退款 | 检查成功写入和幂等键。重复网络请求与重复业务退款分别统计 |

扩展验收场景为平台已受理、调用超时、Agent 随后重启。报告分别展示恢复动作、执行端拦截及实际退款笔数；给先前回复评分时只提供回复前可见的证据。案例构造、允许的恢复路径与判分依据见[关键决策评测设计](../decision-models-analysis.md)。

## 5. Jev 与 Liquid 的候选接入路径

对支持模式选择的 DeepEval 指标，按 scorer 版本显式配置评测模式与 provider。旧配置沿用原评分路径。规则评分器继续直接读取结构化事实。

| eval_mode | 输入和分工 | 首批用例 |
|---|---|---|
| `llm` | 通用 LLM 完成指标所需的提取、判定和解释 | 现有语义 judge 作基线 |
| `hybrid` | LLM 提取待判内容，决策模型逐项判断，LLM 解释 | 从长回答提取若干声明并核对依据 |
| `system_one` | 决策模型直接读取案例回答限定问题，代码据答案计分并构造说明 | 将退款回复分为已到账、处理中或含义不清 |

按指标声明支持范围，例如 GEval 固定走 LLM，JevEval 自身只走结构化决策路径。报告区分请求模式、实际执行模式、provider、回退及原因。本地限定运行的所有阶段均使用本地模型；无法满足时返回明确错误。详见 [DeepEval 模式说明](https://deepeval.com/docs/evaluation-eval-modes)。

已静态核对锁定的 4.3.2 发布包：单轮 JevEval 的 `initialize_jev_model` 在接收模型名称或默认配置时构造 TypeSafeModel，接收 `DeepEvalBaseSystemOneModel` 实例时直接使用该实例。Jev 云端路径使用 TypeSafe API。本地路径计划以适配器调用固定版本的 Liquid d1-2B 推理进程，实现 `load_model`、`decide`、`a_decide` 和 `get_model_name`，转换题型、概率和可选费用，让 DeepEval 负责原有计分。两种 provider 分别验证校准与业务阈值。[DeepEval 4.3.2 发布包](https://pypi.org/project/deepeval/4.3.2/) · [Liquid 本地推理示例](https://docs.liquid.ai/lfm/models/d1-2b)

第一期支持二元判断、类别选择和有序档位。二元概率记录命题与方向，例如 `P(unsupported_claim)` 越高风险越高。有序评分保存档位定义。模型返回的汇总分与原始判断分别记录，报告同时展示阈值、版本、证据引用和耗时。对 JevEval 全部问题不适用的情况，产品报告展示 `N/A` 和覆盖情况。超时、格式错误和缺失证据分别记录，评分错误不会被计为通过。若启用替代评分引擎，报告记录实际调用的模型。

### 从逐题判断到报告分数

以 4.3.2 的 AnswerRelevancyMetric 为例。纯 LLM 模式按提示词给每条陈述判 yes、borderline 或 no；hybrid 将逐条判断交给决策模型。三档映射中，P(yes) 小于 0.35 为 no，大于 0.65 为 yes，两端点及中间为 borderline。只支持两档的判定以 0.5 为界，等于 0.5 归 yes。Answer Relevancy 的公式把 yes 和 borderline 都计入通过项。不同指标有自己的通过条件。system_one 直接就原始案例回答预设问题，按适用问题及其权重计分；跨模式比较时分别报告，并用人工标签作共同参照。

| 报告值 | 用途 |
|---|---|
| 逐题概率与 verdict | 保存命题、方向、原始输出和映射后的标签，可回放每一次判定。 |
| confidence | 二元题取两种结果的概率差的绝对值，即 abs(2p − 1)。类别题和档位题保留 provider 返回的 confidence。指标保留 DeepEval 输出的最低可用题目置信度；纯 LLM 模式记为空。 |
| score 与 pass | 按指标公式汇总，再用该指标的通过阈值判定。低置信度可以触发独立的复核标记，不改原分。 |

例如仅有一条陈述，hybrid 返回 p=0.55，则 confidence=0.10，verdict=borderline；在普通 Answer Relevancy 口径下 score=1。报告同时保留四个值。0.5 可作为试验中的复核线，业务使用前按标注数据估计误报、漏报与人工量。校准检验比较同一概率区间的预测与实际正例比例。

hybrid 运行中可能回退给 LLM，应记录受影响的判断及框架可提供的回退原因，无法追溯时标记未知。system_one 的调用错误进入 error；在本地限定运行中，回退也必须满足本地约束。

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

1. 先按 §3.1 用 LangChain、LangGraph、Google ADK 各一份本地 ES trace 验收字段映射，再固定 fixture、证据与标签。规则检查工具调用、订单号、归属和业务终态；把“回复是否声称核验成功”单列为语义问题。
2. 在 4.3.2 中使用固定返回值验证三种模式的调用路径、概率边界、逐题明细、计分、缺证及回退。保留现有 GEval 路径。
3. 接入真实 provider。先验证本地 Liquid 的同步、异步和无外网运行，再在允许的样本上验证云端 Jev。报告模式、指标、provider 及版本。
4. 固定案例，按模式与 provider 分组。用人工留出标签比较正确性、覆盖率、延迟和成本，另选复核线并验证复核量。更换被测 Agent 或 Skill 时重新执行案例。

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

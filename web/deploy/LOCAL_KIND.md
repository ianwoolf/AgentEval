# 本地 Kind 快速启动

准备一个正在运行的 Docker 引擎，以及 Bash、`kind`、`kubectl`、Python 3。macOS 可以用 Docker Desktop 的 Docker 引擎，Kind 会创建自己的集群，不需要打开 Docker Desktop 的 Kubernetes 功能。Linux 与 WSL 也使用相同的 Bash 命令。

前后端是两个独立的 GitHub 仓库。在前端仓库根目录执行：

```bash
git clone --branch update_score https://github.com/ianwoolf/evaluation_backend.git evaluation-backend
bash scripts/local-kind.sh
```

前端分支是 `guardrail_eval`。脚本默认创建 `kind-agenteval`，构建并导入 UI、API/runner 和 mock Guardrail 镜像，部署 Elasticsearch 与上传 PVC，再等待应用就绪。默认使用 Docker 引擎的原生架构。首次构建需要访问基础镜像和包仓库。

如果 Docker Hub 上的 Elasticsearch 镜像拉取超时，可切换到 Elastic 官方仓库的同版本镜像：

```bash
AGENTEVAL_ES_SOURCE=docker.elastic.co/elasticsearch/elasticsearch:8.19.23 bash scripts/local-kind.sh
```

开启转发后保持终端运行：

```bash
KUBE_CONTEXT=kind-agenteval bash scripts/start-ui-forward.sh 18082
```

- [工作台](http://127.0.0.1:18082/individual/evaluation/catalog)
- [Swagger](http://127.0.0.1:18082/api/v1/evaluations/docs)

另开终端验证：

```bash
curl -fsS http://127.0.0.1:18082/healthz
curl -fsS http://127.0.0.1:18082/api/v1/evaluations/targets
kubectl --context kind-agenteval -n evaluation get deploy,statefulset,pvc
```

本地默认项目为 `individual`，首次启动列表为空。在工作区发布 Benchmark、配置 Dataset 和 evaluator 后即可运行。使用 `Model: None` 的 Runner profile 和 `mock-guardrail`，可走通 Guardrail 测评而无需真实 LLM key。Evaluator 可使用能公开读取的 HTTPS Git 仓库和固定 commit。mock 返回随机分类，适合验证流程。

## 凭据和更新

首次部署在集群里生成独立的内部 token 和 mock token，模型注册表默认为空。重复执行脚本会保留已有 Secret、模型注册表和存储卷，构建新标签后更新应用。

如需私有 Git evaluator，从工作区以外的受控文件创建 Secret 和已验证的主机公钥配置，再重跑部署脚本。已有同名资源时请通过团队的凭据管理流程更新。

```bash
kubectl --context kind-agenteval -n evaluation create secret generic evaluation-git-ssh \
  --from-file=ssh-privatekey=/secure/path/to/deploy-key
kubectl --context kind-agenteval -n evaluation create configmap evaluation-git-known-hosts \
  --from-file=known_hosts=/secure/path/to/known_hosts
bash scripts/local-kind.sh
```

真实模型的访问令牌通过 Kubernetes Secret 注入。模型 ConfigMap 只设置模型地址、名称和 `token_env` 引用。见[后端部署说明](https://github.com/ianwoolf/evaluation_backend/tree/update_score/deploy/kubernetes)。

需要访问本地 ES 时，在转发命令末尾指定第二个端口，例如 `18082 19200`。转发只绑定 `127.0.0.1`，本地配置不包含面向公网的鉴权。

# MimicAI 官方测试数据仓库

`data/index.json` 是唯一入口。数据集按协议和 SemVer 固定路径存放：

```text
data/
  index.json
  protocols/
    <protocol-id>/
      <dataset-name>/
        <semver>/
          dataset.json
```

## 约束

- `index.json` 的 `schemaVersion` 固定为 `1`，顶层 `version` 使用索引修订日期 `YYYY.MM.DD`，每个数据集条目的 `version` 使用 SemVer。
- 协议只支持代码扩展：必须先实现并登记 `ProtocolAdapter`，不能通过 `index.json` 或上传配置新增协议。
- 协议 ID 只能包含小写字母、数字和连字符，并且必须已在代码注册表中登记；`index.json` 不允许包含顶层 `protocols` 字段。
- 目录名、`dataset.name` 和 `dataset.protocol` 必须与索引一致。
- `dataset.json` 使用 `schemaVersion: 1`，包含 `name`、`title`、`protocol`、`version`、`tags` 和至少一条 `entries`。
- 索引中的 `sha256` 是 `dataset.json` 原始文件字节的 SHA-256。不要手工修改哈希。
- 同一数据集可以保留多个版本目录；索引自动引用最新 SemVer。版本号必须递增，不能覆盖已发布版本。
- 索引会自动计算每条数据集的 `requestPath`、`requestBytes` 和 `responseBytes`；响应字节按流式 SSE 帧或 JSON 正文的实际序列化长度计算。

## 官方负载矩阵

仓库随版本提供 32 个官方数据集：4 个协议基础样例，以及 `openai-chat-completions`、`openai-responses`、`anthropic-messages`、`google-gemini` 各 7 个标准负载场景。

| 后缀 | 用途 |
| --- | --- |
| `tiny` | 最小合法请求与极短响应，检查协议兼容和最低链路开销 |
| `prompt-32k` | 约 32 KB 输入配约 512 输出 tokens，观察请求解析、请求体转发和稳定流式响应 |
| `output-1k` | 约 16 KB 输入配约 1K 输出 tokens，观察流式转发和背压 |
| `balanced` | 约 64 KB 输入配约 1K 输出 tokens，覆盖常见业务流量 |
| `heavy` | 约 256 KB 输入配约 2K 输出 tokens，覆盖双向高负载 |
| `agent-cache` | P50 级长上下文工具会话，约 1K 输出 tokens，覆盖缓存命中、并行工具调用和工具结果历史 |
| `agent-heavy` | P95 级长上下文尾负载，覆盖大请求体与高事件密度流式响应 |

当前标准矩阵版本为 `1.1.0`。除 `tiny` 保留单条极简样本外，每个标准数据集包含 2–3 条确定性变体，避免大请求数下机械重复单一响应。普通场景生成 3 条，Agent 长上下文场景生成 2 条。

标准负载矩阵由 `scripts/generate-official-datasets.mjs` 生成。需要调整统一规模和计时基线时，先修改生成器再执行：

```bash
node scripts/generate-official-datasets.mjs
pnpm run data:build
pnpm run data:check
```

不要手工编辑生成出的 28 个标准场景文件，避免内容与生成器、索引统计不一致。

## 更新流程

1. 确认协议已在 `packages/server/source/protocols/index.ts` 的 `BUILTIN_ADAPTERS` 中登记，再在 `protocols/<protocol>/<dataset>/<version>/dataset.json` 添加或更新数据。
2. 执行 `pnpm run data:build`，脚本会扫描全部数据集文件、校验目录与元数据，并重写 `index.json` 中的数据集列表与 SHA-256。
3. 检查 `data/index.json` 的差异并提交。CI 会执行 `pnpm run data:check`，索引过期或哈希不一致会直接失败。

安装数据集时，服务端会再次校验索引哈希和数据集元数据，避免官方仓库传输损坏或索引漂移。

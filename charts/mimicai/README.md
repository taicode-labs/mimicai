# MimicAI Helm Chart

该 Chart 部署 MimicAI 统一镜像，并可选内置单实例 PostgreSQL。

## 安装

```bash
helm upgrade --install mimicai ./charts/mimicai \
  --namespace mimicai \
  --create-namespace \
  --set image.tag=<version> \
  --set ingress.hosts[0].host=mimicai.example.com
```

先校验模板：

```bash
helm lint --strict ./charts/mimicai
helm template mimicai ./charts/mimicai --namespace mimicai >/dev/null
```

## 关键配置

| 参数 | 默认值 | 说明 |
| --- | --- | --- |
| `image.repository` | `ghcr.io/taicode-labs/mimicai` | MimicAI 镜像仓库 |
| `image.tag` | Chart `appVersion` | 镜像版本 |
| `replicaCount` | `1` | 保持单实例 |
| `ingress.enabled` | `true` | 是否创建 Ingress |
| `ingress.hosts[0].host` | `mimicai.local` | Ingress 域名 |
| `persistence.size` | `1Gi` | `/var/lib/mimicai` 状态卷 |
| `postgresql.enabled` | `true` | 是否部署内置 PostgreSQL |
| `postgresql.persistence.size` | `10Gi` | PostgreSQL 数据卷 |
| `postgresql.external.databaseUrl` | 空 | 关闭内置 PostgreSQL 时使用的外部连接串 |
| `mimicai.officialDatasetUrl` | 官方仓库 `index.json` | 官方测试数据索引地址；留空可关闭远端刷新 |
| `mimicai.publicBaseUrl` | 空 | 目标网关访问 MimicAI 的公开根地址；留空时控制台按当前域名自动填充 |

## Secret

未设置 `secrets.existingSecret` 时，Chart 会创建并保留 `<release>-secrets`，包含：

- `postgres-password`
- `database-url`

网关 API Key 的加密密钥在首次保存凭据时生成到状态卷 `/var/lib/mimicai/encryption.key`，不通过环境变量注入。使用外部 Secret 时，设置 `secrets.existingSecret` 并提供上述键。自动生成的 Secret 与应用状态 PVC 默认带 `helm.sh/resource-policy: keep`，卸载 release 不会删除；需要彻底清空时再手动删除。

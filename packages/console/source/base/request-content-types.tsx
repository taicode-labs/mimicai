import { Badge } from '@taicode/common-web/ui'

import { ProtocolLogo } from '@root/base/protocol-logo'
import {
  resolveRequestContentType,
  type RequestContentContext,
  type RequestContentTypeDefinition,
} from '@root/base/request-content-registry'

interface RequestContentPreviewProps {
  readonly context: RequestContentContext
  readonly definitions?: readonly RequestContentTypeDefinition[]
}

export function RequestContentPreview(props: RequestContentPreviewProps) {
  const resolution = resolveRequestContentType(
    props.context,
    props.definitions,
  )
  const Icon = resolution.icon

  return (
    <section
      aria-label="请求内容预览"
      className="overflow-hidden rounded-(--radius-ui-lg) border border-(--cf-line-overlay-strong) bg-card"
    >
      <div className="flex min-w-0 items-start gap-3 px-3.5 py-3">
        <span className="grid size-8 shrink-0 place-items-center rounded-(--radius-ui-sm) border border-(--cf-line-overlay) bg-(--cf-surface-recessed) text-foreground">
          <ProtocolLogo
            iconKey={props.context.protocol?.iconKey}
            className="size-4"
          />
        </span>

        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <h4 className="min-w-0 truncate text-ui-sm font-semibold text-foreground">
              {resolution.title}
            </h4>
            <Badge variant={resolution.badgeVariant}>
              <Icon data-icon="inline-start" />
              {resolution.badge}
            </Badge>
          </div>
          <p className="mt-0.5 line-clamp-2 text-ui-xs leading-4 text-muted-foreground">
            {resolution.description}
          </p>
        </div>
      </div>

      <dl className="grid grid-cols-2 gap-px border-t border-(--cf-line-overlay) bg-(--cf-line-overlay) sm:grid-cols-4">
        {resolution.metrics.map((metric) => (
          <div
            key={metric.label}
            className="min-w-0 bg-card px-3.5 py-3"
          >
            <dt className="text-ui-2xs text-muted-foreground">
              {metric.label}
            </dt>
            <dd
              className={[
                'mt-1 truncate text-ui-xs font-medium text-foreground',
                metric.mono ? 'font-mono tabular-nums' : '',
              ].join(' ')}
              title={metric.value}
            >
              {metric.value}
            </dd>
            {metric.detail === undefined ? null : (
              <p
                className="mt-0.5 truncate font-mono text-ui-2xs text-muted-foreground"
                title={metric.detail}
              >
                {metric.detail}
              </p>
            )}
          </div>
        ))}
      </dl>
    </section>
  )
}

import { Badge } from '@taicode/common-web/ui'
import {
  DescriptionList,
  type DescriptionListItem,
} from '@taicode/common-web/components'

import { ProtocolLogo } from '@root/base/protocol-logo'
import {
  resolveRequestContentType,
  type RequestContentContext,
  type RequestContentTypeDefinition,
} from '@root/base/request-content-registry'
import { translate } from '@root/locale'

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
  const metrics: readonly DescriptionListItem[] = resolution.metrics.map((metric) => ({
    key: metric.label,
    label: metric.label,
    title: metric.detail === undefined
      ? `${metric.label} ${metric.value}`
      : translate("{value0}，{value1}", {
          value0: `${metric.label} ${metric.value}`,
          value1: metric.detail,
        }),
    mono: metric.mono,
    value: (
      <>
        <span className="block truncate" title={metric.value}>{metric.value}</span>
        {metric.detail === undefined ? null : (
          <span
            className="mt-0.5 block truncate text-ui-2xs font-normal text-muted-foreground"
            title={metric.detail}
          >
            {metric.detail}
          </span>
        )}
      </>
    ),
  }))

  return (
    <section
      aria-label={translate("请求内容预览")}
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

      <div className="border-t border-(--cf-line-overlay) p-3">
        <DescriptionList
          variant="label-strips"
          columns={2}
          items={metrics}
        />
      </div>
    </section>
  )
}

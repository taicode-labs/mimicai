import { StatusText } from '@taicode/common-web/components'

import {
  validityReasonGuide,
  type EvidenceValidityReason,
} from './validity-reason-copy'
import { translate } from '@root/locale'

interface ValidityReasonItemProps {
  readonly reason: EvidenceValidityReason
}

interface ValidityReasonListProps {
  readonly reasons: readonly EvidenceValidityReason[]
}

function ValidityReasonItem(props: ValidityReasonItemProps) {
  const { reason } = props
  const guide = validityReasonGuide(reason)
  const error = reason.severity === 'error'

  return (
    <div
      className={`border-l-2 pl-3 ${
        error ? 'border-destructive/60' : 'border-(--cf-warning)'
      }`}
    >
      <div className="flex flex-wrap items-center gap-2">
        <StatusText tone={error ? 'danger' : 'warning'} size="xs">
          {error ? translate("使结果不可用") : translate("影响结果精度")}
        </StatusText>
        <span className="text-ui-xs font-medium text-foreground">{guide.title}</span>
      </div>
      <p className="mt-1 text-ui-2xs leading-5 text-muted-foreground">
        <span className="font-medium text-foreground">{translate("检测结果：")}</span>
        {reason.message}
      </p>
      <p className="mt-1.5 text-ui-xs leading-5 text-foreground">{guide.meaning}</p>
      <p className="mt-1.5 text-ui-2xs leading-5 text-muted-foreground">
        <span className="font-medium text-foreground">{translate("对结果的影响：")}</span>
        {guide.impact}
      </p>
      <p className="mt-1 text-ui-2xs leading-5 text-muted-foreground">
        <span className="font-medium text-foreground">{translate("建议：")}</span>
        {guide.action}
      </p>
    </div>
  )
}

export function ValidityReasonList(props: ValidityReasonListProps) {
  return (
    <div className="space-y-4">
      {props.reasons.map((reason) => (
        <ValidityReasonItem
          key={`${reason.code}:${reason.message}`}
          reason={reason}
        />
      ))}
    </div>
  )
}

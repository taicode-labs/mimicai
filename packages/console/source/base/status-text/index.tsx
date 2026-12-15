import {
  StatusText as CommonStatusText,
  type StatusTextProps,
} from '@taicode/common-web/components'

type StatusSize = 'xs' | 'sm' | 'md'

interface MimicaiStatusTextProps extends StatusTextProps {
  /** 表格和行内元信息使用 xs；页面主状态可使用 sm 或 md。 */
  readonly size?: StatusSize
}

const SIZE_CLASS: Readonly<Record<StatusSize, string>> = {
  xs: 'text-ui-xs',
  sm: 'text-ui-sm',
  md: 'text-ui-md',
}

export function StatusText(props: MimicaiStatusTextProps) {
  const { size = 'xs', className, ...rest } = props
  return (
    <CommonStatusText
      {...rest}
      className={className === undefined ? SIZE_CLASS[size] : `${SIZE_CLASS[size]} ${className}`}
    />
  )
}

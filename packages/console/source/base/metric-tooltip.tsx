import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@taicode/common-web/ui'
import type { ReactNode } from 'react'

export interface MetricTooltipDirection {
  readonly positive: ReactNode
  readonly negative: ReactNode
}

export interface MetricTooltipProps {
  readonly title?: ReactNode
  readonly description: ReactNode
  readonly direction?: MetricTooltipDirection
  readonly color?: string
  readonly side?: 'top' | 'right' | 'bottom' | 'left'
  readonly align?: 'start' | 'center' | 'end'
  readonly children: ReactNode
}

/**
 * 指标口径提示：只解释指标及其正负值含义，不重复展示当前数值。
 * 触发器由调用方提供单一元素，便于按钮、表格单元格和文本共用同一套视觉。
 */
export function MetricTooltip(props: MetricTooltipProps) {
  return (
    <TooltipProvider delayDuration={180}>
      <Tooltip>
        <TooltipTrigger asChild>{props.children}</TooltipTrigger>
        <TooltipContent
          side={props.side ?? 'top'}
          align={props.align ?? 'center'}
          sideOffset={8}
          collisionPadding={12}
        >
          <div className="space-y-1 text-left">
            {props.title === undefined && props.color === undefined ? null : (
              <div className="flex items-center gap-2 pr-5 text-ui-xs font-semibold leading-4">
                {props.color === undefined ? null : (
                  <span
                    aria-hidden="true"
                    className="size-2 shrink-0 rounded-full ring-2 ring-current/10"
                    style={{
                      color: props.color,
                      backgroundColor: props.color,
                    }}
                  />
                )}
                {props.title === undefined ? null : <span>{props.title}</span>}
              </div>
            )}
            <div className="text-ui-xs leading-5 text-current/80">
              {props.description}
            </div>
            {props.direction === undefined ? null : (
              <div className="mt-2 grid gap-1 text-ui-2xs leading-4">
                <div className="grid grid-cols-[3px_38px_minmax(0,1fr)] items-center gap-x-1.5 overflow-hidden rounded-(--radius-ui-2xs) bg-current/8 py-1.5 pr-2">
                  <i
                    className="h-full self-stretch rounded-r-(--radius-ui-2xs)"
                    style={{
                      backgroundColor: 'color-mix(in srgb, var(--warning) 58%, currentColor)',
                    }}
                  />
                  <b className="whitespace-nowrap font-semibold">+ 正值</b>
                  <span className="min-w-0 text-current/70">
                    {props.direction.positive}
                  </span>
                </div>
                <div className="grid grid-cols-[3px_38px_minmax(0,1fr)] items-center gap-x-1.5 overflow-hidden rounded-(--radius-ui-2xs) bg-current/8 py-1.5 pr-2">
                  <i
                    className="h-full self-stretch rounded-r-(--radius-ui-2xs)"
                    style={{
                      backgroundColor: 'color-mix(in srgb, var(--success) 58%, currentColor)',
                    }}
                  />
                  <b className="whitespace-nowrap font-semibold">− 负值</b>
                  <span className="min-w-0 text-current/70">
                    {props.direction.negative}
                  </span>
                </div>
              </div>
            )}
          </div>
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}

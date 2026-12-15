import type { ReactNode } from 'react'
import { EllipsisIcon } from 'lucide-react'

import { ListAction, ListActions } from '@taicode/common-web/components/list-actions'
import { useIsMobile } from '@taicode/common-web/hooks/use-mobile'
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@taicode/common-web/ui'

export interface TableRowAction {
  readonly key?: string
  readonly icon: ReactNode
  readonly label: string
  readonly onClick: () => void
  readonly tone?: 'default' | 'danger'
  readonly disabled?: boolean
}

interface TableRowActionsProps {
  readonly primary?: TableRowAction
  readonly actions: readonly TableRowAction[]
  readonly menuLabel: string
}

/**
 * 桌面表格的清晰操作层级：一个主要操作直接展示，其余操作进入 common 菜单。
 */
export function TableRowActions(props: TableRowActionsProps) {
  const isMobile = useIsMobile()
  const actions = props.primary === undefined
    ? props.actions
    : [props.primary, ...props.actions]

  if (isMobile) {
    return (
      <ListActions>
        {actions.map((action, index) => (
          <ListAction
            key={action.key ?? `${action.label}-${index}`}
            icon={action.icon}
            label={action.label}
            tone={action.tone}
            disabled={action.disabled}
            onClick={action.onClick}
          />
        ))}
      </ListActions>
    )
  }

  return (
    <ListActions>
      {props.primary === undefined ? null : (
        <ListAction
          icon={props.primary.icon}
          label={props.primary.label}
          tone={props.primary.tone}
          disabled={props.primary.disabled}
          onClick={props.primary.onClick}
        />
      )}
      {props.actions.length === 0 ? null : (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="text-muted-foreground"
              aria-label={props.menuLabel}
              title={props.menuLabel}
            >
              <EllipsisIcon className="size-4" aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-40">
            {props.actions.map((action, index) => (
              <DropdownMenuItem
                key={action.key ?? `${action.label}-${index}`}
                variant={action.tone === 'danger' ? 'destructive' : 'default'}
                disabled={action.disabled}
                onSelect={action.onClick}
              >
                <span className="[&>svg]:size-3.5" aria-hidden="true">
                  {action.icon}
                </span>
                <span>{action.label}</span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </ListActions>
  )
}

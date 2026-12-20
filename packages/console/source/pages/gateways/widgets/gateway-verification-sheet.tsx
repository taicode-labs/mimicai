import {
  ActivityIcon,
  ArrowRightIcon,
  CircleCheckIcon,
  CircleIcon,
  CircleXIcon,
  LoaderCircleIcon,
  PartyPopperIcon,
  PlayIcon,
  RotateCcwIcon,
  ShieldCheckIcon,
  TriangleAlertIcon,
  XIcon,
} from 'lucide-react'

import {
  DescriptionList,
  type DescriptionListItem,
} from '@taicode/common-web/components'
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@taicode/common-web/ui'

import type {
  GatewayVerificationState,
  VerificationCheck,
} from '../gateway-access-model'
import { translate } from '@root/locale'

interface GatewayVerificationSheetProps {
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly verification: GatewayVerificationState
  readonly gatewayName: string
  readonly protocolTitles: readonly string[]
  readonly acknowledged: boolean
  readonly canFinish: boolean
  readonly onRun: () => void
  readonly onFinish: () => void
  readonly onContinueRegister: () => void
}

function checkIcon(check: VerificationCheck) {
  if (check.status === 'passed') {
    return <CircleCheckIcon className="size-4 text-(--cf-success)" aria-hidden="true" />
  }
  if (check.status === 'failed') {
    return <CircleXIcon className="size-4 text-destructive" aria-hidden="true" />
  }
  if (check.status === 'active') {
    return <LoaderCircleIcon className="size-4 animate-spin text-primary" aria-hidden="true" />
  }
  return <CircleIcon className="size-4 text-muted-foreground" aria-hidden="true" />
}

function checkStatusLabel(status: VerificationCheck['status']): string {
  if (status === 'passed') return translate("通过")
  if (status === 'failed') return translate("未通过")
  if (status === 'active') return translate("进行中")
  return translate("等待")
}

function checkStatusClass(status: VerificationCheck['status']): string {
  if (status === 'passed') return 'text-(--cf-success)'
  if (status === 'failed') return 'text-destructive'
  if (status === 'active') return 'text-primary'
  return 'text-muted-foreground'
}

export function GatewayVerificationSheet(props: GatewayVerificationSheetProps) {
  const { verification } = props
  const testing = verification.status === 'testing'
  const passed = verification.status === 'passed'
  const failed = verification.status === 'failed'
  const stale = verification.status === 'stale'

  const summaryItems: readonly DescriptionListItem[] = [
    {
      key: 'gateway',
      label: translate("目标网关"),
      value: props.gatewayName.trim() || translate("未命名网关"),
    },
    {
      key: 'protocols',
      label: translate("协议入口"),
      value: props.protocolTitles.length === 0 ? translate("未选择") : props.protocolTitles.join(' / '),
    },
    {
      key: 'acknowledged',
      label: translate("目标网关上游"),
      value: props.acknowledged ? translate("已确认配置") : translate("尚未确认"),
      span: 'full',
    },
  ]

  function handleOpenChange(open: boolean): void {
    if (!open && testing) return
    props.onOpenChange(open)
  }

  return (
    <Sheet open={props.open} onOpenChange={handleOpenChange}>
      <SheetContent
        side="right"
        size="xl"
        showCloseButton={false}
        className="gap-0 overflow-hidden p-0"
      >
        <SheetHeader className="border-b border-(--cf-line-overlay) px-5 py-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="mb-1 flex items-center gap-1.5 text-ui-xs font-semibold text-primary">
                <ShieldCheckIcon className="size-3.5" />
                {' '}{translate("动态验证")}{' '}</div>
              <SheetTitle>{translate("验证接入")}</SheetTitle>
              <SheetDescription>
                {' '}{translate("配置到任何一步都可以验证当前链路，不必等到最后。")}{' '}</SheetDescription>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              disabled={testing}
              aria-label={translate("关闭验证")}
              onClick={() => handleOpenChange(false)}
            >
              <XIcon />
            </Button>
          </div>
        </SheetHeader>

        <div className="min-h-0 flex-1 overflow-auto px-5 py-4">
          <div className="flex items-center justify-center gap-2 rounded-(--radius-ui-md) border border-border bg-(--cf-surface-recessed)/35 px-3 py-2.5 font-mono text-ui-xs text-foreground">
            <ActivityIcon className="size-3.5 text-muted-foreground" />
            <span>MimicAI</span>
            <ArrowRightIcon className="size-3.5 text-muted-foreground" />
            <span>{translate("目标网关")}</span>
            <ArrowRightIcon className="size-3.5 text-muted-foreground" />
            <span>MimicAI</span>
          </div>

          <DescriptionList
            className="mt-3"
            variant="board"
            columns={2}
            items={summaryItems}
          />

          <section className="mt-4 overflow-hidden rounded-(--radius-ui-md) border border-border">
            <header className="flex items-center justify-between gap-3 border-b border-border bg-(--cf-surface-recessed)/35 px-3.5 py-2.5">
              <div>
                <h3 className="text-ui-sm font-semibold text-foreground">{translate("当前链路检查")}</h3>
                <p className="text-ui-xs text-muted-foreground">
                  {' '}{translate("同时验证地址、鉴权、上游配置与协议响应。")}{' '}</p>
              </div>
              <span className="text-ui-xs text-muted-foreground">
                {testing ? translate("验证中") : passed ? translate("全部通过") : failed ? translate("存在失败项") : translate("等待验证")}
              </span>
            </header>
            <ol className="divide-y divide-border">
              {verification.checks.length === 0 ? (
                <li className="grid grid-cols-[24px_minmax(0,1fr)] gap-3 px-3.5 py-4 text-ui-xs text-muted-foreground">
                  <CircleIcon className="size-4" />
                  <span>{translate("还没有开始验证。点击下方按钮检查当前配置。")}</span>
                </li>
              ) : verification.checks.map((check) => (
                <li
                  key={check.key}
                  className="grid grid-cols-[24px_minmax(0,1fr)_auto] items-start gap-3 px-3.5 py-3"
                >
                  <span className="mt-0.5">{checkIcon(check)}</span>
                  <span className="min-w-0">
                    <strong className="block text-ui-sm font-medium text-foreground">
                      {check.title}
                    </strong>
                    <span className="mt-0.5 block text-ui-xs leading-5 text-muted-foreground">
                      {check.detail || check.description}
                    </span>
                  </span>
                  <span className={`text-ui-xs font-medium ${checkStatusClass(check.status)}`}>
                    {checkStatusLabel(check.status)}
                  </span>
                </li>
              ))}
            </ol>
          </section>

          {passed ? (
            <Alert className="mt-4">
              <PartyPopperIcon className="text-(--cf-success)" />
              <AlertTitle>{translate("双向链路已接通")}</AlertTitle>
              <AlertDescription>
                {' '}{translate("目标网关已经能把请求转发到 MimicAI，MimicAI 也能通过目标网关收到合法模拟响应。")}{' '}</AlertDescription>
            </Alert>
          ) : null}

          {failed ? (
            <Alert variant="destructive" className="mt-4">
              <TriangleAlertIcon />
              <AlertTitle>{translate("当前配置还存在问题")}</AlertTitle>
              <AlertDescription>
                {' '}{translate("请根据上面失败检查项的提示修正配置，然后重新验证。")}{' '}</AlertDescription>
            </Alert>
          ) : null}

          {stale ? (
            <Alert variant="muted" className="mt-4">
              <TriangleAlertIcon />
              <AlertTitle>{translate("配置已经变化")}</AlertTitle>
              <AlertDescription>
                {' '}{translate("上一次验证结果已经失效，请重新验证当前配置。")}{' '}</AlertDescription>
            </Alert>
          ) : null}

          {verification.status === 'idle' ? (
            <Alert variant="muted" className="mt-4">
              <ShieldCheckIcon />
              <AlertTitle>{translate("可以随时验证")}</AlertTitle>
              <AlertDescription>
                {' '}{translate("缺失的配置不会阻止测试开始，结果会在对应检查处说明原因。")}{' '}</AlertDescription>
            </Alert>
          ) : null}
        </div>

        <SheetFooter className="border-t border-(--cf-line-overlay) bg-(--cf-surface-recessed)/35 px-5 py-3.5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <span className="text-ui-xs text-muted-foreground">
              {' '}{translate("验证只发送最小合法请求，不产生真实模型调用。")}{' '}</span>
            <div className="flex flex-wrap items-center justify-end gap-2">
              {testing ? (
                <Button type="button" disabled>
                  <LoaderCircleIcon className="animate-spin" />
                  {' '}{translate("验证中…")}{' '}</Button>
              ) : passed ? (
                <>
                  <Button type="button" variant="outline" onClick={props.onRun}>
                    <RotateCcwIcon />
                    {' '}{translate("重新验证")}{' '}</Button>
                  {props.canFinish ? (
                    <Button type="button" onClick={props.onFinish}>
                      {' '}{translate("完成接入")}{' '}<CircleCheckIcon />
                    </Button>
                  ) : (
                    <Button type="button" onClick={props.onContinueRegister}>
                      {' '}{translate("继续登记网关")}{' '}<ArrowRightIcon />
                    </Button>
                  )}
                </>
              ) : (
                <>
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => handleOpenChange(false)}
                  >
                    {' '}{translate("暂不验证")}{' '}</Button>
                  <Button type="button" onClick={props.onRun}>
                    <PlayIcon />
                    {failed || stale ? translate("重新验证") : translate("开始验证")}
                  </Button>
                </>
              )}
            </div>
          </div>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  )
}

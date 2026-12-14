import { useEffect, useState } from 'react'
import { useForm } from 'react-hook-form'
import { KeyRoundIcon } from 'lucide-react'

import { LoadingButton } from '@taicode/common-web/components/loading-button'
import {
  Alert,
  AlertDescription,
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  FieldError,
  Input,
  Label,
  Switch,
  Textarea,
} from '@taicode/common-web/ui'

import type {
  CreateGatewayInput,
  DatasetProtocol,
  GatewayView,
  UpdateGatewayInput,
} from '@root/services/mimicai'

export interface GatewaySubmitPayload {
  readonly create: CreateGatewayInput
  readonly update: UpdateGatewayInput
}

interface GatewayFormValues {
  readonly name: string
  readonly description: string
  readonly apiKey: string
  readonly clearApiKey: boolean
}

const EMPTY_FORM: GatewayFormValues = {
  name: '',
  description: '',
  apiKey: '',
  clearApiKey: false,
}

interface GatewayFormDialogProps {
  readonly open: boolean
  readonly gateway: GatewayView | null
  readonly protocols: readonly DatasetProtocol[]
  readonly saving: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly onSubmit: (payload: GatewaySubmitPayload) => Promise<void>
}

function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value.trim())
    return url.protocol === 'http:' || url.protocol === 'https:'
  } catch {
    return false
  }
}

export function GatewayFormDialog(props: GatewayFormDialogProps) {
  const { open, gateway, protocols, saving, onOpenChange, onSubmit } = props
  const editing = gateway !== null
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [enabledProtocols, setEnabledProtocols] = useState<Record<string, boolean>>({})
  const [endpointUrls, setEndpointUrls] = useState<Record<string, string>>({})
  const [endpointErrors, setEndpointErrors] = useState<Record<string, string>>({})
  const form = useForm<GatewayFormValues>({ defaultValues: EMPTY_FORM })

  useEffect(() => {
    if (!open) return
    setSubmitError(null)
    setEndpointErrors({})
    form.reset(gateway === null
      ? EMPTY_FORM
      : {
          name: gateway.name,
          description: gateway.description ?? '',
          apiKey: '',
          clearApiKey: false,
        })

    const enabled: Record<string, boolean> = {}
    const urls: Record<string, string> = {}
    for (const protocol of protocols) {
      const endpoint = gateway?.endpoints.find((item) => item.protocol === protocol.id)
      enabled[protocol.id] = endpoint !== undefined
      urls[protocol.id] = endpoint?.baseUrl ?? ''
    }
    if (gateway === null && protocols[0] !== undefined) {
      enabled[protocols[0].id] = true
    }
    setEnabledProtocols(enabled)
    setEndpointUrls(urls)
  }, [form, gateway, open, protocols])

  const errors = form.formState.errors
  const values = form.watch()
  const apiKeySet = editing && gateway.apiKeySet

  async function save() {
    setSubmitError(null)
    const validIdentity = await form.trigger(['name', 'description'])
    if (!validIdentity) return

    const selected = protocols
      .filter((protocol) => enabledProtocols[protocol.id] === true)
      .map((protocol) => ({
        protocol: protocol.id,
        baseUrl: endpointUrls[protocol.id]?.trim() ?? '',
      }))
    if (selected.length === 0) {
      setSubmitError('至少启用一个协议并填写请求地址')
      return
    }
    const nextErrors: Record<string, string> = {}
    for (const endpoint of selected) {
      if (!isHttpUrl(endpoint.baseUrl)) {
        nextErrors[endpoint.protocol] = '请输入有效的 HTTP 或 HTTPS 地址'
      }
    }
    setEndpointErrors(nextErrors)
    if (Object.keys(nextErrors).length > 0) return

    const values = form.getValues()
    const apiKey = values.apiKey.trim()
    const baseCreate = {
      name: values.name.trim(),
      ...(values.description.trim() === '' ? {} : { description: values.description.trim() }),
      ...(apiKey === '' ? {} : { apiKey }),
      endpoints: selected,
    } satisfies CreateGatewayInput
    const baseUpdate = {
      name: values.name.trim(),
      description: values.description.trim() || null,
      endpoints: selected,
      ...(values.clearApiKey ? { apiKey: null } : apiKey === '' ? {} : { apiKey }),
    } satisfies UpdateGatewayInput

    try {
      await onSubmit({ create: baseCreate, update: baseUpdate })
    } catch (cause) {
      setSubmitError(errorMessage(cause))
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onOpenChange(false) }}>
      <DialogContent className="sm:max-w-(--dialog-width-2xl)">
        <DialogHeader>
          <DialogTitle>{editing ? '编辑网关' : '新建网关'}</DialogTitle>
          <DialogDescription>
            统一维护网关名称、鉴权和各协议的请求地址。API Key 加密保存，保存后任何接口都不会再返回。
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="grid gap-5">
          {submitError === null ? null : (
            <Alert variant="destructive">
              <AlertDescription>{submitError}</AlertDescription>
            </Alert>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <Field data-invalid={errors.name !== undefined}>
              <Label htmlFor="gateway-name">网关名称</Label>
              <Input
                id="gateway-name"
                autoComplete="off"
                maxLength={120}
                placeholder="例如：HK 生产网关"
                aria-invalid={errors.name !== undefined}
                {...form.register('name', {
                  validate: (value) => value.trim() !== '' || '网关名称不能为空',
                })}
              />
              <FieldError errors={[errors.name]} />
            </Field>

            <Field>
              <Label htmlFor="gateway-api-key">API Key</Label>
              <Input
                id="gateway-api-key"
                type="password"
                autoComplete="new-password"
                maxLength={500}
                disabled={values.clearApiKey}
                placeholder={apiKeySet ? '留空保持原值' : '可选，写入后不再回显'}
                {...form.register('apiKey')}
              />
              <p className="text-ui-2xs text-muted-foreground">
                {apiKeySet
                  ? '当前已配置。留空保持不变，输入新值会覆盖原值。'
                  : '可选。按协议自动转换为对应的鉴权请求头。'}
              </p>
            </Field>

            {apiKeySet ? (
              <Field className="sm:col-span-2">
                <div className="flex items-center justify-between gap-4 rounded-(--radius-ui-md) border border-border px-3 py-2.5">
                  <div className="flex min-w-0 items-center gap-2">
                    <KeyRoundIcon className="size-4 shrink-0 text-muted-foreground" />
                    <div className="min-w-0">
                      <div className="text-ui-sm font-medium text-foreground">清除已保存的 API Key</div>
                      <div className="text-ui-2xs text-muted-foreground">开启后保存将删除密文，后续请求不再携带鉴权。</div>
                    </div>
                  </div>
                  <Switch
                    checked={values.clearApiKey}
                    onCheckedChange={(checked) => {
                      form.setValue('clearApiKey', checked === true, { shouldDirty: true })
                      if (checked === true) form.setValue('apiKey', '')
                    }}
                    aria-label="清除已保存的 API Key"
                  />
                </div>
              </Field>
            ) : null}

            <Field className="sm:col-span-2" data-invalid={errors.description !== undefined}>
              <Label htmlFor="gateway-description">描述</Label>
              <Textarea
                id="gateway-description"
                rows={2}
                maxLength={500}
                className="min-h-16 resize-none"
                placeholder="可选，说明网关所在环境或用途"
                {...form.register('description')}
              />
              <FieldError errors={[errors.description]} />
            </Field>
          </div>

          <section className="space-y-3 border-t border-border pt-5">
            <div>
              <h3 className="text-ui-sm font-semibold text-foreground">协议入口</h3>
              <p className="mt-0.5 text-ui-xs text-muted-foreground">
                仅列出代码中已注册执行适配器的协议。每个协议对应目标网关的 base URL，任务路径会在运行时拼接。
              </p>
            </div>
            <div className="divide-y divide-border rounded-(--radius-ui-md) border border-border">
              {protocols.map((protocol) => {
                const enabled = enabledProtocols[protocol.id] === true
                const endpointError = endpointErrors[protocol.id]
                return (
                  <div key={protocol.id} className="grid gap-3 px-3 py-3 sm:grid-cols-[minmax(0,11rem)_minmax(0,1fr)] sm:items-start">
                    <div className="flex min-w-0 items-center gap-2 pt-1">
                      <Switch
                        checked={enabled}
                        onCheckedChange={(checked) => {
                          setEnabledProtocols((current) => ({ ...current, [protocol.id]: checked === true }))
                          setEndpointErrors((current) => {
                            const next = { ...current }
                            delete next[protocol.id]
                            return next
                          })
                        }}
                        aria-label={`启用 ${protocol.title}`}
                      />
                      <div className="min-w-0">
                        <div className="truncate text-ui-sm font-medium text-foreground" title={protocol.title}>
                          {protocol.title}
                        </div>
                        <div className="font-mono text-ui-2xs text-muted-foreground">{protocol.id}</div>
                      </div>
                    </div>
                    <Field data-invalid={endpointError !== undefined}>
                      <Label htmlFor={`gateway-endpoint-${protocol.id}`} className="sr-only">
                        {protocol.title} 请求地址
                      </Label>
                      <Input
                        id={`gateway-endpoint-${protocol.id}`}
                        autoComplete="off"
                        disabled={!enabled}
                        className="font-mono text-ui-xs"
                        placeholder="https://gateway.example.com"
                        aria-invalid={endpointError !== undefined}
                        value={endpointUrls[protocol.id] ?? ''}
                        onChange={(event) => {
                          const value = event.target.value
                          setEndpointUrls((current) => ({ ...current, [protocol.id]: value }))
                          setEndpointErrors((current) => {
                            const next = { ...current }
                            delete next[protocol.id]
                            return next
                          })
                        }}
                      />
                      <p className="text-ui-2xs text-muted-foreground">
                        路径入口：{protocol.requestPaths.join('、') || protocol.id}
                      </p>
                      {endpointError === undefined ? null : <FieldError>{endpointError}</FieldError>}
                    </Field>
                  </div>
                )
              })}
            </div>
          </section>
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>取消</Button>
          <LoadingButton
            as={Button}
            type="button"
            loading={saving}
            loadingText="正在保存…"
            onClick={() => { void save() }}
          >
            保存
          </LoadingButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

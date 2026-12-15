import { Settings2Icon } from 'lucide-react'
import type { ReactNode } from 'react'

import {
  Alert,
  AlertDescription,
  Button,
  Field,
  Label,
  NativeSelect,
  NativeSelectOption,
} from '@taicode/common-web/ui'

import { ProtocolReference } from '@root/base/reference'
import type { DatasetProtocol, GatewayView } from '@root/services/mimicai'

interface GatewayEndpointSelectorProps {
  readonly gatewayId: string
  readonly endpointId: string
  readonly gateways: readonly GatewayView[]
  readonly protocols: readonly DatasetProtocol[]
  readonly gatewayError?: ReactNode
  readonly endpointError?: ReactNode
  readonly idPrefix: string
  readonly onGatewayChange: (gatewayId: string) => void
  readonly onEndpointChange: (endpointId: string) => void
  readonly onManageGateways: () => void
}

export function GatewayEndpointSelector(props: GatewayEndpointSelectorProps) {
  const protocolById = new Map(props.protocols.map((protocol) => [protocol.id, protocol]))
  const selectedGateway = props.gateways.find((gateway) => gateway.id === props.gatewayId)
  const selectedEndpoint = selectedGateway?.endpoints.find(
    (endpoint) => endpoint.id === props.endpointId,
  )
  const selectedProtocol = selectedEndpoint === undefined
    ? undefined
    : protocolById.get(selectedEndpoint.protocol)

  return (
    <div className="grid gap-4">
      <Field data-invalid={props.gatewayError !== undefined && props.gatewayError !== null}>
        <Label htmlFor={`${props.idPrefix}-gateway`}>目标网关</Label>
        <NativeSelect
          id={`${props.idPrefix}-gateway`}
          value={props.gatewayId}
          disabled={props.gateways.length === 0}
          aria-invalid={props.gatewayError !== undefined && props.gatewayError !== null}
          onChange={(event) => props.onGatewayChange(event.target.value)}
        >
          <NativeSelectOption value="">
            {props.gateways.length === 0 ? '暂无已配置网关' : '请选择目标网关'}
          </NativeSelectOption>
          {props.gateways.map((gateway) => (
            <NativeSelectOption key={gateway.id} value={gateway.id}>
              {gateway.name} · {gateway.endpoints.length} 个协议入口
            </NativeSelectOption>
          ))}
        </NativeSelect>
        <p className="text-ui-xs text-muted-foreground">
          网关统一维护可用的接口协议、上游地址和鉴权方式。
        </p>
        {props.gatewayError}
      </Field>

      <Field data-invalid={props.endpointError !== undefined && props.endpointError !== null}>
        <div className="flex items-center justify-between gap-3">
          <Label htmlFor={`${props.idPrefix}-endpoint`}>本次执行入口</Label>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={props.onManageGateways}
          >
            <Settings2Icon />
            管理网关协议
          </Button>
        </div>
        <NativeSelect
          id={`${props.idPrefix}-endpoint`}
          value={props.endpointId}
          disabled={selectedGateway === undefined}
          aria-invalid={props.endpointError !== undefined && props.endpointError !== null}
          onChange={(event) => props.onEndpointChange(event.target.value)}
        >
          <NativeSelectOption value="">
            {selectedGateway === undefined
              ? '请先选择目标网关'
              : '请选择网关已配置的协议入口'}
          </NativeSelectOption>
          {selectedGateway?.endpoints.map((endpoint) => (
            <NativeSelectOption key={endpoint.id} value={endpoint.id}>
              {protocolById.get(endpoint.protocol)?.title ?? endpoint.protocol}
              {' · '}
              {endpoint.baseUrl}
            </NativeSelectOption>
          ))}
        </NativeSelect>
        <p className="text-ui-xs text-muted-foreground">
          {selectedGateway === undefined
            ? '先用上方选择网关，再选择本次执行调用的协议入口。'
            : `该网关已配置 ${selectedGateway.endpoints.length} 种协议；这里只决定本次执行使用哪一个。`}
        </p>
        {props.endpointError}
      </Field>

      {selectedEndpoint === undefined ? null : (
        <Alert variant="muted">
          <AlertDescription>
            <div className="grid justify-items-start gap-2 sm:flex sm:items-center">
              <ProtocolReference
                protocol={selectedEndpoint.protocol}
                label={selectedProtocol?.title}
                description="本次测试使用的协议入口"
                fields={[
                  { label: '网关入口', value: selectedEndpoint.baseUrl, mono: true },
                ]}
              />
              <span className="min-w-0 flex-1 break-all font-mono text-ui-xs">
                {selectedEndpoint.baseUrl}
              </span>
            </div>
            <p className="mt-2 text-ui-xs text-muted-foreground">
              路径、请求体与鉴权头由该协议的代码适配器生成。
            </p>
          </AlertDescription>
        </Alert>
      )}
    </div>
  )
}

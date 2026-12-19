import { Settings2Icon } from 'lucide-react'
import type { ReactNode } from 'react'

import {
  Alert,
  AlertDescription,
  Button,
  Field,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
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
    <div className="grid gap-4 sm:grid-cols-2">
      <Field data-invalid={props.gatewayError !== undefined && props.gatewayError !== null}>
        <div className="flex min-h-6 items-center">
          <Label htmlFor={`${props.idPrefix}-gateway`}>目标网关</Label>
        </div>
        <Select
          value={props.gatewayId === '' ? undefined : props.gatewayId}
          disabled={props.gateways.length === 0}
          onValueChange={props.onGatewayChange}
        >
          <SelectTrigger
            id={`${props.idPrefix}-gateway`}
            aria-invalid={props.gatewayError !== undefined && props.gatewayError !== null}
          >
            <SelectValue
              placeholder={props.gateways.length === 0 ? '暂无已配置网关' : '请选择目标网关'}
            />
          </SelectTrigger>
          <SelectContent position="popper" className="w-(--radix-select-trigger-width)">
            {props.gateways.map((gateway) => (
              <SelectItem key={gateway.id} value={gateway.id}>
                {gateway.name} · {gateway.endpoints.length} 个协议
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-ui-xs text-muted-foreground">
          选择已登记的网关。
        </p>
        {props.gatewayError}
      </Field>

      <Field data-invalid={props.endpointError !== undefined && props.endpointError !== null}>
        <div className="flex min-h-6 items-center justify-between gap-3">
          <Label htmlFor={`${props.idPrefix}-endpoint`}>协议</Label>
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
        <Select
          value={props.endpointId === '' ? undefined : props.endpointId}
          disabled={selectedGateway === undefined}
          onValueChange={props.onEndpointChange}
        >
          <SelectTrigger
            id={`${props.idPrefix}-endpoint`}
            aria-invalid={props.endpointError !== undefined && props.endpointError !== null}
          >
            <SelectValue
              placeholder={selectedGateway === undefined
                ? '请先选择目标网关'
                : '请选择协议'}
            />
          </SelectTrigger>
          <SelectContent position="popper" className="w-(--radix-select-trigger-width)">
            {selectedGateway?.endpoints.map((endpoint) => (
              <SelectItem key={endpoint.id} value={endpoint.id}>
                {protocolById.get(endpoint.protocol)?.title ?? endpoint.protocol}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-ui-xs text-muted-foreground">
          {selectedGateway === undefined
            ? '选择网关后，再选择本次测试使用的协议。'
            : `该网关已配置 ${selectedGateway.endpoints.length} 个协议。`}
        </p>
        {props.endpointError}
      </Field>

      {selectedEndpoint === undefined ? null : (
        <Alert variant="muted" className="sm:col-span-2">
          <AlertDescription>
            <div className="flex min-w-0 flex-wrap items-center gap-2.5">
              <ProtocolReference
                protocol={selectedEndpoint.protocol}
                label={selectedProtocol?.title}
                description="本次测试使用的协议"
                fields={[
                  { label: '请求地址', value: selectedEndpoint.baseUrl, mono: true },
                ]}
              />
              <span className="min-w-0 flex-1 break-all font-mono text-ui-xs">
                {selectedEndpoint.baseUrl}
              </span>
            </div>
          </AlertDescription>
        </Alert>
      )}
    </div>
  )
}

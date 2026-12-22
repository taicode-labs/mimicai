import { useEffect, useMemo, useRef, useState } from 'react'

import { useServices } from '@root/services/core'

import type { ExecutionRequestSample, ExecutionRequestSummary } from '@root/services/mimicai'

const PAGE_SIZE = 100

export interface ReportFormalRequest {
  readonly phase: 'probe' | 'formal'
  readonly sequence: number
  readonly succeeded: boolean
  readonly statusCode: number | null
  readonly errorCode: string | null
  readonly gatewayLatencyMilliseconds: number | null
  readonly gatewayDurationMilliseconds: number | null
  readonly gatewayEmptyLatencyMilliseconds: number | null
  readonly gatewayPayloadLatencyMilliseconds: number | null
  readonly mimicaiServiceLatencyMilliseconds: number | null
  readonly generationSpeedLoss: number | null
  readonly throughputSpeedLoss: number | null
}

interface UseReportFormalRequestsOptions {
  readonly enabled: boolean
  readonly formalTotal: number
  readonly preview: readonly ExecutionRequestSample[]
  readonly refreshVersion: number
  readonly executionId: string
}

function bySequence(left: ReportFormalRequest, right: ReportFormalRequest): number {
  return left.sequence - right.sequence
}

/**
 * 报告详情接口只返回最近 500 条正式请求作为首屏预览。
 * 图表和失败分组需要完整正式样本时，按请求证据接口分页补齐。
 */
export function useReportFormalRequests(
  options: UseReportFormalRequestsOptions,
): readonly ReportFormalRequest[] {
  const mimicaiService = useServices().mimicai
  const preview = useMemo<readonly ReportFormalRequest[]>(() => (
    options.preview
      .filter((request) => request.phase === 'formal')
      .sort(bySequence)
  ), [options.preview])
  const [completeRequests, setCompleteRequests] = useState<readonly ExecutionRequestSummary[] | null>(null)
  const queryId = useRef(0)
  const previewComplete = preview.length >= options.formalTotal

  useEffect(() => {
    if (
      !options.enabled
      || previewComplete
      || options.formalTotal <= 0
    ) {
      setCompleteRequests(null)
      return
    }
    const current = ++queryId.current

    const loadAll = async () => {
      const first = await mimicaiService.queryExecutionRequests(options.executionId, {
        filter: { phases: ['formal'] },
        paging: { index: 1, size: PAGE_SIZE },
        sort: [{ key: 'sequence', order: 'ASC' }],
      })
      const pageCount = Math.ceil(first.total / PAGE_SIZE)
      const remaining = pageCount <= 1
        ? []
        : await Promise.all(Array.from({ length: pageCount - 1 }, (_, index) => (
            mimicaiService.queryExecutionRequests(options.executionId, {
              filter: { phases: ['formal'] },
              paging: { index: index + 2, size: PAGE_SIZE },
              sort: [{ key: 'sequence', order: 'ASC' }],
            })
          )))
      if (current !== queryId.current) return
      setCompleteRequests(
        [first, ...remaining]
          .flatMap((page) => page.list)
          .sort(bySequence),
      )
    }

    void loadAll().catch(() => {
      // 全量读取失败时保留详情接口的最近 500 条预览，不清空已有趋势。
    })
    return () => {
      queryId.current += 1
    }
  }, [
    mimicaiService,
    options.enabled,
    options.formalTotal,
    options.refreshVersion,
    options.executionId,
    previewComplete,
  ])

  if (previewComplete) return preview
  return completeRequests ?? preview
}

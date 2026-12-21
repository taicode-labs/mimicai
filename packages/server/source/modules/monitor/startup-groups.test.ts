import { describe, expect, it } from 'vitest'

import {
  evaluateStartupGroupRetention,
  type StartupGroupContext,
  type StartupGroupSnapshot,
  type StartupProbeSnapshot,
} from './startup-groups'

const context: StartupGroupContext = {
  protocol: 'openai-chat-completions',
  stage: 'monitor',
  path: '/v1/chat/completions',
  concurrency: 1,
  connectionMode: 'fresh-connection',
}

interface StartupGroupOverrides {
  readonly gateway?: Partial<StartupProbeSnapshot>
  readonly mimicai?: Partial<StartupProbeSnapshot>
}

function probe(probeEndpoint: 'TargetGateway' | 'MimicaiService', overrides: Partial<StartupProbeSnapshot> = {}): StartupProbeSnapshot {
  return {
    succeeded: true,
    probeEndpoint,
    protocol: context.protocol,
    stage: context.stage,
    path: context.path,
    concurrency: context.concurrency,
    connectionMode: context.connectionMode,
    ...overrides,
  }
}

function group(id: string, startedTime: Date, overrides: StartupGroupOverrides = {}): StartupGroupSnapshot {
  return {
    id,
    startedTime,
    observations: [
      probe('TargetGateway', overrides.gateway),
      probe('MimicaiService', overrides.mimicai),
    ],
  }
}

describe('startup comparison group retention', () => {
  it('trims historical startup groups down to the configured count', () => {
    const epoch = new Date('2026-12-21T00:00:00.000Z')
    const groups = Array.from({ length: 100 }, (_, index) => (
      group(
        `startup-${index}`,
        new Date(epoch.getTime() + (index + 1) * 1_000),
      )
    ))

    const retention = evaluateStartupGroupRetention(groups, context, epoch, 3)

    expect(retention.keptIds).toEqual(['startup-99', 'startup-98', 'startup-97'])
    expect(retention.deletedIds).toHaveLength(97)
    expect(retention.retainedGroupCount).toBe(3)
    expect(retention.remainingGroupCount).toBe(0)
  })

  it('prefers usable startup groups over newer failed groups', () => {
    const epoch = new Date('2026-12-21T00:00:00.000Z')
    const groups = [
      group('usable-old', new Date(epoch.getTime() + 1_000)),
      group('usable-new', new Date(epoch.getTime() + 2_000)),
      group('failed-newest', new Date(epoch.getTime() + 3_000), {
        gateway: { succeeded: false },
      }),
    ]

    const retention = evaluateStartupGroupRetention(groups, context, epoch, 2)

    expect(retention.keptIds).toEqual(['usable-new', 'usable-old'])
    expect(retention.deletedIds).toEqual(['failed-newest'])
    expect(retention.retainedGroupCount).toBe(2)
    expect(retention.remainingGroupCount).toBe(0)
  })

  it('deletes failed groups without spending the configured retention budget', () => {
    const epoch = new Date('2026-12-21T00:00:00.000Z')
    const groups = [
      group('usable', new Date(epoch.getTime() + 1_000)),
      group('failed-gateway', new Date(epoch.getTime() + 2_000), {
        gateway: { succeeded: false },
      }),
      group('failed-mimicai', new Date(epoch.getTime() + 3_000), {
        mimicai: { succeeded: false },
      }),
    ]

    const retention = evaluateStartupGroupRetention(groups, context, epoch, 3)

    expect(retention.keptIds).toEqual(['usable'])
    expect(retention.deletedIds).toEqual(['failed-gateway', 'failed-mimicai'])
    expect(retention.retainedGroupCount).toBe(1)
    expect(retention.remainingGroupCount).toBe(2)
  })

  it('drops stale and unusable groups and requests the full configured count', () => {
    const epoch = new Date('2026-12-21T12:00:00.000Z')
    const groups = [
      group('stale-group', new Date(epoch.getTime() - 1_000)),
      group('current-group', new Date(epoch.getTime() + 1_000), {
        mimicai: { succeeded: false },
      }),
    ]

    const retention = evaluateStartupGroupRetention(groups, context, epoch, 3)

    expect(retention.keptIds).toEqual([])
    expect(retention.deletedIds).toEqual(['stale-group', 'current-group'])
    expect(retention.retainedGroupCount).toBe(0)
    expect(retention.remainingGroupCount).toBe(3)
  })

  it('deletes every startup group when the configured count becomes zero', () => {
    const epoch = new Date('2026-12-21T00:00:00.000Z')
    const retention = evaluateStartupGroupRetention([
      group('startup-1', new Date(epoch.getTime() + 1_000)),
      group('startup-2', new Date(epoch.getTime() + 2_000)),
    ], context, epoch, 0)

    expect(retention.keptIds).toEqual([])
    expect(retention.deletedIds).toEqual(['startup-2', 'startup-1'])
    expect(retention.retainedGroupCount).toBe(0)
    expect(retention.remainingGroupCount).toBe(0)
  })
})

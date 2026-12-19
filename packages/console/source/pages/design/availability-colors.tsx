import { SurfaceCard } from '@taicode/common-web/components'

import { ManageContent } from '@root/base/layout/manage/layout'
import {
  AvailabilitySpark,
  type AvailabilityChartColors,
} from '@root/pages/overview/widgets/monitor-card'

import type { OverviewTrendBucket } from '@root/pages/overview/widgets/monitor-overview-data'

interface PaletteOption {
  readonly key: string
  readonly name: string
  readonly description: string
  readonly colors: AvailabilityChartColors
}

interface PaletteSwatchProps {
  readonly label: string
  readonly range: string
  readonly color: string
}

const SAMPLE_RATES: readonly (number | null)[] = [
  null, null, null, null, null, null, null, null, null, null,
  0.86, 0.88, 0.91, 0.985, 0.995, 0.93, 0.999, 0.994, 0.96,
  0.997, 1, 0.92, 0.986, 0.996, 0.998, 0.89, 0.94, 0.993, 0.999,
]

const SAMPLE_BUCKETS: readonly OverviewTrendBucket[] = SAMPLE_RATES.map((rate, index) => {
  const total = rate === null ? 0 : 1_000
  const success = rate === null ? 0 : Math.round(total * rate)
  const start = new Date(Date.UTC(2026, 11, 12, index * 6))
  return {
    startTime: start.toISOString(),
    sampleCount: total,
    availabilityTotal: total,
    availabilitySuccess: success,
    availabilityRate: rate,
    gatewayLatencyMilliseconds: null,
    generationSpeedLossPercent: null,
    throughputSpeedLossPercent: null,
  }
})

const PALETTE_OPTIONS: readonly PaletteOption[] = [
  {
    key: 'A',
    name: '清新薄荷',
    description: '薄荷绿、蜂蜜黄与珊瑚红，明亮但降低了荧光感。',
    colors: {
      success: '#3DBE8B',
      warning: '#F2B84B',
      danger: '#E76F74',
      empty: 'var(--cf-line-overlay-strong)',
    },
  },
  {
    key: 'B',
    name: '沉稳森林',
    description: '更深、更克制的森林绿、赭金和浆果红，适合数据密集页面。',
    colors: {
      success: '#24836C',
      warning: '#C79B3D',
      danger: '#B95660',
      empty: 'var(--cf-line-overlay-strong)',
    },
  },
  {
    key: 'C',
    name: '海盐青绿',
    description: '青绿、暖金和朱砂红的自然组合，和蓝色曲线更协调。',
    colors: {
      success: '#2A9D8F',
      warning: '#E6BE59',
      danger: '#E76F51',
      empty: 'var(--cf-line-overlay-strong)',
    },
  },
  {
    key: 'D',
    name: '柔雾莫兰迪',
    description: '低饱和鼠尾草绿、灰金和陶土红，整体最安静柔和。',
    colors: {
      success: '#6A9F7B',
      warning: '#D1AB5B',
      danger: '#C9756C',
      empty: 'var(--cf-line-overlay-strong)',
    },
  },
  {
    key: 'E',
    name: '冷调浆果',
    description: '偏冷青绿、琥珀黄和莓果红，色彩辨识更鲜明。',
    colors: {
      success: '#278F84',
      warning: '#DDA63A',
      danger: '#D95772',
      empty: 'var(--cf-line-overlay-strong)',
    },
  },
]

function PaletteSwatch(props: PaletteSwatchProps) {
  return (
    <div className="min-w-0 rounded-(--radius-ui-sm) bg-(--cf-surface-recessed) px-2 py-1.5">
      <div className="flex items-center gap-1.5">
        <span
          className="h-3 w-2 shrink-0 rounded-t-[2px]"
          style={{ backgroundColor: props.color }}
          aria-hidden="true"
        />
        <span className="truncate text-ui-2xs font-medium text-foreground">
          {props.label}
        </span>
      </div>
      <div className="mt-0.5 truncate font-mono text-ui-2xs text-muted-foreground">
        {props.range}
      </div>
    </div>
  )
}

export function AvailabilityColorsPage() {
  return (
    <ManageContent
      title="可用性柱状图配色候选"
      description="五套方案都保留良好、预警、异常三级语义，并用同一组 29 个时间桶比较实际效果。"
    >
      <div className="grid min-w-0 gap-4 md:grid-cols-2 2xl:grid-cols-3">
        {PALETTE_OPTIONS.map((option) => (
          <SurfaceCard key={option.key} bare className="overflow-visible">
            <div className="flex min-w-0 items-start gap-3 border-b border-(--cf-line) px-4 py-3">
              <span className="grid size-7 shrink-0 place-items-center rounded-(--radius-ui-sm) bg-(--cf-surface-recessed) font-mono text-ui-xs font-semibold text-foreground">
                {option.key}
              </span>
              <div className="min-w-0">
                <h2 className="text-ui-sm font-semibold text-foreground">
                  方案 {option.key} · {option.name}
                </h2>
                <p className="mt-0.5 text-ui-xs leading-5 text-muted-foreground">
                  {option.description}
                </p>
              </div>
            </div>
            <div className="px-4 pb-4 pt-3">
              <div className="flex items-center justify-between gap-3">
                <span className="text-ui-2xs text-muted-foreground">可用性</span>
                <span className="font-mono text-ui-xs font-semibold text-foreground tabular-nums">
                  94.8%
                </span>
              </div>
              <AvailabilitySpark
                points={SAMPLE_BUCKETS}
                height={40}
                colors={option.colors}
                className="mt-2"
              />
              <div className="mt-4 grid grid-cols-3 gap-2">
                <PaletteSwatch
                  label="良好"
                  range="≥ 99%"
                  color={option.colors.success}
                />
                <PaletteSwatch
                  label="预警"
                  range="90%–99%"
                  color={option.colors.warning}
                />
                <PaletteSwatch
                  label="异常"
                  range="< 90%"
                  color={option.colors.danger}
                />
              </div>
            </div>
          </SurfaceCard>
        ))}
      </div>
    </ManageContent>
  )
}

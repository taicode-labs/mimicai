import {
  BookOpenIcon,
  BoxesIcon,
  Building2Icon,
  ExternalLinkIcon,
  GithubIcon,
  InfoIcon,
  Layers3Icon,
  PackageIcon,
  ServerIcon,
  UserRoundIcon,
} from 'lucide-react'

import { SurfaceCard } from '@taicode/common-web/components'
import { Badge, Button } from '@taicode/common-web/ui'

import { ManageContent } from '@root/base/layout/manage/layout'
import { PROJECT_INFO } from '@root/project-info'

const FACTS = [
  {
    label: '作者',
    value: PROJECT_INFO.author,
    icon: UserRoundIcon,
    mono: false,
  },
  {
    label: '组织',
    value: PROJECT_INFO.organization,
    icon: Building2Icon,
    mono: false,
  },
  {
    label: '当前版本',
    value: `v${PROJECT_INFO.version}`,
    icon: PackageIcon,
    mono: true,
  },
  {
    label: '开源许可',
    value: PROJECT_INFO.license,
    icon: BookOpenIcon,
    mono: true,
  },
] as const

const STACK_GROUPS = [
  {
    title: '服务端',
    items: ['@taicode/common-server', 'Fastify', 'Prisma', 'PostgreSQL', 'Zod'],
    icon: ServerIcon,
  },
  {
    title: '控制台',
    items: ['@taicode/common-web', 'React', 'Vite', 'Tailwind CSS', 'Recharts'],
    icon: Layers3Icon,
  },
  {
    title: '部署与交付',
    items: ['Docker Compose', 'Nginx', 'GitHub Actions', 'GHCR'],
    icon: BoxesIcon,
  },
] as const

export function AboutPage() {
  return (
    <ManageContent
      title="关于我们"
      description="了解 MimicAI 的项目定位、维护者与开源信息。"
    >
      <SurfaceCard bare padding="none">
        <div className="p-5 sm:p-6">
          <div className="flex min-w-0 flex-col gap-4 sm:flex-row sm:items-start">
            <span className="flex size-11 shrink-0 items-center justify-center rounded-(--radius-ui-lg) bg-(--cf-primary-soft) text-(--cf-primary)">
              <InfoIcon className="size-5" aria-hidden="true" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-ui-lg font-semibold text-foreground">{PROJECT_INFO.name}</h2>
                <Badge variant="outline" className="font-mono tabular-nums">
                  v{PROJECT_INFO.version}
                </Badge>
                <Badge variant="secondary">开源项目</Badge>
              </div>
              <p className="mt-2 max-w-3xl text-ui-sm leading-6 text-muted-foreground">
                MimicAI 是一个使用真实录制数据模拟 AI 上游的回放服务，通过固定延迟、生成速度和吞吐速度，
                帮助团队观测目标 AI 网关在真实转发链路上的处理能力。
              </p>
            </div>
          </div>

          <dl className="mt-6 grid gap-x-8 gap-y-4 border-t border-border pt-5 sm:grid-cols-2">
            {FACTS.map((fact) => {
              const Icon = fact.icon
              return (
                <div key={fact.label} className="flex min-w-0 items-center gap-3">
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-(--radius-ui-md) bg-muted text-muted-foreground">
                    <Icon className="size-3.5" aria-hidden="true" />
                  </span>
                  <div className="min-w-0">
                    <dt className="text-ui-2xs text-muted-foreground">{fact.label}</dt>
                    <dd className={fact.mono ? 'truncate font-mono text-ui-sm font-medium text-foreground' : 'truncate text-ui-sm font-medium text-foreground'}>
                      {fact.value}
                    </dd>
                  </div>
                </div>
              )
            })}
          </dl>
        </div>

        <section className="border-t border-border p-5 sm:p-6">
          <h3 className="text-ui-sm font-semibold text-foreground">技术栈</h3>
          <p className="mt-1 text-ui-xs text-muted-foreground">
            服务端、控制台与交付流程共用 Taicode Labs 的基础组件和工程规范。
          </p>
          <dl className="mt-4 divide-y divide-border border-y border-border">
            {STACK_GROUPS.map((group) => {
              const Icon = group.icon
              return (
                <div key={group.title} className="grid gap-1.5 py-3 sm:grid-cols-[140px_minmax(0,1fr)] sm:items-start sm:gap-4">
                  <dt className="flex items-center gap-2 text-ui-xs font-medium text-muted-foreground">
                    <Icon className="size-3.5 shrink-0" aria-hidden="true" />
                    {group.title}
                  </dt>
                  <dd className="flex min-w-0 flex-wrap gap-x-3 gap-y-1 text-ui-xs text-foreground">
                    {group.items.map((item) => (
                      <span key={item} className={item.startsWith('@') ? 'font-mono' : undefined}>
                        {item}
                      </span>
                    ))}
                  </dd>
                </div>
              )
            })}
          </dl>
        </section>

        <section className="flex flex-col gap-4 border-t border-border p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6">
          <div className="min-w-0">
            <h3 className="flex items-center gap-2 text-ui-sm font-semibold text-foreground">
              <GithubIcon className="size-4" aria-hidden="true" />
              开源仓库
            </h3>
            <a
              href={PROJECT_INFO.repository}
              target="_blank"
              rel="noreferrer"
              className="mt-1 block break-all text-ui-xs font-medium text-(--cf-primary) outline-none transition-opacity hover:opacity-75 focus-visible:rounded-(--radius-ui-xs) focus-visible:ring-2 focus-visible:ring-ring"
            >
              {PROJECT_INFO.repository.replace('https://', '')}
            </a>
          </div>
          <Button variant="outline" size="sm" asChild className="shrink-0 self-start sm:self-auto">
            <a href={PROJECT_INFO.repository} target="_blank" rel="noreferrer">
              在 GitHub 查看
              <ExternalLinkIcon />
            </a>
          </Button>
        </section>
      </SurfaceCard>
    </ManageContent>
  )
}

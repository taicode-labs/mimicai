import { ExternalLinkIcon, GithubIcon } from 'lucide-react'
import {
  DescriptionList,
  type DescriptionListItem,
} from '@taicode/common-web/components'
import {
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@taicode/common-web/ui'

import { PROJECT_INFO } from '@root/project-info'

interface AboutDialogProps {
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
}

export function AboutDialog(props: AboutDialogProps) {
  const repositoryLabel = PROJECT_INFO.repository.replace(/^https?:\/\//, '')
  const projectItems: readonly DescriptionListItem[] = [
    {
      key: 'author',
      label: '作者',
      value: PROJECT_INFO.author,
    },
    {
      key: 'version',
      label: '版本',
      mono: true,
      value: `v${PROJECT_INFO.version}`,
    },
    {
      key: 'organization',
      label: '组织',
      value: PROJECT_INFO.organization,
    },
    {
      key: 'license',
      label: '开源许可',
      mono: true,
      value: PROJECT_INFO.license,
    },
    {
      key: 'repository',
      label: '仓库',
      span: 'full',
      value: (
        <a
          href={PROJECT_INFO.repository}
          target="_blank"
          rel="noreferrer"
          title={PROJECT_INFO.repository}
          className="inline-flex max-w-full items-center gap-1 text-brand outline-none hover:underline focus-visible:rounded-(--radius-ui-xs) focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="min-w-0 truncate font-mono">{repositoryLabel}</span>
          <ExternalLinkIcon className="size-3 shrink-0" aria-hidden="true" />
        </a>
      ),
    },
  ]

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>关于 MimicAI</DialogTitle>
          <DialogDescription>
            可校准的模拟 AI 上游与 AI 网关性能测量工具，由 {PROJECT_INFO.author} 创建并维护。
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="grid gap-5">
          <section aria-labelledby="about-project">
            <h3 id="about-project" className="text-ui-xs font-medium text-muted-foreground">
              项目
            </h3>
            <DescriptionList
              variant="value-first"
              columns={2}
              items={projectItems}
              className="mt-2"
            />
          </section>

          <section aria-labelledby="about-dependencies">
            <h3 id="about-dependencies" className="text-ui-xs font-medium text-muted-foreground">
              核心依赖
            </h3>
            <ul className="mt-2 divide-y divide-border border-y border-border">
              {PROJECT_INFO.dependencies.map((dependency) => (
                <li
                  key={dependency.packageName}
                  className="flex min-w-0 items-center justify-between gap-4 py-2 text-ui-xs"
                >
                  <span className="min-w-0 truncate text-foreground" title={dependency.packageName}>
                    {dependency.name}
                  </span>
                  <span className="shrink-0 font-mono text-muted-foreground">
                    {dependency.version}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" asChild>
            <a href={PROJECT_INFO.repository} target="_blank" rel="noreferrer">
              <GithubIcon aria-hidden="true" />
              访问仓库
            </a>
          </Button>
          <Button type="button" onClick={() => props.onOpenChange(false)}>
            关闭
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

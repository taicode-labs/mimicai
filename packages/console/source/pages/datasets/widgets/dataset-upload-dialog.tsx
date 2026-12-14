import { useEffect, useState } from 'react'
import { useForm } from 'react-hook-form'
import { FileJsonIcon } from 'lucide-react'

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
  NativeSelect,
  NativeSelectOption,
  Switch,
  Textarea,
} from '@taicode/common-web/ui'

import type { DatasetProtocol, UploadDatasetInput } from '@root/services/mimicai'

interface DatasetUploadValues {
  readonly name: string
  readonly description: string
  readonly protocol: string
  readonly version: string
  readonly replace: boolean
}

interface ParsedDatasetFile {
  readonly file: File
  readonly name: string | undefined
  readonly description: string | undefined
  readonly protocol: string | undefined
  readonly version: string | undefined
  readonly entries: readonly unknown[]
}

interface DatasetUploadDialogProps {
  readonly open: boolean
  readonly saving: boolean
  readonly protocols: readonly DatasetProtocol[]
  readonly onOpenChange: (open: boolean) => void
  readonly onSubmit: (body: UploadDatasetInput) => Promise<void>
}

const BASE_VALUES: DatasetUploadValues = {
  name: '',
  description: '',
  protocol: 'openai-chat',
  version: '1.0.0',
  replace: false,
}

const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/

function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseDatasetFile(payload: unknown): Pick<ParsedDatasetFile, 'name' | 'description' | 'protocol' | 'version' | 'entries'> {
  if (Array.isArray(payload)) {
    return { name: undefined, description: undefined, protocol: undefined, version: undefined, entries: payload }
  }
  if (isRecord(payload) && Array.isArray(payload.entries)) {
    return {
      name: typeof payload.name === 'string' && payload.name.trim() !== '' ? payload.name.trim() : undefined,
      description: typeof payload.description === 'string' ? payload.description : undefined,
      protocol: typeof payload.protocol === 'string' && payload.protocol.trim() !== '' ? payload.protocol.trim() : undefined,
      version: typeof payload.version === 'string' && payload.version.trim() !== '' ? payload.version.trim() : undefined,
      entries: payload.entries,
    }
  }
  throw new Error('数据集文件必须是 cassette 对象（含 entries）或 entry 数组')
}

function inferProtocol(entries: readonly unknown[], protocols: readonly DatasetProtocol[]): DatasetProtocol | undefined {
  const paths: string[] = []
  for (const raw of entries) {
    if (!isRecord(raw)) continue
    if (typeof raw.path === 'string') {
      paths.push(raw.path)
      continue
    }
    if (!isRecord(raw.request) || typeof raw.request.path !== 'string') continue
    paths.push(raw.request.path)
  }
  return protocols.find((protocol) => protocol.requestPaths.some((base) => {
    const normalized = base.replace(/\/+$/, '')
    return paths.some((path) => {
      const candidate = path.split('?')[0].replace(/\/+$/, '')
      return candidate === normalized || candidate.startsWith(`${normalized}/`)
    })
  }))
}

function fileNameToDatasetName(fileName: string): string {
  return fileName.replace(/\.json$/i, '').trim()
}

export function DatasetUploadDialog(props: DatasetUploadDialogProps) {
  const { open, saving, protocols, onOpenChange, onSubmit } = props
  const [parsedFile, setParsedFile] = useState<ParsedDatasetFile | null>(null)
  const [parsing, setParsing] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const form = useForm<DatasetUploadValues>({ defaultValues: BASE_VALUES })

  useEffect(() => {
    if (!open) return
    form.reset({
      ...BASE_VALUES,
      protocol: protocols[0]?.id ?? BASE_VALUES.protocol,
    })
    setParsedFile(null)
    setSubmitError(null)
  }, [form, open, protocols])

  const errors = form.formState.errors
  const replace = form.watch('replace')

  async function selectFile(file: File | undefined) {
    setSubmitError(null)
    form.clearErrors(['name', 'description', 'protocol', 'version'])
    if (file === undefined) {
      setParsedFile(null)
      return
    }

    setParsing(true)
    try {
      const text = await file.text()
      const parsed = parseDatasetFile(JSON.parse(text) as unknown)
      if (parsed.entries.length === 0) throw new Error('数据集至少需要包含 1 条记录')
      if (
        parsed.protocol !== undefined
        && !protocols.some((protocol) => protocol.id === parsed.protocol)
      ) {
        throw new Error(`协议「${parsed.protocol}」未在代码注册表中登记`)
      }
      const next: ParsedDatasetFile = {
        file,
        name: parsed.name ?? fileNameToDatasetName(file.name),
        description: parsed.description,
        protocol: parsed.protocol ?? inferProtocol(parsed.entries, protocols)?.id,
        version: parsed.version ?? BASE_VALUES.version,
        entries: parsed.entries,
      }
      setParsedFile(next)
      if (next.name !== undefined) form.setValue('name', next.name, { shouldDirty: true, shouldValidate: true })
      if (next.description !== undefined) form.setValue('description', next.description, { shouldDirty: true })
      if (next.protocol !== undefined) form.setValue('protocol', next.protocol, { shouldDirty: true, shouldValidate: true })
      if (next.version !== undefined) form.setValue('version', next.version, { shouldDirty: true, shouldValidate: true })
    } catch (cause) {
      setParsedFile(null)
      setSubmitError(`文件解析失败：${errorMessage(cause)}`)
    } finally {
      setParsing(false)
    }
  }

  const handleSubmit = form.handleSubmit(async (values) => {
    setSubmitError(null)
    if (parsedFile === null) {
      setSubmitError('请选择并解析一个数据集 JSON 文件')
      return
    }
    if (values.name.trim() === '') {
      form.setError('name', { message: '数据集名称不能为空' })
      return
    }
    if (!protocols.some((protocol) => protocol.id === values.protocol)) {
      form.setError('protocol', { message: '请选择代码已注册的协议' })
      return
    }

    await onSubmit({
      name: values.name.trim(),
      description: values.description.trim() || undefined,
      protocol: values.protocol.trim(),
      version: values.version.trim(),
      replace: values.replace,
      entries: [...parsedFile.entries],
    })
  })

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onOpenChange(false) }}>
      <DialogContent className="sm:max-w-(--dialog-width-xl)">
        <DialogHeader>
          <DialogTitle>上传测试数据</DialogTitle>
          <DialogDescription>
            导入后即可在测试任务中作为 Cassette 使用；协议必须来自代码注册表，版本与描述会优先从文件内容读取。
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="grid gap-4">
          <Alert variant="muted">
            <FileJsonIcon />
            <AlertDescription>
              支持完整的 <code className="font-mono">{' { entries: [...] } '}</code> cassette 文件，或直接上传 entry 数组。
            </AlertDescription>
          </Alert>

          {submitError === null ? null : (
            <Alert variant="destructive">
              <AlertDescription>{submitError}</AlertDescription>
            </Alert>
          )}

          <Field>
            <Label htmlFor="dataset-file">JSON 文件</Label>
            <Input
              id="dataset-file"
              type="file"
              accept=".json,application/json"
              disabled={parsing || saving}
              onChange={(event) => { void selectFile(event.target.files?.[0]) }}
            />
            {parsedFile === null ? null : (
              <p className="text-ui-2xs text-muted-foreground">
                已解析 {parsedFile.file.name}，共 {parsedFile.entries.length} 条记录
                {parsedFile.protocol === undefined ? '' : `，协议 ${parsedFile.protocol}`}
                {parsedFile.version === undefined ? '' : `，版本 v${parsedFile.version}`}。
              </p>
            )}
          </Field>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field data-invalid={errors.protocol !== undefined}>
              <Label htmlFor="dataset-protocol">协议</Label>
              <NativeSelect
                id="dataset-protocol"
                aria-invalid={errors.protocol !== undefined}
                {...form.register('protocol', {
                  validate: (value) => value.trim() !== '' || '请选择协议',
                })}
              >
                {protocols.length === 0 ? (
                  <NativeSelectOption value="openai-chat">OpenAI Chat Completions</NativeSelectOption>
                ) : null}
                {protocols.map((item) => (
                  <NativeSelectOption key={item.id} value={item.id}>
                    {item.title} · {item.id}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
              <FieldError errors={[errors.protocol]} />
            </Field>

            <Field data-invalid={errors.version !== undefined}>
              <Label htmlFor="dataset-version">版本</Label>
              <Input
                id="dataset-version"
                autoComplete="off"
                placeholder="1.0.0"
                aria-invalid={errors.version !== undefined}
                {...form.register('version', {
                  validate: (value) => SEMVER.test(value.trim()) || '版本号需符合 SemVer，例如 1.0.0',
                })}
              />
              <FieldError errors={[errors.version]} />
            </Field>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field data-invalid={errors.name !== undefined}>
              <Label htmlFor="dataset-name">名称</Label>
              <Input
                id="dataset-name"
                autoComplete="off"
                placeholder="例如：my-openai-samples"
                aria-invalid={errors.name !== undefined}
                {...form.register('name', {
                  validate: (value) => value.trim() !== '' || '数据集名称不能为空',
                })}
              />
              <FieldError errors={[errors.name]} />
            </Field>

            <Field>
              <Label>同名覆盖</Label>
              <div className="flex h-9 items-center gap-3 rounded-(--radius-ui-md) border border-border px-3">
                <Switch
                  checked={replace}
                  onCheckedChange={(checked) => form.setValue('replace', checked, { shouldDirty: true })}
                  aria-label="同名覆盖"
                />
                <span className="min-w-0 truncate text-ui-sm text-muted-foreground">
                  {replace ? '覆盖已有数据集' : '重名时报错'}
                </span>
              </div>
            </Field>
          </div>

          <Field data-invalid={errors.description !== undefined}>
            <Label htmlFor="dataset-description">描述</Label>
            <Textarea
              id="dataset-description"
              rows={3}
              className="min-h-20 resize-none"
              placeholder="可选"
              {...form.register('description')}
            />
            <FieldError errors={[errors.description]} />
          </Field>
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>取消</Button>
          <LoadingButton
            as={Button}
            type="button"
            loading={saving || parsing}
            loadingText={parsing ? '正在解析…' : '正在上传…'}
            disabled={parsedFile === null}
            onClick={handleSubmit}
          >
            上传并安装
          </LoadingButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

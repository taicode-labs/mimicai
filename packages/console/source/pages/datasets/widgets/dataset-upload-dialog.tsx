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
  Switch,
  Textarea,
} from '@taicode/common-web/ui'

import type { UploadDatasetInput } from '@root/services/mimicai'

interface DatasetUploadValues {
  readonly name: string
  readonly description: string
  readonly replace: boolean
}

interface ParsedDatasetFile {
  readonly file: File
  readonly name: string | undefined
  readonly description: string | undefined
  readonly entries: readonly unknown[]
}

interface DatasetUploadDialogProps {
  readonly open: boolean
  readonly saving: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly onSubmit: (body: UploadDatasetInput) => Promise<void>
}

const EMPTY_VALUES: DatasetUploadValues = {
  name: '',
  description: '',
  replace: false,
}

function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseDatasetFile(payload: unknown): Pick<ParsedDatasetFile, 'name' | 'description' | 'entries'> {
  if (Array.isArray(payload)) {
    return { name: undefined, description: undefined, entries: payload }
  }
  if (isRecord(payload) && Array.isArray(payload.entries)) {
    return {
      name: typeof payload.name === 'string' && payload.name.trim() !== '' ? payload.name.trim() : undefined,
      description: typeof payload.description === 'string' ? payload.description : undefined,
      entries: payload.entries,
    }
  }
  throw new Error('数据集文件必须是 cassette 对象（含 entries）或 entry 数组')
}

function fileNameToDatasetName(fileName: string): string {
  return fileName.replace(/\.json$/i, '').trim()
}

export function DatasetUploadDialog(props: DatasetUploadDialogProps) {
  const { open, saving, onOpenChange, onSubmit } = props
  const [parsedFile, setParsedFile] = useState<ParsedDatasetFile | null>(null)
  const [parsing, setParsing] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const form = useForm<DatasetUploadValues>({ defaultValues: EMPTY_VALUES })

  useEffect(() => {
    if (!open) return
    form.reset(EMPTY_VALUES)
    setParsedFile(null)
    setSubmitError(null)
  }, [form, open])

  const errors = form.formState.errors
  const replace = form.watch('replace')

  async function selectFile(file: File | undefined) {
    setSubmitError(null)
    form.clearErrors(['name', 'description'])
    if (file === undefined) {
      setParsedFile(null)
      return
    }

    setParsing(true)
    try {
      const text = await file.text()
      const parsed = parseDatasetFile(JSON.parse(text) as unknown)
      if (parsed.entries.length === 0) throw new Error('数据集至少需要包含 1 条记录')
      const next: ParsedDatasetFile = {
        file,
        name: parsed.name ?? fileNameToDatasetName(file.name),
        description: parsed.description,
        entries: parsed.entries,
      }
      setParsedFile(next)
      if (next.name !== undefined) form.setValue('name', next.name, { shouldDirty: true, shouldValidate: true })
      if (next.description !== undefined) form.setValue('description', next.description, { shouldDirty: true })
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

    await onSubmit({
      name: values.name.trim(),
      description: values.description.trim() || undefined,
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
            导入后即可在测试任务中作为 Cassette 使用，名称与描述会从文件内容自动读取。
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
                已解析 {parsedFile.file.name}，共 {parsedFile.entries.length} 条记录。
              </p>
            )}
          </Field>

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

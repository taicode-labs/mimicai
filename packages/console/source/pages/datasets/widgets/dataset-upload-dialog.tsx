import { useEffect, useState } from 'react'
import { useForm } from 'react-hook-form'
import { FileJsonIcon } from 'lucide-react'

import { FormDialog } from '@taicode/common-web/components/form-dialog'
import { getErrorMessage } from '@taicode/common-base/error'
import {
  Alert,
  AlertDescription,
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
import { translate } from '@root/locale'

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
  protocol: '',
  version: '1.0.0',
  replace: false,
}

const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/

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
  throw new Error(translate("数据集文件必须是包含 entries 的对象，或直接提供 entry 数组"))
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
      protocol: protocols[0]?.id ?? '',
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
      if (parsed.entries.length === 0) throw new Error(translate("数据集至少需要包含 1 条记录"))
      if (
        parsed.protocol !== undefined
        && !protocols.some((protocol) => protocol.id === parsed.protocol)
      ) {
        throw new Error(translate("协议「{value0}」未在代码注册表中登记", { value0: (parsed.protocol) }))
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
      setSubmitError(translate("文件解析失败：{value0}", { value0: (getErrorMessage(cause)) }))
    } finally {
      setParsing(false)
    }
  }

  const handleSubmit = form.handleSubmit(async (values) => {
    setSubmitError(null)
    if (parsedFile === null) {
      setSubmitError(translate("请选择并解析一个数据集 JSON 文件"))
      return
    }
    if (values.name.trim() === '') {
      form.setError('name', { message: translate("数据集名称不能为空") })
      return
    }
    if (!protocols.some((protocol) => protocol.id === values.protocol)) {
      form.setError('protocol', { message: translate("请选择代码已注册的协议") })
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
    <FormDialog
      open={open}
      onOpenChange={(next) => { if (!next) onOpenChange(false) }}
      title={translate("上传测试数据")}
      description={translate("导入后会生成不可变数据集版本，可供测试任务引用；协议必须来自代码注册表，版本与描述会优先从文件内容读取。")}
      size="xl"
      bodyClassName="grid gap-4"
      loading={saving || parsing}
      submitDisabled={parsedFile === null}
      submitText={translate("上传并安装")}
      onSubmit={handleSubmit}
    >
      <Alert variant="muted">
        <FileJsonIcon />
        <AlertDescription>
          {' '}{translate("支持完整的")}{' '}<code className="font-mono">{' { entries: [...] } '}</code> {' '}{translate("数据集文件，或直接上传 entry 数组。")}{' '}</AlertDescription>
      </Alert>

      {submitError === null ? null : (
        <Alert variant="destructive">
          <AlertDescription>{submitError}</AlertDescription>
        </Alert>
      )}

      <Field>
        <Label htmlFor="dataset-file">{translate("JSON 文件")}</Label>
        <Input
          id="dataset-file"
          type="file"
          accept=".json,application/json"
          disabled={parsing || saving}
          onChange={(event) => { void selectFile(event.target.files?.[0]) }}
        />
        {parsedFile === null ? null : (
          <p className="text-ui-xs text-muted-foreground">
            {translate("已解析 {value0}，共 {value1} 条记录{value2}{value3}。", {
              value0: parsedFile.file.name,
              value1: parsedFile.entries.length,
              value2: parsedFile.protocol === undefined ? '' : translate("，协议 {value0}", { value0: parsedFile.protocol }),
              value3: parsedFile.version === undefined ? '' : translate("，版本 v{value0}", { value0: parsedFile.version }),
            })}
          </p>
        )}
      </Field>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field data-invalid={errors.protocol !== undefined}>
          <Label htmlFor="dataset-protocol">{translate("协议")}</Label>
          <NativeSelect
            id="dataset-protocol"
            disabled={protocols.length === 0}
            aria-invalid={errors.protocol !== undefined}
            {...form.register('protocol', {
              validate: (value) => value.trim() !== '' || translate("请选择协议"),
            })}
          >
            <NativeSelectOption value="">
              {protocols.length === 0 ? translate("暂无已注册协议") : translate("请选择协议")}
            </NativeSelectOption>
            {protocols.map((item) => (
              <NativeSelectOption key={item.id} value={item.id}>
                {item.title} · {item.id}
              </NativeSelectOption>
            ))}
          </NativeSelect>
          <FieldError errors={[errors.protocol]} />
        </Field>

        <Field data-invalid={errors.version !== undefined}>
          <Label htmlFor="dataset-version">{translate("版本")}</Label>
          <Input
            id="dataset-version"
            autoComplete="off"
            placeholder="1.0.0"
            aria-invalid={errors.version !== undefined}
            {...form.register('version', {
              validate: (value) => SEMVER.test(value.trim()) || translate("版本号需符合 SemVer，例如 1.0.0"),
            })}
          />
          <FieldError errors={[errors.version]} />
        </Field>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field data-invalid={errors.name !== undefined}>
          <Label htmlFor="dataset-name">{translate("名称")}</Label>
          <Input
            id="dataset-name"
            autoComplete="off"
            placeholder={translate("例如：my-openai-samples")}
            aria-invalid={errors.name !== undefined}
            {...form.register('name', {
              validate: (value) => value.trim() !== '' || translate("数据集名称不能为空"),
            })}
          />
          <FieldError errors={[errors.name]} />
        </Field>

        <Field>
          <Label>{translate("同名覆盖")}</Label>
          <div className="flex h-9 items-center gap-3 rounded-(--radius-ui-md) border border-border px-3">
            <Switch
              checked={replace}
              onCheckedChange={(checked) => form.setValue('replace', checked, { shouldDirty: true })}
              aria-label={translate("同名覆盖")}
            />
            <span className="min-w-0 truncate text-ui-sm text-muted-foreground">
              {replace ? translate("覆盖已有数据集") : translate("重名时报错")}
            </span>
          </div>
        </Field>
      </div>

      <Field data-invalid={errors.description !== undefined}>
        <Label htmlFor="dataset-description">{translate("描述")}</Label>
        <Textarea
          id="dataset-description"
          rows={3}
          className="min-h-20 resize-none"
          placeholder={translate("可选")}
          {...form.register('description')}
        />
        <FieldError errors={[errors.description]} />
      </Field>
    </FormDialog>
  )
}

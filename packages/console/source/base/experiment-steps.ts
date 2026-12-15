import { useCallback, useEffect, useState } from 'react'
import type { FieldPath, FieldValues, UseFormReturn } from 'react-hook-form'

export interface ExperimentStep<TValues extends FieldValues> {
  readonly key: string
  readonly label: string
  readonly title: string
  readonly description: string
  readonly fields: readonly FieldPath<TValues>[]
}

export interface ExperimentSteps<TValues extends FieldValues> {
  readonly current: number
  readonly currentStep: ExperimentStep<TValues>
  readonly completed: readonly number[]
  readonly last: number
  readonly reset: () => void
  readonly select: (index: number) => Promise<void>
  readonly next: () => Promise<void>
  readonly previous: () => void
  readonly validateAll: () => Promise<boolean>
}

export const EXPERIMENT_STEP_CLASS_NAME = [
  '[&>ol>li>span]:mx-1 [&>ol>li>span]:min-w-1.5',
  '[&>ol>li>button]:gap-1 [&>ol>li>div]:gap-1',
  'sm:[&>ol>li>span]:mx-3 sm:[&>ol>li>span]:min-w-4',
  'sm:[&>ol>li>button]:gap-2.5 sm:[&>ol>li>div]:gap-2.5',
].join(' ')

export function useExperimentSteps<TValues extends FieldValues>(form: UseFormReturn<TValues>, steps: readonly ExperimentStep<TValues>[]): ExperimentSteps<TValues> {
  const [current, setCurrent] = useState(0)
  const [completed, setCompleted] = useState<readonly number[]>([])
  const last = steps.length - 1

  useEffect(() => {
    const subscription = form.watch((_values, info) => {
      if (info.name === undefined) return
      const changedStep = steps.findIndex((step) => (
        step.fields.includes(info.name as FieldPath<TValues>)
      ))
      if (changedStep < 0) return
      setCompleted((existing) => {
        if (!existing.some((index) => index >= changedStep)) return existing
        return existing.filter((index) => index < changedStep)
      })
    })
    return () => subscription.unsubscribe()
  }, [form, steps])

  const firstInvalidStep = useCallback((from: number, to: number): number => {
    for (let index = from; index <= to; index += 1) {
      const step = steps[index]
      if (step?.fields.some((field) => form.getFieldState(field).invalid) ?? false) {
        return index
      }
    }
    return -1
  }, [form, steps])

  const focusStep = useCallback((index: number) => {
    const fields = steps[index]?.fields
    if (fields === undefined || fields.length === 0) return
    window.setTimeout(() => {
      void form.trigger([...fields], { shouldFocus: true })
    }, 0)
  }, [form, steps])

  const reset = useCallback(() => {
    setCurrent(0)
    setCompleted([])
  }, [])

  const select = useCallback(async (target: number) => {
    if (target < 0 || target > last || target === current) return
    if (target < current) {
      setCurrent(target)
      return
    }

    const fields = steps.slice(0, target).flatMap((step) => [...step.fields])
    const valid = await form.trigger(fields)
    if (!valid) {
      const invalidStep = firstInvalidStep(0, target - 1)
      if (invalidStep >= 0) {
        setCurrent(invalidStep)
        focusStep(invalidStep)
      }
      return
    }

    setCompleted((existing) => {
      const next = new Set(existing)
      for (let index = 0; index < target; index += 1) next.add(index)
      return [...next].sort((left, right) => left - right)
    })
    setCurrent(target)
  }, [current, firstInvalidStep, focusStep, form, last, steps])

  const next = useCallback(async () => {
    if (current >= last) return
    await select(current + 1)
  }, [current, last, select])

  const previous = useCallback(() => {
    if (current === 0) return
    setCurrent(current - 1)
  }, [current])

  const validateAll = useCallback(async () => {
    const valid = await form.trigger()
    if (valid) return true
    const invalidStep = firstInvalidStep(0, last)
    if (invalidStep >= 0) {
      setCurrent(invalidStep)
      focusStep(invalidStep)
    }
    return false
  }, [firstInvalidStep, focusStep, form, last])

  return {
    current,
    currentStep: steps[current] ?? steps[0]!,
    completed,
    last,
    reset,
    select,
    next,
    previous,
    validateAll,
  }
}

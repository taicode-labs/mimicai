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
    setCurrent(target)
  }, [current, last])

  const next = useCallback(async () => {
    if (current >= last) return
    const fields = steps[current]?.fields ?? []
    const valid = fields.length === 0 || await form.trigger([...fields])
    if (!valid) {
      focusStep(current)
      return
    }

    setCompleted((existing) => (
      existing.includes(current)
        ? existing
        : [...existing, current].sort((left, right) => left - right)
    ))
    setCurrent(current + 1)
  }, [current, focusStep, form, last, steps])

  const previous = useCallback(() => {
    if (current === 0) return
    setCurrent(current - 1)
  }, [current])

  const validateAll = useCallback(async () => {
    const valid = await form.trigger()
    if (valid) {
      setCompleted(steps.map((_step, index) => index))
      return true
    }
    const invalidStep = steps.findIndex((step) => (
      step.fields.some((field) => form.getFieldState(field).invalid)
    ))
    if (invalidStep >= 0) {
      setCurrent(invalidStep)
      focusStep(invalidStep)
    }
    return false
  }, [focusStep, form, steps])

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

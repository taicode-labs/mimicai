import {
  defineSearch,
  searchField,
  type SearchOf,
} from '@taicode/common-web/core'

export const gatewaysListSearch = defineSearch({
  keyword: searchField.string({ default: '', trim: true }),
})

export type GatewaysListSearch = SearchOf<typeof gatewaysListSearch>

export const tasksListSearch = defineSearch({
  mode: searchField.enum(['manual', 'once', 'cron'] as const, { optional: true }),
  keyword: searchField.string({ default: '', trim: true }),
})

export type TasksListSearch = SearchOf<typeof tasksListSearch>

export const reportsListSearch = defineSearch({
  gateway: searchField.string({ optional: true, trim: true }),
  status: searchField.enum(
    ['Pending', 'Running', 'Success', 'Failed', 'Cancelled'] as const,
    { optional: true },
  ),
  keyword: searchField.string({ default: '', trim: true }),
})

export type ReportsListSearch = SearchOf<typeof reportsListSearch>

export const monitorsListSearch = defineSearch({
  gateway: searchField.string({ optional: true, trim: true }),
  status: searchField.enum(['enabled', 'disabled'] as const, { optional: true }),
  keyword: searchField.string({ default: '', trim: true }),
})

export type MonitorsListSearch = SearchOf<typeof monitorsListSearch>

export const datasetsListSearch = defineSearch({
  source: searchField.enum(
    ['builtin', 'official', 'upload'] as const,
    { optional: true },
  ),
  protocol: searchField.string({ optional: true, trim: true }),
  keyword: searchField.string({ default: '', trim: true }),
  installed: searchField.boolean({ default: false }),
})

export type DatasetsListSearch = SearchOf<typeof datasetsListSearch>

export const timingPresetsListSearch = defineSearch({
  keyword: searchField.string({ default: '', trim: true }),
})

export type TimingPresetsListSearch = SearchOf<typeof timingPresetsListSearch>

export const monitorDetailSearch = defineSearch({
  days: searchField.number({
    optional: true,
    integer: true,
    min: 1,
    max: 90,
  }),
})

export type MonitorDetailSearch = SearchOf<typeof monitorDetailSearch>

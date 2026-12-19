import { lazy } from 'react'

export const OverviewPage = lazy(() => import('@root/pages/overview').then((module) => ({ default: module.OverviewPage })))
export const GatewaysPage = lazy(() => import('@root/pages/gateways').then((module) => ({ default: module.GatewaysPage })))
export const TasksPage = lazy(() => import('@root/pages/tasks').then((module) => ({ default: module.TasksPage })))
export const MonitorsPage = lazy(() => import('@root/pages/monitors').then((module) => ({ default: module.MonitorsPage })))
export const MonitorDetailPage = lazy(() => import('@root/pages/monitors/detail').then((module) => ({ default: module.MonitorDetailPage })))
export const ReportsPage = lazy(() => import('@root/pages/reports').then((module) => ({ default: module.ReportsPage })))
export const ReportDetailPage = lazy(() => import('@root/pages/reports/detail').then((module) => ({ default: module.ReportDetailPage })))
export const DatasetsPage = lazy(() => import('@root/pages/datasets').then((module) => ({ default: module.DatasetsPage })))
export const TimingPresetsPage = lazy(() => import('@root/pages/timing-presets').then((module) => ({ default: module.TimingPresetsPage })))
export const AvailabilityColorsPage = lazy(() => import('@root/pages/design/availability-colors').then((module) => ({ default: module.AvailabilityColorsPage })))
export const MonitorStatControlsPage = lazy(() => import('@root/pages/design/monitor-stat-controls').then((module) => ({ default: module.MonitorStatControlsPage })))
export const MonitorOverviewCardsPage = lazy(() => import('@root/pages/design/monitor-overview-cards').then((module) => ({ default: module.MonitorOverviewCardsPage })))

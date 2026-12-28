import { defineService, StatefulService } from '@taicode/common-web/core'

import {
  cancelTestExecution,
  createGateway,
  createMonitor,
  createTestTask,
  deleteGateway,
  deleteDataset,
  deleteMonitor,
  deleteTestTask,
  deleteTimingPreset,
  exportMonitor,
  getConfig,
  getDatasetSource,
  getMonitor,
  getMonitorSample,
  getTestExecution,
  getTestExecutionRequest,
  installDataset,
  listDataset,
  listDatasetResponseSample,
  listDatasetRevision,
  listGateway,
  listMonitorAnalysis,
  listMonitorOverview,
  listProtocol,
  listTestTask,
  listTimingPreset,
  queryMonitorSample,
  queryTestExecution,
  queryTestExecutionRequest,
  refreshDataset,
  executeTestTask,
  sampleMonitor,
  testGateway,
  testMimicaiGateway,
  exportTestExecution,
  uploadDataset,
  updateGateway,
  updateMonitor,
  updateTestTask,
  upsertTimingPreset,
} from '@root/clients/generated'

import { mimicaiClient } from '@root/clients'

import type { MimicaiClient } from '@root/clients'
import type {
  CreateGatewayData,
  CreateMonitorData,
  CreateTestTaskData,
  DeleteGatewayData,
  ExportMonitorData,
  ExportMonitorResponse,
  ExportTestExecutionResponse,
  GetConfigResponse,
  GetDatasetSourceResponse,
  GetMonitorResponse,
  GetMonitorSampleResponse,
  GetTestExecutionResponse,
  GetTestExecutionRequestResponse,
  ListDatasetResponse,
  ListDatasetResponseSampleResponse,
  ListDatasetRevisionResponse,
  ListGatewayResponse,
  ListMonitorAnalysisResponse,
  ListProtocolResponse,
  ListTestTaskResponse,
  ListTimingPresetResponse,
  QueryMonitorSampleData,
  QueryMonitorSampleResponse,
  QueryTestExecutionData,
  QueryTestExecutionResponse,
  QueryTestExecutionRequestData,
  QueryTestExecutionRequestResponse,
  RefreshDatasetResponse,
  UploadDatasetData,
  UpdateTestTaskData,
  UpdateGatewayData,
  UpdateMonitorData,
  TestGatewayData,
  TestGatewayResponse,
  TestMimicaiGatewayData,
  TestMimicaiGatewayResponse,
  UpsertTimingPresetData,
} from '@root/clients/generated'
import type { ConsoleEnv } from '@root/env'

type ApiData<T> = T extends { data: infer Data } ? Data : never

export type DatasetProtocol = ApiData<ListProtocolResponse>['list'][number]
export type DatasetRevisionSummary = ApiData<ListDatasetRevisionResponse>['list'][number]
export type ResponseSampleSummary = ApiData<ListDatasetResponseSampleResponse>['list'][number]
export type DatasetView = ApiData<ListDatasetResponse>['list'][number]
export type OfficialDatasetSource = ApiData<GetDatasetSourceResponse>
export interface DatasetsView {
  readonly list: readonly DatasetView[]
  readonly protocols: readonly DatasetProtocol[]
  readonly officialConfigured: boolean
  readonly officialUrl: string | null
  readonly remoteError: string | null
  readonly remoteFetchedTime: string | null
}
export type GatewayView = ApiData<ListGatewayResponse>['list'][number]
export type MonitorDetail = ApiData<GetMonitorResponse>
export type MonitorList = ApiData<ListMonitorAnalysisResponse>
export type MonitorSampleSummary = ApiData<QueryMonitorSampleResponse>['list'][number]
export type MonitorSample = ApiData<GetMonitorSampleResponse>
export type MonitorView = MonitorList['list'][number]
export type ExecutionRequestSample = TestExecutionDetail['requests'][number]
export type ExecutionRequestDetail = ApiData<GetTestExecutionRequestResponse>
export type ExecutionRequestSummary = ApiData<QueryTestExecutionRequestResponse>['list'][number]
export type TestExecutionSummary = TestExecutionDetail['summary']
export type TestExecutionDetail = ApiData<GetTestExecutionResponse>
export type TestExecutionView = ApiData<QueryTestExecutionResponse>['list'][number]
export type TestTaskView = ApiData<ListTestTaskResponse>['list'][number]
export type TimingPreset = ApiData<ListTimingPresetResponse>['list'][number]
export type PublicConfigResult = ApiData<GetConfigResponse>

export type CreateTestTaskInput = CreateTestTaskData['body']
export type UpdateTestTaskInput = Omit<UpdateTestTaskData['body'], 'taskId'>
export type CreateGatewayInput = CreateGatewayData['body']
export type UpdateGatewayInput = Omit<UpdateGatewayData['body'], 'gatewayId'>
export type DeleteGatewayInput = DeleteGatewayData['body']
export type GatewayConnectionTestInput = TestGatewayData['body']
export type GatewayConnectionTestResult = ApiData<TestGatewayResponse>
export type GatewayMimicaiTestInput = TestMimicaiGatewayData['body']
export type GatewayMimicaiTestResult = ApiData<TestMimicaiGatewayResponse>
export type CreateMonitorInput = CreateMonitorData['body']
export type UpdateMonitorInput = Omit<UpdateMonitorData['body'], 'monitorId'>
export type UploadDatasetInput = UploadDatasetData['body']
export type UpsertTimingPresetInput = UpsertTimingPresetData['body'] & { name: string }
export type DatasetRefreshResult = ApiData<RefreshDatasetResponse>
export type ExecutionExportResult = ApiData<ExportTestExecutionResponse>
export type MonitorExportResult = ApiData<ExportMonitorResponse>
export type ExportMonitorInput = ExportMonitorData['body']
export type QueryMonitorSamplesInput = QueryMonitorSampleData['body']
export type QueryReportsInput = QueryTestExecutionData['body']
export type QueryExecutionRequestsInput = QueryTestExecutionRequestData['body']

export interface MonitorsState {
  readonly monitors: readonly MonitorView[]
  readonly loading: boolean
  readonly loaded: boolean
  readonly error: unknown
}

export interface TasksState {
  readonly tasks: readonly TestTaskView[]
  readonly datasetRevisions: readonly DatasetRevisionSummary[]
  readonly responseSamples: readonly ResponseSampleSummary[]
  readonly timingPresets: readonly TimingPreset[]
  readonly protocols: readonly DatasetProtocol[]
  readonly loading: boolean
  readonly loaded: boolean
  readonly error: unknown
}

export interface ReportsState {
  readonly executions: readonly TestExecutionView[]
  readonly loading: boolean
  readonly loaded: boolean
  readonly error: unknown
}

export interface GatewaysState {
  readonly gateways: readonly GatewayView[]
  readonly protocols: readonly DatasetProtocol[]
  readonly defaultMimicaiBaseUrl: string | null
  readonly loading: boolean
  readonly loaded: boolean
  readonly error: unknown
}

export interface DatasetsState {
  readonly data: DatasetsView | null
  readonly loading: boolean
  readonly loaded: boolean
  readonly error: unknown
}

export interface TimingPresetsState {
  readonly timingPresets: readonly TimingPreset[]
  readonly loading: boolean
  readonly loaded: boolean
  readonly error: unknown
}

export interface MimicaiState {
  readonly monitors: MonitorsState
  readonly gateways: GatewaysState
  readonly tasks: TasksState
  readonly reports: ReportsState
  readonly datasets: DatasetsState
  readonly timingPresets: TimingPresetsState
}

export interface LoadOptions {
  /** 后台轮询时保持已有内容，不切换为加载态。 */
  readonly silent?: boolean
}

const INITIAL_STATE: MimicaiState = {
  monitors: {
    monitors: [],
    loading: false,
    loaded: false,
    error: null,
  },
  gateways: {
    gateways: [],
    protocols: [],
    defaultMimicaiBaseUrl: null,
    loading: false,
    loaded: false,
    error: null,
  },
  tasks: {
    tasks: [],
    datasetRevisions: [],
    responseSamples: [],
    timingPresets: [],
    protocols: [],
    loading: false,
    loaded: false,
    error: null,
  },
  reports: {
    executions: [],
    loading: false,
    loaded: false,
    error: null,
  },
  datasets: {
    data: null,
    loading: false,
    loaded: false,
    error: null,
  },
  timingPresets: {
    timingPresets: [],
    loading: false,
    loaded: false,
    error: null,
  },
}

export class MimicaiService extends StatefulService<MimicaiState> {
  private state: MimicaiState = INITIAL_STATE
  private monitorsRequest = 0
  private gatewaysRequest = 0
  private tasksRequest = 0
  private reportsRequest = 0
  private datasetsRequest = 0
  private timingPresetsRequest = 0

  constructor(private readonly mimicai: MimicaiClient) {
    super()
  }

  protected build(): MimicaiState {
    return this.state
  }

  private updateMonitors(patch: Partial<MonitorsState>): void {
    this.state = {
      ...this.state,
      monitors: { ...this.state.monitors, ...patch },
    }
    this.emit()
  }

  private updateTasks(patch: Partial<TasksState>): void {
    this.state = {
      ...this.state,
      tasks: { ...this.state.tasks, ...patch },
    }
    this.emit()
  }

  private updateGateways(patch: Partial<GatewaysState>): void {
    this.state = {
      ...this.state,
      gateways: { ...this.state.gateways, ...patch },
    }
    this.emit()
  }

  private updateReports(patch: Partial<ReportsState>): void {
    this.state = {
      ...this.state,
      reports: { ...this.state.reports, ...patch },
    }
    this.emit()
  }

  private updateDatasets(patch: Partial<DatasetsState>): void {
    this.state = {
      ...this.state,
      datasets: { ...this.state.datasets, ...patch },
    }
    this.emit()
  }

  private updateTimingPresets(patch: Partial<TimingPresetsState>): void {
    this.state = {
      ...this.state,
      timingPresets: { ...this.state.timingPresets, ...patch },
    }
    this.emit()
  }

  async loadMonitors(options: LoadOptions = {}): Promise<void> {
    const request = ++this.monitorsRequest
    if (options.silent !== true) {
      this.updateMonitors({ loading: true, error: null })
    }

    try {
      const response = await listMonitorAnalysis({
        client: this.mimicai,
        throwOnError: true,
      })
      if (request !== this.monitorsRequest) return
      this.updateMonitors({
        monitors: response.data.data.list,
        loading: false,
        loaded: true,
        error: null,
      })
    } catch (cause) {
      if (request === this.monitorsRequest) {
        this.updateMonitors({ loading: false, error: cause })
      }
      throw cause
    }
  }

  async loadMonitorOverview(options: LoadOptions = {}): Promise<void> {
    const request = ++this.monitorsRequest
    if (options.silent !== true) {
      this.updateMonitors({ loading: true, error: null })
    }

    try {
      const response = await listMonitorOverview({
        client: this.mimicai,
        throwOnError: true,
      })
      if (request !== this.monitorsRequest) return
      this.updateMonitors({
        monitors: response.data.data.list,
        loading: false,
        loaded: true,
        error: null,
      })
    } catch (cause) {
      if (request === this.monitorsRequest) {
        this.updateMonitors({ loading: false, error: cause })
      }
      throw cause
    }
  }

  async getMonitor(monitorId: string, windowDays?: number): Promise<MonitorDetail> {
    const response = await getMonitor({
      client: this.mimicai,
      path: { monitorId },
      ...(windowDays === undefined ? {} : { query: { windowDays } }),
      throwOnError: true,
    })
    return response.data.data
  }

  async createMonitor(body: CreateMonitorInput): Promise<void> {
    await createMonitor({
      client: this.mimicai,
      body,
      throwOnError: true,
    })
    await this.loadMonitors()
  }

  async updateMonitor(monitorId: string, body: UpdateMonitorInput): Promise<void> {
    await updateMonitor({
      client: this.mimicai,
      path: { monitorId },
      body,
      throwOnError: true,
    })
    await this.loadMonitors()
  }

  async deleteMonitor(monitorId: string): Promise<void> {
    await deleteMonitor({
      client: this.mimicai,
      path: { monitorId },
      throwOnError: true,
    })
    await this.loadMonitors()
  }

  async sampleMonitor(monitorId: string): Promise<boolean> {
    const response = await sampleMonitor({
      client: this.mimicai,
      path: { monitorId },
      throwOnError: true,
    })
    return response.data.data.started
  }

  async loadTasks(options: LoadOptions = {}): Promise<void> {
    const request = ++this.tasksRequest
    if (options.silent !== true) {
      this.updateTasks({ loading: true, error: null })
    }

    const [
      taskResult,
      datasetRevisionResult,
      responseSampleResult,
      timingPresetResult,
      protocolResult,
    ] = await Promise.allSettled([
      listTestTask({ client: this.mimicai, throwOnError: true }),
      listDatasetRevision({ client: this.mimicai, throwOnError: true }),
      listDatasetResponseSample({ client: this.mimicai, throwOnError: true }),
      listTimingPreset({ client: this.mimicai, throwOnError: true }),
      listProtocol({ client: this.mimicai, throwOnError: true }),
    ])
    if (request !== this.tasksRequest) return

    const tasks = taskResult.status === 'fulfilled'
      ? taskResult.value.data.data.list
      : undefined
    const datasetRevisions = datasetRevisionResult.status === 'fulfilled'
      ? datasetRevisionResult.value.data.data.list
      : undefined
    const responseSamples = responseSampleResult.status === 'fulfilled'
      ? responseSampleResult.value.data.data.list
      : undefined
    const timingPresets = timingPresetResult.status === 'fulfilled'
      ? timingPresetResult.value.data.data.list
      : undefined
    const protocols = protocolResult.status === 'fulfilled'
      ? protocolResult.value.data.data.list
      : undefined
    const failed = [
      taskResult,
      datasetRevisionResult,
      responseSampleResult,
      timingPresetResult,
      protocolResult,
    ]
      .find((result): result is PromiseRejectedResult => result.status === 'rejected')
    const error = failed?.reason ?? null

    this.state = {
      ...this.state,
      tasks: {
        ...this.state.tasks,
        ...(tasks === undefined ? {} : { tasks }),
        ...(datasetRevisions === undefined ? {} : { datasetRevisions }),
        ...(responseSamples === undefined ? {} : { responseSamples }),
        ...(timingPresets === undefined ? {} : { timingPresets }),
        ...(protocols === undefined ? {} : { protocols }),
        loading: false,
        loaded: tasks === undefined ? this.state.tasks.loaded : true,
        error,
      },
      timingPresets: timingPresets === undefined
        ? this.state.timingPresets
        : {
            ...this.state.timingPresets,
            timingPresets,
            loading: false,
            loaded: true,
            error: null,
          },
    }
    this.emit()
  }

  async loadGateways(options: LoadOptions = {}): Promise<void> {
    const request = ++this.gatewaysRequest
    if (options.silent !== true) {
      this.updateGateways({ loading: true, error: null })
    }

    const [gatewayResult, protocolResult, configResult] = await Promise.allSettled([
      listGateway({ client: this.mimicai, throwOnError: true }),
      listProtocol({ client: this.mimicai, throwOnError: true }),
      getConfig({ client: this.mimicai, throwOnError: true }),
    ])
    if (request !== this.gatewaysRequest) return

    const gateways = gatewayResult.status === 'fulfilled'
      ? gatewayResult.value.data.data.list
      : undefined
    const protocols = protocolResult.status === 'fulfilled'
      ? protocolResult.value.data.data.list
      : undefined
    const defaultMimicaiBaseUrl = configResult.status === 'fulfilled'
      ? configResult.value.data.data.mimicaiBaseUrl
      : undefined
    const failed = [gatewayResult, protocolResult]
      .find((result): result is PromiseRejectedResult => result.status === 'rejected')

    this.updateGateways({
      ...(gateways === undefined ? {} : { gateways }),
      ...(protocols === undefined ? {} : { protocols }),
      ...(defaultMimicaiBaseUrl === undefined ? {} : { defaultMimicaiBaseUrl }),
      loading: false,
      loaded: gateways === undefined ? this.state.gateways.loaded : true,
      error: failed?.reason ?? null,
    })
  }

  async createGateway(body: CreateGatewayInput): Promise<void> {
    await createGateway({
      client: this.mimicai,
      body,
      throwOnError: true,
    })
    await this.loadGateways()
  }

  async updateGateway(gatewayId: string, body: UpdateGatewayInput): Promise<void> {
    await updateGateway({
      client: this.mimicai,
      path: { gatewayId },
      body,
      throwOnError: true,
    })
    await this.loadGateways()
  }

  async deleteGateway(gatewayId: string): Promise<void> {
    await deleteGateway({
      client: this.mimicai,
      path: { gatewayId },
      throwOnError: true,
    })
    await this.loadGateways()
  }

  async testGatewayConnection(body: GatewayConnectionTestInput): Promise<GatewayConnectionTestResult> {
    const response = await testGateway({
      client: this.mimicai,
      body,
      throwOnError: true,
    })
    return response.data.data
  }

  async testGatewayMimicai(body: GatewayMimicaiTestInput): Promise<GatewayMimicaiTestResult> {
    const response = await testMimicaiGateway({
      client: this.mimicai,
      body,
      throwOnError: true,
    })
    return response.data.data
  }

  async createTask(body: CreateTestTaskInput): Promise<void> {
    await createTestTask({
      client: this.mimicai,
      body,
      throwOnError: true,
    })
    await this.loadTasks()
  }

  async updateTask(taskId: string, body: UpdateTestTaskInput): Promise<void> {
    await updateTestTask({
      client: this.mimicai,
      path: { taskId },
      body,
      throwOnError: true,
    })
    await this.loadTasks()
  }

  async deleteTask(taskId: string): Promise<void> {
    await deleteTestTask({
      client: this.mimicai,
      path: { taskId },
      throwOnError: true,
    })
    await this.loadTasks()
  }

  async executeTask(taskId: string): Promise<{ readonly executionId: string; readonly status: string }> {
    const response = await executeTestTask({
      client: this.mimicai,
      path: { taskId },
      throwOnError: true,
    })
    try {
      await this.loadTasks()
    } catch {
      // 运行请求已受理；列表刷新失败由 tasks.error 呈现。
    }
    return response.data.data
  }

  async loadReports(options: LoadOptions = {}): Promise<void> {
    const request = ++this.reportsRequest
    if (options.silent !== true) {
      this.updateReports({ loading: true, error: null })
    }

    try {
      const response = await queryTestExecution({
        client: this.mimicai,
        body: {
          filter: {},
          paging: { index: 1, size: 1 },
          sort: [{ key: 'createdTime', order: 'DESC' }],
        },
        throwOnError: true,
      })
      if (request !== this.reportsRequest) return
      this.updateReports({
        executions: response.data.data.list,
        loading: false,
        loaded: true,
        error: null,
      })
    } catch (cause) {
      if (request === this.reportsRequest) {
        this.updateReports({ loading: false, error: cause })
      }
      throw cause
    }
  }

  async queryReports(body: QueryReportsInput): Promise<ApiData<QueryTestExecutionResponse>> {
    const response = await queryTestExecution({
      client: this.mimicai,
      body,
      throwOnError: true,
    })
    return response.data.data
  }

  async getExecution(executionId: string): Promise<TestExecutionDetail> {
    const response = await getTestExecution({
      client: this.mimicai,
      path: { executionId },
      throwOnError: true,
    })
    return response.data.data
  }

  async queryExecutionRequests(executionId: string, body: QueryExecutionRequestsInput): Promise<ApiData<QueryTestExecutionRequestResponse>> {
    const response = await queryTestExecutionRequest({
      client: this.mimicai,
      path: { executionId },
      body,
      throwOnError: true,
    })
    return response.data.data
  }

  async queryMonitorSamples(monitorId: string, windowDays: number | undefined, body: QueryMonitorSamplesInput): Promise<ApiData<QueryMonitorSampleResponse>> {
    const response = await queryMonitorSample({
      client: this.mimicai,
      path: { monitorId },
      ...(windowDays === undefined ? {} : { query: { windowDays } }),
      body,
      throwOnError: true,
    })
    return response.data.data
  }

  async getMonitorSample(observationId: string): Promise<MonitorSample> {
    const response = await getMonitorSample({
      client: this.mimicai,
      path: { observationId },
      throwOnError: true,
    })
    return response.data.data
  }

  async getExecutionRequest(observationId: string): Promise<ExecutionRequestDetail> {
    const response = await getTestExecutionRequest({
      client: this.mimicai,
      path: { observationId },
      throwOnError: true,
    })
    return response.data.data
  }

  async cancelExecution(executionId: string): Promise<boolean> {
    const response = await cancelTestExecution({
      client: this.mimicai,
      path: { executionId },
      throwOnError: true,
    })
    try {
      await this.loadReports()
    } catch {
      // 取消请求已受理；列表刷新失败由 reports.error 呈现。
    }
    return response.data.data
  }

  async exportExecution(executionId: string, format: 'markdown' | 'csv'): Promise<ExecutionExportResult> {
    const response = await exportTestExecution({
      client: this.mimicai,
      path: { executionId },
      body: { format },
      throwOnError: true,
    })
    return response.data.data
  }

  async exportMonitor(monitorId: string, windowDays: number | undefined, format: ExportMonitorInput['format']): Promise<MonitorExportResult> {
    const response = await exportMonitor({
      client: this.mimicai,
      path: { monitorId },
      ...(windowDays === undefined ? {} : { query: { windowDays } }),
      body: { format },
      throwOnError: true,
    })
    return response.data.data
  }

  async loadDatasets(options: LoadOptions = {}): Promise<void> {
    const request = ++this.datasetsRequest
    if (options.silent !== true) {
      this.updateDatasets({ loading: true, error: null })
    }

    try {
      const [datasetResponse, protocolResponse, sourceResponse] = await Promise.all([
        listDataset({ client: this.mimicai, throwOnError: true }),
        listProtocol({ client: this.mimicai, throwOnError: true }),
        getDatasetSource({ client: this.mimicai, throwOnError: true }),
      ])
      if (request !== this.datasetsRequest) return
      const officialSource = sourceResponse.data.data
      this.updateDatasets({
        data: {
          list: datasetResponse.data.data.list,
          protocols: protocolResponse.data.data.list,
          officialConfigured: officialSource.officialConfigured,
          officialUrl: officialSource.officialUrl,
          remoteError: officialSource.remoteError,
          remoteFetchedTime: officialSource.remoteFetchedTime,
        },
        loading: false,
        loaded: true,
        error: null,
      })
    } catch (cause) {
      if (request === this.datasetsRequest) {
        this.updateDatasets({ loading: false, error: cause })
      }
      throw cause
    }
  }

  async refreshOfficialDatasets(): Promise<DatasetRefreshResult> {
    const response = await refreshDataset({
      client: this.mimicai,
      throwOnError: true,
    })
    await this.loadDatasets()
    return response.data.data
  }

  async installDataset(id: string, replace: boolean): Promise<void> {
    await installDataset({
      client: this.mimicai,
      path: { datasetId: id },
      body: { replace },
      throwOnError: true,
    })
    await this.loadDatasets()
  }

  async uploadDataset(body: UploadDatasetInput): Promise<void> {
    await uploadDataset({
      client: this.mimicai,
      body,
      throwOnError: true,
    })
    await this.loadDatasets()
  }

  async deleteInstalledDataset(name: string): Promise<void> {
    await deleteDataset({
      client: this.mimicai,
      path: { datasetName: name },
      throwOnError: true,
    })
    await this.loadDatasets()
  }

  async loadTimingPresets(options: LoadOptions = {}): Promise<void> {
    const request = ++this.timingPresetsRequest
    if (options.silent !== true) {
      this.updateTimingPresets({ loading: true, error: null })
    }

    try {
      const response = await listTimingPreset({
        client: this.mimicai,
        throwOnError: true,
      })
      if (request !== this.timingPresetsRequest) return
      this.updateTimingPresets({
        timingPresets: response.data.data.list,
        loading: false,
        loaded: true,
        error: null,
      })
    } catch (cause) {
      if (request === this.timingPresetsRequest) {
        this.updateTimingPresets({ loading: false, error: cause })
      }
      throw cause
    }
  }

  async saveTimingPreset(body: UpsertTimingPresetInput): Promise<void> {
    const { name, ...payload } = body
    await upsertTimingPreset({
      client: this.mimicai,
      path: { timingPresetName: name },
      body: payload,
      throwOnError: true,
    })
    await this.loadTimingPresets()
  }

  async removeTimingPreset(name: string): Promise<void> {
    await deleteTimingPreset({
      client: this.mimicai,
      path: { timingPresetName: name },
      throwOnError: true,
    })
    await this.loadTimingPresets()
  }
}

export const mimicai = defineService<'mimicai', MimicaiService, [typeof mimicaiClient], ConsoleEnv>({
  name: 'mimicai',
  uses: [mimicaiClient],
  create: ({ clients }) => new MimicaiService(clients.mimicai),
})

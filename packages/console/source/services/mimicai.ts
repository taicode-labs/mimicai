import { defineService, StatefulService } from '@taicode/common-web/core'

import {
  cancelTestRun,
  clearReplayRequests,
  createGateway,
  createTestTask,
  deleteGateway,
  deleteDataset,
  deleteTestTask,
  deleteTimingProfile,
  exportTestRun,
  getReplaySummary,
  getTestRun,
  installDataset,
  listCassette,
  listDataset,
  listGateway,
  listReplayRequest,
  listTestRun,
  listTestTask,
  listTimingProfile,
  refreshDataset,
  runTestTask,
  updateGateway,
  updateTestTask,
  uploadDataset,
  upsertTimingProfile,
} from '@root/clients/generated'

import { mimicaiClient } from '@root/clients'

import type { MimicaiClient } from '@root/clients'
import type {
  CreateGatewayData,
  CreateTestTaskData,
  DeleteGatewayData,
  ExportTestRunResponse,
  GetReplaySummaryResponse,
  GetTestRunResponse,
  ListCassetteResponse,
  ListDatasetResponse,
  ListGatewayResponse,
  ListReplayRequestResponse,
  ListTestRunResponse,
  ListTestTaskResponse,
  ListTimingProfileResponse,
  RefreshDatasetResponse,
  UpdateTestTaskData,
  UpdateGatewayData,
  UploadDatasetData,
  UpsertTimingProfileData,
} from '@root/clients/generated'
import type { ConsoleEnv } from '@root/env'

type ApiData<T> = T extends { data: infer Data } ? Data : never

export type CassetteSummary = ApiData<ListCassetteResponse>['list'][number]
export type DatasetList = ApiData<ListDatasetResponse>
export type DatasetProtocol = DatasetList['protocols'][number]
export type DatasetView = DatasetList['list'][number]
export type GatewayView = ApiData<ListGatewayResponse>['list'][number]
export type ReplayRequestRow = ApiData<ListReplayRequestResponse>['list'][number]
export type ReplaySummary = ApiData<GetReplaySummaryResponse>
export type RunSample = TestRunDetail['requests'][number]
export type RunSummary = TestRunView['summary']
export type TestRunDetail = ApiData<GetTestRunResponse>
export type TestRunView = ApiData<ListTestRunResponse>['list'][number]
export type TestTaskView = ApiData<ListTestTaskResponse>['list'][number]
export type TimingProfile = ApiData<ListTimingProfileResponse>['list'][number]

export type CreateTestTaskInput = CreateTestTaskData['body']
export type UpdateTestTaskInput = Omit<UpdateTestTaskData['body'], 'taskId'>
export type CreateGatewayInput = CreateGatewayData['body']
export type UpdateGatewayInput = Omit<UpdateGatewayData['body'], 'gatewayId'>
export type DeleteGatewayInput = DeleteGatewayData['body']
export type UploadDatasetInput = UploadDatasetData['body']
export type UpsertTimingProfileInput = UpsertTimingProfileData['body']
export type DatasetRefreshResult = ApiData<RefreshDatasetResponse>
export type RunExportResult = ApiData<ExportTestRunResponse>

export interface ObservationsState {
  readonly hours: number
  readonly summary: ReplaySummary | null
  readonly rows: readonly ReplayRequestRow[]
  readonly loading: boolean
  readonly loaded: boolean
  readonly error: unknown
}

export interface TasksState {
  readonly tasks: readonly TestTaskView[]
  readonly cassettes: readonly CassetteSummary[]
  readonly profiles: readonly TimingProfile[]
  readonly protocols: readonly DatasetProtocol[]
  readonly loading: boolean
  readonly loaded: boolean
  readonly error: unknown
}

export interface ReportsState {
  readonly runs: readonly TestRunView[]
  readonly loading: boolean
  readonly loaded: boolean
  readonly error: unknown
}

export interface GatewaysState {
  readonly gateways: readonly GatewayView[]
  readonly protocols: readonly DatasetProtocol[]
  readonly loading: boolean
  readonly loaded: boolean
  readonly error: unknown
}

export interface DatasetsState {
  readonly data: DatasetList | null
  readonly loading: boolean
  readonly loaded: boolean
  readonly error: unknown
}

export interface ProfilesState {
  readonly profiles: readonly TimingProfile[]
  readonly loading: boolean
  readonly loaded: boolean
  readonly error: unknown
}

export interface MimicaiState {
  readonly observations: ObservationsState
  readonly gateways: GatewaysState
  readonly tasks: TasksState
  readonly reports: ReportsState
  readonly datasets: DatasetsState
  readonly profiles: ProfilesState
}

export interface LoadOptions {
  /** 后台轮询时保持已有内容，不切换为加载态。 */
  readonly silent?: boolean
}

const INITIAL_STATE: MimicaiState = {
  observations: {
    hours: 24,
    summary: null,
    rows: [],
    loading: false,
    loaded: false,
    error: null,
  },
  gateways: {
    gateways: [],
    protocols: [],
    loading: false,
    loaded: false,
    error: null,
  },
  tasks: {
    tasks: [],
    cassettes: [],
    profiles: [],
    protocols: [],
    loading: false,
    loaded: false,
    error: null,
  },
  reports: {
    runs: [],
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
  profiles: {
    profiles: [],
    loading: false,
    loaded: false,
    error: null,
  },
}

export class MimicaiService extends StatefulService<MimicaiState> {
  private state: MimicaiState = INITIAL_STATE
  private observationsRequest = 0
  private gatewaysRequest = 0
  private tasksRequest = 0
  private reportsRequest = 0
  private datasetsRequest = 0
  private profilesRequest = 0

  constructor(private readonly mimicai: MimicaiClient) {
    super()
  }

  protected build(): MimicaiState {
    return this.state
  }

  private updateObservations(patch: Partial<ObservationsState>): void {
    this.state = {
      ...this.state,
      observations: { ...this.state.observations, ...patch },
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

  private updateProfiles(patch: Partial<ProfilesState>): void {
    this.state = {
      ...this.state,
      profiles: { ...this.state.profiles, ...patch },
    }
    this.emit()
  }

  async loadObservations(
    hours: number = this.state.observations.hours,
    options: LoadOptions = {},
  ): Promise<void> {
    const request = ++this.observationsRequest
    if (options.silent === true) {
      this.updateObservations({ hours })
    } else {
      this.updateObservations({ hours, loading: true, error: null })
    }

    try {
      const [summaryResponse, listResponse] = await Promise.all([
        getReplaySummary({
          client: this.mimicai,
          body: { hours },
          throwOnError: true,
        }),
        listReplayRequest({
          client: this.mimicai,
          body: { limit: 200 },
          throwOnError: true,
        }),
      ])

      if (request !== this.observationsRequest) return
      this.updateObservations({
        summary: summaryResponse.data.data,
        rows: listResponse.data.data.list,
        loading: false,
        loaded: true,
        error: null,
      })
    } catch (cause) {
      if (request === this.observationsRequest) {
        this.updateObservations({ loading: false, error: cause })
      }
      throw cause
    }
  }

  async clearReplayRequests(): Promise<number> {
    const response = await clearReplayRequests({
      client: this.mimicai,
      throwOnError: true,
    })
    const deleted = response.data.data.deleted
    try {
      await this.loadObservations()
    } catch {
      // 清空已经成功；刷新失败由 observations.error 呈现，不覆盖成功结果。
    }
    return deleted
  }

  async loadTasks(options: LoadOptions = {}): Promise<void> {
    const request = ++this.tasksRequest
    if (options.silent !== true) {
      this.updateTasks({ loading: true, error: null })
    }

    try {
      const [taskResponse, cassetteResponse, profileResponse, datasetResponse] = await Promise.all([
        listTestTask({ client: this.mimicai, throwOnError: true }),
        listCassette({ client: this.mimicai, throwOnError: true }),
        listTimingProfile({ client: this.mimicai, throwOnError: true }),
        listDataset({ client: this.mimicai, throwOnError: true }),
      ])

      if (request !== this.tasksRequest) return
      const profiles = profileResponse.data.data.list
      this.state = {
        ...this.state,
        tasks: {
          ...this.state.tasks,
          tasks: taskResponse.data.data.list,
          cassettes: cassetteResponse.data.data.list,
          profiles,
          protocols: datasetResponse.data.data.protocols,
          loading: false,
          loaded: true,
          error: null,
        },
        profiles: {
          ...this.state.profiles,
          profiles,
          loading: false,
          loaded: true,
          error: null,
        },
      }
      this.emit()
    } catch (cause) {
      if (request === this.tasksRequest) {
        this.updateTasks({ loading: false, error: cause })
      }
      throw cause
    }
  }

  async loadGateways(options: LoadOptions = {}): Promise<void> {
    const request = ++this.gatewaysRequest
    if (options.silent !== true) {
      this.updateGateways({ loading: true, error: null })
    }

    try {
      const [gatewayResponse, datasetResponse] = await Promise.all([
        listGateway({ client: this.mimicai, throwOnError: true }),
        listDataset({ client: this.mimicai, throwOnError: true }),
      ])
      if (request !== this.gatewaysRequest) return
      this.updateGateways({
        gateways: gatewayResponse.data.data.list,
        protocols: datasetResponse.data.data.protocols,
        loading: false,
        loaded: true,
        error: null,
      })
    } catch (cause) {
      if (request === this.gatewaysRequest) {
        this.updateGateways({ loading: false, error: cause })
      }
      throw cause
    }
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
      body: { ...body, gatewayId },
      throwOnError: true,
    })
    await this.loadGateways()
  }

  async deleteGateway(gatewayId: string): Promise<void> {
    await deleteGateway({
      client: this.mimicai,
      body: { gatewayId },
      throwOnError: true,
    })
    await this.loadGateways()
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
      body: { ...body, taskId },
      throwOnError: true,
    })
    await this.loadTasks()
  }

  async deleteTask(taskId: string): Promise<void> {
    await deleteTestTask({
      client: this.mimicai,
      body: { taskId },
      throwOnError: true,
    })
    await this.loadTasks()
  }

  async runTask(taskId: string): Promise<{ readonly runId: string; readonly status: string }> {
    const response = await runTestTask({
      client: this.mimicai,
      body: { taskId },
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
      const response = await listTestRun({
        client: this.mimicai,
        body: { limit: 100 },
        throwOnError: true,
      })
      if (request !== this.reportsRequest) return
      this.updateReports({
        runs: response.data.data.list,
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

  async getRun(runId: string): Promise<TestRunDetail> {
    const response = await getTestRun({
      client: this.mimicai,
      body: { runId },
      throwOnError: true,
    })
    return response.data.data
  }

  async cancelRun(runId: string): Promise<boolean> {
    const response = await cancelTestRun({
      client: this.mimicai,
      body: { runId },
      throwOnError: true,
    })
    try {
      await this.loadReports()
    } catch {
      // 取消请求已受理；列表刷新失败由 reports.error 呈现。
    }
    return response.data.data.cancelled
  }

  async exportRun(runId: string, format: 'markdown' | 'csv'): Promise<RunExportResult> {
    const response = await exportTestRun({
      client: this.mimicai,
      body: { runId, format },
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
      const response = await listDataset({
        client: this.mimicai,
        throwOnError: true,
      })
      if (request !== this.datasetsRequest) return
      this.updateDatasets({
        data: response.data.data,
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
      body: { id, replace },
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
      body: { name },
      throwOnError: true,
    })
    await this.loadDatasets()
  }

  async loadProfiles(options: LoadOptions = {}): Promise<void> {
    const request = ++this.profilesRequest
    if (options.silent !== true) {
      this.updateProfiles({ loading: true, error: null })
    }

    try {
      const response = await listTimingProfile({
        client: this.mimicai,
        throwOnError: true,
      })
      if (request !== this.profilesRequest) return
      this.updateProfiles({
        profiles: response.data.data.list,
        loading: false,
        loaded: true,
        error: null,
      })
    } catch (cause) {
      if (request === this.profilesRequest) {
        this.updateProfiles({ loading: false, error: cause })
      }
      throw cause
    }
  }

  async saveProfile(body: UpsertTimingProfileInput): Promise<void> {
    await upsertTimingProfile({
      client: this.mimicai,
      body,
      throwOnError: true,
    })
    await this.loadProfiles()
  }

  async deleteProfile(name: string): Promise<void> {
    await deleteTimingProfile({
      client: this.mimicai,
      body: { name },
      throwOnError: true,
    })
    await this.loadProfiles()
  }
}

export const mimicai = defineService<'mimicai', MimicaiService, [typeof mimicaiClient], ConsoleEnv>({
  name: 'mimicai',
  uses: [mimicaiClient],
  create: ({ clients }) => new MimicaiService(clients.mimicai),
})

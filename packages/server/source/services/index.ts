import { configService } from '@modules/config/service'
import { datasetService } from '@modules/dataset/service'
import { datasetRevisionService } from '@modules/dataset-revision/service'
import { experimentSpecificationService } from '@modules/experiment/service'
import { gatewayService } from '@modules/gateway/service'
import { instrumentationService } from '@modules/instrumentation'
import { monitorService } from '@modules/monitor/service'
import { observationPipelineService } from '@modules/observation'
import { protocolService } from '@modules/protocol/service'
import { replayService } from '@modules/replay'
import { reportService } from '@modules/report'
import { runnerService, schedulerService } from '@modules/runner'
import { taskService } from '@modules/task'
import { timingPresetService } from '@modules/timing-preset/service'

/**
 * 装配顺序即依赖顺序：
 * dataset-revision / timing-preset / replay 是基础服务；网关与实验规格依赖回放计划协调器，
 * instrumentation 采集仪器健康，observationPipeline 批量落库，
 * report 聚合逐请求记录，task 保存任务定义，runner 执行，
 * monitor 保存并调度持续采样，scheduler 负责触发。
 */
export const services = [
  configService,
  datasetRevisionService,
  timingPresetService,
  protocolService,
  replayService,
  gatewayService,
  experimentSpecificationService,
  datasetService,
  instrumentationService,
  observationPipelineService,
  reportService,
  taskService,
  runnerService,
  monitorService,
  schedulerService,
] as const

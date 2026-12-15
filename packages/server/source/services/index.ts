import { cassetteService } from '@modules/cassette/service'
import { datasetService } from '@modules/dataset/service'
import { gatewayService } from '@modules/gateway/service'
import { monitorService } from '@modules/monitor/service'
import { profileService } from '@modules/profile/service'
import { protocolService } from '@modules/protocol/service'
import { replayService } from '@modules/replay'
import { reportService } from '@modules/report'
import { runnerService, schedulerService } from '@modules/runner'
import { taskService } from '@modules/task'

/**
 * 装配顺序即依赖顺序：
 * cassette / dataset / profile / gateway 是基础服务；replay 负责数据面，
 * report 聚合逐请求记录，task 保存任务定义，runner 执行并逐条落库，
 * monitor 保存并调度持续采样，scheduler 负责触发。
 */
export const services = [
  cassetteService,
  datasetService,
  profileService,
  protocolService,
  gatewayService,
  replayService,
  reportService,
  taskService,
  runnerService,
  monitorService,
  schedulerService,
] as const

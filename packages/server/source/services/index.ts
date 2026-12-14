import { cassetteService } from '@modules/cassette/service'
import { datasetService } from '@modules/dataset/service'
import { profileService } from '@modules/profile/service'
import { observationService, replayService } from '@modules/replay'
import { schedulerService, testService } from '@modules/test'

/**
 * 装配顺序即依赖顺序：
 * cassette / profile / observation 是基础服务，replay 组合它们，test 再复用素材与 profile，
 * scheduler 最后只负责按 cron 触发 test。
 */
export const services = [
  cassetteService,
  datasetService,
  profileService,
  observationService,
  replayService,
  testService,
  schedulerService,
] as const

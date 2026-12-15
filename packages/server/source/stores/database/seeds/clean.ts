import type { Database } from '../types'

export async function cleanDatabase(db: Database): Promise<void> {
  await db.monitorBaselineSample.deleteMany()
  await db.monitorTestSample.deleteMany()
  await db.monitor.deleteMany()
  await db.testRunBaselineRequest.deleteMany()
  await db.testRunWarmupRequest.deleteMany()
  await db.testRunTestRequest.deleteMany()
  await db.experimentRun.deleteMany()
  await db.testTask.deleteMany()
  await db.experimentSpec.deleteMany()
  await db.gatewayEndpoint.deleteMany()
  await db.gateway.deleteMany()
  await db.datasetEntry.deleteMany()
  await db.datasetRevision.deleteMany()
  await db.dataset.deleteMany()
  await db.timingPreset.deleteMany()
}

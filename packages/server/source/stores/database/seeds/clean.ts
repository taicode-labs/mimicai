import type { Database } from '../types'

export async function cleanDatabase(db: Database): Promise<void> {
  await db.analysisResult.deleteMany()
  await db.observationEvent.deleteMany()
  await db.observation.deleteMany()
  await db.instrumentSample.deleteMany()
  await db.experimentUnit.deleteMany()
  await db.monitor.deleteMany()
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

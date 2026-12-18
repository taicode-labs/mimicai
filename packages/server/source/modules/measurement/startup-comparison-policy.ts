/**
 * 启动前用于建立连接并确认网关与 MimicAI 直连可达的空任务探测组数。
 *
 * 每组同时发送一条经网关探测和一条直连 MimicAI 探测。启动探测不参与正式请求的
 * 损失公式；每次正式请求都会重新并发发送自己的完整三请求对照组。
 */
export const RECOMMENDED_STARTUP_COMPARISON_GROUPS = 100

/**
 * 启动对照组的受控并发数。每组内部仍保持网关探测与直连探测并发，
 * 但最多同时推进 8 个组，避免 100 组串行拖慢首次运行或监控采样。
 */
export const STARTUP_COMPARISON_GROUP_CONCURRENCY = 8

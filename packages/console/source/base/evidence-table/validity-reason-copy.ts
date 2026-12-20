import { translate, translateText } from '@root/locale'
export interface EvidenceValidityReason {
  readonly code: string
  readonly severity: 'warning' | 'error'
  readonly message: string
}

export interface ValidityReasonGuide {
  readonly title: string
  readonly meaning: string
  readonly impact: string
  readonly action: string
}

const REASON_GUIDES: Readonly<Record<string, ValidityReasonGuide>> = {
  COMPARISON_PROBE_MISSING: {
    title: '缺少批前空任务探测',
    meaning: '每批正式请求发送前，系统会并发发送经目标网关空任务探测和 MimicAI 自测探测，作为这一批的当下基线。本次至少缺少其中一条。',
    impact: '缺少完整基线的正式请求不会参与损耗测算；如果完整样本不足，本批损耗结果会被标记为不可用。',
    action: '确认任务或监控在正式请求开始前正常写入两条空任务探测后重测。',
  },
  GATEWAY_PROBE_FAILED: {
    title: '经网关空任务探测失败',
    meaning: '经目标网关发送的空任务探测没有成功返回，无法可靠测出这条链路本次的基础耗时。',
    impact: '共享这条探测的正式请求不参与损耗测算，系统不会用其他批次或平均值代替。',
    action: '查看该探测的状态码、错误码和响应内容，先确认网关与模拟上游连通后重测。',
  },
  MIMICAI_PROBE_FAILED: {
    title: 'MimicAI 自测探测失败',
    meaning: '绕过目标网关、直接访问 MimicAI 的空任务探测没有成功返回，无法测出 MimicAI 自身当下的基础耗时。',
    impact: '共享这条探测的正式请求不参与损耗测算，避免把 MimicAI 自身成本误算到目标网关。',
    action: '查看 MimicAI 自测探测的状态码、错误码和响应内容，确认 MimicAI 协议入口可达后重测。',
  },
  PROBE_CONTEXT_MISMATCH: {
    title: '批前探测与正式请求条件不一致',
    meaning: '空任务探测必须和同批正式请求使用相同的阶段、并发、连接方式、协议、模型、请求路径与流式设置，本次没有完全对齐。',
    impact: '两组耗时不能直接相减，相关正式请求不参与损耗测算。',
    action: '使用同一套配置重新运行任务或监控；如果持续出现，检查执行规格是否一致。',
  },
  PROBE_DURATION_INVALID: {
    title: '空任务探测耗时无效',
    meaning: '空任务探测记录到的总耗时不是有效的非负数，无法作为计算基线。',
    impact: '依赖这条探测的正式请求不参与损耗测算。',
    action: '重新运行测试；若持续出现，检查测试机时钟与执行器日志。',
  },
  PROBE_CONTENT_TYPE_INVALID: {
    title: '空任务探测响应类型不符',
    meaning: '探测返回的响应类型与协议或响应方式不一致。流式响应应为 text/event-stream，非流式响应应为 application/json。',
    impact: '返回内容不一定是合法的 MimicAI 协议响应，不能用于损耗测算。',
    action: '检查目标网关是否改写了 Content-Type，以及 MimicAI 的响应方式配置是否一致。',
  },
  PROBE_BODY_INVALID: {
    title: '空任务探测响应内容校验失败',
    meaning: '系统会按当前协议解析空任务探测响应，并要求正文为有效的最小成功结果 ok；本次响应不符合要求。',
    impact: '这条探测会被判定为失败，不能作为本批正式请求的基线。',
    action: '查看探测响应预览，确认网关没有改写响应体，且 MimicAI 上游工作正常。',
  },
  PLAN_ASSOCIATION_INVALID: {
    title: '请求没有关联到模拟基准',
    meaning: 'MimicAI 需要把每次真实响应与对应的不可变模拟计划配对，才能扣除模拟耗时并计算网关损耗。',
    impact: '缺少有效配对就无法拆分网关额外开销，因此当前请求的损耗结果不可用。',
    action: '查看附加详情里的计划状态，确认模拟上游正常响应后重测。',
  },
  PLAN_PREPARE_FAILED: {
    title: '模拟基准申请失败',
    meaning: '正式请求发送前需要先创建不可变模拟基准，本次没有成功创建，因此请求没有发送。',
    impact: '没有实际请求和有效计划可用于测算。',
    action: '查看附加详情里的计划申请错误，确认 MimicAI 模拟服务正常后重测。',
  },
  PLAN_INTEGRITY_INVALID: {
    title: '模拟基准完整性校验失败',
    meaning: '模拟基准在创建或使用过程中没有通过完整性校验，可能是内部生成异常或数据被意外修改。',
    impact: '基线不可信，相关正式请求不参与损耗测算。',
    action: '重新运行测试；若持续出现，记录报告编号并检查 MimicAI 服务端日志。',
  },
  PLAN_REQUEST_PROTOCOL_MISMATCH: {
    title: '模拟计划请求协议不一致',
    meaning: '正式请求记录的请求协议与不可变模拟计划保存的请求协议不一致。',
    impact: '无法确认当前请求严格按任务配置执行，因此当前请求的损耗结果不可用。',
    action: '重新运行测试；如果持续出现，检查执行器与模拟计划生成链路。',
  },
  RESPONSE_PROTOCOL_MISMATCH: {
    title: '指定响应样本协议不匹配',
    meaning: '目标网关实际转发到 MimicAI 的请求协议，与任务指定响应样本声明的协议不一致。',
    impact: 'MimicAI 已拒绝该次模拟，模拟计划不会被消耗；当前请求记为测量异常，不计为目标网关不可用。',
    action: '确认网关实际转发协议与响应样本协议一致；跨协议测试时应选择目标转换协议的响应样本。',
  },
  PLAN_NOT_FOUND: {
    title: '模拟基准不存在',
    meaning: '请求携带的模拟计划 ID 在 MimicAI 内部不存在，通常说明计划没有正确创建，或请求被发送到了错误的 MimicAI 实例。',
    impact: '无法执行真实模拟，也无法计算这条请求的网关损耗。',
    action: '确认网关上游地址与 MimicAI 实例一致，并重新运行测试。',
  },
  PLAN_EXPIRED: {
    title: '模拟基准已过期',
    meaning: '请求到达 MimicAI 时，对应的模拟计划已超过有效时间。',
    impact: '过期计划不能执行，也无法形成可信的损耗结果。',
    action: '检查网关排队和转发耗时；如果超时明显，调整网关或任务超时后重测。',
  },
  PLAN_ALREADY_USED: {
    title: '模拟基准已被使用',
    meaning: '同一个模拟计划只能执行一次，本次请求对应的计划已经被其他请求认领。',
    impact: '无法确认当前响应来自这份计划，损耗结果不可用。',
    action: '重新运行测试；若持续出现，检查是否有重复请求、重试或并发关联异常。',
  },
  PLAN_INVALIDATED: {
    title: '模拟基准已失效',
    meaning: '模拟计划在正式执行前被内部流程标记为失效。',
    impact: '这条请求没有可用的模拟依据，损耗结果不可用。',
    action: '重新运行测试；若持续出现，记录报告编号并检查 MimicAI 服务端日志。',
  },
  INSUFFICIENT_FORMAL_SAMPLES: {
    title: '可用于损耗计算的正式请求不足',
    meaning: '至少需要 3 条成功且数据完整的正式请求，才能较稳定地计算延迟和速度损失。',
    impact: '样本不足时结果很容易被偶发波动影响，因此当前实验单元的损耗结果不可用。',
    action: '增加正式请求数量，并先排除请求失败或数据缺失的问题。',
  },
  INSUFFICIENT_GENERATION_SPEED_SAMPLES: {
    title: '可用于生成速度测算的样本不足',
    meaning: '计算生成速度损失至少需要 3 条包含有效输出量和生成时长的正式请求。',
    impact: '当前无法稳定判断生成速度变化是否来自网关，因此生成速度损耗结果不可用。',
    action: '确认响应包含有效的输出量和流式时长信息后重测。',
  },
  INSUFFICIENT_THROUGHPUT_SPEED_SAMPLES: {
    title: '可用于吞吐速度测算的样本不足',
    meaning: '计算吞吐速度损失至少需要 3 条包含有效输入、输出量和生成时长的正式请求。',
    impact: '当前无法稳定判断吞吐速度变化是否来自网关，因此吞吐速度损耗结果不可用。',
    action: '确认响应包含有效的输入与输出量信息后重测。',
  },
  INSUFFICIENT_COMPARISON_GROUPS: {
    title: '完整批前对照不足',
    meaning: '稳定计算损耗至少需要 3 条成功的正式请求，且每条都具备同批完整的经目标网关空任务探测与 MimicAI 自测探测。',
    impact: '当前实验单元缺少足够的可比样本，损耗结果不可用。',
    action: '先确认两条探测和正式请求都成功，再增加正式请求数后重测。',
  },
  INCOMPLETE_COMPARISON_GROUPS: {
    title: '部分正式请求缺少完整批前对照',
    meaning: '本次有成功正式请求，但它同批的经目标网关空任务探测或 MimicAI 自测探测缺失、失败或上下文不一致，因而无法参与损耗测算。',
    impact: '系统只使用完整样本计算，结果精度会下降，并且不会用其他批次的平均值回填。',
    action: '查看请求证据中的探测失败项，解决后重测。',
  },
  NO_FORMAL_OBSERVATIONS: {
    title: '没有正式请求数据',
    meaning: '本次运行还没有产生可用于分析的正式请求。',
    impact: '没有测量样本，无法计算延迟损失和速度损失。',
    action: '确认任务已进入正式请求阶段，并检查请求是否成功发出。',
  },
  MIXED_METHODOLOGY_VERSIONS: {
    title: '样本使用了不同的测算方法版本',
    meaning: '同一份结果里混入了不同版本的损耗测算方法，数值口径不一致。',
    impact: '不同口径的结果不能直接放在一起比较，因此整份损耗结论不可用。',
    action: '使用同一版本重新运行测试。',
  },
  CLOCK_REGRESSED: {
    title: '测量时钟出现回退',
    meaning: '用于精确计算请求耗时的单调时钟出现了倒退，可能产生错误时长。',
    impact: '无法保证延迟与速度计算准确，因此本次损耗结果不可用。',
    action: '重新运行测试；如果持续出现，检查虚拟化环境或宿主机的时钟稳定性。',
  },
  STREAM_CONTENT_LATENCY_FALLBACK: {
    title: '流式响应未识别到有效内容',
    meaning: '首内容延迟通常从第一个有效内容事件开始计算。这次没有识别到有效内容，只能改用首个数据分片或完整响应时间作为兜底。',
    impact: '这条请求的延迟口径可能与其他请求不完全一致，因此本次损耗精度下降。',
    action: '确认网关返回的是合法 SSE 流，并且模型确实输出了内容。',
  },
  STREAM_BUFFERED: {
    title: '流式响应被整段缓冲',
    meaning: '目标网关没有把上游的流式内容逐块转发，而是等完整响应结束后一次性返回。首内容和最后分片同时到达，没有可观测的增量生成阶段。',
    impact: '首内容延迟会包含上游生成耗时，生成速度损失与吞吐速度损失无法测算，因此当前速度结果留空，结论标记为降级。',
    action: '确认目标网关是否开启流式转发、关闭响应缓冲；如果网关必须缓冲，请只参考延迟损失，并把它视为缓冲带来的首内容等待。',
  },
  DURATION_INCONSISTENT: {
    title: '请求时长记录前后不一致',
    meaning: '记录到的完整响应时长小于首包延迟，说明计时过程发生了异常。',
    impact: '无法确定真实耗时，因此当前请求的损耗结果不可用。',
    action: '重新运行测试；如果持续出现，检查测试机的时钟与运行环境。',
  },
  INSTRUMENT_QUEUE_OVERFLOW: {
    title: '测量队列溢出，丢失了请求样本',
    meaning: '测试产生的请求观测超过了队列容量，有一部分样本未能保存。',
    impact: '当前实验单元缺少完整样本，无法形成可靠结论，因此本次损耗结果不可用。',
    action: '降低并发或检查数据库写入能力后重新测试。',
  },
  INSTRUMENT_BUFFER_OVERFLOW: {
    title: '测量样本缓存溢出',
    meaning: '用于记录测试环境状态的样本过多，超过了本地缓存容量，部分状态没有保存下来。',
    impact: '无法确认测试期间运行环境是否稳定，因此当前实验单元的损耗结果不可用。',
    action: '降低并发、检查机器资源后重新测试。',
  },
  OBSERVATION_WRITE_FAILED: {
    title: '测量数据写入失败',
    meaning: '部分请求证据没有被成功保存到存储中。',
    impact: '报告缺少必要样本，无法完整计算网关损耗，因此本次损耗结果不可用。',
    action: '检查数据库连接与存储状态后重新测试。',
  },
}

export function validityReasonGuide(reason: EvidenceValidityReason): ValidityReasonGuide {
  const known = REASON_GUIDES[reason.code]
  if (known !== undefined) {
    return {
      title: translateText(known.title),
      meaning: translateText(known.meaning),
      impact: translateText(known.impact),
      action: translateText(known.action),
    }
  }
  if (reason.severity === 'error') {
    return {
      title: translate("测量发现未归类的问题"),
      meaning: translate("系统记录到“{value0}”，但当前页面还没有这条原因的专门说明。", { value0: (reason.message) }),
      impact: translate("该问题被判定为影响损耗结论，相关结果不可用。"),
      action: translate("先查看报告中的原因代码与请求附加详情，再按具体错误排查后重测。"),
    }
  }
  return {
    title: translate("测量发现轻微问题"),
    meaning: translate("系统记录到“{value0}”，但当前页面还没有这条原因的专门说明。", { value0: (reason.message) }),
    impact: translate("当前结果仍可参考，但损耗精度可能下降。"),
    action: translate("查看请求证据中的原因代码与附加详情，处理异常后重测确认。"),
  }
}

export function validityReasonHeadline(reason: EvidenceValidityReason): string {
  return validityReasonGuide(reason).title
}

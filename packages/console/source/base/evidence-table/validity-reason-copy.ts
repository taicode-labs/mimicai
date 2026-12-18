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
  INSTRUMENT_EVENT_LOOP_LAG: {
    title: '测试程序自身出现了轻微卡顿',
    meaning: '事件循环是测试程序用来发送请求、接收响应和执行定时任务的主队列。P95 延迟表示把采样从快到慢排列后，第 95% 位置的延迟，最慢的 5% 情况会达到或超过这个值。',
    impact: '这段延迟来自测试程序，不是网关，也不代表请求失败。它可能让少量请求的耗时偏高或速度偏低，因此当前结果被标为“归因降级”：仍可参考，但精度会下降。',
    action: '关闭测试机上占用 CPU 较高的程序，或避开机器繁忙时重测；如果连续出现，建议换到更空闲的机器执行测试。',
  },
  INSTRUMENT_EVENT_LOOP_BLOCKED: {
    title: '测试程序明显卡住，本次结果不可用',
    meaning: '事件循环是测试程序用来发送请求、接收响应和执行定时任务的主队列。事件循环被长时间阻塞时，程序无法按计划处理请求和记录时间。',
    impact: '请求发送和响应计时会混入测试程序自身的停顿，无法可靠区分网关造成的延迟和速度损失，因此当前结果被标为“归因无效”。',
    action: '先关闭高负载程序或降低并发后重跑；如果仍然出现，检查测试机的 CPU、内存与运行环境。',
  },
  INSTRUMENT_TIMER_DRIFT_WARNING: {
    title: '测量定时任务出现轻微延迟',
    meaning: '测试程序会按固定间隔采样并发送探测请求。定时器漂移表示任务实际启动的时间比计划晚，数值越大，采样时间点越不准。',
    impact: '采样时间偏移会让网络波动和真实请求耗时混在一起，降低延迟损失与速度损失的稳定性，因此当前结果被标为“归因降级”。',
    action: '关闭测试机上占用 CPU 较高的程序后重测；如果持续出现，检查测试机的调度和负载。',
  },
  INSTRUMENT_TIMER_DRIFT: {
    title: '测量定时任务严重延迟，本次结果不可用',
    meaning: '测试程序没有按计划时间启动采样和探测任务，响应计时的时间点可能已经明显偏移。',
    impact: '延迟损失和速度损失会混入调度误差，无法可靠归因给网关，因此当前结果被标为“归因无效”。',
    action: '降低机器负载并重新测试；如果问题持续存在，检查测试机是否发生频繁卡顿或资源争抢。',
  },
  OBSERVATION_WRITE_SLOW_WARNING: {
    title: '测量数据写入存储较慢',
    meaning: '逐请求证据需要写入数据库供报告使用。写入耗时表示保存这批测量数据花了多久。',
    impact: '写入变慢本身不是网关延迟，但说明测试程序正在等待存储，可能拖慢后续请求或采样，因此当前结果被标为“归因降级”。',
    action: '检查数据库、磁盘和测试机负载后重测。',
  },
  OBSERVATION_WRITE_SLOW: {
    title: '测量数据写入存储过慢，本次结果不可用',
    meaning: '保存测量数据的过程耗时过长，已经明显影响测试程序的正常调度。',
    impact: '存储等待可能被带进请求耗时和采样节奏，无法可靠判断网关损耗，因此当前结果被标为“归因无效”。',
    action: '先检查数据库与磁盘性能，再重新运行测试。',
  },
  OBSERVATION_QUEUE_PRESSURE: {
    title: '测量数据排队接近容量上限',
    meaning: '请求观测会先进入队列，再批量写入数据库。队列使用率高表示写入速度接近跟不上请求产生的速度。',
    impact: '继续增加并发可能导致样本延迟落库或丢失，影响测量完整性，因此当前结果被标为“归因降级”。',
    action: '降低并发或检查数据库写入性能后重测。',
  },
  INSTRUMENT_QUEUE_OVERFLOW: {
    title: '测量队列溢出，丢失了请求样本',
    meaning: '测试产生的请求观测超过了队列容量，有一部分样本未能保存。',
    impact: '当前实验单元缺少完整样本，无法形成可靠结论，因此被标为“归因无效”。',
    action: '降低并发或检查数据库写入能力后重新测试。',
  },
  INSTRUMENT_BUFFER_OVERFLOW: {
    title: '测量样本缓存溢出',
    meaning: '用于记录测试环境状态的样本过多，超过了本地缓存容量，部分状态没有保存下来。',
    impact: '无法确认测试期间运行环境是否稳定，因此当前实验单元被标为“归因无效”。',
    action: '降低并发、检查机器资源后重新测试。',
  },
  OBSERVATION_WRITE_FAILED: {
    title: '测量数据写入失败',
    meaning: '部分请求证据没有被成功保存到存储中。',
    impact: '报告缺少必要样本，无法完整计算网关损耗，因此当前结果被标为“归因无效”。',
    action: '检查数据库连接与存储状态后重新测试。',
  },
  INSTRUMENT_CPU_PRESSURE: {
    title: '测试进程 CPU 接近满载',
    meaning: '测试程序自身的处理器资源几乎被占满，任务可能无法及时执行。',
    impact: '处理器争抢会给请求计时带来额外抖动，因此当前结果被标为“归因降级”。',
    action: '关闭不必要的程序或降低并发后重测。',
  },
  INSTRUMENT_MEMORY_PRESSURE: {
    title: '测试进程内存接近上限',
    meaning: '测试程序使用的内存已经接近运行环境上限，继续运行可能触发频繁回收或内存不足。',
    impact: '内存回收或分配停顿可能影响请求计时，因此当前结果被标为“归因降级”。',
    action: '降低并发或换成内存更充足的测试环境后重测。',
  },
  INSTRUMENT_MEMORY_EXHAUSTED: {
    title: '测试进程内存耗尽，本次结果不可用',
    meaning: '测试程序使用的内存达到危险水平，运行过程可能发生停顿或失败。',
    impact: '测试环境本身不稳定，无法可靠判断网关性能，因此当前结果被标为“归因无效”。',
    action: '降低并发或增加测试环境内存后重新测试。',
  },
  BASELINE_SAMPLE_SIZE_LOW: {
    title: '基础探测样本偏少',
    meaning: '基础探测用来测出本机网络和基础链路的耗时，再从正式请求里扣掉。样本越少，平均值越容易被一两次波动带偏。',
    impact: '当前结果仍可参考，但基础延迟估计不够稳定，因此被标为“归因降级”。',
    action: '将基础探测样本提高到推荐值后重新测试。',
  },
  BASELINE_OBSERVATION_FAILED: {
    title: '基础探测存在失败请求',
    meaning: '基础探测是后续扣除网络基础耗时的基准；其中有请求失败，说明这个基准并不完整。',
    impact: '基础延迟无法准确代表整段测试环境，当前实验单元不能用于归因。',
    action: '先确认协议入口和模拟上游可达，再查看基础探测失败记录并重跑。',
  },
  BASELINE_CONTEXT_MISMATCH: {
    title: '基础探测和正式请求的条件不一致',
    meaning: '两者使用的协议、请求路径或连接方式不同，不属于同一组可比较条件。',
    impact: '把不一致的基础耗时从正式请求里扣掉会得到错误结论，因此当前实验单元不能用于归因。',
    action: '确认同一实验单元中的基础探测和正式请求使用相同配置后重测。',
  },
  INSUFFICIENT_BASELINE_SAMPLES: {
    title: '基础探测样本不足',
    meaning: '要估算本机和基础链路的平均耗时，至少需要 3 条可用的基础探测样本。',
    impact: '目前没有足够数据建立基础延迟，当前实验单元不能用于归因。',
    action: '检查基础探测是否成功完成，并增加有效样本后重测。',
  },
  INSUFFICIENT_FORMAL_SAMPLES: {
    title: '可用于归因的正式请求不足',
    meaning: '至少需要 3 条成功且数据完整的正式请求，才能较稳定地计算延迟和速度损失。',
    impact: '样本不足时结果很容易被偶发波动影响，因此当前实验单元不能用于归因。',
    action: '增加正式请求数量，并先排除请求失败或数据缺失的问题。',
  },
  INSUFFICIENT_GENERATION_SPEED_SAMPLES: {
    title: '可用于生成速度归因的样本不足',
    meaning: '计算生成速度损失至少需要 3 条包含有效输出量和生成时长的正式请求。',
    impact: '当前无法稳定判断生成速度变化是否来自网关，因此该结果不能用于归因。',
    action: '确认响应包含有效的输出量和流式时长信息后重测。',
  },
  INSUFFICIENT_THROUGHPUT_SPEED_SAMPLES: {
    title: '可用于吞吐速度归因的样本不足',
    meaning: '计算吞吐速度损失至少需要 3 条包含有效输入、输出量和生成时长的正式请求。',
    impact: '当前无法稳定判断吞吐速度变化是否来自网关，因此该结果不能用于归因。',
    action: '确认响应包含有效的输入与输出量信息后重测。',
  },
  PLAN_ASSOCIATION_INVALID: {
    title: '请求没有关联到模拟基准',
    meaning: 'MimicAI 需要把每次真实响应与对应的模拟计划配对，才能扣除模拟耗时并计算网关损耗。',
    impact: '缺少有效配对就无法拆分网关额外开销，因此当前请求不能用于归因。',
    action: '查看附加详情里的计划状态，确认模拟上游正常响应后重测。',
  },
  NO_FORMAL_OBSERVATIONS: {
    title: '没有正式请求数据',
    meaning: '本次运行还没有产生可用于分析的正式请求。',
    impact: '没有测量样本，无法计算延迟损失和速度损失。',
    action: '确认任务已进入正式请求阶段，并检查请求是否成功发出。',
  },
  MIXED_METHODOLOGY_VERSIONS: {
    title: '样本使用了不同的归因算法',
    meaning: '同一份结果里混入了不同版本的损耗计算方法，数值口径不一致。',
    impact: '不同口径的结果不能直接放在一起比较，因此整份归因结论无效。',
    action: '使用同一版本重新运行测试。',
  },
  CLOCK_REGRESSED: {
    title: '测量时钟出现回退',
    meaning: '用于精确计算请求耗时的单调时钟出现了倒退，可能产生错误时长。',
    impact: '无法保证延迟与速度计算准确，因此当前结果不能用于归因。',
    action: '重新运行测试；如果持续出现，检查虚拟化环境或宿主机的时钟稳定性。',
  },
  STREAM_CONTENT_LATENCY_FALLBACK: {
    title: '流式响应未识别到有效内容',
    meaning: '首内容延迟通常从第一个有效内容事件开始计算。这次没有识别到有效内容，只能改用首个数据分片或完整响应时间作为兜底。',
    impact: '这条请求的延迟口径可能与其他请求不完全一致，因此结果被标为“归因降级”。',
    action: '确认网关返回的是合法 SSE 流，并且模型确实输出了内容。',
  },
  DURATION_INCONSISTENT: {
    title: '请求时长记录前后不一致',
    meaning: '记录到的完整响应时长小于首包延迟，说明计时过程发生了异常。',
    impact: '无法确定真实耗时，因此当前请求不能用于归因。',
    action: '重新运行测试；如果持续出现，检查测试机的时钟与运行环境。',
  },
}

export function validityReasonGuide(reason: EvidenceValidityReason): ValidityReasonGuide {
  const known = REASON_GUIDES[reason.code]
  if (known !== undefined) return known
  if (reason.severity === 'error') {
    return {
      title: '测量环境出现异常，本次结果不可用',
      meaning: `检测到“${reason.message}”。这个情况会让测试程序自身的耗时混入测量结果。`,
      impact: '当前无法可靠区分网关造成的延迟和速度损失，因此结果被标为“归因无效”。',
      action: '先排查测试机负载和运行环境，再重新运行测试确认。',
    }
  }
  return {
    title: '测量环境出现轻微波动',
    meaning: `检测到“${reason.message}”。这个情况可能给请求计时带来少量额外波动。`,
    impact: '当前结果仍可参考，但精度可能下降，因此被标为“归因降级”。',
    action: '避开机器繁忙时段或降低并发后重测，确认结果是否稳定。',
  }
}

export function validityReasonHeadline(reason: EvidenceValidityReason): string {
  return validityReasonGuide(reason).title
}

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
    title: '缺少同批探测',
    meaning: '每批测试请求前需要同时完成目标网关探测和 MimicAI 自测探测。',
    impact: '缺少任一条，就无法计算这一批的网关损失。',
    action: '确认两条探测都成功后重新测试。',
  },
  GATEWAY_PROBE_FAILED: {
    title: '经网关空任务探测失败',
    meaning: '通过目标网关发送的空任务请求没有成功。',
    impact: '同批测试请求无法计算损失。',
    action: '查看状态码和响应，确认网关能访问 MimicAI 后重新测试。',
  },
  MIMICAI_PROBE_FAILED: {
    title: 'MimicAI 自测探测失败',
    meaning: 'MimicAI 直接访问模拟上游的探测没有成功。',
    impact: '无法扣除 MimicAI 自身耗时，同批结果不可用。',
    action: '查看探测错误，确认 MimicAI 地址和协议入口可访问后重新测试。',
  },
  PROBE_CONTEXT_MISMATCH: {
    title: '探测与测试请求不一致',
    meaning: '两条探测和同批测试请求不是在相同条件下发送的。',
    impact: '耗时无法直接比较，同批结果不可用。',
    action: '重新运行任务；若反复出现，请检查服务状态。',
  },
  PROBE_DURATION_INVALID: {
    title: '探测耗时无效',
    meaning: '探测没有记录到有效的耗时。',
    impact: '无法作为同批测试的对比基准。',
    action: '重新运行；若持续出现，请检查服务日志。',
  },
  PROBE_CONTENT_TYPE_INVALID: {
    title: '探测响应格式不符',
    meaning: '网关返回的响应格式不符合当前协议。',
    impact: '这条探测不能用于计算损失。',
    action: '检查网关是否改写了响应格式，修正后重新测试。',
  },
  PROBE_BODY_INVALID: {
    title: '探测响应内容不符',
    meaning: '探测返回的内容不是当前协议要求的有效成功响应。',
    impact: '这条探测不能作为对比基准。',
    action: '查看响应内容，确认网关没有改写响应体后重新测试。',
  },
  PLAN_ASSOCIATION_INVALID: {
    title: '请求缺少模拟记录',
    meaning: '测试请求没有关联到本次模拟记录，无法扣除模拟耗时。',
    impact: '该请求不能计算网关损失。',
    action: '重新运行任务；若持续出现，请反馈服务日志。',
  },
  PLAN_PREPARE_FAILED: {
    title: '模拟请求创建失败',
    meaning: 'MimicAI 未能创建本次模拟，请求没有发送。',
    impact: '没有请求数据，无法计算损失。',
    action: '查看错误详情，确认 MimicAI 服务正常后重新测试。',
  },
  PLAN_INTEGRITY_INVALID: {
    title: '模拟基准校验失败',
    meaning: '模拟基准数据不完整或已损坏。',
    impact: '结果不可信，相关请求不参与损失计算。',
    action: '重新运行；若持续出现，请记录报告编号并检查服务日志。',
  },
  PLAN_REQUEST_PROTOCOL_MISMATCH: {
    title: '请求协议与模拟不一致',
    meaning: '请求实际使用的协议和模拟记录不一致。',
    impact: '当前请求无法计算损失。',
    action: '重新运行任务；若持续出现，请检查协议配置。',
  },
  RESPONSE_PROTOCOL_MISMATCH: {
    title: '指定响应样本协议不匹配',
    meaning: '网关转发给 MimicAI 的协议，与指定响应样本的协议不同。',
    impact: 'MimicAI 已拒绝这次响应，请求不计为网关故障。',
    action: '检查网关转换后的协议，或更换匹配的响应样本。',
  },
  PLAN_NOT_FOUND: {
    title: '找不到模拟记录',
    meaning: '请求到达的 MimicAI 实例没有这条模拟记录。',
    impact: '无法完成模拟，也无法计算网关损失。',
    action: '确认网关指向当前 MimicAI 地址后重新测试。',
  },
  PLAN_EXPIRED: {
    title: '模拟记录已过期',
    meaning: '请求到达 MimicAI 时，模拟记录已超过有效期。',
    impact: '过期记录无法执行，本次结果不可用。',
    action: '检查网关排队时间，必要时调整超时后重新测试。',
  },
  PLAN_ALREADY_USED: {
    title: '模拟记录已被使用',
    meaning: '这条模拟记录已经被另一个请求使用。',
    impact: '无法确认当前响应，损失结果不可用。',
    action: '重新运行任务；若持续出现，请检查是否存在重试或并发冲突。',
  },
  PLAN_INVALIDATED: {
    title: '模拟记录已失效',
    meaning: '模拟记录在请求执行前被系统标记为失效。',
    impact: '当前请求无法计算损失。',
    action: '重新运行；若持续出现，请记录报告编号并检查服务日志。',
  },
  INSUFFICIENT_FORMAL_SAMPLES: {
    title: '有效请求不足',
    meaning: '至少需要 3 条成功的测试请求才能计算稳定的损失。',
    impact: '样本太少，当前结果不可用。',
    action: '增加请求数量，并先排除失败请求。',
  },
  INSUFFICIENT_GENERATION_SPEED_SAMPLES: {
    title: '生成速度样本不足',
    meaning: '至少需要 3 条包含有效输出量和完整耗时的成功请求。',
    impact: '无法判断生成速度变化是否来自网关。',
    action: '确认响应包含输出量和完整耗时后重新测试。',
  },
  INSUFFICIENT_THROUGHPUT_SPEED_SAMPLES: {
    title: '吞吐速度样本不足',
    meaning: '至少需要 3 条包含有效输入、输出量和完整耗时的成功请求。',
    impact: '无法判断吞吐速度变化是否来自网关。',
    action: '确认响应包含输入、输出量和完整耗时后重新测试。',
  },
  INSUFFICIENT_COMPARISON_GROUPS: {
    title: '同批探测样本不足',
    meaning: '至少需要 3 条成功请求，且每条都配有同批的两条探测。',
    impact: '当前样本不足，损失结果不可用。',
    action: '确认两条探测和测试请求都成功后，增加请求数量再测。',
  },
  INCOMPLETE_COMPARISON_GROUPS: {
    title: '部分请求缺少同批探测',
    meaning: '有些成功请求对应的同批探测缺失、失败或条件不一致。',
    impact: '系统只计算完整样本，结果精度会下降。',
    action: '查看并修复失败的探测后重新测试。',
  },
  NO_FORMAL_OBSERVATIONS: {
    title: '没有测试请求',
    meaning: '本次运行还没有可分析的测试请求。',
    impact: '无法计算延迟、耗时和速度损失。',
    action: '确认任务已开始发送请求。',
  },
  MIXED_METHODOLOGY_VERSIONS: {
    title: '测量方法版本不一致',
    meaning: '同一份结果混用了不同版本的损失算法。',
    impact: '数值无法比较，整份结果不可用。',
    action: '使用当前版本重新运行任务。',
  },
  CLOCK_REGRESSED: {
    title: '计时出现异常',
    meaning: '用于计时的系统时钟发生了回退。',
    impact: '耗时可能不准确，本次结果不可用。',
    action: '重新运行；若持续出现，请检查运行环境。',
  },
  STREAM_CONTENT_LATENCY_FALLBACK: {
    title: '流式内容识别失败',
    meaning: '没有识别到第一个有效内容，首内容延迟使用了备用计算方式。',
    impact: '这条请求的延迟口径可能与其他请求不同，结果精度下降。',
    action: '确认网关返回合法流式响应且确实包含内容。',
  },
  DURATION_INCONSISTENT: {
    title: '请求耗时记录异常',
    meaning: '完整响应耗时小于首包耗时，计时记录不一致。',
    impact: '无法确认真实耗时，这条请求不参与结果计算。',
    action: '重新运行；若持续出现，请检查运行环境时钟。',
  },
  INSTRUMENT_QUEUE_OVERFLOW: {
    title: '测量队列溢出',
    meaning: '请求太多，部分测量数据没有保存。',
    impact: '样本不完整，本次结果不可用。',
    action: '降低并发后重新测试。',
  },
  INSTRUMENT_BUFFER_OVERFLOW: {
    title: '环境状态记录溢出',
    meaning: '环境状态数据太多，部分记录没有保存。',
    impact: '无法确认环境是否稳定，本次结果不可用。',
    action: '降低并发并检查机器资源后重新测试。',
  },
  OBSERVATION_WRITE_FAILED: {
    title: '测量数据保存失败',
    meaning: '部分请求数据没有写入存储。',
    impact: '样本不完整，无法计算网关损失。',
    action: '检查存储状态后重新测试。',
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
      title: translate("测量出现异常"),
      meaning: translate("系统记录到“{value0}”。", { value0: (reason.message) }),
      impact: translate("相关结果不可用。"),
      action: translate("查看请求详情处理后重新测试。"),
    }
  }
  return {
    title: translate("测量出现轻微异常"),
    meaning: translate("系统记录到“{value0}”。", { value0: (reason.message) }),
    impact: translate("结果仍可参考，但精度可能下降。"),
    action: translate("查看请求详情，处理后重新测试确认。"),
  }
}

export function validityReasonHeadline(reason: EvidenceValidityReason): string {
  return validityReasonGuide(reason).title
}

export const title = "生产者、候选、会话引用与回收"
export const state = (v) => {
  if (!v.commitValid) return "过期候选被错误接纳"
  if (v.pin && v.decision !== "accepted") return "未接纳请求持有 pin"
  if (!v.exists && (v.visible || v.linked || v.managed || v.stage === "ready"))
    return "仍被使用的文件已丢失"
  if (v.pin && !v.exists && (v.closedAt === -1 || v.clock - v.closedAt < 2))
    return "有效会话引用被回收"
  if (v.processState === "dead")
    return v.closedAt === -1 ? "尚未记录退出时间" : "已确认退出，保留恢复窗口"
  if (v.pin) return "接纳请求持有固定内容"
  if (v.candidate === "pending") return "候选等待用户接纳"
  if (v.stage === "settled") return "候选已结束"
  return {
    start: "尚未生产",
    producing: "生产者持有内容",
    ready: "已完成文件，等待交接",
    handed: "候选已交接",
    published: "内容已交给 Default 目录",
  }[v.stage]
}
export const step = (action) =>
  ({
    StartProduction: "登记生产者",
    FinishFiles: "完成文件安装",
    ReserveCandidate: "锁内登记候选",
    ReleaseProducer: "完成交接后释放生产者",
    AcceptRequest: "用户请求被接纳",
    CommitCandidate: "候选转为会话引用",
    RejectExpired: "持久清除过期候选",
    CancelCandidate: "取消未接纳候选",
    PublishView: "发布 Default 目录",
    PublishLink: "投影实际软链",
    WithdrawView: "撤下 Default 目录",
    RemoveLink: "清理旧软链",
    OpenManagement: "保存未结管理操作",
    FinishManagement: "管理操作完成",
    PauseOrUnknown: "进程暂停或状态未知",
    ConfirmExit: "确认进程退出",
    CloseSession: "明确关闭会话",
    Tick: "时间经过",
    Collect: "统一屏障内回收",
    Idle: null,
  })[action] ?? action

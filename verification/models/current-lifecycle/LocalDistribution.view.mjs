export const title = "Default 目标、完整安装与受管投影"
export const state = (v) => {
  if (!v.publicationCurrent) return "迟到安装越过接纳边界"
  if (!v.publicationComplete) return "未完成 Requires 就发布"
  if (!v.projectionCurrent) return "投影发布了过期目录"
  if (!v.unknownPreserved) return "未知观察清掉有效内容"
  if (v.blocked || v.denied) return "资格已撤销"
  if (v.defaultPhase === "off") return "Default 已关闭"
  if (v.revoked && v.serving !== -1) return "旧内容自动复活"
  if (v.serving !== -1 && v.servingRecord !== v.serving) return "新元数据混入旧正文"
  if (v.serving === -1) return "等待完整安装"
  if (v.job === "done") return "已完成本次发布判定"
  return v.job === "preparing" ? "完整安装进行中" : "本地内容可消费"
}
export const step = (action) =>
  ({
    RootChanges: "目标内容变化",
    RequiredChanges: "依赖目标变化",
    DefaultOff: "关闭 Default",
    DefaultOn: "重新开启 Default",
    DenyRequired: "撤销依赖资格",
    BlockScope: "阻止当前范围",
    UnknownObservation: "观察失败且未获新事实",
    StartPreparation: "冻结完整目标闭包",
    FinishRootFiles: "校验主 Skill 全部文件",
    FinishRequiredFiles: "校验 Requires 全部文件",
    PublishServing: "锁内复核并发布",
    RejectPreparation: "拒绝迟到结果",
    PlanProjection: "保存投影所有权意图",
    ApplyProjection: "按原目录修订更新软链",
    DiscardProjection: "放弃过期投影计划",
    Idle: null,
  })[action] ?? action

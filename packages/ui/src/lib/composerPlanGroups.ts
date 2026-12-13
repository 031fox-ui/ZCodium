import type { ModelSelectGroup } from "@/ModelConfigSelect.js";

/**
 * 官方 v4.2 的套餐分组类型（在模型分组之上带一个可选的连接方式）。
 * 本分支不启用在线套餐的连接方式切换，只保留该类型以复用上游
 * ComposerModelMenu / ComposerProviderMenu 的结构；运行时不会构造 providerMenu。
 */
export type ComposerPlanGroup = ModelSelectGroup & {
  connection?: { disabled?: boolean };
};

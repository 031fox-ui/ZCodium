import type { ModelRequestSessionType, ModelResult, ModelRetryBudget } from "@zcode/contracts";
import {
  CoreErrorType,
  createCoreError,
  getCurrentModelInvocationContext,
  runWithModelInvocationContext,
  type Model,
  type ModelEvent,
  type ModelInvocationContext,
  type ModelOptions,
  type ModelRequest,
} from "../deps.js";
import type { AgentRuntimeInternal } from "../internal.js";
import type { RuntimeModelFactoryInput } from "../types.js";
import { auxiliaryModelOptions } from "../../model/auxiliary-model-options.js";
import { isTurnCancellationError } from "../helpers/turn-errors.js";
import {
  resolveModelRequestSessionTypeFromTaskType,
  resolveModelRetryBudgetFromTaskType,
} from "./model-request-session-type.js";
import { getOffPeakModelBinding } from "../off-peak/model-binding.js";

export function createRuntimeModel(
  runtime: AgentRuntimeInternal,
  input: Omit<RuntimeModelFactoryInput, "selection"> & {
    selection: RuntimeModelFactoryInput["selection"] | undefined;
    scope?: "session" | "workspace";
    /**
     * 覆盖按 taskType 解析的重试预算，只绑定到本次创建的句柄，不进入 Factory 输入。
     * 目前只有带 selectionFallback 声明的执行作用域 Selection 使用 single-attempt。
     */
    retryBudget?: ModelRetryBudget;
  },
): Model {
  const { retryBudget, scope = "session", ...factoryInput } = input;
  // 未绑定 Session 可恢复历史；仅在执行入口拒绝缺失选择，Factory 契约仍严格。
  if (!factoryInput.selection) {
    throw createCoreError(CoreErrorType.ConfigurationError, "Select a model before continuing", {
      recoverable: true,
    });
  }
  const model = withRuntimeInvocationLayer(
    runtime,
    runtime.modelFactory({ ...factoryInput, selection: factoryInput.selection }),
    scope === "workspace"
      ? "other"
      : resolveModelRequestSessionTypeFromTaskType(runtime.config.taskType),
    retryBudget,
  );
  return getOffPeakModelBinding(input.requestDependencies)?.wrap(model) ?? model;
}

/**
 * runtime 层调用上下文。
 *
 * 准入端口与重试预算回答的是「谁在调」（这个 runtime 归哪个治理器管、允许多少次重试），不是
 * 「为什么调」（agent step / web_search / compact / title）。设计缺口：它们若只在 turn step
 * 的调用上下文里注入，WebSearch / WebFetch 处理 / 压缩 / 标题 sidecar 等九处只设「为什么调」的
 * 调用点全部绕过了闸门——实测场景下治理器看不见三分之二的 429。现在这两个字段在句柄
 * 工厂绑定一次；`withModelInvocationContext` 的合并顺序让本层压过调用层，没有逐调用退出口：
 * 想不受闸门约束的 runtime 本来就不带准入端口。
 */
function withRuntimeInvocationLayer(
  runtime: AgentRuntimeInternal,
  model: Model,
  sessionType: ModelRequestSessionType,
  retryBudget?: ModelRetryBudget,
): Model {
  const layer: ModelInvocationContext = {
    // 原因：标题、Memory、工具调用曾按用途覆写 other，丢失宿主分类。
    // 会话类型统一绑定在句柄上；工作区独立请求即使借用会话 runtime 也保持 other。
    modelRequestSessionType: sessionType,
    // 带退回声明的执行句柄显式传入 single-attempt，其余沿用 taskType 默认预算。
    modelRetryBudget: retryBudget ?? resolveModelRetryBudgetFromTaskType(runtime.config.taskType),
    ...(runtime.modelRequestAdmission === undefined
      ? {}
      : { modelRequestAdmission: runtime.modelRequestAdmission }),
  };
  return withModelInvocationContext(model, () => layer);
}

export function withModelInvocationContext(
  model: Model,
  createContext: (request: ModelRequest) => ModelInvocationContext,
): Model {
  const wrapped: Model = {
    providerId: model.providerId,
    modelId: model.modelId,
    displayName: model.displayName,
    properties: model.properties,
    requestCapabilities: model.requestCapabilities,
    optionSpecs: model.optionSpecs,
    options: model.options,
    bind(options) {
      return withModelInvocationContext(model.bind(options), createContext);
    },
    generateText(request) {
      return runWithModelInvocationContext(
        { ...getCurrentModelInvocationContext(), ...createContext(request) },
        () => model.generateText(request),
      );
    },
    streamText(request) {
      return runWithModelInvocationContext(
        { ...getCurrentModelInvocationContext(), ...createContext(request) },
        () => model.streamText(request),
      );
    },
  };
  return Object.freeze(wrapped);
}

interface ResolvedAuxiliaryModel {
  model: Model;
  usedAuxiliary: boolean;
}

/**
 * 自定义修改「辅助模型」：把主模型句柄解析成辅助调用的执行句柄。
 *
 * - 未配置辅助模型：原样返回主模型，行为与历史一致。
 * - 已配置且 fallbackToMain 开启（默认）：返回失败退回包装句柄——辅助模型请求失败
 *   （非取消类错误）时用主模型对该请求重试一次。
 * - 已配置但创建失败：fallback 开启时直接退回主模型；关闭时把创建错误抛给调用方。
 *
 * 句柄身份（providerId/modelId/properties）保持辅助模型：WebSearch 的 provider-native
 * 能力判定、WebFetch 的输出预算都按实际配置的辅助模型决定，能力不足的调用由包装层退回主模型。
 */
export function resolveAuxiliaryModel(
  this: AgentRuntimeInternal,
  primaryModel: Model,
): ResolvedAuxiliaryModel {
  const config = this.config.auxiliaryModel;
  const selection = config?.modelSelection;
  if (!selection) return { model: primaryModel, usedAuxiliary: false };
  const fallbackToMain = config?.fallbackToMain !== false;

  let auxiliaryBase: Model;
  try {
    auxiliaryBase = createRuntimeModel(this, { selection });
  } catch (error) {
    if (!fallbackToMain) throw error;
    this.logger?.warn("auxiliary model is unavailable; falling back to main model", {
      providerId: selection.providerId,
      modelId: selection.modelId,
      error: error instanceof Error ? error.message : String(error),
    });
    return { model: primaryModel, usedAuxiliary: false };
  }

  const auxiliary = auxiliaryBase.bind(auxiliaryModelOptions(auxiliaryBase));
  return {
    model: fallbackToMain
      ? createAuxiliaryModelWithFallback(this, auxiliary, primaryModel)
      : auxiliary,
    usedAuxiliary: true,
  };
}

/**
 * 失败退回主模型：Model 句柄的每次请求都是无状态的完整 messages/tools 输入，
 * 因此单次请求失败后用主模型重发同一请求即可，不破坏外层的多步循环状态。
 * 取消类错误（用户 Stop / turn abort）不重试，避免把已取消的请求再打一次。
 */
function createAuxiliaryModelWithFallback(
  runtime: AgentRuntimeInternal,
  auxiliary: Model,
  primary: Model,
): Model {
  const reportFallback = (error: unknown): void => {
    runtime.logger?.warn("auxiliary model request failed; retrying with main model", {
      providerId: auxiliary.providerId,
      modelId: auxiliary.modelId,
      querySource: getCurrentModelInvocationContext()?.metadata?.querySource,
      error: error instanceof Error ? error.message : String(error),
    });
  };

  const generateText = async (request: ModelRequest): Promise<ModelResult> => {
    try {
      return await auxiliary.generateText(request);
    } catch (error) {
      if (isTurnCancellationError(error, request.abortSignal)) throw error;
      reportFallback(error);
      return await primary.generateText(adaptFallbackRequest(request, primary));
    }
  };

  // 流式请求的失败可能发生在迭代中：只有辅助模型**还没有吐任何事件**时才退回，
  // 否则已下发的文本会与主模型结果拼接成重复内容（WebSearch 就是这样消费的）。
  const streamText = async function* (request: ModelRequest): AsyncIterable<ModelEvent> {
    let yieldedAny = false;
    try {
      for await (const event of auxiliary.streamText(request)) {
        yieldedAny = true;
        yield event;
      }
      return;
    } catch (error) {
      if (yieldedAny || isTurnCancellationError(error, request.abortSignal)) throw error;
      reportFallback(error);
    }
    for await (const event of primary.streamText(adaptFallbackRequest(request, primary))) {
      yield event;
    }
  };

  return Object.freeze({
    providerId: auxiliary.providerId,
    modelId: auxiliary.modelId,
    displayName: auxiliary.displayName,
    properties: auxiliary.properties,
    requestCapabilities: auxiliary.requestCapabilities,
    optionSpecs: auxiliary.optionSpecs,
    options: auxiliary.options,
    bind: (options?: ModelOptions) =>
      createAuxiliaryModelWithFallback(runtime, auxiliary.bind(options), primary.bind(options)),
    generateText,
    streamText,
  });
}

/**
 * 退回主模型时收敛请求参数：调用点按辅助模型的 optionSpecs 计算了 reasoningLevel /
 * maxOutputTokens，主模型不一定支持同一档位或预算，原样发送会在 provider 侧再失败一次。
 */
function adaptFallbackRequest(request: ModelRequest, primary: Model): ModelRequest {
  const options = request.options;
  if (!options) return request;
  const reasoningValues = primary.optionSpecs.reasoningLevel.values;
  const reasoningLevel =
    options.reasoningLevel !== undefined && reasoningValues.includes(options.reasoningLevel)
      ? options.reasoningLevel
      : reasoningValues[0];
  const maxOutputTokens = Math.min(
    options.maxOutputTokens ?? primary.optionSpecs.maxOutputTokens.max,
    primary.optionSpecs.maxOutputTokens.max,
  );
  return { ...request, options: { ...options, reasoningLevel, maxOutputTokens } };
}

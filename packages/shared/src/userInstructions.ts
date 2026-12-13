/**
 * 用户自定义指令（个性化）的字节上限，与 CLI adapter 读取 `~/.zcodium/AGENTS.md`
 * 的截断对齐。设置页服务端校验与 UI 计数共用同一数值，两侧改动必须同步
 *（spec：docs/ui/settings-personalization.md）。
 */
export const USER_INSTRUCTIONS_MAX_BYTES = 100 * 1024;

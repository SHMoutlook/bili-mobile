/**
 * 内置登录态（可选）。
 *
 * 默认留空：App 启动后未登录时走「我的 → 登录」扫码登录，Cookie 保存在本机 AsyncStorage。
 * 开发期如果不想每次都扫码，可以临时把 SESSDATA / bili_jct / DedeUserID 填进来，
 * 但填了之后**不要提交到仓库**（等同于把账号完整凭证公开）。
 */
export const DEV_SESSION: Record<string, string> = {};
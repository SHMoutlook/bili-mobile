package expo.modules.bilicookie

import android.webkit.CookieManager
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * 读取系统 WebView 的 CookieManager。
 *
 * 用途：App 内嵌官方登录页（passport.bilibili.com）后，用户的登录态保存在 WebView 的
 * CookieManager 里，其中 SESSDATA 是 HttpOnly，JS 的 document.cookie 读不到，
 * 必须通过原生接口取。
 */
class BiliCookieModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("BiliCookie")

    /** 返回某个 URL 下的 cookie 串（形如 "a=1; b=2"），没有则返回空串 */
    AsyncFunction("getCookie") { url: String ->
      try {
        CookieManager.getInstance().getCookie(url) ?: ""
      } catch (e: Exception) {
        ""
      }
    }

    /** 把内存里的 cookie 刷到磁盘（WebView 关闭后仍保留） */
    AsyncFunction("flush") {
      try {
        CookieManager.getInstance().flush()
      } catch (e: Exception) {
        // ignore
      }
      true
    }
  }
}
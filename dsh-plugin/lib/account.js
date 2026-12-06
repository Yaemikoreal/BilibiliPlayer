/** 账号简况（设计文档 §8 /account）。宿主直连 B站只读接口，失败一律降级。 */
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36'
const NAV = 'https://api.bilibili.com/x/web-interface/nav'
const REL = (uid) => `https://api.bilibili.com/x/relation/stat?vmid=${uid}`

export function normalizeAccount(nav, rel) {
  const d = nav?.data || {}
  const loggedIn = nav?.code === 0 && d.isLogin === true
  if (!loggedIn) return { loggedIn: false }
  return {
    loggedIn: true,
    uname: String(d.uname || ''),
    mid: String(d.mid || ''),
    face: String(d.face || ''),
    level: Number(d.level_info?.current_level) || 0,
    coins: Number(d.money) || 0,
    vip: d.vipStatus === 1,
    fans: Number(rel?.data?.follower) || 0,
    following: Number(rel?.data?.following) || 0,
  }
}

/**
 * @param {number} timeoutMs 单请求硬超时。没有它时接口挂起只能靠 undici 默认的 300 秒兜底，
 *   而宿主每 5 分钟还会再发一次 ⇒ 挂起的请求越积越多。口径与 lib/replies.js 的 8 秒一致。
 */
export async function fetchAccount(cred, fetchImpl = fetch, { timeoutMs = 8000 } = {}) {
  if (!cred?.sessdata) return { loggedIn: false }
  const cookie = `SESSDATA=${cred.sessdata}; bili_jct=${cred.bili_jct || ''}; buvid3=${cred.buvid3 || ''}; DedeUserID=${cred.dedeuserid || ''}`
  const headers = { 'User-Agent': UA, Cookie: cookie, Referer: 'https://www.bilibili.com/' }
  const get = (url) => {
    const signal = typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(timeoutMs) : undefined
    return fetchImpl(url, { headers, signal }).then((r) => r.json()).catch(() => null)
  }
  const nav = await get(NAV)
  const mid = nav?.data?.mid
  const rel = mid ? await get(REL(mid)) : null
  return normalizeAccount(nav, rel)
}

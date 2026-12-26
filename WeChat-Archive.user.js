// ==UserScript==
// @name         微信网页保存助手 · PDF / Markdown / HTML
// @namespace    local.wechat.archive
// @version      1.6.1
// @description  微信公众号文章下载，支持 Alpha派单篇和多选下载、直接保存 PDF、打印、Markdown 媒体包、离线 HTML 和自定义文件名。
// @homepageURL  https://github.com/Ledyce-Lee/WeChat-Archive
// @downloadURL  https://raw.githubusercontent.com/Ledyce-Lee/WeChat-Archive/main/WeChat-Archive.user.js
// @updateURL    https://raw.githubusercontent.com/Ledyce-Lee/WeChat-Archive/main/WeChat-Archive.user.js
// @grant        GM_getValue
// @grant        GM_setValue
// @match        https://mp.weixin.qq.com/*
// @match        https://alphapai-web.rabyte.cn/reading/social-media/account*
// @match        https://alphapai-web.rabyte.cn/reading/social-media/detail*
// @grant        unsafeWindow
// @grant        GM_notification
// @grant        GM_openInTab
// @grant        GM_download
// @run-at       document-start
// @noframes
// @grant        GM_xmlhttpRequest
// @grant        GM_registerMenuCommand
// @connect      qq.com
// @connect      qpic.cn
// @connect      qlogo.cn
// @connect      gtimg.cn
// @connect      weixinbridge.com
// ==/UserScript==

(async function () {
  'use strict';
  const alpha = location.hostname === 'alphapai-web.rabyte.cn';
  const articles = new Map();
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const detail = alpha && location.pathname.endsWith('/detail');
  let token = location.hash.match(/^#wa=([a-f0-9-]{36})$/)?.[1];
  // 微信过渡页有时会重载原文并清除地址片段。只在同一标签页交接一次。
  const handoffKey = 'wechat-archive.pending-navigation';
  let waitingForBody = false;
  if (!alpha) {
    try {
      const pending = sessionStorage.getItem(handoffKey);
      sessionStorage.removeItem(handoffKey);
      if (!token && pending && ownsJob(pending)) token = pending;
    } catch { /* 禁用会话存储时仍可通过原始链接启动。 */ }
    if (token && ownsJob(token)) {
      waitingForBody = true;
      window.addEventListener('pagehide', () => {
        if (!waitingForBody || !ownsJob(token)) return;
        waitingForBody = false;
        try { sessionStorage.setItem(handoffKey,token); } catch {}
      }, {once:true});
    }
  }
  let total = 0;
  let accountId = '';
  let onList = () => {};

  function articleLink(raw, displayed = false) {
    try {
      const url = new URL(raw);
      if (!['http:', 'https:'].includes(url.protocol) || url.host !== 'mp.weixin.qq.com' ||
          url.username || url.password) return;
      url.protocol = 'https:';
      const params = url.searchParams;
      let key;
      if (url.pathname === '/s') {
        const biz = params.get('__biz');
        const mid = params.get('mid');
        const idx = params.get('idx');
        if (!biz || !/^\d+$/.test(mid) || !/^\d+$/.test(idx) || (!displayed && !params.get('sn'))) return;
        key = [biz, mid, idx].join(':');
      } else if (/^\/s\/[a-zA-Z0-9_-]+$/.test(url.pathname)) {
        key = url.pathname;
      } else return;
      url.hash = '';
      return {key, url: webUrl(url.href)};
    } catch {
      return;
    }
  }

  // 微信可能把短链展开为长链，或在已加载的页面上去掉 sn。队列仍以原链接为准。
  function matchesArticle(item) {
    if (alpha || !item?.key || !/^\/s(?:\/|$)/.test(location.pathname)) return false;
    const current = articleLink(location.href, true);
    if (current?.key === item.key) return true;
    const metadata = document.head.querySelector('meta[property="og:url"]')?.content;
    const canonical = document.head.querySelector('link[rel="canonical"]')?.href;
    const keys = [current?.key, articleLink(metadata, true)?.key, articleLink(canonical, true)?.key].filter(Boolean);
    if (!item.key.startsWith('/s/')) {
      // 两个明确的长链编号冲突时，不能仅凭相同的标题自动保存。
      const normalize = key => key.replace(/=+(?=:)/, '');
      const longKey = keys.find(key => !key.startsWith('/s/'));
      if (longKey) return normalize(longKey) === normalize(item.key);
    }
    if (keys.includes(item.key)) return true;
    const clean = text => (text || '').normalize('NFKC').replace(/[\s\u200b\ufeff]+/g, '');
    const title = clean(document.querySelector('#activity-name')?.textContent);
    const account = clean(document.querySelector('#js_name,.rich_media_meta_nickname')?.textContent);
    return !!title && !!account && title === clean(item.title) && account === clean(item.account);
  }

  // 只读取当前公众号主页或详情页自然加载的数据，不保存请求头、正文或登录信息。
  if (alpha) {
    const xhr = unsafeWindow.XMLHttpRequest.prototype;
    const open = xhr.open;
    xhr.open = function(method, target, ...args) {
      const path = String(target).split('?')[0];
      const suffix = detail ? 'detail' : 'account/articles';
      if (path.endsWith('/reading/social/media/wechat/article/' + suffix)) {
        this.addEventListener('load', () => {
          try {
            const json = this.responseType === 'json' ? this.response : JSON.parse(this.responseText);
            const id = new URL(location.href).searchParams.get(detail ? 'articleId' : 'id');
            const list = detail ? [json.data] : json.data?.list;
            if (!id || !Array.isArray(list)) return;
            if (accountId !== id) {
              articles.clear();
              accountId = id;
              total = 0;
            }
            for (const row of list) {
              if (!row || (detail ? row.id : row.accountId) !== id) continue;
              total = detail ? 1 : Number(json.data.total) || 0;
              const link = articleLink(row.url);
              if (link) articles.set(link.key, {
                ...link, title: String(row.title || ''), account: String(row.accountName || ''),
                date: String(row.publishDate || '').slice(0,10)
              });
            }
            onList();
          } catch (error) {
            console.warn('未能读取公众号文章列表', error.message);
          }
        }, {once:true});
      }
      return open.call(this, method, target, ...args);
    };
  }

  if (document.readyState === 'loading') {
    await new Promise(resolve => document.addEventListener('DOMContentLoaded', resolve, {once:true}));
  }

  // 只有控制页发起且与当前文章匹配的任务才能自动导出。
  const active = GM_getValue('wa.active');
  const isWorker = waitingForBody && active?.token === token && ownsJob(token);
  const historyKey = (format, key) => 'wa.result.' + format + '.' + key;

  function ownsJob(id) {
    const job = GM_getValue('wa.active');
    return job?.token === id && job.expires > Date.now();
  }

  async function runArticle() {
    if (!ownsJob(token)) return;
    let result;
    let pause = true;
    let verifying = false;
    try {
      let loadingSince = Date.now();
      let verificationSince = null;
      let mismatchSince = 0;
      while (waitingForBody && ownsJob(token)) {
        const now = Date.now();
        const body = document.querySelector('#js_content, .rich_media_content');
        const ready = body && body.getClientRects().length && getComputedStyle(body).visibility !== 'hidden' &&
          (body.innerText.trim() || body.querySelector('img,video,audio'));
        if (ready && matchesArticle(active)) break;
        if (ready) {
          verificationSince = null;
          if (verifying) {
            verifying = false;
            status('正在核对文章');
          }
          mismatchSince ||= now;
          if (now - mismatchSince >= 2500) throw Error('当前文章与队列中的公众号、标题或文章编号不匹配，已停止保存。');
          await wait(500);
          continue;
        }
        mismatchSince = 0;
        const message = document.body.innerText.slice(0,300);
        const needsCheck = /captcha/i.test(location.pathname) || /环境异常|完成验证|验证码/.test(message);
        if (!needsCheck) {
          verificationSince = null;
          if (verifying) {
            verifying = false;
            status('正在等待正文加载…');
          }
        }
        if (/该内容已被发布者删除|此内容因违规无法查看/.test(message)) {
          pause = false;
          throw Error('文章已删除或不可用');
        }
        if (/访问过于频繁/.test(message)) throw Error('微信提示访问过于频繁，请稍后再试。');
        if (needsCheck) {
          // 微信可能短暂显示验证页，只在连续检测到提示后通知控制页。
          if (verificationSince === null) {
            verificationSince = now;
            loadingSince = now;
          }
          if (!verifying && now - verificationSince >= 1000) {
            verifying = true;
            status('请切换到微信原文页手动验证', true);
          }
          if (now - verificationSince >= 3000 && GM_getValue('wa.notified') !== token) {
            GM_setValue('wa.notified',token);
            if (GM_getValue('wa.notify',true) && typeof GM_notification === 'function') {
              try {
                GM_notification({
                  title:'微信文章需要验证',
                  text:'请切换到已打开的微信原文标签页，按页面提示完成验证。',
                  timeout:12000
                });
              } catch (error) {
                console.warn('桌面通知不可用',error.message);
              }
            }
          }
          if (now - verificationSince >= 15000) {
            throw Error('请在微信原文页手动完成验证，再从该页的下载面板继续。');
          }
        } else if (now - loadingSince >= 15000) {
          result = {state:'失败', note:'正文未就绪，请检查微信原文页。', pause:true, loadFailed:true};
          break;
        }
        await wait(500);
      }
      if (!waitingForBody || !ownsJob(token)) return;
      waitingForBody = false;
      if (!result) {
        verifying = false;
        status('正在整理正文');
        result = await exportBody(active);
      }
    } catch (error) {
      waitingForBody = false;
      result = {state:'失败', note:error.message, pause, verifying};
    }
    if (ownsJob(token)) {
      GM_setValue(historyKey(active.format, active.key), {...result, token});
      if (result.pause && !(result.loadFailed && active.canFallback)) {
        host.hidden = false;
        setupQueue();
        glass.open = !verifying;
        status(result.note);
      }
    }
  }

  async function exportBody(job) {
    const body = document.querySelector('#js_content, .rich_media_content');
    if (!matchesArticle(job) || !body?.getClientRects().length ||
        (!body.innerText.trim() && !body.querySelector('img,video,audio'))) {
      throw Error('当前页还没有显示待下载的正文，请检查原文后继续。');
    }
    const info = fileInfo(document,job);
    const writeFile = (blob,name) => downloadArticle(blob,name,job);
    const warning = await build(job.format, true, writeFile, info);
    return {
      state:job.format === 'pdf' ? '已请求下载' : '完成',
      note:warning, title:info.title, finishedAt:Date.now()
    };
  }

  function downloadArticle(blob, name, job = active) {
    if (!ownsJob(job.token)) throw Error('任务已停止');
    // 在调用下载 API 前标记交接，控制页不再重试这篇文章。
    GM_setValue('wa.saving',job.token);
    if (!ownsJob(job.token)) throw Error('任务已停止');
    // PDF 沿用单篇导出的 download 文件名，避免油猴把 Blob 标识当作文件名。
    if (job.format === 'pdf') return save(blob, name);
    return new Promise((resolve, reject) => {
      GM_download({
        url:blob, name, saveAs:false, conflictAction:'uniquify',
        onload:() => resolve(),
        onerror:e => reject(Error('下载失败，请检查油猴下载权限和文件类型。' + (e?.error || ''))),
        ontimeout:() => reject(Error('下载超时'))
      });
    });
  }

  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;z-index:2147483647;width:max-content;margin:0;padding:0;border:0;background:none';
  const panel = host.attachShadow({mode:'open'});
  const icons = {
    save:'M12 3v12m-5-5 5 5 5-5M4 15v4q0 2 2 2h12q2 0 2-2v-4',
    print:'M6 9V3h12v6M6 17H3V9h18v8h-3M6 14h12v7H6z',
    file:'M14 2H5v20h14V7l-5-5Zm0 0v6h5M8 12h8m-8 4h6',
    bell:'M18 8a6 6 0 0 0-12 0c0 6-3 7-3 9h18c0-2-3-3-3-9M10 20a2.2 2.2 0 0 0 4 0',
    check:'M5 12l4.5 4.5L19 7',
    chevron:'m5 9 7 7 7-7',
    gear:'M10 2h4l.6 2.7 2 .9 2.4-1.4 2.8 2.8-1.4 2.4.9 2 2.7.6v4l-2.7.6-.9 2 1.4 2.4-2.8 2.8-2.4-1.4-2 .9L14 26h-4l-.6-2.7-2-.9L5 23.8 2.2 21l1.4-2.4-.9-2L0 16v-4l2.7-.6.9-2L2.2 7 5 4.2l2.4 1.4 2-.9L10 2ZM16 14a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z',
    settings:'M3 7h4m4 0h10M3 17h10m4 0h4M7 5h4v4H7zM13 15h4v4h-4z',
    md:'M2 5h20v14H2zM6 15V9l3 3 3-3v6m5-6v6m-2-2 2 2 2-2',
    html:'m7 7-5 5 5 5m10-10 5 5-5 5M14 4l-4 16',
    close:'m6 6 12 12M6 18 18 6'
  };
  function icon(key) {
    return `<svg viewBox="${key==='gear' ? '-2 0 28 28' : '0 0 24 24'}" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${icons[key]}"/></svg>`;
  }
  // 浅色用于玻璃和按钮，深色用于文字、选中标记和键盘焦点。
  const themes = {
    蓝:['#489bff','#0862c9'], 青:['#31c6d5','#00717d'], 绿:['#47c98d','#08744e'],
    黄:['#ffcf47','#865b00'], 粉:['#ff8dbf','#b3306c'], 红:['#ff6868','#ba2b38'],
    紫:['#a18aff','#6741c6'], 莓:['#db6495','#a62961'], 橙:['#ff994f','#a44c0b']
  };
  panel.innerHTML = `
    <style>
      :host{all:initial;font:14px/1.45 -apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif;color:#141d2c;color-scheme:light}
      :host([hidden]){display:none!important}
      *{box-sizing:border-box}
      .glass{--hair:1px solid #20354b22;--soft:color-mix(in srgb,var(--tone) 14%,transparent);
        position:relative;isolation:isolate;overflow:hidden;border-radius:32px;backdrop-filter:blur(17px) saturate(155%);
        --tint:color-mix(in srgb,var(--tone) 22%,transparent);
        background:radial-gradient(ellipse 105% 54% at 100% 0,var(--tint),transparent),
          radial-gradient(ellipse 95% 47% at 0 100%,var(--tint),transparent),#f6f9ffaa;
        box-shadow:0 18px 54px #0e244028,0 3px 12px #11203b13,0 0 0 .6px #24355821,
          inset 0 1.6px 1px #fff,inset 1px 0 1px #fffd,inset -1px -1px 1px #fffa,inset 0 -3px 9px #ffffff55}
      .glass:before,.glass:after{position:absolute;content:"";inset:0;border-radius:inherit;pointer-events:none;z-index:-1}
      .glass:before{
        background:linear-gradient(120deg,#ffffff42,transparent 48%,#ffffff19),#ffffff45;
        box-shadow:inset 0 2px 3px #ffffffab,inset 0 -3px 6px #ffffff69,inset 2px 0 7px #ffffff66}
      .glass:after{padding:1.5px;background:linear-gradient(138deg,#fff 3%,#ffffff59 24%,#fff0 42%,#fffb 65%,#fff4 82%,white);
        mask:linear-gradient(black 0 0) content-box,linear-gradient(black 0 0);mask-composite:exclude}
      summary,button,label,select,input{cursor:pointer}
      summary,button,.row,.themes,.options label,.formats{display:flex;align-items:center;gap:9px}
      summary{list-style:none;font-weight:600}
      summary::-webkit-details-marker{display:none}
      .glass:not([open]){border-radius:50%;box-shadow:0 4px 15px #14284424,0 1px 3px #14284418,inset 0 1px 2px white}
      .glass:not([open]) .launcher{width:44px;height:44px;justify-content:center;touch-action:none;cursor:grab}
      .glass:not([open]) .launcher:active{cursor:grabbing}
      .launcher{user-select:none;-webkit-user-select:none}
      .launcher:focus-visible,#gear:focus-visible{outline:2px solid var(--accent);outline-offset:-3px}
      .launcher svg:first-child{color:var(--accent);width:22px;height:22px;stroke-width:2}
      .glass:not([open]) .launcher :is(span,svg:last-child),.glass[open] .launcher svg:first-child{display:none}
      .glass[open] .launcher{padding:17px 18px 10px 22px;font-size:21px;letter-spacing:-.5px}
      .launcher svg:last-child,#gear{width:32px;height:32px;flex:none;border-radius:50%;color:#253854;
        box-shadow:inset 0 1px 1px white,0 2px 5px #14203c14;background:#ffffff87}
      .launcher svg:last-child{margin-left:auto;padding:7px}
      #gear{position:absolute;right:59px;top:17px;padding:6px}
      #gear svg{width:20px;height:20px}
      .launcher:hover svg:last-child,#gear:hover{background:#fff}
      #gear[aria-expanded=true]{color:white;background:var(--accent)}
      #scriptSettings{padding:1px 0}
      .glass.editing section>:not(#scriptSettings):not(.notice):not(output){display:none}
      .glass.editing #gear svg:first-child,.glass:not(.editing) #gear svg:last-child{display:none}
      .glass.editing #gear{background:var(--accent)}
      #scriptSettings .row{min-height:44px;font-size:13px;gap:6px}
      #scriptSettings .row + .row{border-top:var(--hair)}
      #scriptSettings .card{padding:5px 15px}
      #scriptSettings input[type=number]{
        appearance:textfield;flex:none;width:48px;height:28px;padding:0 4px;border:0;border-radius:14px;
        font:inherit;font-weight:600;font-variant-numeric:tabular-nums;line-height:28px;text-align:center;
        color:var(--accent);cursor:text;background:linear-gradient(160deg,#ffffffcf,#ffffff40),var(--soft);
        box-shadow:inset 0 1px 1px #fff,inset 0 -1px 2px #254d7310,0 1px 4px #17304d12;
        transition:box-shadow .15s}
      #scriptSettings input[type=number]::-webkit-inner-spin-button,
      #scriptSettings input[type=number]::-webkit-outer-spin-button{appearance:none;margin:0}
      #scriptSettings input[type=number]:hover{box-shadow:inset 0 1px 1px white,0 0 0 2px var(--soft)}
      #scriptSettings input[type=number]:focus{outline:2px solid var(--accent);outline-offset:1px;background:#ffffffdb}
      #scriptSettings .switch{appearance:none;width:38px;height:23px;border-radius:22px;padding:2px;background:#bdc6d1;transition:background .16s}
      #scriptSettings .switch:before{content:"";display:block;background:white;width:19px;height:19px;border-radius:50%;box-shadow:0 1px 4px #17304d44;transition:transform .18s}
      #scriptSettings .switch:checked{background:var(--accent)}
      #scriptSettings .switch:checked:before{transform:translateX(15px)}
      #modeNote{margin:-2px 0 8px}
      #scriptSettings .subtitle{color:#56667a;font-size:12px;margin:14px 0 5px 6px;font-weight:600}
      #scriptSettings .swatches{padding:8px 0 6px}
      #scriptSettings .swatches + .row{border-top:var(--hair)}
      #scriptSettings .card{margin-top:0}
      .notice{display:flex;align-items:center;gap:10px;color:#87430b;border-radius:16px;background:#fff3d8;
        padding:12px 14px;margin:6px 0 10px;box-shadow:inset 0 0 0 1px #e3a34947;font-size:13px;font-weight:600}
      .notice svg{width:20px;height:20px;flex:none}
      .glass.attention:not([open]) .launcher:after{content:"";position:absolute;right:5px;top:4px;width:10px;height:10px;
        border-radius:50%;background:#ff692f;box-shadow:0 0 0 2px white}
      .glass.attention:not([open]){box-shadow:0 0 0 2px #ff9d4c,0 3px 12px #ef8f4680}
      .glass[open] section{padding:0 19px 18px}
      .glass[open] .launcher{padding-left:21px}
      .scope{padding:0 12px;margin:5px 0 10px;border-radius:16px;background:#ffffff90;height:44px}
      #resetPosition{height:30px;flex:none;padding:0 13px;color:var(--accent);font-size:13px}
      section{width:min(373px,calc(100vw - 32px));max-height:calc(100dvh - 102px);overflow:auto;
        padding:0 23px 22px;scrollbar-width:thin;overscroll-behavior:contain}
      .library section,.glass.editing section,section:has(#tools:not([hidden]) #paste:not([hidden])){height:570px}
      .row{justify-content:space-between;min-height:38px}
      button,select{color:inherit;font:inherit;background:none;border:0}
      select{appearance:none;padding:3px 17px 3px 0;text-align:right;color:#32445a;
        background:linear-gradient(45deg,transparent 47%,currentColor 50% 65%,transparent 68%) right 5px center/6px 6px no-repeat,
          linear-gradient(-45deg,transparent 47%,currentColor 50% 65%,transparent 68%) right center/6px 6px no-repeat}
      input{accent-color:var(--accent);margin:0}
      .themes{justify-content:space-between;gap:7px;flex-wrap:wrap;padding:7px 3px}
      .themes input{appearance:none;width:22px;height:22px;border-radius:50%;
        background:radial-gradient(ellipse 65% 46% at 35% 18%,#fff9,transparent),linear-gradient(145deg,#fff3,transparent 55%),var(--dot);
        box-shadow:inset 0 1px 2px #fffb,inset 0 -2px 3px #11223826,0 2px 4px #11223820;transition:transform .18s}
      .themes input:hover{transform:scale(1.09)}
      .themes input:checked{outline:2px solid var(--dot);outline-offset:2px}
      .themes input:focus-visible{box-shadow:0 0 0 6px #fff}
      .card,.settings{background:#ffffff91;box-shadow:inset 0 1px 1px #fffe,0 1px 5px #16355f0d;
        border-radius:18px;margin-top:8px;padding:0 15px}
      .settings[open]{padding-bottom:12px}
      .settings>summary{height:46px}
      .settings>summary svg{width:18px;height:18px}
      .options{display:grid;grid-template-columns:1fr 1fr;gap:12px 16px;margin:12px 0}
      :is(.options,.item) input{appearance:none;display:grid;place-items:center;width:19px;height:19px;border:1.2px solid #425c7a66;border-radius:50%;background:#fff2}
      :is(.options,.item) input:checked{background:var(--accent);border-color:transparent}
      :is(.options,.item) input:checked:after{content:"";width:4px;height:9px;border:solid white;border-width:0 2px 2px 0;transform:translateY(-1px) rotate(45deg)}
      small,output{display:block;color:#394b63;overflow-wrap:anywhere;font-size:12px;line-height:1.55}
      .formats{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));position:relative;isolation:isolate;
        margin:6px 0 0;padding:4px;gap:0;height:44px;border-radius:22px;background:#223d6012;
        box-shadow:inset 0 1px 3px #1e375418,0 1px 1px #fffa}
      .formats:before{content:"";position:absolute;inset:4px auto 4px 4px;width:calc((100% - 8px)/3);border-radius:18px;
        background:linear-gradient(#fff,#fffffff0);box-shadow:0 2px 7px #12243a24,inset 0 1px 1px #fff;
        transition:transform .22s cubic-bezier(.25,.85,.25,1)}
      .formats:has([value=md]:checked):before{transform:translateX(100%)}
      .formats:has([value=html]:checked):before{transform:translateX(200%)}
      .formats label{min-width:0;display:grid;place-items:center;height:36px;font-size:clamp(11px,3.5vw,13px);
        font-weight:600;border-radius:18px;position:relative;transition:color .15s}
      .formats input{position:absolute;inset:0;opacity:0;width:100%;height:100%}
      .formats label:has(:checked){color:var(--accent)}
      .formats label:has(:focus-visible){outline:2px solid var(--accent)}
      .settings summary{font-weight:550;min-height:28px}
      .settings summary svg{color:var(--accent)}
      @media(prefers-reduced-motion:reduce){*,*:before,*:after{transition:none!important}}
      .settings summary:after{content:"";width:7px;height:7px;border:solid currentColor;border-width:0 1.6px 1.6px 0;transform:rotate(45deg);margin:-4px 5px 0 auto}
      .settings[open]>summary:after{transform:rotate(225deg);margin-top:4px}
      .settings[open]>summary{margin-bottom:7px}
      .image-rules{margin:8px 0}
      .image-rules summary{font-size:13px}
      .image-rules .options{gap:10px 5px;font-size:13px;margin-top:6px}
      .image-rules label{display:flex;gap:6px;align-items:center}
      .settings .row{font-size:13px;min-height:34px}
      .settings small{margin-top:6px}
      input[type=range]{appearance:none;width:42%;height:5px;border-radius:5px;background:linear-gradient(to right,var(--accent) var(--fill),#27334926 var(--fill))}
      input[type=range]::-webkit-slider-thumb{appearance:none;width:22px;height:22px;border-radius:50%;background:white;box-shadow:0 1px 5px #23426045}
      .actions{display:flex;gap:10px;margin-top:18px}
      button{flex:1;justify-content:center;height:44px;font-weight:600;border-radius:24px;transition:transform .18s;
        background:linear-gradient(135deg,#fffa,#ffffff40);box-shadow:inset 0 1px 2px #fff,0 2px 6px #17304d19,0 0 0 .5px #20344e14}
      button.primary{color:var(--ink);background:linear-gradient(175deg,#fff3,transparent 48%,#0015370d),var(--fill-button);
        box-shadow:inset 0 1.5px 2px #fffa,inset 0 -1px 2px #081d4b30,0 4px 12px color-mix(in srgb,var(--accent) 24%,transparent)}
      button:enabled:hover{transform:translateY(-1px);filter:brightness(1.05)}
      button:enabled:active{transform:scale(.97)}
      button:disabled{opacity:.55;cursor:progress}
      output:not(:empty){padding:10px 13px;margin-top:10px;border-radius:14px;background:#fff9}
      [hidden]{display:none!important}
      @media(prefers-reduced-transparency:reduce){.glass{background:#f5f8fd;backdrop-filter:none}.glass:before{display:none}}
    </style>
    <details class="glass${alpha && !detail ? ' library' : ''}">
    <summary class="launcher">${icon('save')}<span></span>${icon('close')}</summary>
    <button id="gear" aria-label="脚本设置" title="脚本设置" aria-controls="scriptSettings" aria-expanded="false">${icon('gear')}${icon('check')}</button>
    <section>
    <div class="notice" role="alert" hidden>${icon('bell')}<span>微信需要验证，请切换到已打开的原文页。</span></div>
    <div id="scriptSettings" hidden>
    <div class="subtitle">下载与提醒</div>
    <div class="card">
    <label class="row">原文打开方式<select id="openMode" aria-describedby="modeNote">
      <option value="auto">自动</option>
      <option value="foreground">打开文章页面</option>
      <option value="background">在后台打开</option>
    </select></label>
    <small id="modeNote"></small>
    <label class="row">单次下载上限（篇）<input type="number" id="limit" min="1" step="1" required></label>
    <label class="row" id="delay">每篇间隔（秒，浮动±0.5）<input type="number" min="1" max="3600" required></label>
    <label class="row">微信验证桌面提醒<input type="checkbox" class="switch" id="notify"></label>
    </div>
    <div class="subtitle">外观</div>
    <div class="card">
    <div class="swatches">主题色<div class="themes" role="radiogroup" aria-label="主题色">
      ${Object.entries(themes).map(([key,color])=>`<input type="radio" name="theme" value="${key}" style="--dot:${color[0]}" aria-label="${key}色" title="${key}色">`).join('')}
    </div></div>
    <div class="row">悬浮按钮<button id="resetPosition">恢复默认位置</button></div>
    </div>
    <div class="subtitle">导出选项</div>
    <details class="settings filename"><summary>${icon('file')}文件名</summary>
    <div class="options">
    <label><input type="checkbox" id="date">发布日期</label>
    <label><input type="checkbox" id="account">公众号名称</label>
    <label><input type="checkbox" id="author">作者名称</label>
    <label><input type="checkbox" id="title">文章标题</label></div>
    <small aria-label="文件名预览" aria-live="polite"></small></details>
    <details class="settings"><summary>${icon('settings')}PDF 下载设置</summary>
    <label class="row">排版<select id="compact"><option value="1">紧凑</option><option value="0">标准</option></select></label>
    <label class="row">页面清晰度<select id="dpi"><option value="96">轻量 · 96 dpi</option><option value="144">标准 · 144 dpi</option><option value="192">高清 · 192 dpi</option><option value="240">精细 · 240 dpi</option></select></label>
    <label class="row">JPEG 质量 <input id="quality" type="range" min="40" max="100" step="1"><span id="percent"></span></label>
    <label class="row">页边距<select id="margin"><option value="8">窄 · 8 mm</option><option value="15">标准 · 15 mm</option><option value="22">宽 · 22 mm</option></select></label>
    <details class="image-rules"><summary>图片过滤</summary>
    <div class="options">
    <label><input type="checkbox" id="headerGif">隐藏页首动图</label>
    <label><input type="checkbox" id="decor">隐藏装饰和阴影</label>
    <label><input type="checkbox" id="avatar">隐藏作者头像</label>
    <label><input type="checkbox" id="footerQr">隐藏文末二维码</label>
    </div></details>
    <small>A4 图片型 PDF。复制文字请用「打开打印」。</small></details>
    </div>
    <div class="formats" role="radiogroup" aria-label="导出格式">
    <label><input type="radio" name="format" value="pdf" checked>PDF</label>
    <label><input type="radio" name="format" value="md">Markdown</label>
    <label><input type="radio" name="format" value="html">HTML</label>
    </div>
    <label class="row scope">保存范围<select aria-label="保存范围"><option value="page">整个网页</option><option value="article">仅文章正文</option></select></label>
    <div class="actions">
    <button class="primary" value="pdf">${icon('save')}保存 PDF</button>
    <button value="print">${icon('print')}打开打印</button>
    </div><output aria-live="polite"></output></section></details>`;
  const glass = panel.querySelector('.glass');
  const launcher = glass.querySelector('.launcher');
  const gear = glass.querySelector('#gear');
  const preferences = glass.querySelector('#scriptSettings');
  const action = alpha ? (detail ? '下载文章' : '选择文章') : '保存网页';
  launcher.querySelector('span').textContent = action;

  const openMode = preferences.querySelector('#openMode');
  function syncMode() {
    openMode.value = GM_getValue('wa.openMode','auto');
    if (!openMode.value) openMode.value = 'auto';
    preferences.querySelector('#modeNote').textContent = {
      auto:'先在后台打开，正文加载失败时改用前台。',
      foreground:'切换到微信原文，方便查看加载情况和手动验证。',
      background:'不切换到微信原文。加载失败时暂停队列。'
    }[openMode.value];
  }
  syncMode();
  openMode.onchange = () => {
    GM_setValue('wa.openMode', openMode.value);
    syncMode();
  };

  function showSettings(open) {
    if (open) syncMode();
    preferences.hidden = !open;
    glass.classList.toggle('editing',open);
    launcher.querySelector('span').textContent = open ? '脚本设置' : action;
    gear.title = open ? '完成设置' : '脚本设置';
    gear.setAttribute('aria-label',gear.title);
    gear.setAttribute('aria-expanded', String(open));
    glass.querySelector('section').scrollTop = 0;
  }
  gear.onclick = () => showSettings(preferences.hidden);
  preferences.addEventListener('toggle', event => {
    if (event.target.open && !preferences.hidden) event.target.scrollIntoView({block:'nearest'});
  }, true);
  glass.addEventListener('toggle', () => {
    launcher.title = glass.open ? '收起面板' : action + '（可拖动）';
    launcher.setAttribute('aria-label', glass.open ? '收起面板' : action);
    if (!glass.open) showSettings(false);
  });
  launcher.title = action + '（可拖动）';
  launcher.setAttribute('aria-label',action);
  glass.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !glass.open) return;
    event.stopPropagation();
    if (!preferences.hidden) {
      showSettings(false);
      gear.focus();
    } else {
      glass.open = false;
      launcher.focus();
    }
  });

  // 记录按钮在可移动范围中的比例。展开、收起和窗口缩放时都保留这个锚点。
  let position = GM_getValue('wa.position',null);
  const inset = 10;
  function placePanel() {
    if (!position) {
      host.style.inset = 'auto 16px 32px auto';
      host.style.translate = 'none';
      return;
    }
    // 百分比定位相对视口，位移相对面板自身，无需在展开后测量和二次定位。
    const x = position.x * 100;
    const y = position.y * 100;
    const left = `calc(${x}% + ${inset * (1 - 2 * position.x)}px)`;
    const top = `calc(${y}% + ${inset * (1 - 2 * position.y)}px)`;
    host.style.inset = `${top} auto auto ${left}`;
    host.style.translate = `-${x}% -${y}%`;
  }
  glass.querySelector('#resetPosition').onclick = () => {
    position = null;
    GM_setValue('wa.position',null);
    placePanel();
  };

  let drag = null;
  let moved = false;
  launcher.onpointerdown = event => {
    moved = false;
    if (glass.open || !event.isPrimary || event.button !== 0) return;
    const rect = launcher.getBoundingClientRect();
    drag = {id:event.pointerId, x:event.clientX, y:event.clientY, rect};
    launcher.setPointerCapture(event.pointerId);
  };
  launcher.onpointermove = event => {
    if (event.pointerId !== drag?.id) return;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    if (!moved && Math.hypot(dx,dy) < 5) return;
    moved = true;
    const rangeX = document.documentElement.clientWidth - drag.rect.width - 2*inset;
    const rangeY = window.innerHeight - drag.rect.height - 2*inset;
    position = {
      x:Math.min(1, Math.max(0, (drag.rect.left + dx - inset) / Math.max(1,rangeX))),
      y:Math.min(1, Math.max(0, (drag.rect.top + dy - inset) / Math.max(1,rangeY)))
    };
    placePanel();
  };
  launcher.onlostpointercapture = event => {
    if (event.pointerId !== drag?.id) return;
    drag = null;
    if (moved) GM_setValue('wa.position',position);
  };
  launcher.onclick = event => {
    if (moved && event.detail) event.preventDefault();
    moved = false;
  };

  const saveButton = panel.querySelector('.primary');
  for (const option of panel.querySelectorAll('[name=format]')) {
    option.onchange = () => {
      const format = option.value;
      panel.querySelector('[value=print]').hidden = format!=='pdf';
      saveButton.value = format;
      saveButton.lastChild.textContent = {pdf:'保存 PDF',md:'保存 Markdown 媒体包 (.zip)',html:'保存离线 HTML'}[format];
      panel.querySelector('output').textContent = '';
    };
  }
  function applyTheme(key) {
    const [tone,accent] = themes[key];
    glass.style.setProperty('--tone',tone);
    glass.style.setProperty('--accent',accent);
    glass.style.setProperty('--fill-button', key==='黄' ? tone : 'color-mix(in srgb,var(--accent) 82%,var(--tone))');
    glass.style.setProperty('--ink',key==='黄' ? '#493000' : '#fff');
  }
  const storedTheme = GM_getValue('theme','蓝');
  const selectedTheme = Object.hasOwn(themes,storedTheme) ? storedTheme : '蓝';
  for (const radio of panel.querySelectorAll('[name=theme]')) {
    radio.checked = radio.value===selectedTheme;
    radio.onchange = () => {
      applyTheme(radio.value);
      GM_setValue('theme',radio.value);
    };
  }
  applyTheme(selectedTheme);
  const notify = preferences.querySelector('#notify');
  notify.checked = GM_getValue('wa.notify',true);
  notify.onchange = () => GM_setValue('wa.notify',notify.checked);
  const settings = {compact:1,dpi:144,quality:86,margin:15};
  for (const [key,initial] of Object.entries(settings)) {
    const input = panel.querySelector('#'+key);
    input.value = GM_getValue('pdf_'+key,initial);
    if (!input.value) input.value=initial;
    function update() {
      settings[key] = Number(input.value);
      glass.style.setProperty('--fill',((settings.quality-40)/60*100)+'%');
      panel.querySelector('#percent').textContent = settings.quality+'%';
    }
    update();
    input.oninput = update;
    input.onchange = () => GM_setValue('pdf_'+key,settings[key]);
  }
  for (const input of panel.querySelectorAll('.image-rules input')) {
    const key = 'pdf_'+input.id;
    input.checked = GM_getValue(key, input.id === 'headerGif' || input.id === 'decor');
    settings[input.id] = input.checked;
    input.onchange = () => {
      settings[input.id] = input.checked;
      GM_setValue(key,input.checked);
    };
  }
  document.body.append(host);
  placePanel();
  function status(message, verifying = false) {
    panel.querySelector('output').textContent = message;
    if (isWorker && ownsJob(token)) GM_setValue('wa.progress',{token,message,verifying});
  }
  GM_registerMenuCommand('显示或隐藏保存面板', () => {
    host.hidden = !host.hidden;
    panel.querySelector('details').open = true;
  });

  const fields = [...panel.querySelectorAll('.filename input[type=checkbox]')];
  for (const field of fields) {
    field.checked = isWorker && active.filenameFields
      ? active.filenameFields.includes(field.id)
      : GM_getValue('filename_'+field.id,field.id!=='author');
  }
  if (!fields.some(field=>field.checked)) panel.querySelector('#title').checked = true;

  function publicationDate(root) {
    const time = root.querySelector('#publish_time');
    const raw = time?.textContent.trim() || '';
    const numeric = raw.match(/(\d{4})[年./-]\s*(\d{1,2})[月./-]\s*(\d{1,2})/);
    if (numeric) {
      const [,year,month,day] = numeric;
      return year+month.padStart(2,'0')+day.padStart(2,'0');
    }
    if (/[a-z]{3,}/i.test(raw) && /\b\d{4}\b/.test(raw)) {
      const parsed = new Date(raw);
      if (Number.isFinite(parsed.getTime())) {
        return String(parsed.getFullYear())+String(parsed.getMonth()+1).padStart(2,'0')+String(parsed.getDate()).padStart(2,'0');
      }
    }
    // 微信有时只显示“昨天”或时分，优先找文章自带的绝对时间。
    const iso = time?.getAttribute('datetime') || root.querySelector('meta[property="article:published_time"]')?.content;
    if (iso && /^\d{4}-\d{2}-\d{2}/.test(iso)) return iso.slice(0,10).replaceAll('-','');
    for (const script of root.querySelectorAll('script:not([src])')) {
      const epoch = script.textContent.match(/\bvar\s+(?:ct|create_time)\s*=\s*["']?(\d{10})\b/);
      if (epoch) {
        return new Date(Number(epoch[1])*1000).toLocaleDateString('sv-SE',{timeZone:'Asia/Shanghai'}).replaceAll('-','');
      }
    }
    return '';
  }

  function fileInfo(root = document, job = isWorker ? active : null) {
    const heading = root.querySelector('#activity-name');
    const title = (root === document ? heading?.innerText : heading?.textContent)?.trim() || job?.title ||
      root.querySelector('title')?.textContent.trim() || '';
    const account = root.querySelector('#js_name')?.textContent.trim() ||
      root.querySelector('.rich_media_meta_nickname')?.textContent.trim() || job?.account || '';
    const author = root.querySelector('#js_author_name')?.textContent.trim() ||
      root.querySelector('meta[name="author"]')?.content.trim() || '';
    const selected = job?.filenameFields ?? fields.filter(field=>field.checked).map(field=>field.id);
    const values = {account,author,title};
    if (selected.includes('date')) values.date = publicationDate(root) || job?.date?.replaceAll('-','') || '';
    const parts = selected.map(key=>values[key] || '');
    const safe = parts.map(value => value.replace(/[\\/:*?"<>|\x00-\x1f]/g,'_')
      .replace(/\s+/g,' ').trim().replace(/[. ]+$/,'')).filter(Boolean).join('-');
    // 以 UTF-8 字节数控制中文长标题的长度，预留扩展名和浏览器重名后缀。
    let name = '';
    const encoder = new TextEncoder();
    for (const char of safe) {
      if (encoder.encode(name+char).length>230) break;
      name += char;
    }
    return {title:title || '微信网页',name:name.replace(/[. ]+$/,'')};
  }

  function preview() {
    if (!alpha) panel.querySelector('.filename small').textContent = fileInfo().name || '未找到所选信息，请换选其他字段。';
  }
  preview();
  panel.querySelector('details').addEventListener('toggle',preview);
  for (const input of fields) {
    input.onchange = () => {
      if (!fields.some(field=>field.checked)) {
        input.checked = true;
        status('文件名至少保留一项。');
        return;
      }
      status('');
      GM_setValue('filename_'+input.id,input.checked);
      preview();
    };
  }

  function webUrl(raw, base = location.href) {
    if (!raw || !raw.trim()) return '';
    try {
      const url = new URL(raw, base);
      if (!/^https?:$/.test(url.protocol) || url.username || url.password) return '';
      for (const key of ['poc_token','pass_ticket','key','uin','token','appmsg_token','wx_header']) {
        if (url.searchParams.has(key)) url.searchParams.delete(key);
      }
      return url.href;
    } catch { return ''; }
  }

  function assetUrl(raw, base = location.href) {
    if (!raw) return '';
    try {
      const url = new URL(raw, base);
      if (url.protocol === 'data:' || url.protocol === 'blob:') return url.href;
      if (!/^https?:$/.test(url.protocol)) return '';
      url.hash = '';
      return url.href;
    } catch { return ''; }
  }

  // Chrome 在隐藏标签页中可能一直挂起 decode()。load 事件后可直接读取尺寸并绘制。
  function loadImage(src) {
    return new Promise((resolve,reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(Error('图片加载失败'));
      image.src = src;
    });
  }

  async function readAsset(url, kind) {
    const remote = /^https?:/.test(url);
    let blob;
    if (remote && /(^|\.)(qq\.com|qpic\.cn|qlogo\.cn|gtimg\.cn|weixinbridge\.com)$/i.test(new URL(url).hostname)) {
      blob = await new Promise((resolve,reject) => {
        GM_xmlhttpRequest({
          method:'GET', url, responseType:'blob', timeout:45000, anonymous:true,
          headers:{Referer:'https://mp.weixin.qq.com/'},
          onload:r => r.status === 200 ? resolve(r.response) : reject(Error('HTTP '+r.status)),
          onerror:() => reject(Error('网络错误')), ontimeout:() => reject(Error('超时')),
          onabort:() => reject(Error('已中止'))
        });
      });
    } else {
      const response = await fetch(url,{credentials:'omit',signal:AbortSignal.timeout(45000)});
      if (!response.ok) throw Error('媒体请求失败');
      blob = await response.blob();
    }
    if (!blob?.size) throw Error('空文件');
    let type = blob.type.split(';')[0].toLowerCase();
    if (!type || type === 'application/octet-stream') {
      const bytes = new Uint8Array(await blob.slice(0,16).arrayBuffer());
      const sig = String.fromCharCode(...bytes);
      if (sig.startsWith('GIF8')) type = 'image/gif';
      else if (sig.slice(1,4)==='PNG') type = 'image/png';
      else if (bytes[0]===255 && bytes[1]===216) type = 'image/jpeg';
      else if (sig.slice(8,12)==='WEBP') type = 'image/webp';
      else if (sig.slice(4,8)==='ftyp') type = kind+'/mp4';
      else if (sig.startsWith('ID3') || (bytes[0]===255 && bytes[1]>=224)) type = 'audio/mpeg';
      blob = blob.slice(0,blob.size,type);
    }
    if (!type.startsWith(kind+'/') || /mpegurl/i.test(type)) throw Error('媒体格式无效');
    if (kind==='image') {
      const probe = await loadImage(await dataURL(blob));
      // SVG 作为独立附件打开时可能执行脚本，统一保存为静态 PNG。
      if (type==='image/svg+xml') {
        const canvas = document.createElement('canvas');
        canvas.width = Math.min(4096,probe.naturalWidth || 300);
        canvas.height = Math.min(4096,probe.naturalHeight || 150);
        canvas.getContext('2d').drawImage(probe,0,0,canvas.width,canvas.height);
        return new Promise((resolve,reject) => canvas.toBlob(
          png => png ? resolve(png) : reject(Error('图形转换失败'))
        ));
      }
    }
    return blob;
  }

  function dataURL(blob) {
    return new Promise((resolve,reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
  }

  const css = `
    body{max-width:720px;margin:auto;padding:26px 18px;color:#202427;font:16px/1.75 system-ui;overflow-wrap:anywhere}
    img,video,table,audio{max-width:100%;height:auto} img{vertical-align:middle}
    h1{font-size:1.55em;line-height:1.4} a{color:#206691} p{margin:.8em 0}
    table{border-collapse:collapse}td,th{padding:5px;border:1px solid #bbb}
    pre{white-space:pre-wrap;word-break:break-word;background:#f5f6f7;padding:12px}
    blockquote{margin:1em 0;border-left:3px solid #ccc;padding-left:1em}
    @page{size:A4;margin:16mm}
    @media print{body{padding:0;print-color-adjust:exact}img{max-height:255mm;object-fit:contain}
      img,tr{break-inside:avoid}h1,h2,h3{break-after:avoid}}
  `;

  // 依据网页的用途标记过滤，不能凭图片像素数或正方形比例判断头像。
  function skipPdfDecoration(node) {
    const hide = (settings.headerGif && node.matches('[data-header-gif]')) ||
      (settings.decor && node.matches('[data-intro-decoration],[data-shadow],[data-decoration]')) ||
      (settings.avatar && node.matches('[data-intro-avatar],[data-avatar],img.avatar,img[alt="头像"],img[alt="作者头像"]')) ||
      (settings.footerQr && node.matches('[data-footer-qr],img[alt="关注公众号二维码"],img[alt="公众号二维码"]'));
    return hide && !node.textContent.trim() && !node.querySelector('table,[data-image-slot],[data-figure]');
  }

  // 未挂载的微信 HTML 没有布局盒。优先使用声明的显示尺寸，不把 data-w 原图宽度当作版面宽度。
  function pdfImageStyle(node, image, view) {
    const width = image.style.width || node.style.width || node.getAttribute('_width') || node.getAttribute('width') || '';
    const height = node.style.height || node.getAttribute('height') || '';
    const length = value => /^\d+(?:\.\d+)?$/.test(value) ? value+'px' : value;
    if (width && width !== 'auto') image.style.width = length(width);
    if (height && height !== 'auto') image.style.height = length(height);
    for (const prop of ['objectFit','objectPosition','borderRadius','verticalAlign','margin']) {
      if (node.style[prop]) image.style[prop] = node.style[prop];
    }
    if (node.style.maxWidth) image.style.maxWidth = 'min(100%, '+node.style.maxWidth+')';
    if (node.style.maxHeight) image.style.maxHeight = 'min(var(--page-height, 255mm), '+node.style.maxHeight+')';
    if (view.display === 'inline-block') image.style.display = 'inline-block';
    if (node.closest('[data-intro-avatar],[data-avatar],.avatar') || node.matches('img[alt="头像"],img[alt="作者头像"]')) {
      image.classList.add('avatar');
    }
  }

  function pdfBlockStyle(node, el) {
    const style = node.style;
    if (node.id === 'meta_content') el.classList.add('byline');
    if (node.hasAttribute('data-figure') || node.localName === 'figure') el.classList.add('figure-group');
    if (node.hasAttribute('data-intro-card')) el.classList.add('intro-card');
    if (node.hasAttribute('data-figure-title')) el.classList.add('chart-title');
    if (node.hasAttribute('data-figure-source')) el.classList.add('chart-source');
    if (['flex','inline-flex','inline-block','block'].includes(style.display)) el.style.display = style.display;
    for (const prop of ['width','maxWidth','flex','flexDirection','flexWrap','justifyContent','alignItems',
                        'alignSelf','gap','border','borderRadius','verticalAlign','fontStyle']) {
      if (style[prop] && !/url\(|var\(/i.test(style[prop])) el.style[prop] = style[prop];
    }
    // 不照搬网页滚动区域的定高和裁切，否则跨页的正文会消失。
    if (node.matches('[data-intro-avatar],[data-avatar],[data-intro-decoration],[data-shadow]')) {
      el.style.height = style.height;
      el.style.overflow = style.overflow;
      el.style.opacity = style.opacity;
    }
    if (!settings.compact || node.closest('[data-intro], [data-shadow]') ||
        style.display.includes('flex') || node.parentElement?.style?.display.includes('flex')) {
      el.style.margin = style.margin;
      el.style.padding = style.padding;
      el.style.lineHeight = style.lineHeight;
    }
    if (node.hasAttribute('data-figure-title') && settings.decor) el.style.marginBottom = '0';
  }

  const pdfCSS = `
    body *{box-sizing:border-box;max-width:100%;min-width:0}
    h1{font-size:1.45em;line-height:1.4;margin:.25em 0 .55em}
    .byline{font-size:14px;color:#6d737a;line-height:1.6;margin:0 0 16px}
    .byline em{font-style:normal}
    .byline span:empty,.byline div:empty{display:none}
    .intro-card,.figure-group{break-inside:avoid}
    .intro-card{max-width:100%!important}
    .intro-card img,img.avatar{margin:0!important}
    img.avatar{max-width:min(100%,80px)!important;max-height:80px!important;object-fit:cover}
    .figure-group p{margin:0}
    .figure-group .chart-title,.figure-group .chart-source{line-height:1.55}
    .figure-group .chart-source{margin-bottom:5px}
    .figure-group img.chart{margin:3px auto!important}
  `;

  async function build(format, articleOnly, writeFile = save, info = null) {
    const pdf = format === 'pdf' || format === 'print';
    const root = document;
    const content = root.querySelector('#js_content') || root.querySelector('article,.rich_media_content');
    if (/captcha/.test(location.pathname) || (!content && /环境异常|完成验证后即可继续访问|该内容已被发布者删除/.test(document.body.innerText.slice(0,300)))) {
      throw Error('当前未显示文章，请等微信验证通过、正文出现后再保存。');
    }
    if (content && getComputedStyle(content).visibility==='hidden') throw Error('正文还在加载，请稍后再试。');
    if (articleOnly && !content) throw Error('未找到正文，请选择整个网页。');
    const {title,name} = info || fileInfo();
    if (!name) throw Error("未找到所选信息，请换选其他文件名字段。");
    const pageUrl = new URL(location.href);
    if (token) pageUrl.hash = '';
    if (pageUrl.pathname==='/s' && pageUrl.searchParams.has('sn')) {
      for (const key of [...pageUrl.searchParams.keys()]) {
        if (!['__biz','mid','idx','sn'].includes(key)) pageUrl.searchParams.delete(key);
      }
    } else if (pageUrl.pathname.startsWith('/s/')) pageUrl.search = '';
    const source = webUrl(pageUrl.href);
    const doc = document.implementation.createHTMLDocument(title);
    const style = doc.createElement('style');
    style.textContent = pdf ? css + pdfCSS : css;
    doc.head.append(style);
    const zip = format==='md' ? new JSZip() : null;
    const jobs = new Map();
    const missing = [];
    function link(label, url) {
      const a = doc.createElement('a');
      a.textContent = label;
      a.href = webUrl(url,source) || source;
      return a;
    }
    function queue(element, kind, raw, alt, label) {
      const url = assetUrl(raw,source);
      if (!url || /\.m3u8(?:\?|$)/i.test(url)) {
        missing.push(label);
        element.replaceWith(link(label+'（查看原文）',source));
        return;
      }
      if (!jobs.has(url)) jobs.set(url,{url,kind,alt:assetUrl(alt,source),targets:[],index:jobs.size+1,label});
      jobs.get(url).targets.push(element);
    }
    // 在独立文档重建可读内容，不复制事件、表单值或页面脚本。
    function copy(node,parent) {
      if (node.nodeType===3) { parent.append(node.data); return; }
      if (node.nodeType!==1 || node===host || node.matches('script,style,link,meta,template,noscript,input,textarea,select,button,object,embed,source,track')) return;
      const tag = node.localName;
      if (pdf && skipPdfDecoration(node)) return;
      const lazy = tag==='img' && node.hasAttribute('data-src') && content?.contains(node);
      const view = getComputedStyle(node);
      if (node.hidden || !view) return;
      if (!lazy && node !== content && (view.display==='none' || view.visibility==='hidden' || view.position==='fixed')) return;
      if (tag==='img' || tag==='canvas' || tag==='svg') {
        const image = doc.createElement('img');
        image.alt = node.getAttribute('alt') || '';
        const width = node.getBoundingClientRect().width;
        if (width>1) image.style.width = Math.ceil(width)+'px';
        if (view.display==='block') {
          image.style.display='block';
          image.style.margin='1em auto';
        }
        if (pdf) pdfImageStyle(node,image,view);
        parent.append(image);
        let raw = node.getAttribute('data-src') || node.getAttribute('data-original') || node.currentSrc || node.getAttribute('src');
        if (tag==='canvas') { try { raw = node.toDataURL(); } catch {} }
        if (tag==='svg') raw = 'data:image/svg+xml;charset=utf-8,'+encodeURIComponent(new XMLSerializer().serializeToString(node));
        queue(image,'image',raw,node.currentSrc || node.src,image.alt || '图片');
        return;
      }
      if (node.matches('audio,video,iframe,mpvoice,mp-common-mpaudio,mp-common-videosnap,[voice_encode_fileid]')) {
        const voice = node.getAttribute('voice_encode_fileid') || node.getAttribute('data-voice-encode-fileid');
        const media = node.matches('audio,video') ? node : node.querySelector('audio,video');
        const audio = voice || media?.localName==='audio' || tag.includes('audio') || tag==='mpvoice';
        const label = node.getAttribute('name') || (audio?'音频':'视频或嵌入内容');
        const candidates = [media?.currentSrc,media?.src,media?.querySelector('source')?.src,media?.dataset.src];
        const direct = candidates.find(value=>value && !/^(blob:|data:)|[.]m3u8/i.test(value)) || candidates.find(Boolean);
        const url = voice ? 'https://res.wx.qq.com/voice/getvoice?mediaid='+encodeURIComponent(voice) : direct;
        const block = doc.createElement('p');
        parent.append(block);
        const poster = media?.poster || node.getAttribute('data-cover');
        if (poster) {
          const cover = doc.createElement('img');
          block.append(cover);
          queue(cover,'image',poster,'','封面');
        }
        const anchor = link(label, url || node.getAttribute('data-src') || node.src);
        block.append(anchor);
        if (zip) queue(anchor,audio?'audio':'video',url,'',label);
        return;
      }
      const allowed = /^(h[1-6]|p|section|article|main|header|footer|div|span|a|br|hr|strong|b|i|em|u|s|del|sup|sub|ul|ol|li|pre|code|blockquote|figure|figcaption|table|thead|tbody|tfoot|tr|th|td|caption|small|mark)$/;
      const el = doc.createElement(allowed.test(tag) ? tag : view.display==='inline'?'span':'div');
      parent.append(el);
      if (tag==='a') {
        const href = webUrl(node.getAttribute('href') || node.dataset.link,source);
        if (href) el.href = href;
      }
      for (const attr of ['rowspan','colspan','start']) {
        if (/^\d+$/.test(node.getAttribute(attr))) el.setAttribute(attr,node.getAttribute(attr));
      }
      if (zip && tag==='span' && view.display==='block') el.append(doc.createElement('br'));
      if (!zip) {
        for (const prop of ['textAlign','fontWeight','fontStyle','color','backgroundColor','textDecorationLine','letterSpacing','textIndent']) {
          if (node.style[prop] && !/url\(|var\(/i.test(node.style[prop])) el.style[prop]=node.style[prop];
        }
        if (node.style.fontSize && parseFloat(view.fontSize)>=10) el.style.fontSize=view.fontSize;
      }
      if (pdf) pdfBlockStyle(node,el);
      for (const match of view.backgroundImage.matchAll(/url\("([^"]+)"\)/g)) {
        const bg = doc.createElement('img');
        if (pdf) bg.className = 'pdf-background';
        el.append(bg);
        queue(bg,'image',match[1],'','背景图');
      }
      for (const child of node.childNodes) copy(child,el);
    }
    if (articleOnly) {
      const h = doc.createElement('h1');
      h.textContent=title;
      doc.body.append(h);
      const meta = root.querySelector('#meta_content');
      if (meta) copy(meta,doc.body);
      copy(content,doc.body);
    } else copy(document.body,doc.body);
    // 图片型 PDF 中链接无法点击，避免「查看原网页」单独占用末页。
    if (format !== 'pdf') {
      const footer = doc.createElement('p');
      footer.append(link('查看原网页',source));
      doc.body.append(footer);
    }
    const tasks = [...jobs.values()];
    let done = 0;
    if (jobs.size) status('正在保存媒体 0 / '+jobs.size);
    async function worker() {
      while (tasks.length) {
        const job = tasks.shift();
        try {
          let blob;
          try { blob = await readAsset(job.url,job.kind); }
          catch (error) {
            if (!job.alt || job.alt===job.url || !/^https?:/.test(job.alt)) throw error;
            blob = await readAsset(job.alt,job.kind);
          }
          let path;
          if (zip) {
            const subtype = blob.type.split(/[;\/]/)[1];
            const ext = ({jpeg:'jpg','svg+xml':'svg',mpeg:job.kind==='audio'?'mp3':'mpeg','x-m4a':'m4a'})[subtype] || subtype.replace(/[^a-z0-9]/gi,'');
            path = 'media/'+String(job.index).padStart(4,'0')+'.'+ext;
            zip.file(path,await blob.arrayBuffer());
          } else path = await dataURL(blob);
          for (const target of job.targets) target.setAttribute(job.kind==='image'?'src':'href',path);
        } catch (error) {
          missing.push(job.index+' '+job.label+' · '+error.message);
          for (const target of job.targets) target.replaceWith(link(job.label+'（未保存）',job.url));
        }
        done++;
        status('正在保存媒体 '+done+' / '+jobs.size);
      }
    }
    await Promise.all(Array.from({length:4},worker));
    if (pdf) {
      // 背景图不应在文字或其他图片上方再额外占据一行。
      for (const bg of doc.querySelectorAll('img.pdf-background')) {
        const target = bg.parentElement;
        if (target.textContent.trim() || target.childElementCount > 1) {
          target.style.backgroundImage = 'url("'+bg.src+'")';
          target.style.backgroundSize = 'cover';
          bg.remove();
        }
      }
    }
    const warning = missing.length ? '有'+missing.length+'项未保存，详见文末。' : '';
    if (warning) {
      const note = doc.createElement('pre');
      note.textContent='未保存的媒体\n'+missing.join('\n');
      doc.body.append(note);
    }
    if (zip) {
      const convert = new TurndownService({headingStyle:'atx',codeBlockStyle:'fenced',bulletListMarker:'-'});
      convert.keep('table');
      convert.addRule('localImage',{filter:'img',replacement:(_,img) =>
        '!['+img.alt.replace(/[\[\]\n]/g,' ')+']('+img.getAttribute('src')+')'});
      zip.file(name+'.md',convert.turndown(doc.body)+'\n');
      status('正在打包…');
      await writeFile(await zip.generateAsync({type:'blob'}),name+'.zip');
    } else {
      const html = '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:; style-src \'unsafe-inline\'">'+doc.head.innerHTML+'</head>'+doc.body.outerHTML+'</html>';
      if (format==='pdf' || format==='print') await exportPDF(html,name,format,writeFile);
      else await writeFile(new Blob([html],{type:'text/html;charset=utf-8'}),name+'.html');
    }
    if (!info) status((format==='print'?'打印时请选择“另存为 PDF”。':'已请求下载。')+warning);
    return warning;
  }

  function save(blob,name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),60000);
  }

  // 每页只有一张 JPEG，直接写入 PDF 的图像流，避免再压缩一次。
  function imagePDF(pages,width,height,margin) {
    const chunks = [];
    const offsets = [0];
    let length = 0;
    function write(data) {
      chunks.push(data);
      length += typeof data==='string' ? data.length : data.size;
    }
    function object(id,body,stream) {
      offsets[id]=length;
      write(id+' 0 obj\n'+body);
      if (stream) {
        write('\nstream\n');
        write(stream);
        write('\nendstream');
      }
      write('\nendobj\n');
    }
    write('%PDF-1.4\n');
    object(1,'<< /Type /Catalog /Pages 2 0 R >>');
    const kids = pages.map((_,i)=>(3+i*3)+' 0 R').join(' ');
    object(2,`<< /Type /Pages /Count ${pages.length} /Kids [${kids}] >>`);
    const pt = mm => (mm*72/25.4).toFixed(3);
    const commands = `q ${pt(210-2*margin)} 0 0 ${pt(297-2*margin)} ${pt(margin)} ${pt(margin)} cm /PageImage Do Q`;
    pages.forEach((page,index)=>{
      const id = 3+index*3;
      object(id,`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pt(210)} ${pt(297)}] /Resources << /XObject << /PageImage ${id+1} 0 R >> >> /Contents ${id+2} 0 R >>`);
      object(id+1,`<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${page.size} >>`,page);
      object(id+2,`<< /Length ${commands.length} >>`,commands);
    });
    const start = length;
    write(`xref\n0 ${offsets.length}\n0000000000 65535 f \n`);
    for (const offset of offsets.slice(1)) write(String(offset).padStart(10,'0')+' 00000 n \n');
    write(`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`);
    return new Blob(chunks,{type:'application/pdf'});
  }

  // 仅处理 PDF 的独立文档，保留网页、HTML 和 Markdown 的原始结构。
  function compactLayout(doc) {
    const blocks = 'p,div,section,figure,figcaption,article,header,footer,blockquote';
    for (const el of [...doc.body.querySelectorAll(blocks)].reverse()) {
      if (el.closest('pre,code,table')) continue;
      if (!el.textContent.replace(/[\s\u200b\ufeff]/g,'') && !el.querySelector('img,hr,table,pre')) {
        el.remove();
        continue;
      }
      if (el.querySelector(blocks)) continue;
      const label = el.textContent.trim();
      if (el.closest('.chart-title,.chart-source')) continue;
      if (/^(?:图表?|表)\s*[一二三四五六七八九十\d]+[：:、.\s]/.test(label) && label.length<140) {
        el.classList.add('chart-title');
      } else if (/^(?:资料来源|数据来源|来源|Source)\s*[:：]/i.test(label) && label.length<220) {
        el.classList.add('chart-source');
      }
      // 只合并行首、行尾和连续换行，保留正文内的单个换行。
      const walker = doc.createTreeWalker(el,NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
      let pendingBreak = null;
      let seenContent = false;
      const redundant = [];
      while (walker.nextNode()) {
        const node = walker.currentNode;
        if (node.localName==='br') {
          if (!seenContent || pendingBreak) redundant.push(node);
          else pendingBreak=node;
        } else if (node.localName==='img' || (node.nodeType===3 && node.data.trim())) {
          seenContent=true;
          pendingBreak=null;
        }
      }
      if (pendingBreak) redundant.push(pendingBreak);
      for (const br of redundant) br.remove();
    }
    // 只压缩反复出现的浅灰装饰条。
    const repeated = new Map();
    for (const img of doc.images) {
      if (img.naturalWidth < 200 || img.naturalHeight*6>img.naturalWidth) continue;
      const key = img.getAttribute('src');
      if (!repeated.has(key)) repeated.set(key,[]);
      repeated.get(key).push(img);
    }
    for (const group of repeated.values()) {
      if (group.length<3) continue;
      const canvas = document.createElement('canvas');
      canvas.width=100;
      canvas.height=20;
      const ctx=canvas.getContext('2d');
      ctx.fillStyle='white';
      ctx.fillRect(0,0,100,20);
      ctx.drawImage(group[0],0,0,100,20);
      const pixels=ctx.getImageData(0,0,100,20).data;
      let light=true;
      for (let i=0;i<pixels.length;i+=4) {
        const [r,g,b]=[pixels[i],pixels[i+1],pixels[i+2]];
        if (Math.min(r,g,b)<135 || Math.max(r,g,b)-Math.min(r,g,b)>10) {
          light=false;
          break;
        }
      }
      if (light) for (const img of group) img.classList.add('ornament');
    }
    const elements = doc.body.querySelectorAll('.chart-title,.chart-source,img:not(.ornament,.avatar)');
    let caption = null;
    let chart = null;
    for (const el of elements) {
      if (el.matches('.chart-title')) {
        caption=el;
        chart=null;
      } else if (el.matches('.chart-source')) {
        if (chart) chart.classList.add('with-source');
        chart=null;
        caption=null;
      } else if (el.naturalWidth>=250 && el.naturalHeight>=90) {
        chart=el;
        if (caption && el.naturalWidth>=el.naturalHeight) {
          el.classList.add('chart');
          caption=null;
        }
      }
    }
  }

  const compactCSS = `
    body{line-height:1.48}
    p,blockquote,figure{margin:0.36em 0}
    h1,h2,h3,h4{margin:.55em 0 .32em}
    p:has(img:only-child),figure{margin:4px 0}
    img{margin-block:3px!important}
    img.ornament{display:block;height:3px!important;margin:0 auto!important}
    img.chart{display:block;margin:3px auto!important;object-fit:contain;break-before:avoid}
    .chart-title{margin:5px 0 3px;line-height:1.35;break-after:avoid}
    .chart-source{margin:3px 0 10px;line-height:1.35;break-before:avoid}
    img.with-source{break-after:avoid}
    /* A4 扣除上下各 16mm 边距后，图表最多占可打印高度的约 36%。 */
    @media print{img.chart{max-height:95mm}}
  `;

  function pageBreaks(doc,height) {
    const boxes = [...doc.images].map(img=>img.getBoundingClientRect());
    for (const group of doc.querySelectorAll('.figure-group,.intro-card')) {
      const rect = group.getBoundingClientRect();
      if (rect.height > 0 && rect.height < height - 2) boxes.push(rect);
    }
    const walker = doc.createTreeWalker(doc.body,NodeFilter.SHOW_TEXT);
    const range = doc.createRange();
    while (walker.nextNode()) {
      if (!walker.currentNode.textContent.trim()) continue;
      range.selectNodeContents(walker.currentNode);
      boxes.push(...range.getClientRects());
    }
    // 用整个图组的外框参与分页，避免图题留在页尾或来源单独落到下页。
    let group = null;
    for (const el of doc.body.querySelectorAll('.chart-title,.chart-source,img:not(.ornament,.avatar)')) {
      const box = el.getBoundingClientRect();
      if (el.matches('.chart-title')) {
        group={top:box.top,bottom:box.bottom};
      } else if (el.matches('.chart-source')) {
        if (group && group.hasImage && box.top-group.bottom<65 && box.bottom-group.top<height-2) {
          group.bottom=box.bottom;
        }
        group=null;
      } else if (box.width>150 && box.height>50) {
        const adjacent=group && !group.hasImage && box.top-group.bottom<80 && box.bottom-group.top<height-2;
        group={top:adjacent ? group.top : box.top,bottom:box.bottom,hasImage:true};
        boxes.push(group);
      }
    }
    const bottom = Math.ceil(boxes.reduce((end,box)=>Math.max(end,box.bottom),0));
    if (!bottom) throw Error('未检测到可保存的内容。');
    const breaks = [0];
    let start = 0;
    while (start<bottom) {
      let end = Math.min(start+height,bottom);
      // 跨页的图片和文字行移到下一页，重叠元素无法完整避开时仍保证向前推进。
      while (end<bottom) {
        let cut = end;
        for (const box of boxes) {
          // 相邻图组共享的小数坐标必须取整到同一行，否则前一张图也会被移到下一页。
          if (Math.round(box.top)<end && Math.round(box.bottom)>end) cut = Math.min(cut,Math.round(box.top));
        }
        if (cut===end || cut<=start) break;
        end=cut;
      }
      breaks.push(end);
      start=end;
    }
    return breaks;
  }

  async function renderPDF(doc) {
    const {dpi,quality,margin} = settings;
    const width = Math.round((210-2*margin)*96/25.4);
    const height = Math.round((297-2*margin)*96/25.4);
    // Chrome 的 iframe 与 SVG 对 system-ui 的字体选择可能不同，长文会逐页偏移。
    const rules = css+pdfCSS+(settings.compact ? compactCSS : '')+`
      body{font-family:"PingFang SC","Microsoft YaHei",Arial,sans-serif;margin:0;padding:0;display:flow-root;width:${width}px;max-width:none;--page-height:${height-4}px}
      img{max-height:var(--page-height);object-fit:contain}
      img.chart{max-height:${Math.floor(height*.36)}px}
      table{width:100%;table-layout:fixed}*{overflow-wrap:anywhere}
    `;
    doc.querySelector('style').textContent = rules;
    await doc.fonts.ready;
    const breaks = pageBreaks(doc,height);
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(width*dpi/96);
    canvas.height = Math.round(height*dpi/96);
    const ctx = canvas.getContext('2d',{alpha:false});
    const pages = [];
    const serializer = new XMLSerializer();
    const template = doc.body.cloneNode(true);
    // 固定图片布局。每页仅将这一页用到的图片编码进 SVG。
    const images = [...template.querySelectorAll('img')].map((img,i)=>{
      const rect = doc.images[i].getBoundingClientRect();
      img.style.width=rect.width+'px';
      img.style.height=rect.height+'px';
      const src=img.getAttribute('src');
      img.removeAttribute('src');
      return {img,rect,src};
    });
    for (let i=0;i<breaks.length-1;i++) {
      status('正在生成 PDF · '+(i+1)+' / '+(breaks.length-1));
      const top = breaks[i];
      const end = breaks[i+1];
      for (const {img,rect,src} of images) {
        if (rect.bottom>top && rect.top<end) img.setAttribute('src',src);
        else img.setAttribute('src','data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=');
      }
      const body = serializer.serializeToString(template);
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${canvas.width}" height="${canvas.height}" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none">
        <foreignObject width="${width}" height="${end-top}">
          <div xmlns="http://www.w3.org/1999/xhtml" style="transform:translateY(-${top}px)"><style>${rules}</style>${body}</div>
        </foreignObject></svg>`;
      const image = await loadImage('data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg));
      ctx.fillStyle='#fff';
      ctx.fillRect(0,0,canvas.width,canvas.height);
      ctx.drawImage(image,0,0);
      const jpeg = await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',quality/100));
      if (!jpeg) throw Error('页面编码失败，请调低清晰度后重试。');
      pages.push(jpeg);
    }
    return imagePDF(pages,canvas.width,canvas.height,margin);
  }

  async function exportPDF(html,name,format,writeFile) {
    status('正在排版');
    const frame = document.createElement('iframe');
    frame.style.cssText='position:fixed;left:-2000px;top:0;width:800px;height:900px;border:0';
    const ready = new Promise(resolve=>{frame.onload=resolve;});
    frame.srcdoc=html;
    document.body.append(frame);
    await ready;
    const win = frame.contentWindow;
    // srcdoc 只包含内嵌图片。iframe 的 load 已等待这些资源完成。
    if ([...win.document.images].some(img => !img.complete || !img.naturalWidth)) {
      frame.remove();
      throw Error('排版时有图片加载失败，请检查原文。');
    }
    await win.document.fonts.ready;
    if (settings.compact) {
      try {
        compactLayout(win.document);
        if (format==='print') win.document.querySelector('style').textContent += compactCSS;
      } catch (error) {
        frame.remove();
        throw error;
      }
    }
    if (format==='pdf') {
      try {
        await writeFile(await renderPDF(win.document),name+'.pdf');
      } finally {
        frame.remove();
      }
      return;
    }
    const originalTitle = document.title;
    win.document.title = name;
    document.title = name;
    try {
      win.onafterprint=()=>setTimeout(()=>frame.remove(),500);
      win.print();
    } finally {
      if (document.title===name) document.title = originalTitle;
    }
    setTimeout(()=>frame.remove(),300000);
  }

  for (const button of panel.querySelectorAll('.actions button')) {
    button.onclick = async () => {
      const controls = panel.querySelectorAll('button:enabled,select:enabled,input:enabled,textarea:enabled');
      for (const control of controls) control.disabled = true;
      status('正在整理页面…');
      try { await build(button.value,panel.querySelector('[aria-label=保存范围]').value==='article'); }
      catch (error) { status('保存失败。'+error.message); console.error(error); }
      finally { for (const control of controls) control.disabled = false; }
    };
  }

  if (isWorker) {
    host.hidden = true;
    // 等待文件末尾的内置依赖初始化完成。
    queueMicrotask(runArticle);
  } else {
    setupQueue();
  }

  function setupQueue() {
    const limitInput = preferences.querySelector('#limit');
    const delay = preferences.querySelector('#delay input');
    let limit = GM_getValue('wa.limit',10);
    if (!Number.isSafeInteger(limit) || limit < 1) limit = 10;
    limitInput.value = limit;
    const chosen = new Set();
    let running = false;
    let stopping = false;
    const batch = document.createElement('div');
    batch.id = 'batch';
    batch.innerHTML = `
      <style>
        #batch {margin-top:14px}
        /* 公众号主页固定外框和操作栏，列表使用剩余空间。 */
        .library:not(.editing) section,.library #batch,.library #tools{display:flex;flex-direction:column}
        .library section>*,.library #tools>*{flex:none}
        .library section #batch,.library #tools{flex:1 0 0;min-height:min-content}
        .library #tools .items{flex:1 0 80px;max-height:none}
        .library #tools .item{height:80px}
        .library #tools .actions{margin-top:12px}
        #batch #source:not(:empty){margin:0 2px 9px;color:#53657c;font-size:12px}
        #selection span{font-weight:600;font-variant-numeric:tabular-nums}
        #selection.over span{color:#a33926}
        #batch #task{border-radius:16px;background:#ffffffa6;padding:10px 13px;margin-top:12px;box-shadow:inset 0 1px 1px #fff}
        #task summary{min-height:22px;color:var(--accent);font-size:13px;justify-content:space-between}
        #task summary svg{flex:none;color:#54677e;transition:transform .18s ease}
        #task details[open] summary svg{transform:rotate(180deg)}
        #task summary:hover svg{color:var(--accent)}
        #task details[open] + .current{display:none}
        #task .current{font-size:13px;overflow-wrap:anywhere;white-space:pre-line}
        #task .current:not(:empty){padding-top:5px}
        #task:has(progress:not([hidden])) .current{height:44px}
        #task .current span{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
        #task .result{border-top:var(--hair);padding-top:6px;margin-top:6px}
        #task:has(progress:not([hidden])) .result{height:84px}
        #task progress{display:block;width:100%;height:5px;appearance:none;margin-top:9px}
        #task progress::-webkit-progress-bar{background:#132e4814;border-radius:6px}
        #task progress::-webkit-progress-value{background:var(--accent);border-radius:6px}
        #batch #selection{min-height:32px;margin:6px 2px}
        #batch #selection .link{padding-right:0}
        #batch button {height:38px;font-size:13px}
        #batch .actions {margin-top:10px}
        #batch .line {display:flex;align-items:center;justify-content:space-between;gap:8px;margin:10px 0}
        #batch textarea,#batch input:not([type=checkbox]) {font:inherit;color:inherit;border:var(--hair);border-radius:10px;background:#ffffffab;padding:7px;min-width:0;cursor:text}
        #batch textarea,#batch input[type=search] {width:100%;font-size:13px}
        #batch textarea {resize:vertical}
        #batch input[type=checkbox] {flex:none;accent-color:var(--accent);margin:3px 0}
        #batch .items{max-height:304px;overflow:auto;overscroll-behavior:contain;
          scrollbar-width:thin;border-radius:18px;background:#ffffff9e;scroll-snap-type:y proximity}
        .glass:not(.library) #batch .items:empty{display:none}
        .library #batch input[type=search]:not(:placeholder-shown) ~ .items:empty:before{
          content:"没有匹配的文章";display:block;text-align:center;padding:24px 0;color:#536681}
        #batch .item:first-child {border-top:none}
        #batch .item:hover {background:#fffa}
        #batch .item:has(:disabled:not(:checked)) {opacity:.6;cursor:default}
        #batch input:focus-visible,#batch textarea:focus-visible {outline:2px solid var(--accent);outline-offset:-2px}
        #batch input[type=search] {border-radius:16px;height:40px;padding:9px 14px;background:#ffffffa6}
        #batch .primary:disabled {background:#273a5317;color:#51627a;opacity:1;box-shadow:inset 0 1px 2px #18324e0a}
        #batch .actions button{height:44px;font-size:14px}
        #batch .item{display:flex;gap:9px;align-items:center;height:76px;padding:8px 13px;border-top:var(--hair);
          font-size:13px;scroll-snap-align:start;overflow-wrap:anywhere}
        #batch .item span{min-width:0}
        #batch .item b{display:-webkit-box;line-height:19px;font-weight:500;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
        #batch .item small{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;line-height:17px;margin:3px 0 0}
        #batch .item:has(:checked) b{color:var(--accent)}
        #batch .item:has(:checked) {background:var(--soft)}
        #batch .line + .items{box-shadow:inset 0 1px 2px #1432500d}
        #batch .item small {color:#536681}
        #batch button:disabled {cursor:default}
        #batch .result {white-space:pre-line;max-height:104px;overflow:auto;overscroll-behavior:contain}
        #batch .link {color:var(--accent);box-shadow:none;background:none;flex:none;height:auto;padding:3px}
      </style>
      <button class="link" id="resumeHere" hidden>从本页继续下载</button>
      <button class="link" id="expand">批量下载</button>
      <div id="tools">
        <div id="paste">
          <textarea rows="3" aria-label="微信文章链接" placeholder="每行粘贴一个微信文章链接"></textarea>
          <button class="link" id="import">导入链接</button>
        </div>
        <small id="source"></small>
        <input type="search" placeholder="搜索已加载的文章" aria-label="搜索文章">
        <div class="line" id="selection"><span></span><button class="link" id="clear">清空选择</button></div>
        <div class="items"></div>
        <div id="task" hidden>
          <details><summary title="下载明细"><span>下载记录</span>${icon('chevron')}</summary><small class="result"></small></details>
          <div class="current" role="status"></div>
          <progress aria-label="任务进度" hidden></progress>
        </div>
        <div class="actions">
          <button id="start" class="primary"></button>
          <button id="stop" hidden>暂停</button>
        </div>
        <button class="link" id="openPending" hidden>打开待处理原文</button>
        <button class="link" id="resume" hidden>继续上次未完成的任务</button>
      </div>`;
    glass.querySelector('section').append(batch);
    const get = selector => batch.querySelector(selector);
    const format = () => saveButton.value;
    const taskCard = get('#task');
    const meter = get('#task progress');
    const taskTitle = get('#task summary span');
    const notice = glass.querySelector('.notice');
    function showVerification(show) {
      notice.hidden = !show;
      glass.classList.toggle('attention', show);
      if (show) glass.querySelector('section').scrollTop = 0;
    }
    function report(message, current = message) {
      taskCard.hidden = !message;
      const result = get('.result');
      result.textContent = message;
      result.scrollTop = result.scrollHeight;
      const summary = get('.current');
      if (meter.hidden) {
        summary.textContent = current;
      } else {
        summary.replaceChildren(...current.split('\n').map(line => {
          const row = document.createElement('span');
          row.title = row.textContent = line;
          return row;
        }));
      }
    }
    function updateLimit() {
      get('textarea').placeholder = '每行一个微信文章链接，最多' + limit + '篇';
      updateCount();
    }
    limitInput.onchange = () => {
      const n = limitInput.valueAsNumber;
      if (Number.isSafeInteger(n) && n >= 1) {
        limit = n;
        GM_setValue('wa.limit',limit);
        updateLimit();
      }
      limitInput.value = limit;
    };
    delay.onchange = () => {
      if (delay.validity.valid) GM_setValue('wa.intervalSeconds',delay.valueAsNumber);
      else delay.value = GM_getValue('wa.intervalSeconds',3);
    };
    // 旧版也会自动保存默认的15秒，无法区分用户手选的相同值。
    const oldInterval = GM_getValue('wa.interval',3);
    delay.value = GM_getValue('wa.intervalSeconds', oldInterval === 15 ? 3 : oldInterval);
    get('#expand').hidden = alpha;
    get('#paste').hidden = alpha;
    get('#tools').hidden = !alpha;
    get('#expand').onclick = () => {
      get('#tools').hidden = !get('#tools').hidden;
      if (!get('#tools').hidden) get('#tools').scrollIntoView({block:'nearest'});
    };
    if (alpha) {
      glass.querySelector('[aria-label=保存范围]').closest('label').hidden = true;
      glass.querySelector('.actions').hidden = true;
      glass.querySelector('.filename small').hidden = true;
    }
    const search = get('input[type=search]');
    search.hidden = detail || !alpha;
    get('#selection').hidden = detail;
    updateLimit();

    function updateDownloadLabel() {
      const label = {pdf:'PDF', md:'Markdown', html:'HTML'}[format()];
      get('#start').textContent = detail ? '下载 ' + label : '下载所选 · ' + label;
    }

    function updateCount() {
      const over = chosen.size > limit;
      get('#selection').classList.toggle('over',over);
      get('#selection span').textContent = '已选 ' + chosen.size + ' / ' + limit +
        (over ? '，请取消 ' + (chosen.size-limit) + ' 篇' : '');
      get('#clear').disabled = running || !chosen.size;
      get('#start').disabled = running || !chosen.size || over;
      updateDownloadLabel();
      for (const box of batch.querySelectorAll('.item input')) {
        box.disabled = running || (!box.checked && chosen.size >= limit);
      }
    }

    // 切换格式只需刷新当前可见文章的下载状态，保留列表节点、勾选和滚动位置。
    const visible = new Set();
    function updateHistory(row) {
      const item = articles.get(row.dataset.key);
      if (!item) return;
      const previous = GM_getValue(historyKey(format(),item.key));
      const title = item.title || previous?.title || item.url;
      const note = [item.date,previous?.state,previous?.note].filter(Boolean).join(' · ');
      const text = row.lastElementChild;
      if (text.firstChild.textContent !== title) text.firstChild.textContent = title;
      row.title = title + (note ? '\n' + note : '');
      if (text.lastChild.textContent !== note) text.lastChild.textContent = note;
    }
    const observer = new IntersectionObserver(entries => {
      for (const {target, isIntersecting} of entries) {
        if (isIntersecting && target.isConnected) {
          visible.add(target);
          updateHistory(target);
        } else visible.delete(target);
      }
    }, {root:get('.items'),rootMargin:'90px'});

    function draw() {
      observer.disconnect();
      visible.clear();
      if (detail) {
        chosen.clear();
        for (const key of articles.keys()) chosen.add(key);
      }
      const first = articles.values().next().value;
      if (alpha && !first) {
        get('#source').textContent = '等待读取微信链接。若文章已显示，请刷新页面。';
      } else if (alpha && !detail) {
        get('#source').textContent = first.account + ' · 已加载 ' + articles.size + ' 篇，平台收录 ' + total + ' 篇';
      } else get('#source').textContent = '';
      const rows = document.createDocumentFragment();
      const query = search.value.trim().toLowerCase();
      for (const item of articles.values()) {
        if (query && ![item.title,item.date].join(' ').toLowerCase().includes(query)) continue;
        const row = document.createElement('label');
        row.className = 'item';
        if (!detail) {
          const box = document.createElement('input');
          box.type = 'checkbox';
          box.checked = chosen.has(item.key);
          box.onchange = () => {
            if (box.checked) chosen.add(item.key);
            else chosen.delete(item.key);
            updateCount();
          };
          row.append(box);
        }
        row.dataset.key = item.key;
        const text = document.createElement('span');
        const heading = document.createElement('b');
        heading.textContent = item.title || item.url;
        text.append(heading);
        const note = document.createElement('small');
        note.textContent = item.date || '';
        text.append(note);
        row.append(text);
        rows.append(row);
        observer.observe(row);
      }
      get('.items').replaceChildren(rows);
      const next = GM_getValue('wa.pending')?.items[0];
      if (!running && !next) showVerification(false);
      const available = next && !running && !(GM_getValue('wa.active')?.expires > Date.now());
      const here = available && matchesArticle(next);
      get('#resumeHere').hidden = !here;
      get('#openPending').hidden = !available || here;
      get('#resume').hidden = !available || here;
      updateCount();
    }

    onList = () => {
      for (const key of chosen) if (!articles.has(key)) chosen.delete(key);
      if (glass.open) draw();
    };
    search.oninput = draw;
    glass.querySelector('.formats').addEventListener('change', () => {
      updateDownloadLabel();
      visible.forEach(updateHistory);
    });
    glass.addEventListener('toggle', () => {
      if (glass.open) draw();
    });
    get('#clear').onclick = () => { chosen.clear(); draw(); };
    get('#import').onclick = () => {
      articles.clear();
      chosen.clear();
      let rejected = 0;
      for (const line of get('textarea').value.trim().split(/\s+/)) {
        const item = articleLink(line);
        if (!item || articles.size >= limit) { rejected++; continue; }
        articles.set(item.key,item);
        chosen.add(item.key);
      }
      taskTitle.textContent = '导入结果';
      report(rejected ? '未导入 ' + rejected + ' 条无效或超出上限的链接。' : '');
      draw();
    };
    get('#stop').onclick = () => {
      stopping = true;
      get('#stop').disabled = true;
      report('当前文章处理结束后暂停。');
    };
    get('#start').onclick = () => {
      if (!detail && !delay.reportValidity()) return;
      const items = [...chosen].map(key => articles.get(key)).filter(Boolean);
      if (!items.length || items.length > limit) return;
      if (alpha && accountId !== new URL(location.href).searchParams.get(detail ? 'articleId' : 'id')) {
        report('页面已切换，请刷新后重新选择。');
        return;
      }
      if (GM_getValue('wa.pending')?.items.length && !confirm('开始新任务会替换上次未完成的队列，继续吗？')) return;
      if (!detail) GM_setValue('wa.intervalSeconds',Number(delay.value));
      run({items, format:format(), interval:Number(delay.value)});
    };
    get('#openPending').onclick = () => {
      const link = articleLink(GM_getValue('wa.pending')?.items[0]?.url);
      if (link) GM_openInTab(link.url, {active:true, setParent:true});
      draw();
    };
    get('#resumeHere').onclick = get('#resume').onclick = event => {
      const task = GM_getValue('wa.pending');
      const here = event.currentTarget === get('#resumeHere');
      if (here && !matchesArticle(task?.items[0])) {
        draw();
        return;
      }
      if (task?.items.length && confirm('继续下载 ' + task.items.length + ' 篇 ' + task.format.toUpperCase() + '？\n' +
        task.items.map(item => item.title || item.url).join('\n'))) {
        get('#tools').hidden = false;
        run(task, here);
      }
    };
    if (glass.open) draw();
    // 验证页可能比控制页更早显示面板，等控制页释放任务后更新续传按钮。
    if (isWorker) {
      const timer = setInterval(() => {
        if (ownsJob(token)) return;
        clearInterval(timer);
        draw();
      }, 500);
    }

    async function run(task, fromCurrentPage = false) {
      if (running) return;
      if (task.items.length > limit) {
        taskTitle.textContent = '任务未开始';
        report('剩余 ' + task.items.length + ' 篇，请先在脚本设置中调高单次下载上限。');
        return;
      }
      if (GM_getValue('wa.active')?.expires > Date.now()) {
        report('另一个任务正在运行。若页面已关闭，请稍后再试。');
        return;
      }
      syncMode();
      const mode = openMode.value;
      running = true;
      stopping = false;
      showVerification(false);
      taskCard.querySelector('details').open = false;
      meter.hidden = false;
      meter.max = task.items.length;
      meter.value = 0;
      const controls = glass.querySelectorAll('button:enabled,input:enabled,select:enabled,textarea:enabled');
      controls.forEach(el => { el.disabled = true; });
      get('#stop').hidden = task.items.length === 1;
      get('#stop').disabled = false;
      get('#resume').hidden = true;
      get('#resumeHere').hidden = true;
      get('#openPending').hidden = true;
      const messages = [];
      const count = task.items.length;
      let failed = 0;
      let pauseReason = '';
      let id;
      try {
        task.filenameFields ??= fields.filter(field => field.checked).map(field => field.id);
        GM_setValue('wa.pending',task);
        while (task.items.length && !stopping) {
          const item = task.items[0];
          const index = count - task.items.length + 1;
          const link = articleLink(item.url);
          if (!link || link.key !== item.key) throw Error('微信文章链接无效。');
          const current = fromCurrentPage && index === 1;
          let foreground = mode === 'foreground';
          let tab;
          let result;
          const job = {
            key:item.key, format:task.format, filenameFields:task.filenameFields,
            title:item.title, account:item.account, date:item.date
          };
          const resultKey = historyKey(task.format,item.key);
          const title = item.title || item.url;
          const progress = index + ' / ' + count + ' · ' + title;
          taskTitle.textContent = '正在下载 ' + index + ' / ' + count;
          meter.value = index - 1;
          while (true) {
            id = crypto.randomUUID();
            job.token = id;
            job.expires = Date.now()+180000;
            job.canFallback = mode === 'auto' && !foreground && !current;
            GM_setValue('wa.active',job);
            const action = current ? '正在保存本页' : foreground ? '前台打开' : '后台打开';
            report([...messages, action + ' ' + progress].join('\n'),action + ' · ' + title);
            if (index === 1) await wait(200);
            if (!ownsJob(id)) throw Error('其他页面正在下载。');
            if (current) {
              result = await exportBody(job);
              if (!ownsJob(id)) throw Error('任务已过期，请检查下载记录。');
              GM_setValue(resultKey, {...result, token:id});
              status('');
              break;
            }
            try {
              tab = GM_openInTab(link.url + '#wa=' + id, {active:foreground, setParent:true});
            } catch (error) {
              if (!job.canFallback) throw error;
            }
            let deadline = Date.now()+22000;
            let stage = '';
            while (tab && ownsJob(id)) {
              await wait(500);
              const reply = GM_getValue(resultKey);
              if (reply?.token === id) {
                result = reply;
                showVerification(!!reply.verifying);
                break;
              }
              if (tab.closed) throw Error('文章页已关闭，任务暂停。');
              const update = GM_getValue('wa.progress');
              if (update?.token === id && update.message !== stage) {
                stage = update.message;
                showVerification(!!update.verifying);
                deadline = Date.now()+55000;
                report([...messages, progress, stage].join('\n'),update.verifying ? title : title + '\n' + stage);
              }
              if (Date.now() >= deadline && GM_getValue('wa.saving') !== id) break;
            }
            if (!ownsJob(id)) throw Error('未收到下载确认，请检查原文页和下载记录。');
            if (result && !result.loadFailed) break;
            if (!job.canFallback || stopping) {
              if (result) break;
              throw Error(stage ? stage+' · 进度长时间未更新，请检查微信标签页。' : '未收到正文加载确认，请检查微信标签页后继续。');
            }
            // 先撤销旧标签页的下载资格，再为本篇发放新的前台任务标识。
            GM_setValue('wa.active',null);
            if (GM_getValue('wa.saving') === id) throw Error('文件已进入下载阶段，请先检查下载记录。');
            tab?.close();
            showVerification(false);
            tab = null;
            result = null;
            foreground = true;
          }
          messages.push(index + '. ' + result.state + ' · ' + (result.title || item.title || item.url) +
            (result.note ? ' · ' + result.note : ''));
          if (result.pause) {
            pauseReason = result.note;
            break;
          }
          if (result.state === '失败') failed++;
          task.items.shift();
          meter.value = index;
          GM_setValue('wa.pending',task);
          // 给 Chrome 留出接收 Blob 下载的时间再关闭文章页，计入篇间等待。
          if (tab && task.format === 'pdf' && result.finishedAt) {
            await wait(Math.max(0, result.finishedAt + 800 - Date.now()));
          }
          tab?.close();
          chosen.delete(item.key);
          if (!task.items.length || stopping) break;
          id = crypto.randomUUID();
          job.token = id;
          const jitterMs = Math.round(Math.random() * 1000) - 500;
          const nextStart = (result.finishedAt ?? Date.now()) + task.interval * 1000 + jitterMs;
          job.expires = nextStart + 180000;
          GM_setValue('wa.active',job);
          while (!stopping && Date.now() < nextStart) {
            const remaining = nextStart - Date.now();
            const countdown = (remaining / 1000).toFixed(1) + ' 秒后继续';
            taskTitle.textContent = '已处理 ' + index + ' / ' + count;
            report([...messages,countdown].join('\n'),countdown);
            await wait(Math.min(500, remaining));
            if (!ownsJob(id)) throw Error('任务已过期，请继续未完成的任务。');
          }
        }
      } catch (error) {
        showVerification(false);
        pauseReason = error.message;
        messages.push(error.message);
      } finally {
        if (id && GM_getValue('wa.active')?.token === id) GM_setValue('wa.active',null);
        running = false;
        controls.forEach(el => { el.disabled = false; });
        get('#stop').hidden = true;
        if (task.items.length) messages.push('已暂停，剩余 ' + task.items.length + ' 篇。');
        meter.hidden = true;
        taskTitle.textContent = task.items.length ? '已暂停 · 剩余 ' + task.items.length + ' 篇'
          : '已处理 ' + count + ' 篇' + (failed ? ' · 失败 ' + failed + ' 篇' : '');
        report(messages.join('\n'),notice.hidden ? pauseReason : '验证完成后，请在微信原文页选择「从本页继续下载」。');
        draw();
      }
    }
  }

  // 下方为内置依赖，安装和使用时无需从 CDN 加载脚本。
/* Turndown 7.2.0
MIT License

Copyright (c) 2017 Dom Christie

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/
var TurndownService = (function () {
  'use strict';

  function extend (destination) {
    for (var i = 1; i < arguments.length; i++) {
      var source = arguments[i];
      for (var key in source) {
        if (source.hasOwnProperty(key)) destination[key] = source[key];
      }
    }
    return destination
  }

  function repeat (character, count) {
    return Array(count + 1).join(character)
  }

  function trimLeadingNewlines (string) {
    return string.replace(/^\n*/, '')
  }

  function trimTrailingNewlines (string) {
    // avoid match-at-end regexp bottleneck, see #370
    var indexEnd = string.length;
    while (indexEnd > 0 && string[indexEnd - 1] === '\n') indexEnd--;
    return string.substring(0, indexEnd)
  }

  var blockElements = [
    'ADDRESS', 'ARTICLE', 'ASIDE', 'AUDIO', 'BLOCKQUOTE', 'BODY', 'CANVAS',
    'CENTER', 'DD', 'DIR', 'DIV', 'DL', 'DT', 'FIELDSET', 'FIGCAPTION', 'FIGURE',
    'FOOTER', 'FORM', 'FRAMESET', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'HEADER',
    'HGROUP', 'HR', 'HTML', 'ISINDEX', 'LI', 'MAIN', 'MENU', 'NAV', 'NOFRAMES',
    'NOSCRIPT', 'OL', 'OUTPUT', 'P', 'PRE', 'SECTION', 'TABLE', 'TBODY', 'TD',
    'TFOOT', 'TH', 'THEAD', 'TR', 'UL'
  ];

  function isBlock (node) {
    return is(node, blockElements)
  }

  var voidElements = [
    'AREA', 'BASE', 'BR', 'COL', 'COMMAND', 'EMBED', 'HR', 'IMG', 'INPUT',
    'KEYGEN', 'LINK', 'META', 'PARAM', 'SOURCE', 'TRACK', 'WBR'
  ];

  function isVoid (node) {
    return is(node, voidElements)
  }

  function hasVoid (node) {
    return has(node, voidElements)
  }

  var meaningfulWhenBlankElements = [
    'A', 'TABLE', 'THEAD', 'TBODY', 'TFOOT', 'TH', 'TD', 'IFRAME', 'SCRIPT',
    'AUDIO', 'VIDEO'
  ];

  function isMeaningfulWhenBlank (node) {
    return is(node, meaningfulWhenBlankElements)
  }

  function hasMeaningfulWhenBlank (node) {
    return has(node, meaningfulWhenBlankElements)
  }

  function is (node, tagNames) {
    return tagNames.indexOf(node.nodeName) >= 0
  }

  function has (node, tagNames) {
    return (
      node.getElementsByTagName &&
      tagNames.some(function (tagName) {
        return node.getElementsByTagName(tagName).length
      })
    )
  }

  var rules = {};

  rules.paragraph = {
    filter: 'p',

    replacement: function (content) {
      return '\n\n' + content + '\n\n'
    }
  };

  rules.lineBreak = {
    filter: 'br',

    replacement: function (content, node, options) {
      return options.br + '\n'
    }
  };

  rules.heading = {
    filter: ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'],

    replacement: function (content, node, options) {
      var hLevel = Number(node.nodeName.charAt(1));

      if (options.headingStyle === 'setext' && hLevel < 3) {
        var underline = repeat((hLevel === 1 ? '=' : '-'), content.length);
        return (
          '\n\n' + content + '\n' + underline + '\n\n'
        )
      } else {
        return '\n\n' + repeat('#', hLevel) + ' ' + content + '\n\n'
      }
    }
  };

  rules.blockquote = {
    filter: 'blockquote',

    replacement: function (content) {
      content = content.replace(/^\n+|\n+$/g, '');
      content = content.replace(/^/gm, '> ');
      return '\n\n' + content + '\n\n'
    }
  };

  rules.list = {
    filter: ['ul', 'ol'],

    replacement: function (content, node) {
      var parent = node.parentNode;
      if (parent.nodeName === 'LI' && parent.lastElementChild === node) {
        return '\n' + content
      } else {
        return '\n\n' + content + '\n\n'
      }
    }
  };

  rules.listItem = {
    filter: 'li',

    replacement: function (content, node, options) {
      content = content
        .replace(/^\n+/, '') // remove leading newlines
        .replace(/\n+$/, '\n') // replace trailing newlines with just a single one
        .replace(/\n/gm, '\n    '); // indent
      var prefix = options.bulletListMarker + '   ';
      var parent = node.parentNode;
      if (parent.nodeName === 'OL') {
        var start = parent.getAttribute('start');
        var index = Array.prototype.indexOf.call(parent.children, node);
        prefix = (start ? Number(start) + index : index + 1) + '.  ';
      }
      return (
        prefix + content + (node.nextSibling && !/\n$/.test(content) ? '\n' : '')
      )
    }
  };

  rules.indentedCodeBlock = {
    filter: function (node, options) {
      return (
        options.codeBlockStyle === 'indented' &&
        node.nodeName === 'PRE' &&
        node.firstChild &&
        node.firstChild.nodeName === 'CODE'
      )
    },

    replacement: function (content, node, options) {
      return (
        '\n\n    ' +
        node.firstChild.textContent.replace(/\n/g, '\n    ') +
        '\n\n'
      )
    }
  };

  rules.fencedCodeBlock = {
    filter: function (node, options) {
      return (
        options.codeBlockStyle === 'fenced' &&
        node.nodeName === 'PRE' &&
        node.firstChild &&
        node.firstChild.nodeName === 'CODE'
      )
    },

    replacement: function (content, node, options) {
      var className = node.firstChild.getAttribute('class') || '';
      var language = (className.match(/language-(\S+)/) || [null, ''])[1];
      var code = node.firstChild.textContent;

      var fenceChar = options.fence.charAt(0);
      var fenceSize = 3;
      var fenceInCodeRegex = new RegExp('^' + fenceChar + '{3,}', 'gm');

      var match;
      while ((match = fenceInCodeRegex.exec(code))) {
        if (match[0].length >= fenceSize) {
          fenceSize = match[0].length + 1;
        }
      }

      var fence = repeat(fenceChar, fenceSize);

      return (
        '\n\n' + fence + language + '\n' +
        code.replace(/\n$/, '') +
        '\n' + fence + '\n\n'
      )
    }
  };

  rules.horizontalRule = {
    filter: 'hr',

    replacement: function (content, node, options) {
      return '\n\n' + options.hr + '\n\n'
    }
  };

  rules.inlineLink = {
    filter: function (node, options) {
      return (
        options.linkStyle === 'inlined' &&
        node.nodeName === 'A' &&
        node.getAttribute('href')
      )
    },

    replacement: function (content, node) {
      var href = node.getAttribute('href');
      if (href) href = href.replace(/([()])/g, '\\$1');
      var title = cleanAttribute(node.getAttribute('title'));
      if (title) title = ' "' + title.replace(/"/g, '\\"') + '"';
      return '[' + content + '](' + href + title + ')'
    }
  };

  rules.referenceLink = {
    filter: function (node, options) {
      return (
        options.linkStyle === 'referenced' &&
        node.nodeName === 'A' &&
        node.getAttribute('href')
      )
    },

    replacement: function (content, node, options) {
      var href = node.getAttribute('href');
      var title = cleanAttribute(node.getAttribute('title'));
      if (title) title = ' "' + title + '"';
      var replacement;
      var reference;

      switch (options.linkReferenceStyle) {
        case 'collapsed':
          replacement = '[' + content + '][]';
          reference = '[' + content + ']: ' + href + title;
          break
        case 'shortcut':
          replacement = '[' + content + ']';
          reference = '[' + content + ']: ' + href + title;
          break
        default:
          var id = this.references.length + 1;
          replacement = '[' + content + '][' + id + ']';
          reference = '[' + id + ']: ' + href + title;
      }

      this.references.push(reference);
      return replacement
    },

    references: [],

    append: function (options) {
      var references = '';
      if (this.references.length) {
        references = '\n\n' + this.references.join('\n') + '\n\n';
        this.references = []; // Reset references
      }
      return references
    }
  };

  rules.emphasis = {
    filter: ['em', 'i'],

    replacement: function (content, node, options) {
      if (!content.trim()) return ''
      return options.emDelimiter + content + options.emDelimiter
    }
  };

  rules.strong = {
    filter: ['strong', 'b'],

    replacement: function (content, node, options) {
      if (!content.trim()) return ''
      return options.strongDelimiter + content + options.strongDelimiter
    }
  };

  rules.code = {
    filter: function (node) {
      var hasSiblings = node.previousSibling || node.nextSibling;
      var isCodeBlock = node.parentNode.nodeName === 'PRE' && !hasSiblings;

      return node.nodeName === 'CODE' && !isCodeBlock
    },

    replacement: function (content) {
      if (!content) return ''
      content = content.replace(/\r?\n|\r/g, ' ');

      var extraSpace = /^`|^ .*?[^ ].* $|`$/.test(content) ? ' ' : '';
      var delimiter = '`';
      var matches = content.match(/`+/gm) || [];
      while (matches.indexOf(delimiter) !== -1) delimiter = delimiter + '`';

      return delimiter + extraSpace + content + extraSpace + delimiter
    }
  };

  rules.image = {
    filter: 'img',

    replacement: function (content, node) {
      var alt = cleanAttribute(node.getAttribute('alt'));
      var src = node.getAttribute('src') || '';
      var title = cleanAttribute(node.getAttribute('title'));
      var titlePart = title ? ' "' + title + '"' : '';
      return src ? '![' + alt + ']' + '(' + src + titlePart + ')' : ''
    }
  };

  function cleanAttribute (attribute) {
    return attribute ? attribute.replace(/(\n+\s*)+/g, '\n') : ''
  }

  /**
   * Manages a collection of rules used to convert HTML to Markdown
   */

  function Rules (options) {
    this.options = options;
    this._keep = [];
    this._remove = [];

    this.blankRule = {
      replacement: options.blankReplacement
    };

    this.keepReplacement = options.keepReplacement;

    this.defaultRule = {
      replacement: options.defaultReplacement
    };

    this.array = [];
    for (var key in options.rules) this.array.push(options.rules[key]);
  }

  Rules.prototype = {
    add: function (key, rule) {
      this.array.unshift(rule);
    },

    keep: function (filter) {
      this._keep.unshift({
        filter: filter,
        replacement: this.keepReplacement
      });
    },

    remove: function (filter) {
      this._remove.unshift({
        filter: filter,
        replacement: function () {
          return ''
        }
      });
    },

    forNode: function (node) {
      if (node.isBlank) return this.blankRule
      var rule;

      if ((rule = findRule(this.array, node, this.options))) return rule
      if ((rule = findRule(this._keep, node, this.options))) return rule
      if ((rule = findRule(this._remove, node, this.options))) return rule

      return this.defaultRule
    },

    forEach: function (fn) {
      for (var i = 0; i < this.array.length; i++) fn(this.array[i], i);
    }
  };

  function findRule (rules, node, options) {
    for (var i = 0; i < rules.length; i++) {
      var rule = rules[i];
      if (filterValue(rule, node, options)) return rule
    }
    return void 0
  }

  function filterValue (rule, node, options) {
    var filter = rule.filter;
    if (typeof filter === 'string') {
      if (filter === node.nodeName.toLowerCase()) return true
    } else if (Array.isArray(filter)) {
      if (filter.indexOf(node.nodeName.toLowerCase()) > -1) return true
    } else if (typeof filter === 'function') {
      if (filter.call(rule, node, options)) return true
    } else {
      throw new TypeError('`filter` needs to be a string, array, or function')
    }
  }

  /**
   * The collapseWhitespace function is adapted from collapse-whitespace
   * by Luc Thevenard.
   *
   * The MIT License (MIT)
   *
   * Copyright (c) 2014 Luc Thevenard <lucthevenard@gmail.com>
   *
   * Permission is hereby granted, free of charge, to any person obtaining a copy
   * of this software and associated documentation files (the "Software"), to deal
   * in the Software without restriction, including without limitation the rights
   * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
   * copies of the Software, and to permit persons to whom the Software is
   * furnished to do so, subject to the following conditions:
   *
   * The above copyright notice and this permission notice shall be included in
   * all copies or substantial portions of the Software.
   *
   * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
   * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
   * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
   * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
   * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
   * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
   * THE SOFTWARE.
   */

  /**
   * collapseWhitespace(options) removes extraneous whitespace from an the given element.
   *
   * @param {Object} options
   */
  function collapseWhitespace (options) {
    var element = options.element;
    var isBlock = options.isBlock;
    var isVoid = options.isVoid;
    var isPre = options.isPre || function (node) {
      return node.nodeName === 'PRE'
    };

    if (!element.firstChild || isPre(element)) return

    var prevText = null;
    var keepLeadingWs = false;

    var prev = null;
    var node = next(prev, element, isPre);

    while (node !== element) {
      if (node.nodeType === 3 || node.nodeType === 4) { // Node.TEXT_NODE or Node.CDATA_SECTION_NODE
        var text = node.data.replace(/[ \r\n\t]+/g, ' ');

        if ((!prevText || / $/.test(prevText.data)) &&
            !keepLeadingWs && text[0] === ' ') {
          text = text.substr(1);
        }

        // `text` might be empty at this point.
        if (!text) {
          node = remove(node);
          continue
        }

        node.data = text;

        prevText = node;
      } else if (node.nodeType === 1) { // Node.ELEMENT_NODE
        if (isBlock(node) || node.nodeName === 'BR') {
          if (prevText) {
            prevText.data = prevText.data.replace(/ $/, '');
          }

          prevText = null;
          keepLeadingWs = false;
        } else if (isVoid(node) || isPre(node)) {
          // Avoid trimming space around non-block, non-BR void elements and inline PRE.
          prevText = null;
          keepLeadingWs = true;
        } else if (prevText) {
          // Drop protection if set previously.
          keepLeadingWs = false;
        }
      } else {
        node = remove(node);
        continue
      }

      var nextNode = next(prev, node, isPre);
      prev = node;
      node = nextNode;
    }

    if (prevText) {
      prevText.data = prevText.data.replace(/ $/, '');
      if (!prevText.data) {
        remove(prevText);
      }
    }
  }

  /**
   * remove(node) removes the given node from the DOM and returns the
   * next node in the sequence.
   *
   * @param {Node} node
   * @return {Node} node
   */
  function remove (node) {
    var next = node.nextSibling || node.parentNode;

    node.parentNode.removeChild(node);

    return next
  }

  /**
   * next(prev, current, isPre) returns the next node in the sequence, given the
   * current and previous nodes.
   *
   * @param {Node} prev
   * @param {Node} current
   * @param {Function} isPre
   * @return {Node}
   */
  function next (prev, current, isPre) {
    if ((prev && prev.parentNode === current) || isPre(current)) {
      return current.nextSibling || current.parentNode
    }

    return current.firstChild || current.nextSibling || current.parentNode
  }

  /*
   * Set up window for Node.js
   */

  var root = (typeof window !== 'undefined' ? window : {});

  /*
   * Parsing HTML strings
   */

  function canParseHTMLNatively () {
    var Parser = root.DOMParser;
    var canParse = false;

    // Adapted from https://gist.github.com/1129031
    // Firefox/Opera/IE throw errors on unsupported types
    try {
      // WebKit returns null on unsupported types
      if (new Parser().parseFromString('', 'text/html')) {
        canParse = true;
      }
    } catch (e) {}

    return canParse
  }

  function createHTMLParser () {
    var Parser = function () {};

    {
      if (shouldUseActiveX()) {
        Parser.prototype.parseFromString = function (string) {
          var doc = new window.ActiveXObject('htmlfile');
          doc.designMode = 'on'; // disable on-page scripts
          doc.open();
          doc.write(string);
          doc.close();
          return doc
        };
      } else {
        Parser.prototype.parseFromString = function (string) {
          var doc = document.implementation.createHTMLDocument('');
          doc.open();
          doc.write(string);
          doc.close();
          return doc
        };
      }
    }
    return Parser
  }

  function shouldUseActiveX () {
    var useActiveX = false;
    try {
      document.implementation.createHTMLDocument('').open();
    } catch (e) {
      if (root.ActiveXObject) useActiveX = true;
    }
    return useActiveX
  }

  var HTMLParser = canParseHTMLNatively() ? root.DOMParser : createHTMLParser();

  function RootNode (input, options) {
    var root;
    if (typeof input === 'string') {
      var doc = htmlParser().parseFromString(
        // DOM parsers arrange elements in the <head> and <body>.
        // Wrapping in a custom element ensures elements are reliably arranged in
        // a single element.
        '<x-turndown id="turndown-root">' + input + '</x-turndown>',
        'text/html'
      );
      root = doc.getElementById('turndown-root');
    } else {
      root = input.cloneNode(true);
    }
    collapseWhitespace({
      element: root,
      isBlock: isBlock,
      isVoid: isVoid,
      isPre: options.preformattedCode ? isPreOrCode : null
    });

    return root
  }

  var _htmlParser;
  function htmlParser () {
    _htmlParser = _htmlParser || new HTMLParser();
    return _htmlParser
  }

  function isPreOrCode (node) {
    return node.nodeName === 'PRE' || node.nodeName === 'CODE'
  }

  function Node (node, options) {
    node.isBlock = isBlock(node);
    node.isCode = node.nodeName === 'CODE' || node.parentNode.isCode;
    node.isBlank = isBlank(node);
    node.flankingWhitespace = flankingWhitespace(node, options);
    return node
  }

  function isBlank (node) {
    return (
      !isVoid(node) &&
      !isMeaningfulWhenBlank(node) &&
      /^\s*$/i.test(node.textContent) &&
      !hasVoid(node) &&
      !hasMeaningfulWhenBlank(node)
    )
  }

  function flankingWhitespace (node, options) {
    if (node.isBlock || (options.preformattedCode && node.isCode)) {
      return { leading: '', trailing: '' }
    }

    var edges = edgeWhitespace(node.textContent);

    // abandon leading ASCII WS if left-flanked by ASCII WS
    if (edges.leadingAscii && isFlankedByWhitespace('left', node, options)) {
      edges.leading = edges.leadingNonAscii;
    }

    // abandon trailing ASCII WS if right-flanked by ASCII WS
    if (edges.trailingAscii && isFlankedByWhitespace('right', node, options)) {
      edges.trailing = edges.trailingNonAscii;
    }

    return { leading: edges.leading, trailing: edges.trailing }
  }

  function edgeWhitespace (string) {
    var m = string.match(/^(([ \t\r\n]*)(\s*))(?:(?=\S)[\s\S]*\S)?((\s*?)([ \t\r\n]*))$/);
    return {
      leading: m[1], // whole string for whitespace-only strings
      leadingAscii: m[2],
      leadingNonAscii: m[3],
      trailing: m[4], // empty for whitespace-only strings
      trailingNonAscii: m[5],
      trailingAscii: m[6]
    }
  }

  function isFlankedByWhitespace (side, node, options) {
    var sibling;
    var regExp;
    var isFlanked;

    if (side === 'left') {
      sibling = node.previousSibling;
      regExp = / $/;
    } else {
      sibling = node.nextSibling;
      regExp = /^ /;
    }

    if (sibling) {
      if (sibling.nodeType === 3) {
        isFlanked = regExp.test(sibling.nodeValue);
      } else if (options.preformattedCode && sibling.nodeName === 'CODE') {
        isFlanked = false;
      } else if (sibling.nodeType === 1 && !isBlock(sibling)) {
        isFlanked = regExp.test(sibling.textContent);
      }
    }
    return isFlanked
  }

  var reduce = Array.prototype.reduce;
  var escapes = [
    [/\\/g, '\\\\'],
    [/\*/g, '\\*'],
    [/^-/g, '\\-'],
    [/^\+ /g, '\\+ '],
    [/^(=+)/g, '\\$1'],
    [/^(#{1,6}) /g, '\\$1 '],
    [/`/g, '\\`'],
    [/^~~~/g, '\\~~~'],
    [/\[/g, '\\['],
    [/\]/g, '\\]'],
    [/^>/g, '\\>'],
    [/_/g, '\\_'],
    [/^(\d+)\. /g, '$1\\. ']
  ];

  function TurndownService (options) {
    if (!(this instanceof TurndownService)) return new TurndownService(options)

    var defaults = {
      rules: rules,
      headingStyle: 'setext',
      hr: '* * *',
      bulletListMarker: '*',
      codeBlockStyle: 'indented',
      fence: '```',
      emDelimiter: '_',
      strongDelimiter: '**',
      linkStyle: 'inlined',
      linkReferenceStyle: 'full',
      br: '  ',
      preformattedCode: false,
      blankReplacement: function (content, node) {
        return node.isBlock ? '\n\n' : ''
      },
      keepReplacement: function (content, node) {
        return node.isBlock ? '\n\n' + node.outerHTML + '\n\n' : node.outerHTML
      },
      defaultReplacement: function (content, node) {
        return node.isBlock ? '\n\n' + content + '\n\n' : content
      }
    };
    this.options = extend({}, defaults, options);
    this.rules = new Rules(this.options);
  }

  TurndownService.prototype = {
    /**
     * The entry point for converting a string or DOM node to Markdown
     * @public
     * @param {String|HTMLElement} input The string or DOM node to convert
     * @returns A Markdown representation of the input
     * @type String
     */

    turndown: function (input) {
      if (!canConvert(input)) {
        throw new TypeError(
          input + ' is not a string, or an element/document/fragment node.'
        )
      }

      if (input === '') return ''

      var output = process.call(this, new RootNode(input, this.options));
      return postProcess.call(this, output)
    },

    /**
     * Add one or more plugins
     * @public
     * @param {Function|Array} plugin The plugin or array of plugins to add
     * @returns The Turndown instance for chaining
     * @type Object
     */

    use: function (plugin) {
      if (Array.isArray(plugin)) {
        for (var i = 0; i < plugin.length; i++) this.use(plugin[i]);
      } else if (typeof plugin === 'function') {
        plugin(this);
      } else {
        throw new TypeError('plugin must be a Function or an Array of Functions')
      }
      return this
    },

    /**
     * Adds a rule
     * @public
     * @param {String} key The unique key of the rule
     * @param {Object} rule The rule
     * @returns The Turndown instance for chaining
     * @type Object
     */

    addRule: function (key, rule) {
      this.rules.add(key, rule);
      return this
    },

    /**
     * Keep a node (as HTML) that matches the filter
     * @public
     * @param {String|Array|Function} filter The unique key of the rule
     * @returns The Turndown instance for chaining
     * @type Object
     */

    keep: function (filter) {
      this.rules.keep(filter);
      return this
    },

    /**
     * Remove a node that matches the filter
     * @public
     * @param {String|Array|Function} filter The unique key of the rule
     * @returns The Turndown instance for chaining
     * @type Object
     */

    remove: function (filter) {
      this.rules.remove(filter);
      return this
    },

    /**
     * Escapes Markdown syntax
     * @public
     * @param {String} string The string to escape
     * @returns A string with Markdown syntax escaped
     * @type String
     */

    escape: function (string) {
      return escapes.reduce(function (accumulator, escape) {
        return accumulator.replace(escape[0], escape[1])
      }, string)
    }
  };

  /**
   * Reduces a DOM node down to its Markdown string equivalent
   * @private
   * @param {HTMLElement} parentNode The node to convert
   * @returns A Markdown representation of the node
   * @type String
   */

  function process (parentNode) {
    var self = this;
    return reduce.call(parentNode.childNodes, function (output, node) {
      node = new Node(node, self.options);

      var replacement = '';
      if (node.nodeType === 3) {
        replacement = node.isCode ? node.nodeValue : self.escape(node.nodeValue);
      } else if (node.nodeType === 1) {
        replacement = replacementForNode.call(self, node);
      }

      return join(output, replacement)
    }, '')
  }

  /**
   * Appends strings as each rule requires and trims the output
   * @private
   * @param {String} output The conversion output
   * @returns A trimmed version of the ouput
   * @type String
   */

  function postProcess (output) {
    var self = this;
    this.rules.forEach(function (rule) {
      if (typeof rule.append === 'function') {
        output = join(output, rule.append(self.options));
      }
    });

    return output.replace(/^[\t\r\n]+/, '').replace(/[\t\r\n\s]+$/, '')
  }

  /**
   * Converts an element node to its Markdown equivalent
   * @private
   * @param {HTMLElement} node The node to convert
   * @returns A Markdown representation of the node
   * @type String
   */

  function replacementForNode (node) {
    var rule = this.rules.forNode(node);
    var content = process.call(this, node);
    var whitespace = node.flankingWhitespace;
    if (whitespace.leading || whitespace.trailing) content = content.trim();
    return (
      whitespace.leading +
      rule.replacement(content, node, this.options) +
      whitespace.trailing
    )
  }

  /**
   * Joins replacement to the current output with appropriate number of new lines
   * @private
   * @param {String} output The current conversion output
   * @param {String} replacement The string to append to the output
   * @returns Joined output
   * @type String
   */

  function join (output, replacement) {
    var s1 = trimTrailingNewlines(output);
    var s2 = trimLeadingNewlines(replacement);
    var nls = Math.max(output.length - s1.length, replacement.length - s2.length);
    var separator = '\n\n'.substring(0, nls);

    return s1 + separator + s2
  }

  /**
   * Determines whether an input can be converted
   * @private
   * @param {String|HTMLElement} input Describe this parameter
   * @returns Describe what it returns
   * @type String|Object|Array|Boolean|Number
   */

  function canConvert (input) {
    return (
      input != null && (
        typeof input === 'string' ||
        (input.nodeType && (
          input.nodeType === 1 || input.nodeType === 9 || input.nodeType === 11
        ))
      )
    )
  }

  return TurndownService;

}());

const JSZip = (() => {
const setImmediate = (callback, ...args) => queueMicrotask(() => callback(...args));
const module = {exports:{}};
const exports = module.exports;
/*
JSZip is dual licensed. At your choice you may use it under the MIT license *or* the GPLv3
license.

The MIT License
===============

Copyright (c) 2009-2016 Stuart Knightley, David Duponchel, Franz Buchinger, António Afonso

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
*/
/*!

JSZip v3.10.1 - A JavaScript class for generating and reading zip files
<http://stuartk.com/jszip>

(c) 2009-2016 Stuart Knightley <stuart [at] stuartk.com>
Dual licenced under the MIT license or GPLv3. See https://raw.github.com/Stuk/jszip/main/LICENSE.markdown.

JSZip uses the library pako released under the MIT license :
https://github.com/nodeca/pako/blob/main/LICENSE
*/

!function(e){if("object"==typeof exports&&"undefined"!=typeof module)module.exports=e();else if("function"==typeof define&&define.amd)define([],e);else{("undefined"!=typeof window?window:"undefined"!=typeof global?global:"undefined"!=typeof self?self:this).JSZip=e()}}(function(){return function s(a,o,h){function u(r,e){if(!o[r]){if(!a[r]){var t="function"==typeof require&&require;if(!e&&t)return t(r,!0);if(l)return l(r,!0);var n=new Error("Cannot find module '"+r+"'");throw n.code="MODULE_NOT_FOUND",n}var i=o[r]={exports:{}};a[r][0].call(i.exports,function(e){var t=a[r][1][e];return u(t||e)},i,i.exports,s,a,o,h)}return o[r].exports}for(var l="function"==typeof require&&require,e=0;e<h.length;e++)u(h[e]);return u}({1:[function(e,t,r){"use strict";var d=e("./utils"),c=e("./support"),p="ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=";r.encode=function(e){for(var t,r,n,i,s,a,o,h=[],u=0,l=e.length,f=l,c="string"!==d.getTypeOf(e);u<e.length;)f=l-u,n=c?(t=e[u++],r=u<l?e[u++]:0,u<l?e[u++]:0):(t=e.charCodeAt(u++),r=u<l?e.charCodeAt(u++):0,u<l?e.charCodeAt(u++):0),i=t>>2,s=(3&t)<<4|r>>4,a=1<f?(15&r)<<2|n>>6:64,o=2<f?63&n:64,h.push(p.charAt(i)+p.charAt(s)+p.charAt(a)+p.charAt(o));return h.join("")},r.decode=function(e){var t,r,n,i,s,a,o=0,h=0,u="data:";if(e.substr(0,u.length)===u)throw new Error("Invalid base64 input, it looks like a data url.");var l,f=3*(e=e.replace(/[^A-Za-z0-9+/=]/g,"")).length/4;if(e.charAt(e.length-1)===p.charAt(64)&&f--,e.charAt(e.length-2)===p.charAt(64)&&f--,f%1!=0)throw new Error("Invalid base64 input, bad content length.");for(l=c.uint8array?new Uint8Array(0|f):new Array(0|f);o<e.length;)t=p.indexOf(e.charAt(o++))<<2|(i=p.indexOf(e.charAt(o++)))>>4,r=(15&i)<<4|(s=p.indexOf(e.charAt(o++)))>>2,n=(3&s)<<6|(a=p.indexOf(e.charAt(o++))),l[h++]=t,64!==s&&(l[h++]=r),64!==a&&(l[h++]=n);return l}},{"./support":30,"./utils":32}],2:[function(e,t,r){"use strict";var n=e("./external"),i=e("./stream/DataWorker"),s=e("./stream/Crc32Probe"),a=e("./stream/DataLengthProbe");function o(e,t,r,n,i){this.compressedSize=e,this.uncompressedSize=t,this.crc32=r,this.compression=n,this.compressedContent=i}o.prototype={getContentWorker:function(){var e=new i(n.Promise.resolve(this.compressedContent)).pipe(this.compression.uncompressWorker()).pipe(new a("data_length")),t=this;return e.on("end",function(){if(this.streamInfo.data_length!==t.uncompressedSize)throw new Error("Bug : uncompressed data size mismatch")}),e},getCompressedWorker:function(){return new i(n.Promise.resolve(this.compressedContent)).withStreamInfo("compressedSize",this.compressedSize).withStreamInfo("uncompressedSize",this.uncompressedSize).withStreamInfo("crc32",this.crc32).withStreamInfo("compression",this.compression)}},o.createWorkerFrom=function(e,t,r){return e.pipe(new s).pipe(new a("uncompressedSize")).pipe(t.compressWorker(r)).pipe(new a("compressedSize")).withStreamInfo("compression",t)},t.exports=o},{"./external":6,"./stream/Crc32Probe":25,"./stream/DataLengthProbe":26,"./stream/DataWorker":27}],3:[function(e,t,r){"use strict";var n=e("./stream/GenericWorker");r.STORE={magic:"\0\0",compressWorker:function(){return new n("STORE compression")},uncompressWorker:function(){return new n("STORE decompression")}},r.DEFLATE=e("./flate")},{"./flate":7,"./stream/GenericWorker":28}],4:[function(e,t,r){"use strict";var n=e("./utils");var o=function(){for(var e,t=[],r=0;r<256;r++){e=r;for(var n=0;n<8;n++)e=1&e?3988292384^e>>>1:e>>>1;t[r]=e}return t}();t.exports=function(e,t){return void 0!==e&&e.length?"string"!==n.getTypeOf(e)?function(e,t,r,n){var i=o,s=n+r;e^=-1;for(var a=n;a<s;a++)e=e>>>8^i[255&(e^t[a])];return-1^e}(0|t,e,e.length,0):function(e,t,r,n){var i=o,s=n+r;e^=-1;for(var a=n;a<s;a++)e=e>>>8^i[255&(e^t.charCodeAt(a))];return-1^e}(0|t,e,e.length,0):0}},{"./utils":32}],5:[function(e,t,r){"use strict";r.base64=!1,r.binary=!1,r.dir=!1,r.createFolders=!0,r.date=null,r.compression=null,r.compressionOptions=null,r.comment=null,r.unixPermissions=null,r.dosPermissions=null},{}],6:[function(e,t,r){"use strict";var n=null;n="undefined"!=typeof Promise?Promise:e("lie"),t.exports={Promise:n}},{lie:37}],7:[function(e,t,r){"use strict";var n="undefined"!=typeof Uint8Array&&"undefined"!=typeof Uint16Array&&"undefined"!=typeof Uint32Array,i=e("pako"),s=e("./utils"),a=e("./stream/GenericWorker"),o=n?"uint8array":"array";function h(e,t){a.call(this,"FlateWorker/"+e),this._pako=null,this._pakoAction=e,this._pakoOptions=t,this.meta={}}r.magic="\b\0",s.inherits(h,a),h.prototype.processChunk=function(e){this.meta=e.meta,null===this._pako&&this._createPako(),this._pako.push(s.transformTo(o,e.data),!1)},h.prototype.flush=function(){a.prototype.flush.call(this),null===this._pako&&this._createPako(),this._pako.push([],!0)},h.prototype.cleanUp=function(){a.prototype.cleanUp.call(this),this._pako=null},h.prototype._createPako=function(){this._pako=new i[this._pakoAction]({raw:!0,level:this._pakoOptions.level||-1});var t=this;this._pako.onData=function(e){t.push({data:e,meta:t.meta})}},r.compressWorker=function(e){return new h("Deflate",e)},r.uncompressWorker=function(){return new h("Inflate",{})}},{"./stream/GenericWorker":28,"./utils":32,pako:38}],8:[function(e,t,r){"use strict";function A(e,t){var r,n="";for(r=0;r<t;r++)n+=String.fromCharCode(255&e),e>>>=8;return n}function n(e,t,r,n,i,s){var a,o,h=e.file,u=e.compression,l=s!==O.utf8encode,f=I.transformTo("string",s(h.name)),c=I.transformTo("string",O.utf8encode(h.name)),d=h.comment,p=I.transformTo("string",s(d)),m=I.transformTo("string",O.utf8encode(d)),_=c.length!==h.name.length,g=m.length!==d.length,b="",v="",y="",w=h.dir,k=h.date,x={crc32:0,compressedSize:0,uncompressedSize:0};t&&!r||(x.crc32=e.crc32,x.compressedSize=e.compressedSize,x.uncompressedSize=e.uncompressedSize);var S=0;t&&(S|=8),l||!_&&!g||(S|=2048);var z=0,C=0;w&&(z|=16),"UNIX"===i?(C=798,z|=function(e,t){var r=e;return e||(r=t?16893:33204),(65535&r)<<16}(h.unixPermissions,w)):(C=20,z|=function(e){return 63&(e||0)}(h.dosPermissions)),a=k.getUTCHours(),a<<=6,a|=k.getUTCMinutes(),a<<=5,a|=k.getUTCSeconds()/2,o=k.getUTCFullYear()-1980,o<<=4,o|=k.getUTCMonth()+1,o<<=5,o|=k.getUTCDate(),_&&(v=A(1,1)+A(B(f),4)+c,b+="up"+A(v.length,2)+v),g&&(y=A(1,1)+A(B(p),4)+m,b+="uc"+A(y.length,2)+y);var E="";return E+="\n\0",E+=A(S,2),E+=u.magic,E+=A(a,2),E+=A(o,2),E+=A(x.crc32,4),E+=A(x.compressedSize,4),E+=A(x.uncompressedSize,4),E+=A(f.length,2),E+=A(b.length,2),{fileRecord:R.LOCAL_FILE_HEADER+E+f+b,dirRecord:R.CENTRAL_FILE_HEADER+A(C,2)+E+A(p.length,2)+"\0\0\0\0"+A(z,4)+A(n,4)+f+b+p}}var I=e("../utils"),i=e("../stream/GenericWorker"),O=e("../utf8"),B=e("../crc32"),R=e("../signature");function s(e,t,r,n){i.call(this,"ZipFileWorker"),this.bytesWritten=0,this.zipComment=t,this.zipPlatform=r,this.encodeFileName=n,this.streamFiles=e,this.accumulate=!1,this.contentBuffer=[],this.dirRecords=[],this.currentSourceOffset=0,this.entriesCount=0,this.currentFile=null,this._sources=[]}I.inherits(s,i),s.prototype.push=function(e){var t=e.meta.percent||0,r=this.entriesCount,n=this._sources.length;this.accumulate?this.contentBuffer.push(e):(this.bytesWritten+=e.data.length,i.prototype.push.call(this,{data:e.data,meta:{currentFile:this.currentFile,percent:r?(t+100*(r-n-1))/r:100}}))},s.prototype.openedSource=function(e){this.currentSourceOffset=this.bytesWritten,this.currentFile=e.file.name;var t=this.streamFiles&&!e.file.dir;if(t){var r=n(e,t,!1,this.currentSourceOffset,this.zipPlatform,this.encodeFileName);this.push({data:r.fileRecord,meta:{percent:0}})}else this.accumulate=!0},s.prototype.closedSource=function(e){this.accumulate=!1;var t=this.streamFiles&&!e.file.dir,r=n(e,t,!0,this.currentSourceOffset,this.zipPlatform,this.encodeFileName);if(this.dirRecords.push(r.dirRecord),t)this.push({data:function(e){return R.DATA_DESCRIPTOR+A(e.crc32,4)+A(e.compressedSize,4)+A(e.uncompressedSize,4)}(e),meta:{percent:100}});else for(this.push({data:r.fileRecord,meta:{percent:0}});this.contentBuffer.length;)this.push(this.contentBuffer.shift());this.currentFile=null},s.prototype.flush=function(){for(var e=this.bytesWritten,t=0;t<this.dirRecords.length;t++)this.push({data:this.dirRecords[t],meta:{percent:100}});var r=this.bytesWritten-e,n=function(e,t,r,n,i){var s=I.transformTo("string",i(n));return R.CENTRAL_DIRECTORY_END+"\0\0\0\0"+A(e,2)+A(e,2)+A(t,4)+A(r,4)+A(s.length,2)+s}(this.dirRecords.length,r,e,this.zipComment,this.encodeFileName);this.push({data:n,meta:{percent:100}})},s.prototype.prepareNextSource=function(){this.previous=this._sources.shift(),this.openedSource(this.previous.streamInfo),this.isPaused?this.previous.pause():this.previous.resume()},s.prototype.registerPrevious=function(e){this._sources.push(e);var t=this;return e.on("data",function(e){t.processChunk(e)}),e.on("end",function(){t.closedSource(t.previous.streamInfo),t._sources.length?t.prepareNextSource():t.end()}),e.on("error",function(e){t.error(e)}),this},s.prototype.resume=function(){return!!i.prototype.resume.call(this)&&(!this.previous&&this._sources.length?(this.prepareNextSource(),!0):this.previous||this._sources.length||this.generatedError?void 0:(this.end(),!0))},s.prototype.error=function(e){var t=this._sources;if(!i.prototype.error.call(this,e))return!1;for(var r=0;r<t.length;r++)try{t[r].error(e)}catch(e){}return!0},s.prototype.lock=function(){i.prototype.lock.call(this);for(var e=this._sources,t=0;t<e.length;t++)e[t].lock()},t.exports=s},{"../crc32":4,"../signature":23,"../stream/GenericWorker":28,"../utf8":31,"../utils":32}],9:[function(e,t,r){"use strict";var u=e("../compressions"),n=e("./ZipFileWorker");r.generateWorker=function(e,a,t){var o=new n(a.streamFiles,t,a.platform,a.encodeFileName),h=0;try{e.forEach(function(e,t){h++;var r=function(e,t){var r=e||t,n=u[r];if(!n)throw new Error(r+" is not a valid compression method !");return n}(t.options.compression,a.compression),n=t.options.compressionOptions||a.compressionOptions||{},i=t.dir,s=t.date;t._compressWorker(r,n).withStreamInfo("file",{name:e,dir:i,date:s,comment:t.comment||"",unixPermissions:t.unixPermissions,dosPermissions:t.dosPermissions}).pipe(o)}),o.entriesCount=h}catch(e){o.error(e)}return o}},{"../compressions":3,"./ZipFileWorker":8}],10:[function(e,t,r){"use strict";function n(){if(!(this instanceof n))return new n;if(arguments.length)throw new Error("The constructor with parameters has been removed in JSZip 3.0, please check the upgrade guide.");this.files=Object.create(null),this.comment=null,this.root="",this.clone=function(){var e=new n;for(var t in this)"function"!=typeof this[t]&&(e[t]=this[t]);return e}}(n.prototype=e("./object")).loadAsync=e("./load"),n.support=e("./support"),n.defaults=e("./defaults"),n.version="3.10.1",n.loadAsync=function(e,t){return(new n).loadAsync(e,t)},n.external=e("./external"),t.exports=n},{"./defaults":5,"./external":6,"./load":11,"./object":15,"./support":30}],11:[function(e,t,r){"use strict";var u=e("./utils"),i=e("./external"),n=e("./utf8"),s=e("./zipEntries"),a=e("./stream/Crc32Probe"),l=e("./nodejsUtils");function f(n){return new i.Promise(function(e,t){var r=n.decompressed.getContentWorker().pipe(new a);r.on("error",function(e){t(e)}).on("end",function(){r.streamInfo.crc32!==n.decompressed.crc32?t(new Error("Corrupted zip : CRC32 mismatch")):e()}).resume()})}t.exports=function(e,o){var h=this;return o=u.extend(o||{},{base64:!1,checkCRC32:!1,optimizedBinaryString:!1,createFolders:!1,decodeFileName:n.utf8decode}),l.isNode&&l.isStream(e)?i.Promise.reject(new Error("JSZip can't accept a stream when loading a zip file.")):u.prepareContent("the loaded zip file",e,!0,o.optimizedBinaryString,o.base64).then(function(e){var t=new s(o);return t.load(e),t}).then(function(e){var t=[i.Promise.resolve(e)],r=e.files;if(o.checkCRC32)for(var n=0;n<r.length;n++)t.push(f(r[n]));return i.Promise.all(t)}).then(function(e){for(var t=e.shift(),r=t.files,n=0;n<r.length;n++){var i=r[n],s=i.fileNameStr,a=u.resolve(i.fileNameStr);h.file(a,i.decompressed,{binary:!0,optimizedBinaryString:!0,date:i.date,dir:i.dir,comment:i.fileCommentStr.length?i.fileCommentStr:null,unixPermissions:i.unixPermissions,dosPermissions:i.dosPermissions,createFolders:o.createFolders}),i.dir||(h.file(a).unsafeOriginalName=s)}return t.zipComment.length&&(h.comment=t.zipComment),h})}},{"./external":6,"./nodejsUtils":14,"./stream/Crc32Probe":25,"./utf8":31,"./utils":32,"./zipEntries":33}],12:[function(e,t,r){"use strict";var n=e("../utils"),i=e("../stream/GenericWorker");function s(e,t){i.call(this,"Nodejs stream input adapter for "+e),this._upstreamEnded=!1,this._bindStream(t)}n.inherits(s,i),s.prototype._bindStream=function(e){var t=this;(this._stream=e).pause(),e.on("data",function(e){t.push({data:e,meta:{percent:0}})}).on("error",function(e){t.isPaused?this.generatedError=e:t.error(e)}).on("end",function(){t.isPaused?t._upstreamEnded=!0:t.end()})},s.prototype.pause=function(){return!!i.prototype.pause.call(this)&&(this._stream.pause(),!0)},s.prototype.resume=function(){return!!i.prototype.resume.call(this)&&(this._upstreamEnded?this.end():this._stream.resume(),!0)},t.exports=s},{"../stream/GenericWorker":28,"../utils":32}],13:[function(e,t,r){"use strict";var i=e("readable-stream").Readable;function n(e,t,r){i.call(this,t),this._helper=e;var n=this;e.on("data",function(e,t){n.push(e)||n._helper.pause(),r&&r(t)}).on("error",function(e){n.emit("error",e)}).on("end",function(){n.push(null)})}e("../utils").inherits(n,i),n.prototype._read=function(){this._helper.resume()},t.exports=n},{"../utils":32,"readable-stream":16}],14:[function(e,t,r){"use strict";t.exports={isNode:"undefined"!=typeof Buffer,newBufferFrom:function(e,t){if(Buffer.from&&Buffer.from!==Uint8Array.from)return Buffer.from(e,t);if("number"==typeof e)throw new Error('The "data" argument must not be a number');return new Buffer(e,t)},allocBuffer:function(e){if(Buffer.alloc)return Buffer.alloc(e);var t=new Buffer(e);return t.fill(0),t},isBuffer:function(e){return Buffer.isBuffer(e)},isStream:function(e){return e&&"function"==typeof e.on&&"function"==typeof e.pause&&"function"==typeof e.resume}}},{}],15:[function(e,t,r){"use strict";function s(e,t,r){var n,i=u.getTypeOf(t),s=u.extend(r||{},f);s.date=s.date||new Date,null!==s.compression&&(s.compression=s.compression.toUpperCase()),"string"==typeof s.unixPermissions&&(s.unixPermissions=parseInt(s.unixPermissions,8)),s.unixPermissions&&16384&s.unixPermissions&&(s.dir=!0),s.dosPermissions&&16&s.dosPermissions&&(s.dir=!0),s.dir&&(e=g(e)),s.createFolders&&(n=_(e))&&b.call(this,n,!0);var a="string"===i&&!1===s.binary&&!1===s.base64;r&&void 0!==r.binary||(s.binary=!a),(t instanceof c&&0===t.uncompressedSize||s.dir||!t||0===t.length)&&(s.base64=!1,s.binary=!0,t="",s.compression="STORE",i="string");var o=null;o=t instanceof c||t instanceof l?t:p.isNode&&p.isStream(t)?new m(e,t):u.prepareContent(e,t,s.binary,s.optimizedBinaryString,s.base64);var h=new d(e,o,s);this.files[e]=h}var i=e("./utf8"),u=e("./utils"),l=e("./stream/GenericWorker"),a=e("./stream/StreamHelper"),f=e("./defaults"),c=e("./compressedObject"),d=e("./zipObject"),o=e("./generate"),p=e("./nodejsUtils"),m=e("./nodejs/NodejsStreamInputAdapter"),_=function(e){"/"===e.slice(-1)&&(e=e.substring(0,e.length-1));var t=e.lastIndexOf("/");return 0<t?e.substring(0,t):""},g=function(e){return"/"!==e.slice(-1)&&(e+="/"),e},b=function(e,t){return t=void 0!==t?t:f.createFolders,e=g(e),this.files[e]||s.call(this,e,null,{dir:!0,createFolders:t}),this.files[e]};function h(e){return"[object RegExp]"===Object.prototype.toString.call(e)}var n={load:function(){throw new Error("This method has been removed in JSZip 3.0, please check the upgrade guide.")},forEach:function(e){var t,r,n;for(t in this.files)n=this.files[t],(r=t.slice(this.root.length,t.length))&&t.slice(0,this.root.length)===this.root&&e(r,n)},filter:function(r){var n=[];return this.forEach(function(e,t){r(e,t)&&n.push(t)}),n},file:function(e,t,r){if(1!==arguments.length)return e=this.root+e,s.call(this,e,t,r),this;if(h(e)){var n=e;return this.filter(function(e,t){return!t.dir&&n.test(e)})}var i=this.files[this.root+e];return i&&!i.dir?i:null},folder:function(r){if(!r)return this;if(h(r))return this.filter(function(e,t){return t.dir&&r.test(e)});var e=this.root+r,t=b.call(this,e),n=this.clone();return n.root=t.name,n},remove:function(r){r=this.root+r;var e=this.files[r];if(e||("/"!==r.slice(-1)&&(r+="/"),e=this.files[r]),e&&!e.dir)delete this.files[r];else for(var t=this.filter(function(e,t){return t.name.slice(0,r.length)===r}),n=0;n<t.length;n++)delete this.files[t[n].name];return this},generate:function(){throw new Error("This method has been removed in JSZip 3.0, please check the upgrade guide.")},generateInternalStream:function(e){var t,r={};try{if((r=u.extend(e||{},{streamFiles:!1,compression:"STORE",compressionOptions:null,type:"",platform:"DOS",comment:null,mimeType:"application/zip",encodeFileName:i.utf8encode})).type=r.type.toLowerCase(),r.compression=r.compression.toUpperCase(),"binarystring"===r.type&&(r.type="string"),!r.type)throw new Error("No output type specified.");u.checkSupport(r.type),"darwin"!==r.platform&&"freebsd"!==r.platform&&"linux"!==r.platform&&"sunos"!==r.platform||(r.platform="UNIX"),"win32"===r.platform&&(r.platform="DOS");var n=r.comment||this.comment||"";t=o.generateWorker(this,r,n)}catch(e){(t=new l("error")).error(e)}return new a(t,r.type||"string",r.mimeType)},generateAsync:function(e,t){return this.generateInternalStream(e).accumulate(t)},generateNodeStream:function(e,t){return(e=e||{}).type||(e.type="nodebuffer"),this.generateInternalStream(e).toNodejsStream(t)}};t.exports=n},{"./compressedObject":2,"./defaults":5,"./generate":9,"./nodejs/NodejsStreamInputAdapter":12,"./nodejsUtils":14,"./stream/GenericWorker":28,"./stream/StreamHelper":29,"./utf8":31,"./utils":32,"./zipObject":35}],16:[function(e,t,r){"use strict";t.exports=e("stream")},{stream:void 0}],17:[function(e,t,r){"use strict";var n=e("./DataReader");function i(e){n.call(this,e);for(var t=0;t<this.data.length;t++)e[t]=255&e[t]}e("../utils").inherits(i,n),i.prototype.byteAt=function(e){return this.data[this.zero+e]},i.prototype.lastIndexOfSignature=function(e){for(var t=e.charCodeAt(0),r=e.charCodeAt(1),n=e.charCodeAt(2),i=e.charCodeAt(3),s=this.length-4;0<=s;--s)if(this.data[s]===t&&this.data[s+1]===r&&this.data[s+2]===n&&this.data[s+3]===i)return s-this.zero;return-1},i.prototype.readAndCheckSignature=function(e){var t=e.charCodeAt(0),r=e.charCodeAt(1),n=e.charCodeAt(2),i=e.charCodeAt(3),s=this.readData(4);return t===s[0]&&r===s[1]&&n===s[2]&&i===s[3]},i.prototype.readData=function(e){if(this.checkOffset(e),0===e)return[];var t=this.data.slice(this.zero+this.index,this.zero+this.index+e);return this.index+=e,t},t.exports=i},{"../utils":32,"./DataReader":18}],18:[function(e,t,r){"use strict";var n=e("../utils");function i(e){this.data=e,this.length=e.length,this.index=0,this.zero=0}i.prototype={checkOffset:function(e){this.checkIndex(this.index+e)},checkIndex:function(e){if(this.length<this.zero+e||e<0)throw new Error("End of data reached (data length = "+this.length+", asked index = "+e+"). Corrupted zip ?")},setIndex:function(e){this.checkIndex(e),this.index=e},skip:function(e){this.setIndex(this.index+e)},byteAt:function(){},readInt:function(e){var t,r=0;for(this.checkOffset(e),t=this.index+e-1;t>=this.index;t--)r=(r<<8)+this.byteAt(t);return this.index+=e,r},readString:function(e){return n.transformTo("string",this.readData(e))},readData:function(){},lastIndexOfSignature:function(){},readAndCheckSignature:function(){},readDate:function(){var e=this.readInt(4);return new Date(Date.UTC(1980+(e>>25&127),(e>>21&15)-1,e>>16&31,e>>11&31,e>>5&63,(31&e)<<1))}},t.exports=i},{"../utils":32}],19:[function(e,t,r){"use strict";var n=e("./Uint8ArrayReader");function i(e){n.call(this,e)}e("../utils").inherits(i,n),i.prototype.readData=function(e){this.checkOffset(e);var t=this.data.slice(this.zero+this.index,this.zero+this.index+e);return this.index+=e,t},t.exports=i},{"../utils":32,"./Uint8ArrayReader":21}],20:[function(e,t,r){"use strict";var n=e("./DataReader");function i(e){n.call(this,e)}e("../utils").inherits(i,n),i.prototype.byteAt=function(e){return this.data.charCodeAt(this.zero+e)},i.prototype.lastIndexOfSignature=function(e){return this.data.lastIndexOf(e)-this.zero},i.prototype.readAndCheckSignature=function(e){return e===this.readData(4)},i.prototype.readData=function(e){this.checkOffset(e);var t=this.data.slice(this.zero+this.index,this.zero+this.index+e);return this.index+=e,t},t.exports=i},{"../utils":32,"./DataReader":18}],21:[function(e,t,r){"use strict";var n=e("./ArrayReader");function i(e){n.call(this,e)}e("../utils").inherits(i,n),i.prototype.readData=function(e){if(this.checkOffset(e),0===e)return new Uint8Array(0);var t=this.data.subarray(this.zero+this.index,this.zero+this.index+e);return this.index+=e,t},t.exports=i},{"../utils":32,"./ArrayReader":17}],22:[function(e,t,r){"use strict";var n=e("../utils"),i=e("../support"),s=e("./ArrayReader"),a=e("./StringReader"),o=e("./NodeBufferReader"),h=e("./Uint8ArrayReader");t.exports=function(e){var t=n.getTypeOf(e);return n.checkSupport(t),"string"!==t||i.uint8array?"nodebuffer"===t?new o(e):i.uint8array?new h(n.transformTo("uint8array",e)):new s(n.transformTo("array",e)):new a(e)}},{"../support":30,"../utils":32,"./ArrayReader":17,"./NodeBufferReader":19,"./StringReader":20,"./Uint8ArrayReader":21}],23:[function(e,t,r){"use strict";r.LOCAL_FILE_HEADER="PK",r.CENTRAL_FILE_HEADER="PK",r.CENTRAL_DIRECTORY_END="PK",r.ZIP64_CENTRAL_DIRECTORY_LOCATOR="PK",r.ZIP64_CENTRAL_DIRECTORY_END="PK",r.DATA_DESCRIPTOR="PK\b"},{}],24:[function(e,t,r){"use strict";var n=e("./GenericWorker"),i=e("../utils");function s(e){n.call(this,"ConvertWorker to "+e),this.destType=e}i.inherits(s,n),s.prototype.processChunk=function(e){this.push({data:i.transformTo(this.destType,e.data),meta:e.meta})},t.exports=s},{"../utils":32,"./GenericWorker":28}],25:[function(e,t,r){"use strict";var n=e("./GenericWorker"),i=e("../crc32");function s(){n.call(this,"Crc32Probe"),this.withStreamInfo("crc32",0)}e("../utils").inherits(s,n),s.prototype.processChunk=function(e){this.streamInfo.crc32=i(e.data,this.streamInfo.crc32||0),this.push(e)},t.exports=s},{"../crc32":4,"../utils":32,"./GenericWorker":28}],26:[function(e,t,r){"use strict";var n=e("../utils"),i=e("./GenericWorker");function s(e){i.call(this,"DataLengthProbe for "+e),this.propName=e,this.withStreamInfo(e,0)}n.inherits(s,i),s.prototype.processChunk=function(e){if(e){var t=this.streamInfo[this.propName]||0;this.streamInfo[this.propName]=t+e.data.length}i.prototype.processChunk.call(this,e)},t.exports=s},{"../utils":32,"./GenericWorker":28}],27:[function(e,t,r){"use strict";var n=e("../utils"),i=e("./GenericWorker");function s(e){i.call(this,"DataWorker");var t=this;this.dataIsReady=!1,this.index=0,this.max=0,this.data=null,this.type="",this._tickScheduled=!1,e.then(function(e){t.dataIsReady=!0,t.data=e,t.max=e&&e.length||0,t.type=n.getTypeOf(e),t.isPaused||t._tickAndRepeat()},function(e){t.error(e)})}n.inherits(s,i),s.prototype.cleanUp=function(){i.prototype.cleanUp.call(this),this.data=null},s.prototype.resume=function(){return!!i.prototype.resume.call(this)&&(!this._tickScheduled&&this.dataIsReady&&(this._tickScheduled=!0,n.delay(this._tickAndRepeat,[],this)),!0)},s.prototype._tickAndRepeat=function(){this._tickScheduled=!1,this.isPaused||this.isFinished||(this._tick(),this.isFinished||(n.delay(this._tickAndRepeat,[],this),this._tickScheduled=!0))},s.prototype._tick=function(){if(this.isPaused||this.isFinished)return!1;var e=null,t=Math.min(this.max,this.index+16384);if(this.index>=this.max)return this.end();switch(this.type){case"string":e=this.data.substring(this.index,t);break;case"uint8array":e=this.data.subarray(this.index,t);break;case"array":case"nodebuffer":e=this.data.slice(this.index,t)}return this.index=t,this.push({data:e,meta:{percent:this.max?this.index/this.max*100:0}})},t.exports=s},{"../utils":32,"./GenericWorker":28}],28:[function(e,t,r){"use strict";function n(e){this.name=e||"default",this.streamInfo={},this.generatedError=null,this.extraStreamInfo={},this.isPaused=!0,this.isFinished=!1,this.isLocked=!1,this._listeners={data:[],end:[],error:[]},this.previous=null}n.prototype={push:function(e){this.emit("data",e)},end:function(){if(this.isFinished)return!1;this.flush();try{this.emit("end"),this.cleanUp(),this.isFinished=!0}catch(e){this.emit("error",e)}return!0},error:function(e){return!this.isFinished&&(this.isPaused?this.generatedError=e:(this.isFinished=!0,this.emit("error",e),this.previous&&this.previous.error(e),this.cleanUp()),!0)},on:function(e,t){return this._listeners[e].push(t),this},cleanUp:function(){this.streamInfo=this.generatedError=this.extraStreamInfo=null,this._listeners=[]},emit:function(e,t){if(this._listeners[e])for(var r=0;r<this._listeners[e].length;r++)this._listeners[e][r].call(this,t)},pipe:function(e){return e.registerPrevious(this)},registerPrevious:function(e){if(this.isLocked)throw new Error("The stream '"+this+"' has already been used.");this.streamInfo=e.streamInfo,this.mergeStreamInfo(),this.previous=e;var t=this;return e.on("data",function(e){t.processChunk(e)}),e.on("end",function(){t.end()}),e.on("error",function(e){t.error(e)}),this},pause:function(){return!this.isPaused&&!this.isFinished&&(this.isPaused=!0,this.previous&&this.previous.pause(),!0)},resume:function(){if(!this.isPaused||this.isFinished)return!1;var e=this.isPaused=!1;return this.generatedError&&(this.error(this.generatedError),e=!0),this.previous&&this.previous.resume(),!e},flush:function(){},processChunk:function(e){this.push(e)},withStreamInfo:function(e,t){return this.extraStreamInfo[e]=t,this.mergeStreamInfo(),this},mergeStreamInfo:function(){for(var e in this.extraStreamInfo)Object.prototype.hasOwnProperty.call(this.extraStreamInfo,e)&&(this.streamInfo[e]=this.extraStreamInfo[e])},lock:function(){if(this.isLocked)throw new Error("The stream '"+this+"' has already been used.");this.isLocked=!0,this.previous&&this.previous.lock()},toString:function(){var e="Worker "+this.name;return this.previous?this.previous+" -> "+e:e}},t.exports=n},{}],29:[function(e,t,r){"use strict";var h=e("../utils"),i=e("./ConvertWorker"),s=e("./GenericWorker"),u=e("../base64"),n=e("../support"),a=e("../external"),o=null;if(n.nodestream)try{o=e("../nodejs/NodejsStreamOutputAdapter")}catch(e){}function l(e,o){return new a.Promise(function(t,r){var n=[],i=e._internalType,s=e._outputType,a=e._mimeType;e.on("data",function(e,t){n.push(e),o&&o(t)}).on("error",function(e){n=[],r(e)}).on("end",function(){try{var e=function(e,t,r){switch(e){case"blob":return h.newBlob(h.transformTo("arraybuffer",t),r);case"base64":return u.encode(t);default:return h.transformTo(e,t)}}(s,function(e,t){var r,n=0,i=null,s=0;for(r=0;r<t.length;r++)s+=t[r].length;switch(e){case"string":return t.join("");case"array":return Array.prototype.concat.apply([],t);case"uint8array":for(i=new Uint8Array(s),r=0;r<t.length;r++)i.set(t[r],n),n+=t[r].length;return i;case"nodebuffer":return Buffer.concat(t);default:throw new Error("concat : unsupported type '"+e+"'")}}(i,n),a);t(e)}catch(e){r(e)}n=[]}).resume()})}function f(e,t,r){var n=t;switch(t){case"blob":case"arraybuffer":n="uint8array";break;case"base64":n="string"}try{this._internalType=n,this._outputType=t,this._mimeType=r,h.checkSupport(n),this._worker=e.pipe(new i(n)),e.lock()}catch(e){this._worker=new s("error"),this._worker.error(e)}}f.prototype={accumulate:function(e){return l(this,e)},on:function(e,t){var r=this;return"data"===e?this._worker.on(e,function(e){t.call(r,e.data,e.meta)}):this._worker.on(e,function(){h.delay(t,arguments,r)}),this},resume:function(){return h.delay(this._worker.resume,[],this._worker),this},pause:function(){return this._worker.pause(),this},toNodejsStream:function(e){if(h.checkSupport("nodestream"),"nodebuffer"!==this._outputType)throw new Error(this._outputType+" is not supported by this method");return new o(this,{objectMode:"nodebuffer"!==this._outputType},e)}},t.exports=f},{"../base64":1,"../external":6,"../nodejs/NodejsStreamOutputAdapter":13,"../support":30,"../utils":32,"./ConvertWorker":24,"./GenericWorker":28}],30:[function(e,t,r){"use strict";if(r.base64=!0,r.array=!0,r.string=!0,r.arraybuffer="undefined"!=typeof ArrayBuffer&&"undefined"!=typeof Uint8Array,r.nodebuffer="undefined"!=typeof Buffer,r.uint8array="undefined"!=typeof Uint8Array,"undefined"==typeof ArrayBuffer)r.blob=!1;else{var n=new ArrayBuffer(0);try{r.blob=0===new Blob([n],{type:"application/zip"}).size}catch(e){try{var i=new(self.BlobBuilder||self.WebKitBlobBuilder||self.MozBlobBuilder||self.MSBlobBuilder);i.append(n),r.blob=0===i.getBlob("application/zip").size}catch(e){r.blob=!1}}}try{r.nodestream=!!e("readable-stream").Readable}catch(e){r.nodestream=!1}},{"readable-stream":16}],31:[function(e,t,s){"use strict";for(var o=e("./utils"),h=e("./support"),r=e("./nodejsUtils"),n=e("./stream/GenericWorker"),u=new Array(256),i=0;i<256;i++)u[i]=252<=i?6:248<=i?5:240<=i?4:224<=i?3:192<=i?2:1;u[254]=u[254]=1;function a(){n.call(this,"utf-8 decode"),this.leftOver=null}function l(){n.call(this,"utf-8 encode")}s.utf8encode=function(e){return h.nodebuffer?r.newBufferFrom(e,"utf-8"):function(e){var t,r,n,i,s,a=e.length,o=0;for(i=0;i<a;i++)55296==(64512&(r=e.charCodeAt(i)))&&i+1<a&&56320==(64512&(n=e.charCodeAt(i+1)))&&(r=65536+(r-55296<<10)+(n-56320),i++),o+=r<128?1:r<2048?2:r<65536?3:4;for(t=h.uint8array?new Uint8Array(o):new Array(o),i=s=0;s<o;i++)55296==(64512&(r=e.charCodeAt(i)))&&i+1<a&&56320==(64512&(n=e.charCodeAt(i+1)))&&(r=65536+(r-55296<<10)+(n-56320),i++),r<128?t[s++]=r:(r<2048?t[s++]=192|r>>>6:(r<65536?t[s++]=224|r>>>12:(t[s++]=240|r>>>18,t[s++]=128|r>>>12&63),t[s++]=128|r>>>6&63),t[s++]=128|63&r);return t}(e)},s.utf8decode=function(e){return h.nodebuffer?o.transformTo("nodebuffer",e).toString("utf-8"):function(e){var t,r,n,i,s=e.length,a=new Array(2*s);for(t=r=0;t<s;)if((n=e[t++])<128)a[r++]=n;else if(4<(i=u[n]))a[r++]=65533,t+=i-1;else{for(n&=2===i?31:3===i?15:7;1<i&&t<s;)n=n<<6|63&e[t++],i--;1<i?a[r++]=65533:n<65536?a[r++]=n:(n-=65536,a[r++]=55296|n>>10&1023,a[r++]=56320|1023&n)}return a.length!==r&&(a.subarray?a=a.subarray(0,r):a.length=r),o.applyFromCharCode(a)}(e=o.transformTo(h.uint8array?"uint8array":"array",e))},o.inherits(a,n),a.prototype.processChunk=function(e){var t=o.transformTo(h.uint8array?"uint8array":"array",e.data);if(this.leftOver&&this.leftOver.length){if(h.uint8array){var r=t;(t=new Uint8Array(r.length+this.leftOver.length)).set(this.leftOver,0),t.set(r,this.leftOver.length)}else t=this.leftOver.concat(t);this.leftOver=null}var n=function(e,t){var r;for((t=t||e.length)>e.length&&(t=e.length),r=t-1;0<=r&&128==(192&e[r]);)r--;return r<0?t:0===r?t:r+u[e[r]]>t?r:t}(t),i=t;n!==t.length&&(h.uint8array?(i=t.subarray(0,n),this.leftOver=t.subarray(n,t.length)):(i=t.slice(0,n),this.leftOver=t.slice(n,t.length))),this.push({data:s.utf8decode(i),meta:e.meta})},a.prototype.flush=function(){this.leftOver&&this.leftOver.length&&(this.push({data:s.utf8decode(this.leftOver),meta:{}}),this.leftOver=null)},s.Utf8DecodeWorker=a,o.inherits(l,n),l.prototype.processChunk=function(e){this.push({data:s.utf8encode(e.data),meta:e.meta})},s.Utf8EncodeWorker=l},{"./nodejsUtils":14,"./stream/GenericWorker":28,"./support":30,"./utils":32}],32:[function(e,t,a){"use strict";var o=e("./support"),h=e("./base64"),r=e("./nodejsUtils"),u=e("./external");function n(e){return e}function l(e,t){for(var r=0;r<e.length;++r)t[r]=255&e.charCodeAt(r);return t}e("setimmediate"),a.newBlob=function(t,r){a.checkSupport("blob");try{return new Blob([t],{type:r})}catch(e){try{var n=new(self.BlobBuilder||self.WebKitBlobBuilder||self.MozBlobBuilder||self.MSBlobBuilder);return n.append(t),n.getBlob(r)}catch(e){throw new Error("Bug : can't construct the Blob.")}}};var i={stringifyByChunk:function(e,t,r){var n=[],i=0,s=e.length;if(s<=r)return String.fromCharCode.apply(null,e);for(;i<s;)"array"===t||"nodebuffer"===t?n.push(String.fromCharCode.apply(null,e.slice(i,Math.min(i+r,s)))):n.push(String.fromCharCode.apply(null,e.subarray(i,Math.min(i+r,s)))),i+=r;return n.join("")},stringifyByChar:function(e){for(var t="",r=0;r<e.length;r++)t+=String.fromCharCode(e[r]);return t},applyCanBeUsed:{uint8array:function(){try{return o.uint8array&&1===String.fromCharCode.apply(null,new Uint8Array(1)).length}catch(e){return!1}}(),nodebuffer:function(){try{return o.nodebuffer&&1===String.fromCharCode.apply(null,r.allocBuffer(1)).length}catch(e){return!1}}()}};function s(e){var t=65536,r=a.getTypeOf(e),n=!0;if("uint8array"===r?n=i.applyCanBeUsed.uint8array:"nodebuffer"===r&&(n=i.applyCanBeUsed.nodebuffer),n)for(;1<t;)try{return i.stringifyByChunk(e,r,t)}catch(e){t=Math.floor(t/2)}return i.stringifyByChar(e)}function f(e,t){for(var r=0;r<e.length;r++)t[r]=e[r];return t}a.applyFromCharCode=s;var c={};c.string={string:n,array:function(e){return l(e,new Array(e.length))},arraybuffer:function(e){return c.string.uint8array(e).buffer},uint8array:function(e){return l(e,new Uint8Array(e.length))},nodebuffer:function(e){return l(e,r.allocBuffer(e.length))}},c.array={string:s,array:n,arraybuffer:function(e){return new Uint8Array(e).buffer},uint8array:function(e){return new Uint8Array(e)},nodebuffer:function(e){return r.newBufferFrom(e)}},c.arraybuffer={string:function(e){return s(new Uint8Array(e))},array:function(e){return f(new Uint8Array(e),new Array(e.byteLength))},arraybuffer:n,uint8array:function(e){return new Uint8Array(e)},nodebuffer:function(e){return r.newBufferFrom(new Uint8Array(e))}},c.uint8array={string:s,array:function(e){return f(e,new Array(e.length))},arraybuffer:function(e){return e.buffer},uint8array:n,nodebuffer:function(e){return r.newBufferFrom(e)}},c.nodebuffer={string:s,array:function(e){return f(e,new Array(e.length))},arraybuffer:function(e){return c.nodebuffer.uint8array(e).buffer},uint8array:function(e){return f(e,new Uint8Array(e.length))},nodebuffer:n},a.transformTo=function(e,t){if(t=t||"",!e)return t;a.checkSupport(e);var r=a.getTypeOf(t);return c[r][e](t)},a.resolve=function(e){for(var t=e.split("/"),r=[],n=0;n<t.length;n++){var i=t[n];"."===i||""===i&&0!==n&&n!==t.length-1||(".."===i?r.pop():r.push(i))}return r.join("/")},a.getTypeOf=function(e){return"string"==typeof e?"string":"[object Array]"===Object.prototype.toString.call(e)?"array":o.nodebuffer&&r.isBuffer(e)?"nodebuffer":o.uint8array&&e instanceof Uint8Array?"uint8array":o.arraybuffer&&e instanceof ArrayBuffer?"arraybuffer":void 0},a.checkSupport=function(e){if(!o[e.toLowerCase()])throw new Error(e+" is not supported by this platform")},a.MAX_VALUE_16BITS=65535,a.MAX_VALUE_32BITS=-1,a.pretty=function(e){var t,r,n="";for(r=0;r<(e||"").length;r++)n+="\\x"+((t=e.charCodeAt(r))<16?"0":"")+t.toString(16).toUpperCase();return n},a.delay=function(e,t,r){setImmediate(function(){e.apply(r||null,t||[])})},a.inherits=function(e,t){function r(){}r.prototype=t.prototype,e.prototype=new r},a.extend=function(){var e,t,r={};for(e=0;e<arguments.length;e++)for(t in arguments[e])Object.prototype.hasOwnProperty.call(arguments[e],t)&&void 0===r[t]&&(r[t]=arguments[e][t]);return r},a.prepareContent=function(r,e,n,i,s){return u.Promise.resolve(e).then(function(n){return o.blob&&(n instanceof Blob||-1!==["[object File]","[object Blob]"].indexOf(Object.prototype.toString.call(n)))&&"undefined"!=typeof FileReader?new u.Promise(function(t,r){var e=new FileReader;e.onload=function(e){t(e.target.result)},e.onerror=function(e){r(e.target.error)},e.readAsArrayBuffer(n)}):n}).then(function(e){var t=a.getTypeOf(e);return t?("arraybuffer"===t?e=a.transformTo("uint8array",e):"string"===t&&(s?e=h.decode(e):n&&!0!==i&&(e=function(e){return l(e,o.uint8array?new Uint8Array(e.length):new Array(e.length))}(e))),e):u.Promise.reject(new Error("Can't read the data of '"+r+"'. Is it in a supported JavaScript type (String, Blob, ArrayBuffer, etc) ?"))})}},{"./base64":1,"./external":6,"./nodejsUtils":14,"./support":30,setimmediate:54}],33:[function(e,t,r){"use strict";var n=e("./reader/readerFor"),i=e("./utils"),s=e("./signature"),a=e("./zipEntry"),o=e("./support");function h(e){this.files=[],this.loadOptions=e}h.prototype={checkSignature:function(e){if(!this.reader.readAndCheckSignature(e)){this.reader.index-=4;var t=this.reader.readString(4);throw new Error("Corrupted zip or bug: unexpected signature ("+i.pretty(t)+", expected "+i.pretty(e)+")")}},isSignature:function(e,t){var r=this.reader.index;this.reader.setIndex(e);var n=this.reader.readString(4)===t;return this.reader.setIndex(r),n},readBlockEndOfCentral:function(){this.diskNumber=this.reader.readInt(2),this.diskWithCentralDirStart=this.reader.readInt(2),this.centralDirRecordsOnThisDisk=this.reader.readInt(2),this.centralDirRecords=this.reader.readInt(2),this.centralDirSize=this.reader.readInt(4),this.centralDirOffset=this.reader.readInt(4),this.zipCommentLength=this.reader.readInt(2);var e=this.reader.readData(this.zipCommentLength),t=o.uint8array?"uint8array":"array",r=i.transformTo(t,e);this.zipComment=this.loadOptions.decodeFileName(r)},readBlockZip64EndOfCentral:function(){this.zip64EndOfCentralSize=this.reader.readInt(8),this.reader.skip(4),this.diskNumber=this.reader.readInt(4),this.diskWithCentralDirStart=this.reader.readInt(4),this.centralDirRecordsOnThisDisk=this.reader.readInt(8),this.centralDirRecords=this.reader.readInt(8),this.centralDirSize=this.reader.readInt(8),this.centralDirOffset=this.reader.readInt(8),this.zip64ExtensibleData={};for(var e,t,r,n=this.zip64EndOfCentralSize-44;0<n;)e=this.reader.readInt(2),t=this.reader.readInt(4),r=this.reader.readData(t),this.zip64ExtensibleData[e]={id:e,length:t,value:r}},readBlockZip64EndOfCentralLocator:function(){if(this.diskWithZip64CentralDirStart=this.reader.readInt(4),this.relativeOffsetEndOfZip64CentralDir=this.reader.readInt(8),this.disksCount=this.reader.readInt(4),1<this.disksCount)throw new Error("Multi-volumes zip are not supported")},readLocalFiles:function(){var e,t;for(e=0;e<this.files.length;e++)t=this.files[e],this.reader.setIndex(t.localHeaderOffset),this.checkSignature(s.LOCAL_FILE_HEADER),t.readLocalPart(this.reader),t.handleUTF8(),t.processAttributes()},readCentralDir:function(){var e;for(this.reader.setIndex(this.centralDirOffset);this.reader.readAndCheckSignature(s.CENTRAL_FILE_HEADER);)(e=new a({zip64:this.zip64},this.loadOptions)).readCentralPart(this.reader),this.files.push(e);if(this.centralDirRecords!==this.files.length&&0!==this.centralDirRecords&&0===this.files.length)throw new Error("Corrupted zip or bug: expected "+this.centralDirRecords+" records in central dir, got "+this.files.length)},readEndOfCentral:function(){var e=this.reader.lastIndexOfSignature(s.CENTRAL_DIRECTORY_END);if(e<0)throw!this.isSignature(0,s.LOCAL_FILE_HEADER)?new Error("Can't find end of central directory : is this a zip file ? If it is, see https://stuk.github.io/jszip/documentation/howto/read_zip.html"):new Error("Corrupted zip: can't find end of central directory");this.reader.setIndex(e);var t=e;if(this.checkSignature(s.CENTRAL_DIRECTORY_END),this.readBlockEndOfCentral(),this.diskNumber===i.MAX_VALUE_16BITS||this.diskWithCentralDirStart===i.MAX_VALUE_16BITS||this.centralDirRecordsOnThisDisk===i.MAX_VALUE_16BITS||this.centralDirRecords===i.MAX_VALUE_16BITS||this.centralDirSize===i.MAX_VALUE_32BITS||this.centralDirOffset===i.MAX_VALUE_32BITS){if(this.zip64=!0,(e=this.reader.lastIndexOfSignature(s.ZIP64_CENTRAL_DIRECTORY_LOCATOR))<0)throw new Error("Corrupted zip: can't find the ZIP64 end of central directory locator");if(this.reader.setIndex(e),this.checkSignature(s.ZIP64_CENTRAL_DIRECTORY_LOCATOR),this.readBlockZip64EndOfCentralLocator(),!this.isSignature(this.relativeOffsetEndOfZip64CentralDir,s.ZIP64_CENTRAL_DIRECTORY_END)&&(this.relativeOffsetEndOfZip64CentralDir=this.reader.lastIndexOfSignature(s.ZIP64_CENTRAL_DIRECTORY_END),this.relativeOffsetEndOfZip64CentralDir<0))throw new Error("Corrupted zip: can't find the ZIP64 end of central directory");this.reader.setIndex(this.relativeOffsetEndOfZip64CentralDir),this.checkSignature(s.ZIP64_CENTRAL_DIRECTORY_END),this.readBlockZip64EndOfCentral()}var r=this.centralDirOffset+this.centralDirSize;this.zip64&&(r+=20,r+=12+this.zip64EndOfCentralSize);var n=t-r;if(0<n)this.isSignature(t,s.CENTRAL_FILE_HEADER)||(this.reader.zero=n);else if(n<0)throw new Error("Corrupted zip: missing "+Math.abs(n)+" bytes.")},prepareReader:function(e){this.reader=n(e)},load:function(e){this.prepareReader(e),this.readEndOfCentral(),this.readCentralDir(),this.readLocalFiles()}},t.exports=h},{"./reader/readerFor":22,"./signature":23,"./support":30,"./utils":32,"./zipEntry":34}],34:[function(e,t,r){"use strict";var n=e("./reader/readerFor"),s=e("./utils"),i=e("./compressedObject"),a=e("./crc32"),o=e("./utf8"),h=e("./compressions"),u=e("./support");function l(e,t){this.options=e,this.loadOptions=t}l.prototype={isEncrypted:function(){return 1==(1&this.bitFlag)},useUTF8:function(){return 2048==(2048&this.bitFlag)},readLocalPart:function(e){var t,r;if(e.skip(22),this.fileNameLength=e.readInt(2),r=e.readInt(2),this.fileName=e.readData(this.fileNameLength),e.skip(r),-1===this.compressedSize||-1===this.uncompressedSize)throw new Error("Bug or corrupted zip : didn't get enough information from the central directory (compressedSize === -1 || uncompressedSize === -1)");if(null===(t=function(e){for(var t in h)if(Object.prototype.hasOwnProperty.call(h,t)&&h[t].magic===e)return h[t];return null}(this.compressionMethod)))throw new Error("Corrupted zip : compression "+s.pretty(this.compressionMethod)+" unknown (inner file : "+s.transformTo("string",this.fileName)+")");this.decompressed=new i(this.compressedSize,this.uncompressedSize,this.crc32,t,e.readData(this.compressedSize))},readCentralPart:function(e){this.versionMadeBy=e.readInt(2),e.skip(2),this.bitFlag=e.readInt(2),this.compressionMethod=e.readString(2),this.date=e.readDate(),this.crc32=e.readInt(4),this.compressedSize=e.readInt(4),this.uncompressedSize=e.readInt(4);var t=e.readInt(2);if(this.extraFieldsLength=e.readInt(2),this.fileCommentLength=e.readInt(2),this.diskNumberStart=e.readInt(2),this.internalFileAttributes=e.readInt(2),this.externalFileAttributes=e.readInt(4),this.localHeaderOffset=e.readInt(4),this.isEncrypted())throw new Error("Encrypted zip are not supported");e.skip(t),this.readExtraFields(e),this.parseZIP64ExtraField(e),this.fileComment=e.readData(this.fileCommentLength)},processAttributes:function(){this.unixPermissions=null,this.dosPermissions=null;var e=this.versionMadeBy>>8;this.dir=!!(16&this.externalFileAttributes),0==e&&(this.dosPermissions=63&this.externalFileAttributes),3==e&&(this.unixPermissions=this.externalFileAttributes>>16&65535),this.dir||"/"!==this.fileNameStr.slice(-1)||(this.dir=!0)},parseZIP64ExtraField:function(){if(this.extraFields[1]){var e=n(this.extraFields[1].value);this.uncompressedSize===s.MAX_VALUE_32BITS&&(this.uncompressedSize=e.readInt(8)),this.compressedSize===s.MAX_VALUE_32BITS&&(this.compressedSize=e.readInt(8)),this.localHeaderOffset===s.MAX_VALUE_32BITS&&(this.localHeaderOffset=e.readInt(8)),this.diskNumberStart===s.MAX_VALUE_32BITS&&(this.diskNumberStart=e.readInt(4))}},readExtraFields:function(e){var t,r,n,i=e.index+this.extraFieldsLength;for(this.extraFields||(this.extraFields={});e.index+4<i;)t=e.readInt(2),r=e.readInt(2),n=e.readData(r),this.extraFields[t]={id:t,length:r,value:n};e.setIndex(i)},handleUTF8:function(){var e=u.uint8array?"uint8array":"array";if(this.useUTF8())this.fileNameStr=o.utf8decode(this.fileName),this.fileCommentStr=o.utf8decode(this.fileComment);else{var t=this.findExtraFieldUnicodePath();if(null!==t)this.fileNameStr=t;else{var r=s.transformTo(e,this.fileName);this.fileNameStr=this.loadOptions.decodeFileName(r)}var n=this.findExtraFieldUnicodeComment();if(null!==n)this.fileCommentStr=n;else{var i=s.transformTo(e,this.fileComment);this.fileCommentStr=this.loadOptions.decodeFileName(i)}}},findExtraFieldUnicodePath:function(){var e=this.extraFields[28789];if(e){var t=n(e.value);return 1!==t.readInt(1)?null:a(this.fileName)!==t.readInt(4)?null:o.utf8decode(t.readData(e.length-5))}return null},findExtraFieldUnicodeComment:function(){var e=this.extraFields[25461];if(e){var t=n(e.value);return 1!==t.readInt(1)?null:a(this.fileComment)!==t.readInt(4)?null:o.utf8decode(t.readData(e.length-5))}return null}},t.exports=l},{"./compressedObject":2,"./compressions":3,"./crc32":4,"./reader/readerFor":22,"./support":30,"./utf8":31,"./utils":32}],35:[function(e,t,r){"use strict";function n(e,t,r){this.name=e,this.dir=r.dir,this.date=r.date,this.comment=r.comment,this.unixPermissions=r.unixPermissions,this.dosPermissions=r.dosPermissions,this._data=t,this._dataBinary=r.binary,this.options={compression:r.compression,compressionOptions:r.compressionOptions}}var s=e("./stream/StreamHelper"),i=e("./stream/DataWorker"),a=e("./utf8"),o=e("./compressedObject"),h=e("./stream/GenericWorker");n.prototype={internalStream:function(e){var t=null,r="string";try{if(!e)throw new Error("No output type specified.");var n="string"===(r=e.toLowerCase())||"text"===r;"binarystring"!==r&&"text"!==r||(r="string"),t=this._decompressWorker();var i=!this._dataBinary;i&&!n&&(t=t.pipe(new a.Utf8EncodeWorker)),!i&&n&&(t=t.pipe(new a.Utf8DecodeWorker))}catch(e){(t=new h("error")).error(e)}return new s(t,r,"")},async:function(e,t){return this.internalStream(e).accumulate(t)},nodeStream:function(e,t){return this.internalStream(e||"nodebuffer").toNodejsStream(t)},_compressWorker:function(e,t){if(this._data instanceof o&&this._data.compression.magic===e.magic)return this._data.getCompressedWorker();var r=this._decompressWorker();return this._dataBinary||(r=r.pipe(new a.Utf8EncodeWorker)),o.createWorkerFrom(r,e,t)},_decompressWorker:function(){return this._data instanceof o?this._data.getContentWorker():this._data instanceof h?this._data:new i(this._data)}};for(var u=["asText","asBinary","asNodeBuffer","asUint8Array","asArrayBuffer"],l=function(){throw new Error("This method has been removed in JSZip 3.0, please check the upgrade guide.")},f=0;f<u.length;f++)n.prototype[u[f]]=l;t.exports=n},{"./compressedObject":2,"./stream/DataWorker":27,"./stream/GenericWorker":28,"./stream/StreamHelper":29,"./utf8":31}],36:[function(e,l,t){(function(t){"use strict";var r,n,e=t.MutationObserver||t.WebKitMutationObserver;if(e){var i=0,s=new e(u),a=t.document.createTextNode("");s.observe(a,{characterData:!0}),r=function(){a.data=i=++i%2}}else if(t.setImmediate||void 0===t.MessageChannel)r="document"in t&&"onreadystatechange"in t.document.createElement("script")?function(){var e=t.document.createElement("script");e.onreadystatechange=function(){u(),e.onreadystatechange=null,e.parentNode.removeChild(e),e=null},t.document.documentElement.appendChild(e)}:function(){setTimeout(u,0)};else{var o=new t.MessageChannel;o.port1.onmessage=u,r=function(){o.port2.postMessage(0)}}var h=[];function u(){var e,t;n=!0;for(var r=h.length;r;){for(t=h,h=[],e=-1;++e<r;)t[e]();r=h.length}n=!1}l.exports=function(e){1!==h.push(e)||n||r()}}).call(this,"undefined"!=typeof global?global:"undefined"!=typeof self?self:"undefined"!=typeof window?window:{})},{}],37:[function(e,t,r){"use strict";var i=e("immediate");function u(){}var l={},s=["REJECTED"],a=["FULFILLED"],n=["PENDING"];function o(e){if("function"!=typeof e)throw new TypeError("resolver must be a function");this.state=n,this.queue=[],this.outcome=void 0,e!==u&&d(this,e)}function h(e,t,r){this.promise=e,"function"==typeof t&&(this.onFulfilled=t,this.callFulfilled=this.otherCallFulfilled),"function"==typeof r&&(this.onRejected=r,this.callRejected=this.otherCallRejected)}function f(t,r,n){i(function(){var e;try{e=r(n)}catch(e){return l.reject(t,e)}e===t?l.reject(t,new TypeError("Cannot resolve promise with itself")):l.resolve(t,e)})}function c(e){var t=e&&e.then;if(e&&("object"==typeof e||"function"==typeof e)&&"function"==typeof t)return function(){t.apply(e,arguments)}}function d(t,e){var r=!1;function n(e){r||(r=!0,l.reject(t,e))}function i(e){r||(r=!0,l.resolve(t,e))}var s=p(function(){e(i,n)});"error"===s.status&&n(s.value)}function p(e,t){var r={};try{r.value=e(t),r.status="success"}catch(e){r.status="error",r.value=e}return r}(t.exports=o).prototype.finally=function(t){if("function"!=typeof t)return this;var r=this.constructor;return this.then(function(e){return r.resolve(t()).then(function(){return e})},function(e){return r.resolve(t()).then(function(){throw e})})},o.prototype.catch=function(e){return this.then(null,e)},o.prototype.then=function(e,t){if("function"!=typeof e&&this.state===a||"function"!=typeof t&&this.state===s)return this;var r=new this.constructor(u);this.state!==n?f(r,this.state===a?e:t,this.outcome):this.queue.push(new h(r,e,t));return r},h.prototype.callFulfilled=function(e){l.resolve(this.promise,e)},h.prototype.otherCallFulfilled=function(e){f(this.promise,this.onFulfilled,e)},h.prototype.callRejected=function(e){l.reject(this.promise,e)},h.prototype.otherCallRejected=function(e){f(this.promise,this.onRejected,e)},l.resolve=function(e,t){var r=p(c,t);if("error"===r.status)return l.reject(e,r.value);var n=r.value;if(n)d(e,n);else{e.state=a,e.outcome=t;for(var i=-1,s=e.queue.length;++i<s;)e.queue[i].callFulfilled(t)}return e},l.reject=function(e,t){e.state=s,e.outcome=t;for(var r=-1,n=e.queue.length;++r<n;)e.queue[r].callRejected(t);return e},o.resolve=function(e){if(e instanceof this)return e;return l.resolve(new this(u),e)},o.reject=function(e){var t=new this(u);return l.reject(t,e)},o.all=function(e){var r=this;if("[object Array]"!==Object.prototype.toString.call(e))return this.reject(new TypeError("must be an array"));var n=e.length,i=!1;if(!n)return this.resolve([]);var s=new Array(n),a=0,t=-1,o=new this(u);for(;++t<n;)h(e[t],t);return o;function h(e,t){r.resolve(e).then(function(e){s[t]=e,++a!==n||i||(i=!0,l.resolve(o,s))},function(e){i||(i=!0,l.reject(o,e))})}},o.race=function(e){var t=this;if("[object Array]"!==Object.prototype.toString.call(e))return this.reject(new TypeError("must be an array"));var r=e.length,n=!1;if(!r)return this.resolve([]);var i=-1,s=new this(u);for(;++i<r;)a=e[i],t.resolve(a).then(function(e){n||(n=!0,l.resolve(s,e))},function(e){n||(n=!0,l.reject(s,e))});var a;return s}},{immediate:36}],38:[function(e,t,r){"use strict";var n={};(0,e("./lib/utils/common").assign)(n,e("./lib/deflate"),e("./lib/inflate"),e("./lib/zlib/constants")),t.exports=n},{"./lib/deflate":39,"./lib/inflate":40,"./lib/utils/common":41,"./lib/zlib/constants":44}],39:[function(e,t,r){"use strict";var a=e("./zlib/deflate"),o=e("./utils/common"),h=e("./utils/strings"),i=e("./zlib/messages"),s=e("./zlib/zstream"),u=Object.prototype.toString,l=0,f=-1,c=0,d=8;function p(e){if(!(this instanceof p))return new p(e);this.options=o.assign({level:f,method:d,chunkSize:16384,windowBits:15,memLevel:8,strategy:c,to:""},e||{});var t=this.options;t.raw&&0<t.windowBits?t.windowBits=-t.windowBits:t.gzip&&0<t.windowBits&&t.windowBits<16&&(t.windowBits+=16),this.err=0,this.msg="",this.ended=!1,this.chunks=[],this.strm=new s,this.strm.avail_out=0;var r=a.deflateInit2(this.strm,t.level,t.method,t.windowBits,t.memLevel,t.strategy);if(r!==l)throw new Error(i[r]);if(t.header&&a.deflateSetHeader(this.strm,t.header),t.dictionary){var n;if(n="string"==typeof t.dictionary?h.string2buf(t.dictionary):"[object ArrayBuffer]"===u.call(t.dictionary)?new Uint8Array(t.dictionary):t.dictionary,(r=a.deflateSetDictionary(this.strm,n))!==l)throw new Error(i[r]);this._dict_set=!0}}function n(e,t){var r=new p(t);if(r.push(e,!0),r.err)throw r.msg||i[r.err];return r.result}p.prototype.push=function(e,t){var r,n,i=this.strm,s=this.options.chunkSize;if(this.ended)return!1;n=t===~~t?t:!0===t?4:0,"string"==typeof e?i.input=h.string2buf(e):"[object ArrayBuffer]"===u.call(e)?i.input=new Uint8Array(e):i.input=e,i.next_in=0,i.avail_in=i.input.length;do{if(0===i.avail_out&&(i.output=new o.Buf8(s),i.next_out=0,i.avail_out=s),1!==(r=a.deflate(i,n))&&r!==l)return this.onEnd(r),!(this.ended=!0);0!==i.avail_out&&(0!==i.avail_in||4!==n&&2!==n)||("string"===this.options.to?this.onData(h.buf2binstring(o.shrinkBuf(i.output,i.next_out))):this.onData(o.shrinkBuf(i.output,i.next_out)))}while((0<i.avail_in||0===i.avail_out)&&1!==r);return 4===n?(r=a.deflateEnd(this.strm),this.onEnd(r),this.ended=!0,r===l):2!==n||(this.onEnd(l),!(i.avail_out=0))},p.prototype.onData=function(e){this.chunks.push(e)},p.prototype.onEnd=function(e){e===l&&("string"===this.options.to?this.result=this.chunks.join(""):this.result=o.flattenChunks(this.chunks)),this.chunks=[],this.err=e,this.msg=this.strm.msg},r.Deflate=p,r.deflate=n,r.deflateRaw=function(e,t){return(t=t||{}).raw=!0,n(e,t)},r.gzip=function(e,t){return(t=t||{}).gzip=!0,n(e,t)}},{"./utils/common":41,"./utils/strings":42,"./zlib/deflate":46,"./zlib/messages":51,"./zlib/zstream":53}],40:[function(e,t,r){"use strict";var c=e("./zlib/inflate"),d=e("./utils/common"),p=e("./utils/strings"),m=e("./zlib/constants"),n=e("./zlib/messages"),i=e("./zlib/zstream"),s=e("./zlib/gzheader"),_=Object.prototype.toString;function a(e){if(!(this instanceof a))return new a(e);this.options=d.assign({chunkSize:16384,windowBits:0,to:""},e||{});var t=this.options;t.raw&&0<=t.windowBits&&t.windowBits<16&&(t.windowBits=-t.windowBits,0===t.windowBits&&(t.windowBits=-15)),!(0<=t.windowBits&&t.windowBits<16)||e&&e.windowBits||(t.windowBits+=32),15<t.windowBits&&t.windowBits<48&&0==(15&t.windowBits)&&(t.windowBits|=15),this.err=0,this.msg="",this.ended=!1,this.chunks=[],this.strm=new i,this.strm.avail_out=0;var r=c.inflateInit2(this.strm,t.windowBits);if(r!==m.Z_OK)throw new Error(n[r]);this.header=new s,c.inflateGetHeader(this.strm,this.header)}function o(e,t){var r=new a(t);if(r.push(e,!0),r.err)throw r.msg||n[r.err];return r.result}a.prototype.push=function(e,t){var r,n,i,s,a,o,h=this.strm,u=this.options.chunkSize,l=this.options.dictionary,f=!1;if(this.ended)return!1;n=t===~~t?t:!0===t?m.Z_FINISH:m.Z_NO_FLUSH,"string"==typeof e?h.input=p.binstring2buf(e):"[object ArrayBuffer]"===_.call(e)?h.input=new Uint8Array(e):h.input=e,h.next_in=0,h.avail_in=h.input.length;do{if(0===h.avail_out&&(h.output=new d.Buf8(u),h.next_out=0,h.avail_out=u),(r=c.inflate(h,m.Z_NO_FLUSH))===m.Z_NEED_DICT&&l&&(o="string"==typeof l?p.string2buf(l):"[object ArrayBuffer]"===_.call(l)?new Uint8Array(l):l,r=c.inflateSetDictionary(this.strm,o)),r===m.Z_BUF_ERROR&&!0===f&&(r=m.Z_OK,f=!1),r!==m.Z_STREAM_END&&r!==m.Z_OK)return this.onEnd(r),!(this.ended=!0);h.next_out&&(0!==h.avail_out&&r!==m.Z_STREAM_END&&(0!==h.avail_in||n!==m.Z_FINISH&&n!==m.Z_SYNC_FLUSH)||("string"===this.options.to?(i=p.utf8border(h.output,h.next_out),s=h.next_out-i,a=p.buf2string(h.output,i),h.next_out=s,h.avail_out=u-s,s&&d.arraySet(h.output,h.output,i,s,0),this.onData(a)):this.onData(d.shrinkBuf(h.output,h.next_out)))),0===h.avail_in&&0===h.avail_out&&(f=!0)}while((0<h.avail_in||0===h.avail_out)&&r!==m.Z_STREAM_END);return r===m.Z_STREAM_END&&(n=m.Z_FINISH),n===m.Z_FINISH?(r=c.inflateEnd(this.strm),this.onEnd(r),this.ended=!0,r===m.Z_OK):n!==m.Z_SYNC_FLUSH||(this.onEnd(m.Z_OK),!(h.avail_out=0))},a.prototype.onData=function(e){this.chunks.push(e)},a.prototype.onEnd=function(e){e===m.Z_OK&&("string"===this.options.to?this.result=this.chunks.join(""):this.result=d.flattenChunks(this.chunks)),this.chunks=[],this.err=e,this.msg=this.strm.msg},r.Inflate=a,r.inflate=o,r.inflateRaw=function(e,t){return(t=t||{}).raw=!0,o(e,t)},r.ungzip=o},{"./utils/common":41,"./utils/strings":42,"./zlib/constants":44,"./zlib/gzheader":47,"./zlib/inflate":49,"./zlib/messages":51,"./zlib/zstream":53}],41:[function(e,t,r){"use strict";var n="undefined"!=typeof Uint8Array&&"undefined"!=typeof Uint16Array&&"undefined"!=typeof Int32Array;r.assign=function(e){for(var t=Array.prototype.slice.call(arguments,1);t.length;){var r=t.shift();if(r){if("object"!=typeof r)throw new TypeError(r+"must be non-object");for(var n in r)r.hasOwnProperty(n)&&(e[n]=r[n])}}return e},r.shrinkBuf=function(e,t){return e.length===t?e:e.subarray?e.subarray(0,t):(e.length=t,e)};var i={arraySet:function(e,t,r,n,i){if(t.subarray&&e.subarray)e.set(t.subarray(r,r+n),i);else for(var s=0;s<n;s++)e[i+s]=t[r+s]},flattenChunks:function(e){var t,r,n,i,s,a;for(t=n=0,r=e.length;t<r;t++)n+=e[t].length;for(a=new Uint8Array(n),t=i=0,r=e.length;t<r;t++)s=e[t],a.set(s,i),i+=s.length;return a}},s={arraySet:function(e,t,r,n,i){for(var s=0;s<n;s++)e[i+s]=t[r+s]},flattenChunks:function(e){return[].concat.apply([],e)}};r.setTyped=function(e){e?(r.Buf8=Uint8Array,r.Buf16=Uint16Array,r.Buf32=Int32Array,r.assign(r,i)):(r.Buf8=Array,r.Buf16=Array,r.Buf32=Array,r.assign(r,s))},r.setTyped(n)},{}],42:[function(e,t,r){"use strict";var h=e("./common"),i=!0,s=!0;try{String.fromCharCode.apply(null,[0])}catch(e){i=!1}try{String.fromCharCode.apply(null,new Uint8Array(1))}catch(e){s=!1}for(var u=new h.Buf8(256),n=0;n<256;n++)u[n]=252<=n?6:248<=n?5:240<=n?4:224<=n?3:192<=n?2:1;function l(e,t){if(t<65537&&(e.subarray&&s||!e.subarray&&i))return String.fromCharCode.apply(null,h.shrinkBuf(e,t));for(var r="",n=0;n<t;n++)r+=String.fromCharCode(e[n]);return r}u[254]=u[254]=1,r.string2buf=function(e){var t,r,n,i,s,a=e.length,o=0;for(i=0;i<a;i++)55296==(64512&(r=e.charCodeAt(i)))&&i+1<a&&56320==(64512&(n=e.charCodeAt(i+1)))&&(r=65536+(r-55296<<10)+(n-56320),i++),o+=r<128?1:r<2048?2:r<65536?3:4;for(t=new h.Buf8(o),i=s=0;s<o;i++)55296==(64512&(r=e.charCodeAt(i)))&&i+1<a&&56320==(64512&(n=e.charCodeAt(i+1)))&&(r=65536+(r-55296<<10)+(n-56320),i++),r<128?t[s++]=r:(r<2048?t[s++]=192|r>>>6:(r<65536?t[s++]=224|r>>>12:(t[s++]=240|r>>>18,t[s++]=128|r>>>12&63),t[s++]=128|r>>>6&63),t[s++]=128|63&r);return t},r.buf2binstring=function(e){return l(e,e.length)},r.binstring2buf=function(e){for(var t=new h.Buf8(e.length),r=0,n=t.length;r<n;r++)t[r]=e.charCodeAt(r);return t},r.buf2string=function(e,t){var r,n,i,s,a=t||e.length,o=new Array(2*a);for(r=n=0;r<a;)if((i=e[r++])<128)o[n++]=i;else if(4<(s=u[i]))o[n++]=65533,r+=s-1;else{for(i&=2===s?31:3===s?15:7;1<s&&r<a;)i=i<<6|63&e[r++],s--;1<s?o[n++]=65533:i<65536?o[n++]=i:(i-=65536,o[n++]=55296|i>>10&1023,o[n++]=56320|1023&i)}return l(o,n)},r.utf8border=function(e,t){var r;for((t=t||e.length)>e.length&&(t=e.length),r=t-1;0<=r&&128==(192&e[r]);)r--;return r<0?t:0===r?t:r+u[e[r]]>t?r:t}},{"./common":41}],43:[function(e,t,r){"use strict";t.exports=function(e,t,r,n){for(var i=65535&e|0,s=e>>>16&65535|0,a=0;0!==r;){for(r-=a=2e3<r?2e3:r;s=s+(i=i+t[n++]|0)|0,--a;);i%=65521,s%=65521}return i|s<<16|0}},{}],44:[function(e,t,r){"use strict";t.exports={Z_NO_FLUSH:0,Z_PARTIAL_FLUSH:1,Z_SYNC_FLUSH:2,Z_FULL_FLUSH:3,Z_FINISH:4,Z_BLOCK:5,Z_TREES:6,Z_OK:0,Z_STREAM_END:1,Z_NEED_DICT:2,Z_ERRNO:-1,Z_STREAM_ERROR:-2,Z_DATA_ERROR:-3,Z_BUF_ERROR:-5,Z_NO_COMPRESSION:0,Z_BEST_SPEED:1,Z_BEST_COMPRESSION:9,Z_DEFAULT_COMPRESSION:-1,Z_FILTERED:1,Z_HUFFMAN_ONLY:2,Z_RLE:3,Z_FIXED:4,Z_DEFAULT_STRATEGY:0,Z_BINARY:0,Z_TEXT:1,Z_UNKNOWN:2,Z_DEFLATED:8}},{}],45:[function(e,t,r){"use strict";var o=function(){for(var e,t=[],r=0;r<256;r++){e=r;for(var n=0;n<8;n++)e=1&e?3988292384^e>>>1:e>>>1;t[r]=e}return t}();t.exports=function(e,t,r,n){var i=o,s=n+r;e^=-1;for(var a=n;a<s;a++)e=e>>>8^i[255&(e^t[a])];return-1^e}},{}],46:[function(e,t,r){"use strict";var h,c=e("../utils/common"),u=e("./trees"),d=e("./adler32"),p=e("./crc32"),n=e("./messages"),l=0,f=4,m=0,_=-2,g=-1,b=4,i=2,v=8,y=9,s=286,a=30,o=19,w=2*s+1,k=15,x=3,S=258,z=S+x+1,C=42,E=113,A=1,I=2,O=3,B=4;function R(e,t){return e.msg=n[t],t}function T(e){return(e<<1)-(4<e?9:0)}function D(e){for(var t=e.length;0<=--t;)e[t]=0}function F(e){var t=e.state,r=t.pending;r>e.avail_out&&(r=e.avail_out),0!==r&&(c.arraySet(e.output,t.pending_buf,t.pending_out,r,e.next_out),e.next_out+=r,t.pending_out+=r,e.total_out+=r,e.avail_out-=r,t.pending-=r,0===t.pending&&(t.pending_out=0))}function N(e,t){u._tr_flush_block(e,0<=e.block_start?e.block_start:-1,e.strstart-e.block_start,t),e.block_start=e.strstart,F(e.strm)}function U(e,t){e.pending_buf[e.pending++]=t}function P(e,t){e.pending_buf[e.pending++]=t>>>8&255,e.pending_buf[e.pending++]=255&t}function L(e,t){var r,n,i=e.max_chain_length,s=e.strstart,a=e.prev_length,o=e.nice_match,h=e.strstart>e.w_size-z?e.strstart-(e.w_size-z):0,u=e.window,l=e.w_mask,f=e.prev,c=e.strstart+S,d=u[s+a-1],p=u[s+a];e.prev_length>=e.good_match&&(i>>=2),o>e.lookahead&&(o=e.lookahead);do{if(u[(r=t)+a]===p&&u[r+a-1]===d&&u[r]===u[s]&&u[++r]===u[s+1]){s+=2,r++;do{}while(u[++s]===u[++r]&&u[++s]===u[++r]&&u[++s]===u[++r]&&u[++s]===u[++r]&&u[++s]===u[++r]&&u[++s]===u[++r]&&u[++s]===u[++r]&&u[++s]===u[++r]&&s<c);if(n=S-(c-s),s=c-S,a<n){if(e.match_start=t,o<=(a=n))break;d=u[s+a-1],p=u[s+a]}}}while((t=f[t&l])>h&&0!=--i);return a<=e.lookahead?a:e.lookahead}function j(e){var t,r,n,i,s,a,o,h,u,l,f=e.w_size;do{if(i=e.window_size-e.lookahead-e.strstart,e.strstart>=f+(f-z)){for(c.arraySet(e.window,e.window,f,f,0),e.match_start-=f,e.strstart-=f,e.block_start-=f,t=r=e.hash_size;n=e.head[--t],e.head[t]=f<=n?n-f:0,--r;);for(t=r=f;n=e.prev[--t],e.prev[t]=f<=n?n-f:0,--r;);i+=f}if(0===e.strm.avail_in)break;if(a=e.strm,o=e.window,h=e.strstart+e.lookahead,u=i,l=void 0,l=a.avail_in,u<l&&(l=u),r=0===l?0:(a.avail_in-=l,c.arraySet(o,a.input,a.next_in,l,h),1===a.state.wrap?a.adler=d(a.adler,o,l,h):2===a.state.wrap&&(a.adler=p(a.adler,o,l,h)),a.next_in+=l,a.total_in+=l,l),e.lookahead+=r,e.lookahead+e.insert>=x)for(s=e.strstart-e.insert,e.ins_h=e.window[s],e.ins_h=(e.ins_h<<e.hash_shift^e.window[s+1])&e.hash_mask;e.insert&&(e.ins_h=(e.ins_h<<e.hash_shift^e.window[s+x-1])&e.hash_mask,e.prev[s&e.w_mask]=e.head[e.ins_h],e.head[e.ins_h]=s,s++,e.insert--,!(e.lookahead+e.insert<x)););}while(e.lookahead<z&&0!==e.strm.avail_in)}function Z(e,t){for(var r,n;;){if(e.lookahead<z){if(j(e),e.lookahead<z&&t===l)return A;if(0===e.lookahead)break}if(r=0,e.lookahead>=x&&(e.ins_h=(e.ins_h<<e.hash_shift^e.window[e.strstart+x-1])&e.hash_mask,r=e.prev[e.strstart&e.w_mask]=e.head[e.ins_h],e.head[e.ins_h]=e.strstart),0!==r&&e.strstart-r<=e.w_size-z&&(e.match_length=L(e,r)),e.match_length>=x)if(n=u._tr_tally(e,e.strstart-e.match_start,e.match_length-x),e.lookahead-=e.match_length,e.match_length<=e.max_lazy_match&&e.lookahead>=x){for(e.match_length--;e.strstart++,e.ins_h=(e.ins_h<<e.hash_shift^e.window[e.strstart+x-1])&e.hash_mask,r=e.prev[e.strstart&e.w_mask]=e.head[e.ins_h],e.head[e.ins_h]=e.strstart,0!=--e.match_length;);e.strstart++}else e.strstart+=e.match_length,e.match_length=0,e.ins_h=e.window[e.strstart],e.ins_h=(e.ins_h<<e.hash_shift^e.window[e.strstart+1])&e.hash_mask;else n=u._tr_tally(e,0,e.window[e.strstart]),e.lookahead--,e.strstart++;if(n&&(N(e,!1),0===e.strm.avail_out))return A}return e.insert=e.strstart<x-1?e.strstart:x-1,t===f?(N(e,!0),0===e.strm.avail_out?O:B):e.last_lit&&(N(e,!1),0===e.strm.avail_out)?A:I}function W(e,t){for(var r,n,i;;){if(e.lookahead<z){if(j(e),e.lookahead<z&&t===l)return A;if(0===e.lookahead)break}if(r=0,e.lookahead>=x&&(e.ins_h=(e.ins_h<<e.hash_shift^e.window[e.strstart+x-1])&e.hash_mask,r=e.prev[e.strstart&e.w_mask]=e.head[e.ins_h],e.head[e.ins_h]=e.strstart),e.prev_length=e.match_length,e.prev_match=e.match_start,e.match_length=x-1,0!==r&&e.prev_length<e.max_lazy_match&&e.strstart-r<=e.w_size-z&&(e.match_length=L(e,r),e.match_length<=5&&(1===e.strategy||e.match_length===x&&4096<e.strstart-e.match_start)&&(e.match_length=x-1)),e.prev_length>=x&&e.match_length<=e.prev_length){for(i=e.strstart+e.lookahead-x,n=u._tr_tally(e,e.strstart-1-e.prev_match,e.prev_length-x),e.lookahead-=e.prev_length-1,e.prev_length-=2;++e.strstart<=i&&(e.ins_h=(e.ins_h<<e.hash_shift^e.window[e.strstart+x-1])&e.hash_mask,r=e.prev[e.strstart&e.w_mask]=e.head[e.ins_h],e.head[e.ins_h]=e.strstart),0!=--e.prev_length;);if(e.match_available=0,e.match_length=x-1,e.strstart++,n&&(N(e,!1),0===e.strm.avail_out))return A}else if(e.match_available){if((n=u._tr_tally(e,0,e.window[e.strstart-1]))&&N(e,!1),e.strstart++,e.lookahead--,0===e.strm.avail_out)return A}else e.match_available=1,e.strstart++,e.lookahead--}return e.match_available&&(n=u._tr_tally(e,0,e.window[e.strstart-1]),e.match_available=0),e.insert=e.strstart<x-1?e.strstart:x-1,t===f?(N(e,!0),0===e.strm.avail_out?O:B):e.last_lit&&(N(e,!1),0===e.strm.avail_out)?A:I}function M(e,t,r,n,i){this.good_length=e,this.max_lazy=t,this.nice_length=r,this.max_chain=n,this.func=i}function H(){this.strm=null,this.status=0,this.pending_buf=null,this.pending_buf_size=0,this.pending_out=0,this.pending=0,this.wrap=0,this.gzhead=null,this.gzindex=0,this.method=v,this.last_flush=-1,this.w_size=0,this.w_bits=0,this.w_mask=0,this.window=null,this.window_size=0,this.prev=null,this.head=null,this.ins_h=0,this.hash_size=0,this.hash_bits=0,this.hash_mask=0,this.hash_shift=0,this.block_start=0,this.match_length=0,this.prev_match=0,this.match_available=0,this.strstart=0,this.match_start=0,this.lookahead=0,this.prev_length=0,this.max_chain_length=0,this.max_lazy_match=0,this.level=0,this.strategy=0,this.good_match=0,this.nice_match=0,this.dyn_ltree=new c.Buf16(2*w),this.dyn_dtree=new c.Buf16(2*(2*a+1)),this.bl_tree=new c.Buf16(2*(2*o+1)),D(this.dyn_ltree),D(this.dyn_dtree),D(this.bl_tree),this.l_desc=null,this.d_desc=null,this.bl_desc=null,this.bl_count=new c.Buf16(k+1),this.heap=new c.Buf16(2*s+1),D(this.heap),this.heap_len=0,this.heap_max=0,this.depth=new c.Buf16(2*s+1),D(this.depth),this.l_buf=0,this.lit_bufsize=0,this.last_lit=0,this.d_buf=0,this.opt_len=0,this.static_len=0,this.matches=0,this.insert=0,this.bi_buf=0,this.bi_valid=0}function G(e){var t;return e&&e.state?(e.total_in=e.total_out=0,e.data_type=i,(t=e.state).pending=0,t.pending_out=0,t.wrap<0&&(t.wrap=-t.wrap),t.status=t.wrap?C:E,e.adler=2===t.wrap?0:1,t.last_flush=l,u._tr_init(t),m):R(e,_)}function K(e){var t=G(e);return t===m&&function(e){e.window_size=2*e.w_size,D(e.head),e.max_lazy_match=h[e.level].max_lazy,e.good_match=h[e.level].good_length,e.nice_match=h[e.level].nice_length,e.max_chain_length=h[e.level].max_chain,e.strstart=0,e.block_start=0,e.lookahead=0,e.insert=0,e.match_length=e.prev_length=x-1,e.match_available=0,e.ins_h=0}(e.state),t}function Y(e,t,r,n,i,s){if(!e)return _;var a=1;if(t===g&&(t=6),n<0?(a=0,n=-n):15<n&&(a=2,n-=16),i<1||y<i||r!==v||n<8||15<n||t<0||9<t||s<0||b<s)return R(e,_);8===n&&(n=9);var o=new H;return(e.state=o).strm=e,o.wrap=a,o.gzhead=null,o.w_bits=n,o.w_size=1<<o.w_bits,o.w_mask=o.w_size-1,o.hash_bits=i+7,o.hash_size=1<<o.hash_bits,o.hash_mask=o.hash_size-1,o.hash_shift=~~((o.hash_bits+x-1)/x),o.window=new c.Buf8(2*o.w_size),o.head=new c.Buf16(o.hash_size),o.prev=new c.Buf16(o.w_size),o.lit_bufsize=1<<i+6,o.pending_buf_size=4*o.lit_bufsize,o.pending_buf=new c.Buf8(o.pending_buf_size),o.d_buf=1*o.lit_bufsize,o.l_buf=3*o.lit_bufsize,o.level=t,o.strategy=s,o.method=r,K(e)}h=[new M(0,0,0,0,function(e,t){var r=65535;for(r>e.pending_buf_size-5&&(r=e.pending_buf_size-5);;){if(e.lookahead<=1){if(j(e),0===e.lookahead&&t===l)return A;if(0===e.lookahead)break}e.strstart+=e.lookahead,e.lookahead=0;var n=e.block_start+r;if((0===e.strstart||e.strstart>=n)&&(e.lookahead=e.strstart-n,e.strstart=n,N(e,!1),0===e.strm.avail_out))return A;if(e.strstart-e.block_start>=e.w_size-z&&(N(e,!1),0===e.strm.avail_out))return A}return e.insert=0,t===f?(N(e,!0),0===e.strm.avail_out?O:B):(e.strstart>e.block_start&&(N(e,!1),e.strm.avail_out),A)}),new M(4,4,8,4,Z),new M(4,5,16,8,Z),new M(4,6,32,32,Z),new M(4,4,16,16,W),new M(8,16,32,32,W),new M(8,16,128,128,W),new M(8,32,128,256,W),new M(32,128,258,1024,W),new M(32,258,258,4096,W)],r.deflateInit=function(e,t){return Y(e,t,v,15,8,0)},r.deflateInit2=Y,r.deflateReset=K,r.deflateResetKeep=G,r.deflateSetHeader=function(e,t){return e&&e.state?2!==e.state.wrap?_:(e.state.gzhead=t,m):_},r.deflate=function(e,t){var r,n,i,s;if(!e||!e.state||5<t||t<0)return e?R(e,_):_;if(n=e.state,!e.output||!e.input&&0!==e.avail_in||666===n.status&&t!==f)return R(e,0===e.avail_out?-5:_);if(n.strm=e,r=n.last_flush,n.last_flush=t,n.status===C)if(2===n.wrap)e.adler=0,U(n,31),U(n,139),U(n,8),n.gzhead?(U(n,(n.gzhead.text?1:0)+(n.gzhead.hcrc?2:0)+(n.gzhead.extra?4:0)+(n.gzhead.name?8:0)+(n.gzhead.comment?16:0)),U(n,255&n.gzhead.time),U(n,n.gzhead.time>>8&255),U(n,n.gzhead.time>>16&255),U(n,n.gzhead.time>>24&255),U(n,9===n.level?2:2<=n.strategy||n.level<2?4:0),U(n,255&n.gzhead.os),n.gzhead.extra&&n.gzhead.extra.length&&(U(n,255&n.gzhead.extra.length),U(n,n.gzhead.extra.length>>8&255)),n.gzhead.hcrc&&(e.adler=p(e.adler,n.pending_buf,n.pending,0)),n.gzindex=0,n.status=69):(U(n,0),U(n,0),U(n,0),U(n,0),U(n,0),U(n,9===n.level?2:2<=n.strategy||n.level<2?4:0),U(n,3),n.status=E);else{var a=v+(n.w_bits-8<<4)<<8;a|=(2<=n.strategy||n.level<2?0:n.level<6?1:6===n.level?2:3)<<6,0!==n.strstart&&(a|=32),a+=31-a%31,n.status=E,P(n,a),0!==n.strstart&&(P(n,e.adler>>>16),P(n,65535&e.adler)),e.adler=1}if(69===n.status)if(n.gzhead.extra){for(i=n.pending;n.gzindex<(65535&n.gzhead.extra.length)&&(n.pending!==n.pending_buf_size||(n.gzhead.hcrc&&n.pending>i&&(e.adler=p(e.adler,n.pending_buf,n.pending-i,i)),F(e),i=n.pending,n.pending!==n.pending_buf_size));)U(n,255&n.gzhead.extra[n.gzindex]),n.gzindex++;n.gzhead.hcrc&&n.pending>i&&(e.adler=p(e.adler,n.pending_buf,n.pending-i,i)),n.gzindex===n.gzhead.extra.length&&(n.gzindex=0,n.status=73)}else n.status=73;if(73===n.status)if(n.gzhead.name){i=n.pending;do{if(n.pending===n.pending_buf_size&&(n.gzhead.hcrc&&n.pending>i&&(e.adler=p(e.adler,n.pending_buf,n.pending-i,i)),F(e),i=n.pending,n.pending===n.pending_buf_size)){s=1;break}s=n.gzindex<n.gzhead.name.length?255&n.gzhead.name.charCodeAt(n.gzindex++):0,U(n,s)}while(0!==s);n.gzhead.hcrc&&n.pending>i&&(e.adler=p(e.adler,n.pending_buf,n.pending-i,i)),0===s&&(n.gzindex=0,n.status=91)}else n.status=91;if(91===n.status)if(n.gzhead.comment){i=n.pending;do{if(n.pending===n.pending_buf_size&&(n.gzhead.hcrc&&n.pending>i&&(e.adler=p(e.adler,n.pending_buf,n.pending-i,i)),F(e),i=n.pending,n.pending===n.pending_buf_size)){s=1;break}s=n.gzindex<n.gzhead.comment.length?255&n.gzhead.comment.charCodeAt(n.gzindex++):0,U(n,s)}while(0!==s);n.gzhead.hcrc&&n.pending>i&&(e.adler=p(e.adler,n.pending_buf,n.pending-i,i)),0===s&&(n.status=103)}else n.status=103;if(103===n.status&&(n.gzhead.hcrc?(n.pending+2>n.pending_buf_size&&F(e),n.pending+2<=n.pending_buf_size&&(U(n,255&e.adler),U(n,e.adler>>8&255),e.adler=0,n.status=E)):n.status=E),0!==n.pending){if(F(e),0===e.avail_out)return n.last_flush=-1,m}else if(0===e.avail_in&&T(t)<=T(r)&&t!==f)return R(e,-5);if(666===n.status&&0!==e.avail_in)return R(e,-5);if(0!==e.avail_in||0!==n.lookahead||t!==l&&666!==n.status){var o=2===n.strategy?function(e,t){for(var r;;){if(0===e.lookahead&&(j(e),0===e.lookahead)){if(t===l)return A;break}if(e.match_length=0,r=u._tr_tally(e,0,e.window[e.strstart]),e.lookahead--,e.strstart++,r&&(N(e,!1),0===e.strm.avail_out))return A}return e.insert=0,t===f?(N(e,!0),0===e.strm.avail_out?O:B):e.last_lit&&(N(e,!1),0===e.strm.avail_out)?A:I}(n,t):3===n.strategy?function(e,t){for(var r,n,i,s,a=e.window;;){if(e.lookahead<=S){if(j(e),e.lookahead<=S&&t===l)return A;if(0===e.lookahead)break}if(e.match_length=0,e.lookahead>=x&&0<e.strstart&&(n=a[i=e.strstart-1])===a[++i]&&n===a[++i]&&n===a[++i]){s=e.strstart+S;do{}while(n===a[++i]&&n===a[++i]&&n===a[++i]&&n===a[++i]&&n===a[++i]&&n===a[++i]&&n===a[++i]&&n===a[++i]&&i<s);e.match_length=S-(s-i),e.match_length>e.lookahead&&(e.match_length=e.lookahead)}if(e.match_length>=x?(r=u._tr_tally(e,1,e.match_length-x),e.lookahead-=e.match_length,e.strstart+=e.match_length,e.match_length=0):(r=u._tr_tally(e,0,e.window[e.strstart]),e.lookahead--,e.strstart++),r&&(N(e,!1),0===e.strm.avail_out))return A}return e.insert=0,t===f?(N(e,!0),0===e.strm.avail_out?O:B):e.last_lit&&(N(e,!1),0===e.strm.avail_out)?A:I}(n,t):h[n.level].func(n,t);if(o!==O&&o!==B||(n.status=666),o===A||o===O)return 0===e.avail_out&&(n.last_flush=-1),m;if(o===I&&(1===t?u._tr_align(n):5!==t&&(u._tr_stored_block(n,0,0,!1),3===t&&(D(n.head),0===n.lookahead&&(n.strstart=0,n.block_start=0,n.insert=0))),F(e),0===e.avail_out))return n.last_flush=-1,m}return t!==f?m:n.wrap<=0?1:(2===n.wrap?(U(n,255&e.adler),U(n,e.adler>>8&255),U(n,e.adler>>16&255),U(n,e.adler>>24&255),U(n,255&e.total_in),U(n,e.total_in>>8&255),U(n,e.total_in>>16&255),U(n,e.total_in>>24&255)):(P(n,e.adler>>>16),P(n,65535&e.adler)),F(e),0<n.wrap&&(n.wrap=-n.wrap),0!==n.pending?m:1)},r.deflateEnd=function(e){var t;return e&&e.state?(t=e.state.status)!==C&&69!==t&&73!==t&&91!==t&&103!==t&&t!==E&&666!==t?R(e,_):(e.state=null,t===E?R(e,-3):m):_},r.deflateSetDictionary=function(e,t){var r,n,i,s,a,o,h,u,l=t.length;if(!e||!e.state)return _;if(2===(s=(r=e.state).wrap)||1===s&&r.status!==C||r.lookahead)return _;for(1===s&&(e.adler=d(e.adler,t,l,0)),r.wrap=0,l>=r.w_size&&(0===s&&(D(r.head),r.strstart=0,r.block_start=0,r.insert=0),u=new c.Buf8(r.w_size),c.arraySet(u,t,l-r.w_size,r.w_size,0),t=u,l=r.w_size),a=e.avail_in,o=e.next_in,h=e.input,e.avail_in=l,e.next_in=0,e.input=t,j(r);r.lookahead>=x;){for(n=r.strstart,i=r.lookahead-(x-1);r.ins_h=(r.ins_h<<r.hash_shift^r.window[n+x-1])&r.hash_mask,r.prev[n&r.w_mask]=r.head[r.ins_h],r.head[r.ins_h]=n,n++,--i;);r.strstart=n,r.lookahead=x-1,j(r)}return r.strstart+=r.lookahead,r.block_start=r.strstart,r.insert=r.lookahead,r.lookahead=0,r.match_length=r.prev_length=x-1,r.match_available=0,e.next_in=o,e.input=h,e.avail_in=a,r.wrap=s,m},r.deflateInfo="pako deflate (from Nodeca project)"},{"../utils/common":41,"./adler32":43,"./crc32":45,"./messages":51,"./trees":52}],47:[function(e,t,r){"use strict";t.exports=function(){this.text=0,this.time=0,this.xflags=0,this.os=0,this.extra=null,this.extra_len=0,this.name="",this.comment="",this.hcrc=0,this.done=!1}},{}],48:[function(e,t,r){"use strict";t.exports=function(e,t){var r,n,i,s,a,o,h,u,l,f,c,d,p,m,_,g,b,v,y,w,k,x,S,z,C;r=e.state,n=e.next_in,z=e.input,i=n+(e.avail_in-5),s=e.next_out,C=e.output,a=s-(t-e.avail_out),o=s+(e.avail_out-257),h=r.dmax,u=r.wsize,l=r.whave,f=r.wnext,c=r.window,d=r.hold,p=r.bits,m=r.lencode,_=r.distcode,g=(1<<r.lenbits)-1,b=(1<<r.distbits)-1;e:do{p<15&&(d+=z[n++]<<p,p+=8,d+=z[n++]<<p,p+=8),v=m[d&g];t:for(;;){if(d>>>=y=v>>>24,p-=y,0===(y=v>>>16&255))C[s++]=65535&v;else{if(!(16&y)){if(0==(64&y)){v=m[(65535&v)+(d&(1<<y)-1)];continue t}if(32&y){r.mode=12;break e}e.msg="invalid literal/length code",r.mode=30;break e}w=65535&v,(y&=15)&&(p<y&&(d+=z[n++]<<p,p+=8),w+=d&(1<<y)-1,d>>>=y,p-=y),p<15&&(d+=z[n++]<<p,p+=8,d+=z[n++]<<p,p+=8),v=_[d&b];r:for(;;){if(d>>>=y=v>>>24,p-=y,!(16&(y=v>>>16&255))){if(0==(64&y)){v=_[(65535&v)+(d&(1<<y)-1)];continue r}e.msg="invalid distance code",r.mode=30;break e}if(k=65535&v,p<(y&=15)&&(d+=z[n++]<<p,(p+=8)<y&&(d+=z[n++]<<p,p+=8)),h<(k+=d&(1<<y)-1)){e.msg="invalid distance too far back",r.mode=30;break e}if(d>>>=y,p-=y,(y=s-a)<k){if(l<(y=k-y)&&r.sane){e.msg="invalid distance too far back",r.mode=30;break e}if(S=c,(x=0)===f){if(x+=u-y,y<w){for(w-=y;C[s++]=c[x++],--y;);x=s-k,S=C}}else if(f<y){if(x+=u+f-y,(y-=f)<w){for(w-=y;C[s++]=c[x++],--y;);if(x=0,f<w){for(w-=y=f;C[s++]=c[x++],--y;);x=s-k,S=C}}}else if(x+=f-y,y<w){for(w-=y;C[s++]=c[x++],--y;);x=s-k,S=C}for(;2<w;)C[s++]=S[x++],C[s++]=S[x++],C[s++]=S[x++],w-=3;w&&(C[s++]=S[x++],1<w&&(C[s++]=S[x++]))}else{for(x=s-k;C[s++]=C[x++],C[s++]=C[x++],C[s++]=C[x++],2<(w-=3););w&&(C[s++]=C[x++],1<w&&(C[s++]=C[x++]))}break}}break}}while(n<i&&s<o);n-=w=p>>3,d&=(1<<(p-=w<<3))-1,e.next_in=n,e.next_out=s,e.avail_in=n<i?i-n+5:5-(n-i),e.avail_out=s<o?o-s+257:257-(s-o),r.hold=d,r.bits=p}},{}],49:[function(e,t,r){"use strict";var I=e("../utils/common"),O=e("./adler32"),B=e("./crc32"),R=e("./inffast"),T=e("./inftrees"),D=1,F=2,N=0,U=-2,P=1,n=852,i=592;function L(e){return(e>>>24&255)+(e>>>8&65280)+((65280&e)<<8)+((255&e)<<24)}function s(){this.mode=0,this.last=!1,this.wrap=0,this.havedict=!1,this.flags=0,this.dmax=0,this.check=0,this.total=0,this.head=null,this.wbits=0,this.wsize=0,this.whave=0,this.wnext=0,this.window=null,this.hold=0,this.bits=0,this.length=0,this.offset=0,this.extra=0,this.lencode=null,this.distcode=null,this.lenbits=0,this.distbits=0,this.ncode=0,this.nlen=0,this.ndist=0,this.have=0,this.next=null,this.lens=new I.Buf16(320),this.work=new I.Buf16(288),this.lendyn=null,this.distdyn=null,this.sane=0,this.back=0,this.was=0}function a(e){var t;return e&&e.state?(t=e.state,e.total_in=e.total_out=t.total=0,e.msg="",t.wrap&&(e.adler=1&t.wrap),t.mode=P,t.last=0,t.havedict=0,t.dmax=32768,t.head=null,t.hold=0,t.bits=0,t.lencode=t.lendyn=new I.Buf32(n),t.distcode=t.distdyn=new I.Buf32(i),t.sane=1,t.back=-1,N):U}function o(e){var t;return e&&e.state?((t=e.state).wsize=0,t.whave=0,t.wnext=0,a(e)):U}function h(e,t){var r,n;return e&&e.state?(n=e.state,t<0?(r=0,t=-t):(r=1+(t>>4),t<48&&(t&=15)),t&&(t<8||15<t)?U:(null!==n.window&&n.wbits!==t&&(n.window=null),n.wrap=r,n.wbits=t,o(e))):U}function u(e,t){var r,n;return e?(n=new s,(e.state=n).window=null,(r=h(e,t))!==N&&(e.state=null),r):U}var l,f,c=!0;function j(e){if(c){var t;for(l=new I.Buf32(512),f=new I.Buf32(32),t=0;t<144;)e.lens[t++]=8;for(;t<256;)e.lens[t++]=9;for(;t<280;)e.lens[t++]=7;for(;t<288;)e.lens[t++]=8;for(T(D,e.lens,0,288,l,0,e.work,{bits:9}),t=0;t<32;)e.lens[t++]=5;T(F,e.lens,0,32,f,0,e.work,{bits:5}),c=!1}e.lencode=l,e.lenbits=9,e.distcode=f,e.distbits=5}function Z(e,t,r,n){var i,s=e.state;return null===s.window&&(s.wsize=1<<s.wbits,s.wnext=0,s.whave=0,s.window=new I.Buf8(s.wsize)),n>=s.wsize?(I.arraySet(s.window,t,r-s.wsize,s.wsize,0),s.wnext=0,s.whave=s.wsize):(n<(i=s.wsize-s.wnext)&&(i=n),I.arraySet(s.window,t,r-n,i,s.wnext),(n-=i)?(I.arraySet(s.window,t,r-n,n,0),s.wnext=n,s.whave=s.wsize):(s.wnext+=i,s.wnext===s.wsize&&(s.wnext=0),s.whave<s.wsize&&(s.whave+=i))),0}r.inflateReset=o,r.inflateReset2=h,r.inflateResetKeep=a,r.inflateInit=function(e){return u(e,15)},r.inflateInit2=u,r.inflate=function(e,t){var r,n,i,s,a,o,h,u,l,f,c,d,p,m,_,g,b,v,y,w,k,x,S,z,C=0,E=new I.Buf8(4),A=[16,17,18,0,8,7,9,6,10,5,11,4,12,3,13,2,14,1,15];if(!e||!e.state||!e.output||!e.input&&0!==e.avail_in)return U;12===(r=e.state).mode&&(r.mode=13),a=e.next_out,i=e.output,h=e.avail_out,s=e.next_in,n=e.input,o=e.avail_in,u=r.hold,l=r.bits,f=o,c=h,x=N;e:for(;;)switch(r.mode){case P:if(0===r.wrap){r.mode=13;break}for(;l<16;){if(0===o)break e;o--,u+=n[s++]<<l,l+=8}if(2&r.wrap&&35615===u){E[r.check=0]=255&u,E[1]=u>>>8&255,r.check=B(r.check,E,2,0),l=u=0,r.mode=2;break}if(r.flags=0,r.head&&(r.head.done=!1),!(1&r.wrap)||(((255&u)<<8)+(u>>8))%31){e.msg="incorrect header check",r.mode=30;break}if(8!=(15&u)){e.msg="unknown compression method",r.mode=30;break}if(l-=4,k=8+(15&(u>>>=4)),0===r.wbits)r.wbits=k;else if(k>r.wbits){e.msg="invalid window size",r.mode=30;break}r.dmax=1<<k,e.adler=r.check=1,r.mode=512&u?10:12,l=u=0;break;case 2:for(;l<16;){if(0===o)break e;o--,u+=n[s++]<<l,l+=8}if(r.flags=u,8!=(255&r.flags)){e.msg="unknown compression method",r.mode=30;break}if(57344&r.flags){e.msg="unknown header flags set",r.mode=30;break}r.head&&(r.head.text=u>>8&1),512&r.flags&&(E[0]=255&u,E[1]=u>>>8&255,r.check=B(r.check,E,2,0)),l=u=0,r.mode=3;case 3:for(;l<32;){if(0===o)break e;o--,u+=n[s++]<<l,l+=8}r.head&&(r.head.time=u),512&r.flags&&(E[0]=255&u,E[1]=u>>>8&255,E[2]=u>>>16&255,E[3]=u>>>24&255,r.check=B(r.check,E,4,0)),l=u=0,r.mode=4;case 4:for(;l<16;){if(0===o)break e;o--,u+=n[s++]<<l,l+=8}r.head&&(r.head.xflags=255&u,r.head.os=u>>8),512&r.flags&&(E[0]=255&u,E[1]=u>>>8&255,r.check=B(r.check,E,2,0)),l=u=0,r.mode=5;case 5:if(1024&r.flags){for(;l<16;){if(0===o)break e;o--,u+=n[s++]<<l,l+=8}r.length=u,r.head&&(r.head.extra_len=u),512&r.flags&&(E[0]=255&u,E[1]=u>>>8&255,r.check=B(r.check,E,2,0)),l=u=0}else r.head&&(r.head.extra=null);r.mode=6;case 6:if(1024&r.flags&&(o<(d=r.length)&&(d=o),d&&(r.head&&(k=r.head.extra_len-r.length,r.head.extra||(r.head.extra=new Array(r.head.extra_len)),I.arraySet(r.head.extra,n,s,d,k)),512&r.flags&&(r.check=B(r.check,n,d,s)),o-=d,s+=d,r.length-=d),r.length))break e;r.length=0,r.mode=7;case 7:if(2048&r.flags){if(0===o)break e;for(d=0;k=n[s+d++],r.head&&k&&r.length<65536&&(r.head.name+=String.fromCharCode(k)),k&&d<o;);if(512&r.flags&&(r.check=B(r.check,n,d,s)),o-=d,s+=d,k)break e}else r.head&&(r.head.name=null);r.length=0,r.mode=8;case 8:if(4096&r.flags){if(0===o)break e;for(d=0;k=n[s+d++],r.head&&k&&r.length<65536&&(r.head.comment+=String.fromCharCode(k)),k&&d<o;);if(512&r.flags&&(r.check=B(r.check,n,d,s)),o-=d,s+=d,k)break e}else r.head&&(r.head.comment=null);r.mode=9;case 9:if(512&r.flags){for(;l<16;){if(0===o)break e;o--,u+=n[s++]<<l,l+=8}if(u!==(65535&r.check)){e.msg="header crc mismatch",r.mode=30;break}l=u=0}r.head&&(r.head.hcrc=r.flags>>9&1,r.head.done=!0),e.adler=r.check=0,r.mode=12;break;case 10:for(;l<32;){if(0===o)break e;o--,u+=n[s++]<<l,l+=8}e.adler=r.check=L(u),l=u=0,r.mode=11;case 11:if(0===r.havedict)return e.next_out=a,e.avail_out=h,e.next_in=s,e.avail_in=o,r.hold=u,r.bits=l,2;e.adler=r.check=1,r.mode=12;case 12:if(5===t||6===t)break e;case 13:if(r.last){u>>>=7&l,l-=7&l,r.mode=27;break}for(;l<3;){if(0===o)break e;o--,u+=n[s++]<<l,l+=8}switch(r.last=1&u,l-=1,3&(u>>>=1)){case 0:r.mode=14;break;case 1:if(j(r),r.mode=20,6!==t)break;u>>>=2,l-=2;break e;case 2:r.mode=17;break;case 3:e.msg="invalid block type",r.mode=30}u>>>=2,l-=2;break;case 14:for(u>>>=7&l,l-=7&l;l<32;){if(0===o)break e;o--,u+=n[s++]<<l,l+=8}if((65535&u)!=(u>>>16^65535)){e.msg="invalid stored block lengths",r.mode=30;break}if(r.length=65535&u,l=u=0,r.mode=15,6===t)break e;case 15:r.mode=16;case 16:if(d=r.length){if(o<d&&(d=o),h<d&&(d=h),0===d)break e;I.arraySet(i,n,s,d,a),o-=d,s+=d,h-=d,a+=d,r.length-=d;break}r.mode=12;break;case 17:for(;l<14;){if(0===o)break e;o--,u+=n[s++]<<l,l+=8}if(r.nlen=257+(31&u),u>>>=5,l-=5,r.ndist=1+(31&u),u>>>=5,l-=5,r.ncode=4+(15&u),u>>>=4,l-=4,286<r.nlen||30<r.ndist){e.msg="too many length or distance symbols",r.mode=30;break}r.have=0,r.mode=18;case 18:for(;r.have<r.ncode;){for(;l<3;){if(0===o)break e;o--,u+=n[s++]<<l,l+=8}r.lens[A[r.have++]]=7&u,u>>>=3,l-=3}for(;r.have<19;)r.lens[A[r.have++]]=0;if(r.lencode=r.lendyn,r.lenbits=7,S={bits:r.lenbits},x=T(0,r.lens,0,19,r.lencode,0,r.work,S),r.lenbits=S.bits,x){e.msg="invalid code lengths set",r.mode=30;break}r.have=0,r.mode=19;case 19:for(;r.have<r.nlen+r.ndist;){for(;g=(C=r.lencode[u&(1<<r.lenbits)-1])>>>16&255,b=65535&C,!((_=C>>>24)<=l);){if(0===o)break e;o--,u+=n[s++]<<l,l+=8}if(b<16)u>>>=_,l-=_,r.lens[r.have++]=b;else{if(16===b){for(z=_+2;l<z;){if(0===o)break e;o--,u+=n[s++]<<l,l+=8}if(u>>>=_,l-=_,0===r.have){e.msg="invalid bit length repeat",r.mode=30;break}k=r.lens[r.have-1],d=3+(3&u),u>>>=2,l-=2}else if(17===b){for(z=_+3;l<z;){if(0===o)break e;o--,u+=n[s++]<<l,l+=8}l-=_,k=0,d=3+(7&(u>>>=_)),u>>>=3,l-=3}else{for(z=_+7;l<z;){if(0===o)break e;o--,u+=n[s++]<<l,l+=8}l-=_,k=0,d=11+(127&(u>>>=_)),u>>>=7,l-=7}if(r.have+d>r.nlen+r.ndist){e.msg="invalid bit length repeat",r.mode=30;break}for(;d--;)r.lens[r.have++]=k}}if(30===r.mode)break;if(0===r.lens[256]){e.msg="invalid code -- missing end-of-block",r.mode=30;break}if(r.lenbits=9,S={bits:r.lenbits},x=T(D,r.lens,0,r.nlen,r.lencode,0,r.work,S),r.lenbits=S.bits,x){e.msg="invalid literal/lengths set",r.mode=30;break}if(r.distbits=6,r.distcode=r.distdyn,S={bits:r.distbits},x=T(F,r.lens,r.nlen,r.ndist,r.distcode,0,r.work,S),r.distbits=S.bits,x){e.msg="invalid distances set",r.mode=30;break}if(r.mode=20,6===t)break e;case 20:r.mode=21;case 21:if(6<=o&&258<=h){e.next_out=a,e.avail_out=h,e.next_in=s,e.avail_in=o,r.hold=u,r.bits=l,R(e,c),a=e.next_out,i=e.output,h=e.avail_out,s=e.next_in,n=e.input,o=e.avail_in,u=r.hold,l=r.bits,12===r.mode&&(r.back=-1);break}for(r.back=0;g=(C=r.lencode[u&(1<<r.lenbits)-1])>>>16&255,b=65535&C,!((_=C>>>24)<=l);){if(0===o)break e;o--,u+=n[s++]<<l,l+=8}if(g&&0==(240&g)){for(v=_,y=g,w=b;g=(C=r.lencode[w+((u&(1<<v+y)-1)>>v)])>>>16&255,b=65535&C,!(v+(_=C>>>24)<=l);){if(0===o)break e;o--,u+=n[s++]<<l,l+=8}u>>>=v,l-=v,r.back+=v}if(u>>>=_,l-=_,r.back+=_,r.length=b,0===g){r.mode=26;break}if(32&g){r.back=-1,r.mode=12;break}if(64&g){e.msg="invalid literal/length code",r.mode=30;break}r.extra=15&g,r.mode=22;case 22:if(r.extra){for(z=r.extra;l<z;){if(0===o)break e;o--,u+=n[s++]<<l,l+=8}r.length+=u&(1<<r.extra)-1,u>>>=r.extra,l-=r.extra,r.back+=r.extra}r.was=r.length,r.mode=23;case 23:for(;g=(C=r.distcode[u&(1<<r.distbits)-1])>>>16&255,b=65535&C,!((_=C>>>24)<=l);){if(0===o)break e;o--,u+=n[s++]<<l,l+=8}if(0==(240&g)){for(v=_,y=g,w=b;g=(C=r.distcode[w+((u&(1<<v+y)-1)>>v)])>>>16&255,b=65535&C,!(v+(_=C>>>24)<=l);){if(0===o)break e;o--,u+=n[s++]<<l,l+=8}u>>>=v,l-=v,r.back+=v}if(u>>>=_,l-=_,r.back+=_,64&g){e.msg="invalid distance code",r.mode=30;break}r.offset=b,r.extra=15&g,r.mode=24;case 24:if(r.extra){for(z=r.extra;l<z;){if(0===o)break e;o--,u+=n[s++]<<l,l+=8}r.offset+=u&(1<<r.extra)-1,u>>>=r.extra,l-=r.extra,r.back+=r.extra}if(r.offset>r.dmax){e.msg="invalid distance too far back",r.mode=30;break}r.mode=25;case 25:if(0===h)break e;if(d=c-h,r.offset>d){if((d=r.offset-d)>r.whave&&r.sane){e.msg="invalid distance too far back",r.mode=30;break}p=d>r.wnext?(d-=r.wnext,r.wsize-d):r.wnext-d,d>r.length&&(d=r.length),m=r.window}else m=i,p=a-r.offset,d=r.length;for(h<d&&(d=h),h-=d,r.length-=d;i[a++]=m[p++],--d;);0===r.length&&(r.mode=21);break;case 26:if(0===h)break e;i[a++]=r.length,h--,r.mode=21;break;case 27:if(r.wrap){for(;l<32;){if(0===o)break e;o--,u|=n[s++]<<l,l+=8}if(c-=h,e.total_out+=c,r.total+=c,c&&(e.adler=r.check=r.flags?B(r.check,i,c,a-c):O(r.check,i,c,a-c)),c=h,(r.flags?u:L(u))!==r.check){e.msg="incorrect data check",r.mode=30;break}l=u=0}r.mode=28;case 28:if(r.wrap&&r.flags){for(;l<32;){if(0===o)break e;o--,u+=n[s++]<<l,l+=8}if(u!==(4294967295&r.total)){e.msg="incorrect length check",r.mode=30;break}l=u=0}r.mode=29;case 29:x=1;break e;case 30:x=-3;break e;case 31:return-4;case 32:default:return U}return e.next_out=a,e.avail_out=h,e.next_in=s,e.avail_in=o,r.hold=u,r.bits=l,(r.wsize||c!==e.avail_out&&r.mode<30&&(r.mode<27||4!==t))&&Z(e,e.output,e.next_out,c-e.avail_out)?(r.mode=31,-4):(f-=e.avail_in,c-=e.avail_out,e.total_in+=f,e.total_out+=c,r.total+=c,r.wrap&&c&&(e.adler=r.check=r.flags?B(r.check,i,c,e.next_out-c):O(r.check,i,c,e.next_out-c)),e.data_type=r.bits+(r.last?64:0)+(12===r.mode?128:0)+(20===r.mode||15===r.mode?256:0),(0==f&&0===c||4===t)&&x===N&&(x=-5),x)},r.inflateEnd=function(e){if(!e||!e.state)return U;var t=e.state;return t.window&&(t.window=null),e.state=null,N},r.inflateGetHeader=function(e,t){var r;return e&&e.state?0==(2&(r=e.state).wrap)?U:((r.head=t).done=!1,N):U},r.inflateSetDictionary=function(e,t){var r,n=t.length;return e&&e.state?0!==(r=e.state).wrap&&11!==r.mode?U:11===r.mode&&O(1,t,n,0)!==r.check?-3:Z(e,t,n,n)?(r.mode=31,-4):(r.havedict=1,N):U},r.inflateInfo="pako inflate (from Nodeca project)"},{"../utils/common":41,"./adler32":43,"./crc32":45,"./inffast":48,"./inftrees":50}],50:[function(e,t,r){"use strict";var D=e("../utils/common"),F=[3,4,5,6,7,8,9,10,11,13,15,17,19,23,27,31,35,43,51,59,67,83,99,115,131,163,195,227,258,0,0],N=[16,16,16,16,16,16,16,16,17,17,17,17,18,18,18,18,19,19,19,19,20,20,20,20,21,21,21,21,16,72,78],U=[1,2,3,4,5,7,9,13,17,25,33,49,65,97,129,193,257,385,513,769,1025,1537,2049,3073,4097,6145,8193,12289,16385,24577,0,0],P=[16,16,16,16,17,17,18,18,19,19,20,20,21,21,22,22,23,23,24,24,25,25,26,26,27,27,28,28,29,29,64,64];t.exports=function(e,t,r,n,i,s,a,o){var h,u,l,f,c,d,p,m,_,g=o.bits,b=0,v=0,y=0,w=0,k=0,x=0,S=0,z=0,C=0,E=0,A=null,I=0,O=new D.Buf16(16),B=new D.Buf16(16),R=null,T=0;for(b=0;b<=15;b++)O[b]=0;for(v=0;v<n;v++)O[t[r+v]]++;for(k=g,w=15;1<=w&&0===O[w];w--);if(w<k&&(k=w),0===w)return i[s++]=20971520,i[s++]=20971520,o.bits=1,0;for(y=1;y<w&&0===O[y];y++);for(k<y&&(k=y),b=z=1;b<=15;b++)if(z<<=1,(z-=O[b])<0)return-1;if(0<z&&(0===e||1!==w))return-1;for(B[1]=0,b=1;b<15;b++)B[b+1]=B[b]+O[b];for(v=0;v<n;v++)0!==t[r+v]&&(a[B[t[r+v]]++]=v);if(d=0===e?(A=R=a,19):1===e?(A=F,I-=257,R=N,T-=257,256):(A=U,R=P,-1),b=y,c=s,S=v=E=0,l=-1,f=(C=1<<(x=k))-1,1===e&&852<C||2===e&&592<C)return 1;for(;;){for(p=b-S,_=a[v]<d?(m=0,a[v]):a[v]>d?(m=R[T+a[v]],A[I+a[v]]):(m=96,0),h=1<<b-S,y=u=1<<x;i[c+(E>>S)+(u-=h)]=p<<24|m<<16|_|0,0!==u;);for(h=1<<b-1;E&h;)h>>=1;if(0!==h?(E&=h-1,E+=h):E=0,v++,0==--O[b]){if(b===w)break;b=t[r+a[v]]}if(k<b&&(E&f)!==l){for(0===S&&(S=k),c+=y,z=1<<(x=b-S);x+S<w&&!((z-=O[x+S])<=0);)x++,z<<=1;if(C+=1<<x,1===e&&852<C||2===e&&592<C)return 1;i[l=E&f]=k<<24|x<<16|c-s|0}}return 0!==E&&(i[c+E]=b-S<<24|64<<16|0),o.bits=k,0}},{"../utils/common":41}],51:[function(e,t,r){"use strict";t.exports={2:"need dictionary",1:"stream end",0:"","-1":"file error","-2":"stream error","-3":"data error","-4":"insufficient memory","-5":"buffer error","-6":"incompatible version"}},{}],52:[function(e,t,r){"use strict";var i=e("../utils/common"),o=0,h=1;function n(e){for(var t=e.length;0<=--t;)e[t]=0}var s=0,a=29,u=256,l=u+1+a,f=30,c=19,_=2*l+1,g=15,d=16,p=7,m=256,b=16,v=17,y=18,w=[0,0,0,0,0,0,0,0,1,1,1,1,2,2,2,2,3,3,3,3,4,4,4,4,5,5,5,5,0],k=[0,0,0,0,1,1,2,2,3,3,4,4,5,5,6,6,7,7,8,8,9,9,10,10,11,11,12,12,13,13],x=[0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,2,3,7],S=[16,17,18,0,8,7,9,6,10,5,11,4,12,3,13,2,14,1,15],z=new Array(2*(l+2));n(z);var C=new Array(2*f);n(C);var E=new Array(512);n(E);var A=new Array(256);n(A);var I=new Array(a);n(I);var O,B,R,T=new Array(f);function D(e,t,r,n,i){this.static_tree=e,this.extra_bits=t,this.extra_base=r,this.elems=n,this.max_length=i,this.has_stree=e&&e.length}function F(e,t){this.dyn_tree=e,this.max_code=0,this.stat_desc=t}function N(e){return e<256?E[e]:E[256+(e>>>7)]}function U(e,t){e.pending_buf[e.pending++]=255&t,e.pending_buf[e.pending++]=t>>>8&255}function P(e,t,r){e.bi_valid>d-r?(e.bi_buf|=t<<e.bi_valid&65535,U(e,e.bi_buf),e.bi_buf=t>>d-e.bi_valid,e.bi_valid+=r-d):(e.bi_buf|=t<<e.bi_valid&65535,e.bi_valid+=r)}function L(e,t,r){P(e,r[2*t],r[2*t+1])}function j(e,t){for(var r=0;r|=1&e,e>>>=1,r<<=1,0<--t;);return r>>>1}function Z(e,t,r){var n,i,s=new Array(g+1),a=0;for(n=1;n<=g;n++)s[n]=a=a+r[n-1]<<1;for(i=0;i<=t;i++){var o=e[2*i+1];0!==o&&(e[2*i]=j(s[o]++,o))}}function W(e){var t;for(t=0;t<l;t++)e.dyn_ltree[2*t]=0;for(t=0;t<f;t++)e.dyn_dtree[2*t]=0;for(t=0;t<c;t++)e.bl_tree[2*t]=0;e.dyn_ltree[2*m]=1,e.opt_len=e.static_len=0,e.last_lit=e.matches=0}function M(e){8<e.bi_valid?U(e,e.bi_buf):0<e.bi_valid&&(e.pending_buf[e.pending++]=e.bi_buf),e.bi_buf=0,e.bi_valid=0}function H(e,t,r,n){var i=2*t,s=2*r;return e[i]<e[s]||e[i]===e[s]&&n[t]<=n[r]}function G(e,t,r){for(var n=e.heap[r],i=r<<1;i<=e.heap_len&&(i<e.heap_len&&H(t,e.heap[i+1],e.heap[i],e.depth)&&i++,!H(t,n,e.heap[i],e.depth));)e.heap[r]=e.heap[i],r=i,i<<=1;e.heap[r]=n}function K(e,t,r){var n,i,s,a,o=0;if(0!==e.last_lit)for(;n=e.pending_buf[e.d_buf+2*o]<<8|e.pending_buf[e.d_buf+2*o+1],i=e.pending_buf[e.l_buf+o],o++,0===n?L(e,i,t):(L(e,(s=A[i])+u+1,t),0!==(a=w[s])&&P(e,i-=I[s],a),L(e,s=N(--n),r),0!==(a=k[s])&&P(e,n-=T[s],a)),o<e.last_lit;);L(e,m,t)}function Y(e,t){var r,n,i,s=t.dyn_tree,a=t.stat_desc.static_tree,o=t.stat_desc.has_stree,h=t.stat_desc.elems,u=-1;for(e.heap_len=0,e.heap_max=_,r=0;r<h;r++)0!==s[2*r]?(e.heap[++e.heap_len]=u=r,e.depth[r]=0):s[2*r+1]=0;for(;e.heap_len<2;)s[2*(i=e.heap[++e.heap_len]=u<2?++u:0)]=1,e.depth[i]=0,e.opt_len--,o&&(e.static_len-=a[2*i+1]);for(t.max_code=u,r=e.heap_len>>1;1<=r;r--)G(e,s,r);for(i=h;r=e.heap[1],e.heap[1]=e.heap[e.heap_len--],G(e,s,1),n=e.heap[1],e.heap[--e.heap_max]=r,e.heap[--e.heap_max]=n,s[2*i]=s[2*r]+s[2*n],e.depth[i]=(e.depth[r]>=e.depth[n]?e.depth[r]:e.depth[n])+1,s[2*r+1]=s[2*n+1]=i,e.heap[1]=i++,G(e,s,1),2<=e.heap_len;);e.heap[--e.heap_max]=e.heap[1],function(e,t){var r,n,i,s,a,o,h=t.dyn_tree,u=t.max_code,l=t.stat_desc.static_tree,f=t.stat_desc.has_stree,c=t.stat_desc.extra_bits,d=t.stat_desc.extra_base,p=t.stat_desc.max_length,m=0;for(s=0;s<=g;s++)e.bl_count[s]=0;for(h[2*e.heap[e.heap_max]+1]=0,r=e.heap_max+1;r<_;r++)p<(s=h[2*h[2*(n=e.heap[r])+1]+1]+1)&&(s=p,m++),h[2*n+1]=s,u<n||(e.bl_count[s]++,a=0,d<=n&&(a=c[n-d]),o=h[2*n],e.opt_len+=o*(s+a),f&&(e.static_len+=o*(l[2*n+1]+a)));if(0!==m){do{for(s=p-1;0===e.bl_count[s];)s--;e.bl_count[s]--,e.bl_count[s+1]+=2,e.bl_count[p]--,m-=2}while(0<m);for(s=p;0!==s;s--)for(n=e.bl_count[s];0!==n;)u<(i=e.heap[--r])||(h[2*i+1]!==s&&(e.opt_len+=(s-h[2*i+1])*h[2*i],h[2*i+1]=s),n--)}}(e,t),Z(s,u,e.bl_count)}function X(e,t,r){var n,i,s=-1,a=t[1],o=0,h=7,u=4;for(0===a&&(h=138,u=3),t[2*(r+1)+1]=65535,n=0;n<=r;n++)i=a,a=t[2*(n+1)+1],++o<h&&i===a||(o<u?e.bl_tree[2*i]+=o:0!==i?(i!==s&&e.bl_tree[2*i]++,e.bl_tree[2*b]++):o<=10?e.bl_tree[2*v]++:e.bl_tree[2*y]++,s=i,u=(o=0)===a?(h=138,3):i===a?(h=6,3):(h=7,4))}function V(e,t,r){var n,i,s=-1,a=t[1],o=0,h=7,u=4;for(0===a&&(h=138,u=3),n=0;n<=r;n++)if(i=a,a=t[2*(n+1)+1],!(++o<h&&i===a)){if(o<u)for(;L(e,i,e.bl_tree),0!=--o;);else 0!==i?(i!==s&&(L(e,i,e.bl_tree),o--),L(e,b,e.bl_tree),P(e,o-3,2)):o<=10?(L(e,v,e.bl_tree),P(e,o-3,3)):(L(e,y,e.bl_tree),P(e,o-11,7));s=i,u=(o=0)===a?(h=138,3):i===a?(h=6,3):(h=7,4)}}n(T);var q=!1;function J(e,t,r,n){P(e,(s<<1)+(n?1:0),3),function(e,t,r,n){M(e),n&&(U(e,r),U(e,~r)),i.arraySet(e.pending_buf,e.window,t,r,e.pending),e.pending+=r}(e,t,r,!0)}r._tr_init=function(e){q||(function(){var e,t,r,n,i,s=new Array(g+1);for(n=r=0;n<a-1;n++)for(I[n]=r,e=0;e<1<<w[n];e++)A[r++]=n;for(A[r-1]=n,n=i=0;n<16;n++)for(T[n]=i,e=0;e<1<<k[n];e++)E[i++]=n;for(i>>=7;n<f;n++)for(T[n]=i<<7,e=0;e<1<<k[n]-7;e++)E[256+i++]=n;for(t=0;t<=g;t++)s[t]=0;for(e=0;e<=143;)z[2*e+1]=8,e++,s[8]++;for(;e<=255;)z[2*e+1]=9,e++,s[9]++;for(;e<=279;)z[2*e+1]=7,e++,s[7]++;for(;e<=287;)z[2*e+1]=8,e++,s[8]++;for(Z(z,l+1,s),e=0;e<f;e++)C[2*e+1]=5,C[2*e]=j(e,5);O=new D(z,w,u+1,l,g),B=new D(C,k,0,f,g),R=new D(new Array(0),x,0,c,p)}(),q=!0),e.l_desc=new F(e.dyn_ltree,O),e.d_desc=new F(e.dyn_dtree,B),e.bl_desc=new F(e.bl_tree,R),e.bi_buf=0,e.bi_valid=0,W(e)},r._tr_stored_block=J,r._tr_flush_block=function(e,t,r,n){var i,s,a=0;0<e.level?(2===e.strm.data_type&&(e.strm.data_type=function(e){var t,r=4093624447;for(t=0;t<=31;t++,r>>>=1)if(1&r&&0!==e.dyn_ltree[2*t])return o;if(0!==e.dyn_ltree[18]||0!==e.dyn_ltree[20]||0!==e.dyn_ltree[26])return h;for(t=32;t<u;t++)if(0!==e.dyn_ltree[2*t])return h;return o}(e)),Y(e,e.l_desc),Y(e,e.d_desc),a=function(e){var t;for(X(e,e.dyn_ltree,e.l_desc.max_code),X(e,e.dyn_dtree,e.d_desc.max_code),Y(e,e.bl_desc),t=c-1;3<=t&&0===e.bl_tree[2*S[t]+1];t--);return e.opt_len+=3*(t+1)+5+5+4,t}(e),i=e.opt_len+3+7>>>3,(s=e.static_len+3+7>>>3)<=i&&(i=s)):i=s=r+5,r+4<=i&&-1!==t?J(e,t,r,n):4===e.strategy||s===i?(P(e,2+(n?1:0),3),K(e,z,C)):(P(e,4+(n?1:0),3),function(e,t,r,n){var i;for(P(e,t-257,5),P(e,r-1,5),P(e,n-4,4),i=0;i<n;i++)P(e,e.bl_tree[2*S[i]+1],3);V(e,e.dyn_ltree,t-1),V(e,e.dyn_dtree,r-1)}(e,e.l_desc.max_code+1,e.d_desc.max_code+1,a+1),K(e,e.dyn_ltree,e.dyn_dtree)),W(e),n&&M(e)},r._tr_tally=function(e,t,r){return e.pending_buf[e.d_buf+2*e.last_lit]=t>>>8&255,e.pending_buf[e.d_buf+2*e.last_lit+1]=255&t,e.pending_buf[e.l_buf+e.last_lit]=255&r,e.last_lit++,0===t?e.dyn_ltree[2*r]++:(e.matches++,t--,e.dyn_ltree[2*(A[r]+u+1)]++,e.dyn_dtree[2*N(t)]++),e.last_lit===e.lit_bufsize-1},r._tr_align=function(e){P(e,2,3),L(e,m,z),function(e){16===e.bi_valid?(U(e,e.bi_buf),e.bi_buf=0,e.bi_valid=0):8<=e.bi_valid&&(e.pending_buf[e.pending++]=255&e.bi_buf,e.bi_buf>>=8,e.bi_valid-=8)}(e)}},{"../utils/common":41}],53:[function(e,t,r){"use strict";t.exports=function(){this.input=null,this.next_in=0,this.avail_in=0,this.total_in=0,this.output=null,this.next_out=0,this.avail_out=0,this.total_out=0,this.msg="",this.state=null,this.data_type=2,this.adler=0}},{}],54:[function(e,t,r){(function(e){!function(r,n){"use strict";if(!r.setImmediate){var i,s,t,a,o=1,h={},u=!1,l=r.document,e=Object.getPrototypeOf&&Object.getPrototypeOf(r);e=e&&e.setTimeout?e:r,i="[object process]"==={}.toString.call(r.process)?function(e){process.nextTick(function(){c(e)})}:function(){if(r.postMessage&&!r.importScripts){var e=!0,t=r.onmessage;return r.onmessage=function(){e=!1},r.postMessage("","*"),r.onmessage=t,e}}()?(a="setImmediate$"+Math.random()+"$",r.addEventListener?r.addEventListener("message",d,!1):r.attachEvent("onmessage",d),function(e){r.postMessage(a+e,"*")}):r.MessageChannel?((t=new MessageChannel).port1.onmessage=function(e){c(e.data)},function(e){t.port2.postMessage(e)}):l&&"onreadystatechange"in l.createElement("script")?(s=l.documentElement,function(e){var t=l.createElement("script");t.onreadystatechange=function(){c(e),t.onreadystatechange=null,s.removeChild(t),t=null},s.appendChild(t)}):function(e){setTimeout(c,0,e)},e.setImmediate=function(e){"function"!=typeof e&&(e=new Function(""+e));for(var t=new Array(arguments.length-1),r=0;r<t.length;r++)t[r]=arguments[r+1];var n={callback:e,args:t};return h[o]=n,i(o),o++},e.clearImmediate=f}function f(e){delete h[e]}function c(e){if(u)setTimeout(c,0,e);else{var t=h[e];if(t){u=!0;try{!function(e){var t=e.callback,r=e.args;switch(r.length){case 0:t();break;case 1:t(r[0]);break;case 2:t(r[0],r[1]);break;case 3:t(r[0],r[1],r[2]);break;default:t.apply(n,r)}}(t)}finally{f(e),u=!1}}}}function d(e){e.source===r&&"string"==typeof e.data&&0===e.data.indexOf(a)&&c(+e.data.slice(a.length))}}("undefined"==typeof self?void 0===e?this:e:self)}).call(this,"undefined"!=typeof global?global:"undefined"!=typeof self?self:"undefined"!=typeof window?window:{})},{}]},{},[10])(10)});
return module.exports;
})();
})();

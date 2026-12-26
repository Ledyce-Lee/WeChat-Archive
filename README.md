# 微信文章保存助手 · WeChat Article Archiver

**仅供个人研究使用，不得用于爬虫、自动化采集或商业用途，请遵守平台规则**。

在 Chrome 中将微信公众号文章保存为 PDF、Markdown 媒体包或离线 HTML。支持微信原文、Alpha派文章详情页和公众号主页。文件在浏览器本地生成。

**[安装或更新脚本](https://raw.githubusercontent.com/Ledyce-Lee/WeChat-Archive/main/WeChat-Archive.user.js)**　[反馈问题](https://github.com/Ledyce-Lee/WeChat-Archive/issues)

<img src="./preview.png" width="320" alt="选择公众号文章和导出格式"> <img src="./settings.png" width="320" alt="设置下载上限、验证提醒、主题和导出选项">

## 开始使用

先在 Chrome 中安装并启用 [Tampermonkey（油猴）](https://www.tampermonkey.net/)，允许用户脚本运行。点击上方安装链接并确认，刷新已打开的微信或 Alpha派页面。点击右下角的圆形下载图标打开面板，按住可拖动。

| 当前位置 | 操作 |
| --- | --- |
| 微信原文 | 选择格式和保存范围，点击保存。需要可复制的 PDF 文字时，选择「打开打印」，再另存为 PDF。 |
| Alpha派文章详情页 | 选择格式，点击下载。 |
| Alpha派公众号主页 | 搜索或勾选已加载的文章，点击「下载所选」。如需更早的文章，请在主页手动向下滚动。 |
| 已有多条微信链接 | 在微信原文页展开「批量下载」，每行粘贴一个链接，点击「导入链接」后确认下载。 |

## 下载与设置

点击右上角的齿轮调整设置，修改会自动保存。

- **下载**　默认每次最多选10篇，篇间等待3秒，随机浮动±0.5秒。上限和间隔均可调整。自动模式优先在后台打开原文，加载失败时会尝试切到前台。
- **导出**　可自定义文件名、PDF 排版、清晰度和图片过滤。直接保存的 PDF 为图片型。Markdown 下载为 ZIP，解压后请将文档与同级的 `media/` 文件夹放在一起。HTML 内嵌图片，音视频保留链接。
- **进度**　请保持发起下载的页面打开。点击任务右侧的箭头查看明细。「已请求下载」表示文件已交给 Chrome，保存结果请查看浏览器下载记录。

## 遇到微信验证

验证提示持续约1秒后，面板会显示橙色提醒。持续约3秒时会发送一次桌面通知，可在设置中关闭。请切换到已打开的微信原文页手动验证，正文正常显示后任务会继续。

若约15秒后任务已暂停，完成验证后在微信原文页打开下载面板，选择「从本页继续下载」。找不到原文页时，可在发起页点击「打开待处理原文」。如微信提示访问过于频繁，请停止操作，稍后再试。

## 隐私与致谢

脚本只读取 Alpha派页面已加载的文章列表和详情，不自动翻页。设置、待处理链接和下载结果保存在 Tampermonkey 本地存储中。请只保存你有权使用的内容。

脚本内置 [Turndown](https://github.com/mixmark-io/turndown) 和 [JSZip](https://github.com/Stuk/jszip)，许可声明见源码。实现参考了 [midasism 的微信文章下载脚本](https://github.com/midasism/awesome-tampermonkey-script) 和 [微信公众正文媒体下载器](https://greasyfork.org/scripts/543678)。

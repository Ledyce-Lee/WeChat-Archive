# 微信网页保存助手 · WeChat Archive

**[点击安装 Tampermonkey 脚本](https://raw.githubusercontent.com/Ledyce-Lee/WeChat-Archive/main/WeChat-Archive.user.js)**　[历史版本](https://github.com/Ledyce-Lee/WeChat-Archive/releases)　[反馈问题](https://github.com/Ledyce-Lee/WeChat-Archive/issues)

在 Chrome 中保存微信公众号文章，支持 PDF、含媒体的 Markdown 压缩包和离线 HTML。可直接保存当前微信文章，也可从 Alpha派文章详情页下载单篇，或在公众号主页手动选择最多10篇。转换均在浏览器本地完成。

**仅供个人研究使用，不得用于爬虫、自动化采集、批量抓取公众号历史内容或商业用途。** 请只保存你有权访问和使用的文章，遵守平台规则并尊重作者权益。

<img src="./preview.png" width="326" alt="紫色液态玻璃面板，展开 PDF 下载设置的示例">

## 首次使用

1. 安装并启用 [Tampermonkey（油猴）](https://www.tampermonkey.net/)，在 Chrome 扩展设置中允许用户脚本运行。
2. 点击上方安装链接，在 Tampermonkey 中确认安装。若只看到代码，可将页面另存为 `WeChat-Archive.user.js`，从 Tampermonkey 管理面板的「实用工具」导入。
3. 刷新以 `https://mp.weixin.qq.com/` 开头的网页，等正文显示后点击「保存网页」。如果隐藏了按钮，可从 Tampermonkey 菜单恢复。
4. 选择保存范围、文件名和导出格式。主题色可选蓝、青、紫、莓红和橙色，默认蓝色。主题色、命名偏好和 PDF 下载设置会自动记住。

## 在 Alpha派下载公众号文章

下载 Markdown 和 HTML 时，请使用支持 Blob 下载的 [Tampermonkey 5.4.6226 或更新版本](https://www.tampermonkey.net/documentation.php?locale=en&q=GM_download)。更新脚本后，确认新增的网站和下载权限，刷新已打开的页面。

- **下载当前文章**。从 Alpha派社媒订阅列表点开一篇公众号文章，在详情页右下角选择「下载文章」，选择格式后下载。
- **从同一个公众号选几篇**。点击公众号名称进入主页，打开「选择文章」。可搜索已加载的标题或日期，勾选1至10篇，点击「下载所选」。默认不勾选，脚本不会自动翻页。需要更早的文章时，在公众号主页手动向下滚动。
- **已有微信链接**。在微信文章的「保存网页」面板中展开「批量下载」，每行粘贴一个链接，点击「导入链接」，核对选择后下载。支持微信短链接和含 `__biz`、`mid`、`idx`、`sn` 的长链接。单次最多10篇。

Alpha派提供文章目录和链接。下载时，脚本会在后台逐篇打开微信原文，按「仅文章正文」导出，沿用文件名和 PDF 设置。Markdown 下载为含媒体的 ZIP。微信文章页原有的单篇保存和打印操作不变。

请保持发起任务的页面打开。默认间隔为3秒，每两篇之间独立随机浮动±0.5秒，即等待2.5至3.5秒再打开下一篇。自定义间隔也按相同幅度浮动。文章加载、媒体处理、PDF 排版及浏览器后台限速可能延长实际用时。

从 v1.4.0 升级时，旧版存储的15秒会改为3秒，其他自定义值保留。若原来特意选择了15秒，升级后重新设置一次即可。已暂停的旧任务继续使用原队列的间隔。

点击「暂停」会等当前文章处理完毕。若需要微信验证，检查保留的原文页，处理后回到面板选择「继续上次未完成的任务」。同时只保留一个未完成队列。若意外关闭页面，请先核对浏览器下载记录，待上一个任务超时后再继续，避免重复保存。

PDF 与微信单篇保存使用相同的浏览器下载方式。「已请求下载」表示已将文件交给 Chrome，实际保存结果请查看浏览器下载记录。若 Chrome 提示是否允许多次下载，请按需允许。Markdown 和 HTML 队列显示「完成」表示油猴已返回下载成功，媒体缺失会另行提示。若这两种格式无法下载，请检查油猴的下载权限和允许的扩展名（zip、html）。

若 Alpha派页面未识别出链接，可刷新详情页，或点击「查看原文」使用微信页面上的单篇保存。已删除、权限受限或需要验证的原文无法通过 Alpha派目录直接恢复。

## 如何选择 PDF 模式

| 需求 | 操作 |
| --- | --- |
| 一键下载，控制文件大小 | 选择 PDF，点击「保存 PDF」。直接生成 A4 图片型 PDF，不能搜索或复制文字。 |
| 搜索和复制文字、打印预览 | 点击「打开打印」，在 Chrome 中选择「另存为 PDF」或打印机。页面中的图片文字不会自动识别。 |

展开「PDF 下载设置」可选择排版。默认的紧凑模式会减少空行、收窄段距和重复装饰条，直接下载时尽量将图题、图表和来源放在同一页。图题识别依赖页面结构和“图表1”等文字。如果原文插图需要更大尺寸，或留白本身有意义，可切回标准模式。

排版同时作用于直接下载和打印，打印的最终分页由浏览器决定。下列参数仅作用于直接下载。打印模式的纸张和边距等参数由浏览器控制，建议文件名可能随系统而变。

| 设置 | 默认 | 可选范围 |
| --- | --- | --- |
| 页面清晰度 | 144 dpi | 96、144、192、240 dpi |
| JPEG 质量 | 86% | 40% 至 100%，数值越低压缩越强 |
| 页边距 | 15 mm | 8、15、22 mm |

建议先用默认值。图表文字较小可提高到 192 dpi，文件太大可先降低 JPEG 质量。质量百分比是编码参数，实际体积取决于页面内容。图片型 PDF 中的链接无法点击，动态图片保存为静态画面。

## 文件名

按发布日期、公众号名称、作者名称、文章标题的顺序拼接，至少选择一项。默认选中发布日期、公众号名称和文章标题。脚本在 Tampermonkey 本地记住选择。Alpha派可展开「文件名与主题」设置。批量任务沿用开始时勾选的字段，逐篇读取原文信息。日期、公众号名或标题缺失时会尝试使用 Alpha派列表信息补齐，未获取的字段会省略。

| 选择 | 示例 |
| --- | --- |
| 默认 | `20261222-读书笔记-冬日来信.html` |
| 全部 | `20261222-读书笔记-小林-冬日来信.html` |
| 作者和标题 | `小林-冬日来信.html` |
| 仅标题 | `冬日来信.html` |

缺失字段自动跳过。所选信息全部缺失时会提示重新选择。发布日期取自页面，只有时间戳时按北京时间换算。文件名中的特殊字符会替换为下划线，过长的名称会截短。若多篇文章共用同一文件名，请注意浏览器的重名提示。

## Markdown 与 HTML

- **Markdown** ZIP 与其中的 Markdown 文件使用相同的基础名称。解压后将 Markdown 和同级的 `media/` 一起移动。可直接访问的图片、音频、视频会保存为本地文件，未保存的媒体在文末列出。
- **HTML** 图片嵌入文件，音视频保留链接。静态页面会重新排版，不保留网页脚本和交互功能。

整页保存以当前页面中已加载的可见内容为准。请先展开需要的内容。遇到微信验证页时，先在浏览器中正常完成验证。跨域框架、视频号、受限媒体和流式播放可能只能保留链接。大文件下载和打包会占用较多内存。

## 权限和依赖

脚本匹配微信公众平台及 Alpha派社媒的公众号主页和文章详情页。仅在这两类 Alpha派页面通过 `unsafeWindow` 监听网页自身加载的公众号列表和详情响应，不主动请求历史分页。用 `GM_openInTab` 打开所选微信原文，PDF 通过浏览器保存，Markdown 和 HTML 队列使用 `GM_download` 保存。Tampermonkey 本地存储保留主题色、命名和 PDF 设置、下载间隔、未完成的文章链接及下载结果。可在油猴的脚本存储中清除这些数据。导出在浏览器本地完成。分享导出文件前，请检查其中的原文链接与个人信息，并尊重原作者权益。

仓库中的 `WeChat-Archive.user.js` 可直接使用，无需构建。文件前半部分为脚本源码，后面内置 [Turndown 7.2.0](https://github.com/mixmark-io/turndown) 和 [JSZip 3.10.1](https://github.com/Stuk/jszip)，许可声明见脚本内注释。

实现参考了 [midasism 的微信文章下载脚本](https://github.com/midasism/awesome-tampermonkey-script) 与 [微信公众正文媒体下载器](https://greasyfork.org/scripts/543678)。

## English

**For personal research only. Crawling, automated scraping and commercial use are prohibited.**

**WeChat Article Downloader** is a Chrome userscript for saving WeChat Official Account articles as PDF, Markdown with local media, or standalone HTML. [Install Tampermonkey](https://www.tampermonkey.net/), then [install the userscript](https://raw.githubusercontent.com/Ledyce-Lee/WeChat-Archive/main/WeChat-Archive.user.js). Reload the article and click **保存网页** in the lower-right corner. Choose **保存 PDF** for an image-based PDF or **打开打印** for Chrome's print dialog and selectable text. The interface is in Chinese.

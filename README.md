# 微信网页保存助手 · WeChat Archive

**[点击安装 Tampermonkey 脚本](https://raw.githubusercontent.com/Ledyce-Lee/WeChat-Archive/main/WeChat-Archive.user.js)**　[下载最新版](https://github.com/Ledyce-Lee/WeChat-Archive/releases/latest)　[反馈问题](https://github.com/Ledyce-Lee/WeChat-Archive/issues)

在 Chrome 里打开微信公众号文章，点击右下角「保存网页」，即可保存 PDF、含媒体的 Markdown 压缩包或可离线阅读的 HTML。支持自定义文件名，所有转换在浏览器本地完成。

<img src="./preview.png" width="326" alt="蓝色液态玻璃面板，展开 PDF 下载设置的示例">

## 首次使用

1. 安装并启用 [Tampermonkey（油猴）](https://www.tampermonkey.net/)，在 Chrome 扩展设置中允许用户脚本运行。
2. 点击上方安装链接，在 Tampermonkey 中确认安装。若只看到代码，可在发布页下载 `WeChat-Archive.user.js`，从 Tampermonkey 管理面板的「实用工具」导入。
3. 刷新以 `https://mp.weixin.qq.com/` 开头的网页，等正文显示后点击「保存网页」。如果隐藏了按钮，可从 Tampermonkey 菜单恢复。
4. 选择保存范围、文件名和导出格式。主题色可选蓝、青、紫、莓红和橙色，默认蓝色。主题色、命名偏好和 PDF 下载设置会自动记住。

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

按发布日期、公众号名称、作者名称、文章标题的顺序拼接，至少选择一项。默认选中发布日期、公众号名称和文章标题。脚本在 Tampermonkey 本地记住选择。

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

脚本仅匹配微信公众平台，使用 Tampermonkey 本地存储记住主题色、命名和 PDF 设置，通过菜单控制面板显示，并向页面引用的媒体地址请求资源。导出在浏览器本地完成。分享导出文件前，请检查其中的原文链接与个人信息，并尊重原作者权益。

仓库中的 `WeChat-Archive.user.js` 可直接使用，无需构建。文件前半部分为脚本源码，后面内置 [Turndown 7.2.0](https://github.com/mixmark-io/turndown) 和 [JSZip 3.10.1](https://github.com/Stuk/jszip)，许可声明见脚本内注释。

实现参考了 [midasism 的微信文章下载脚本](https://github.com/midasism/awesome-tampermonkey-script) 与 [微信公众正文媒体下载器](https://greasyfork.org/scripts/543678)。

## English

**WeChat Article Downloader** is a Chrome userscript for saving WeChat Official Account articles as PDF, Markdown with local media, or standalone HTML. [Install Tampermonkey](https://www.tampermonkey.net/), then [install the userscript](https://raw.githubusercontent.com/Ledyce-Lee/WeChat-Archive/main/WeChat-Archive.user.js). Reload the article and click **保存网页** in the lower-right corner. Choose **保存 PDF** for an image-based PDF or **打开打印** for Chrome's print dialog and selectable text. The interface is in Chinese.

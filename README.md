# 微信网页保存助手

在 Chrome 中保存已打开的微信公众号文章或整个网页。可导出 PDF、含媒体的 Markdown 压缩包以及内嵌图片的单文件 HTML。

[安装 Tampermonkey 脚本](https://raw.githubusercontent.com/Ledyce-Lee/WeChat-Archive/main/WeChat-Archive.user.js) · [下载发布包](https://github.com/Ledyce-Lee/WeChat-Archive/releases/latest)

## 使用方法

1. 安装并启用 [Tampermonkey](https://www.tampermonkey.net/)，在 Chrome 扩展设置中允许用户脚本运行。
2. 点击上方安装链接，在 Tampermonkey 中确认安装。也可以下载 `WeChat-Archive.user.js`，从管理面板的「实用工具」导入。
3. 打开或刷新 `https://mp.weixin.qq.com/` 下的页面，等待正文显示。点击右下角「保存网页」，选择整个网页或仅文章正文。
4. 勾选文件名字段，确认预览，再点击所需格式。可从 Tampermonkey 菜单隐藏或恢复面板。

## 文件名

按发布日期、公众号名称、作者名称、文章标题的顺序拼接，至少选择一项。默认选中发布日期、公众号名称和文章标题。脚本在 Tampermonkey 本地记住选择。

| 选择 | 示例 |
| --- | --- |
| 默认 | `20261222-读书笔记-冬日来信.html` |
| 全部 | `20261222-读书笔记-小林-冬日来信.html` |
| 作者和标题 | `小林-冬日来信.html` |
| 仅标题 | `冬日来信.html` |

缺失字段自动跳过。所选信息全部缺失时会提示重新选择。发布日期取自页面，只有时间戳时按北京时间换算。文件名中的特殊字符会替换为下划线，过长的名称会截短。若多篇文章共用同一文件名，请注意浏览器的重名提示。

## 导出说明

- **PDF** 打印窗口中选择「另存为 PDF」。脚本将组合名称设为打印标题，Chrome 或系统可能更改建议文件名。需要时可开启打印背景图形。
- **Markdown** ZIP 与其中的 Markdown 文件使用相同的基础名称。解压后将 Markdown 和同级的 `media/` 一起移动。可直接访问的图片、音频、视频会保存为本地文件，未保存的媒体在文末列出。
- **HTML** 图片嵌入文件，音视频保留链接。静态页面会重新排版，不保留网页脚本和交互功能。

整页保存以当前页面中已加载的可见内容为准。请先展开需要的内容。遇到微信验证页时，先在浏览器中正常完成验证。跨域框架、视频号、受限媒体和流式播放可能只能保留链接。大文件下载和打包会占用较多内存。

## 权限和依赖

脚本仅匹配微信公众平台，使用 Tampermonkey 本地存储记住命名选择，通过菜单控制面板显示，并向页面引用的媒体地址请求资源。导出在浏览器本地完成。分享导出文件前，请检查其中的原文链接与个人信息，并尊重原作者权益。

仓库中的 `WeChat-Archive.user.js` 可直接使用，无需构建。文件前半部分为脚本源码，后面内置 [Turndown 7.2.0](https://github.com/mixmark-io/turndown) 和 [JSZip 3.10.1](https://github.com/Stuk/jszip)，许可声明见脚本内注释。

实现参考了 [midasism 的微信文章下载脚本](https://github.com/midasism/awesome-tampermonkey-script) 与 [微信公众正文媒体下载器](https://greasyfork.org/scripts/543678)。

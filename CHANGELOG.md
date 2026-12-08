# Change Log

All notable changes to the "legado-fish-vscode" extension will be documented in this file.

Check [Keep a Changelog](http://keepachangelog.com/) for recommendations on how to structure this file.

## [Unreleased]

### Added

- 阅读进度保存：切换到其他视图（如终端）再切回阅读面板时，自动恢复到之前的滚动位置
- VSCode 重启后首次打开阅读面板，自动恢复上次退出时正在阅读的章节与进度
- 重复点击当前正在阅读的章节时按“书签”语义处理：恢复到上次位置；切换其他章节/书籍则回到顶部
- 新增「上一章」按钮（位于「下一章」左侧），切换后同样回到顶部；已在第一章/最后一章时给出提示，章节列表缺失时自动补拉，不会静默失效

### Fixed

- 修复「下一章」/切换章节后未回到顶部的问题（三次修复）：宿主对 Webview 内容替换后会重新应用旧滚动偏移，页面内脚本无法拦截；改为加载后 500ms 内逐帧锚定目标滚动位置，任何外部滚动都会被拉回（导航=顶部，恢复=上次位置），并输出 `[legado-dev]` 诊断日志便于进一步定位
- 锚定窗口从 1.5s 缩短至 500ms；用户主动滚动（滚轮/触摸/按键）时立即停止锚定、交还控制权，不干扰正常阅读操作
- 修复「下一章」按钮在最后一章时的越界判断笔误
- 修复点击「下一章」后未回到顶部的问题：每次渲染使用独立令牌（token）恢复滚动，导航页面一律显式回顶，排除旧页面残留状态与浏览器滚动记忆的干扰
- 「下一章」在章节列表缺失时按需补拉数据，不再静默失效；已是最后一章时给出提示

### Changed

- 插件改为并存开发版：扩展 ID 改为 `keeganhu.legado-fish-vscode-dev`，命令/视图/视图容器/配置项 ID 统一加 `-dev` 前缀，可与市场版 legado-fish-vscode 同时安装、互不冲突；Web 服务地址需在新配置项 `legado-fish-dev.webServeUrl` 下重新填写

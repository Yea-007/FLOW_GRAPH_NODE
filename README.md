# FLOW_GRAPH_NODE · 花笺

FLOW_GRAPH_NODE 基于 Achilng 的花笺项目二次开发，源码按 MIT 许可证分发。[上游项目](https://github.com/Achilng/floral-notepaper) · [MIT 许可证](LICENSE)

花笺支持 Windows 和 Android。可以用 Markdown 写长文，也可以把一页里的文字拆成多个框，自由移动和排列。两端都能离线使用，笔记分别保存在各自设备上。

| 平台 | 本次更新 | 获取方式 |
| --- | --- | --- |
| Windows 桌面版 2.0.0 | 可自定义的自由笔记画布、可调高度的文字框、富文本、绘图和对象插入 | [下载安装包（Windows x64）](https://github.com/Yea-007/FLOW_GRAPH_NODE/releases/download/v2.0.0/floral-notepaper_2.0.0_x64-setup.exe) · [发布说明](https://github.com/Yea-007/FLOW_GRAPH_NODE/releases/tag/v2.0.0) |
| Windows 桌面版 1.0.5（历史版本） | Markdown 编辑与预览、笔记分组和书签 | [下载安装包（Windows x64）](https://github.com/Yea-007/FLOW_GRAPH_NODE/releases/download/v1.0.5/floral-notepaper_1.0.5_x64-setup.exe) · [发布说明](https://github.com/Yea-007/FLOW_GRAPH_NODE/releases/tag/v1.0.5) |
| Android 离线版 1.0.1 | 离线编辑、扫码安装、应用内检查更新 | 在电脑上[下载扫码分发包（ZIP）](https://github.com/Yea-007/FLOW_GRAPH_NODE/raw/refs/heads/main/mobile/downloads/floral-android-1.0.1.zip)。手机需要 Android 8 或更高版本。 |

## 安卓手机扫码安装与更新

1. **在电脑上显示二维码。** 把手机和 Windows 电脑连到同一局域网。完整解压上表中的 ZIP，双击 **扫码安装花笺.exe**，打开的页面会显示二维码。有多块网卡时，选手机能访问的那一块。扫码和更新期间保持工具运行。
2. **在手机上安装。** 用系统相机扫码，在浏览器点 **下载安装包**，按 Android 提示完成安装。打开花笺就可以断网写 Markdown、创建自由笔记或搜索本机笔记。
3. **连接更新来源。** 回到刚才的扫码页面，点 **连接到手机花笺**，在应用里确认电脑地址。以后电脑运行新版分发包时，手机会在启动时检查版本。也可以随时点 **版本与更新 → 检查更新**。
4. **保留已有笔记。** 收到新版提示后点 **下载安装**，由 Android 确认覆盖安装即可。卸载应用或清除应用数据会删除手机笔记。电脑换了 IP 时，重新扫码连接即可。

局域网用于分发 APK 和查询版本。手机与电脑之间的笔记同步尚未实现。

## 在 Windows 上写下第一篇笔记

从旧版升级到 2.0.0 时，先保存笔记并从系统托盘退出花笺，再运行安装包，选择现有安装目录。2.0.0 可以打开 1.1.0 的自由笔记。使用 2.0.0 保存后的自由笔记，请在 2.0.0 或支持该格式的后续版本中打开。

1. 在笔记库选择 **＋ Markdown**，输入标题和正文。已有 `.md` 文件可通过 **导入 Markdown** 加入笔记库。
2. 用 **编辑**、**分栏** 和 **预览** 切换视图。预览支持 Markdown 表格、任务列表、数学公式和本地图片。
3. 在分栏或预览视图中，可以用顶部工具栏调整选中文字的颜色、背景和字号。点击预览中的任务框会同步更新 Markdown 的 `[ ]` 或 `[X]` 状态。普通正文在编辑区修改。

## 使用自由笔记和主题

在笔记库点击 **自由笔记**，再点击画布空白处即可输入。选中文字框后，拖动顶部手柄移动，拖动上下边缘调整高度，拖动右边缘调整宽度，也可从右下角同时调整宽高。通过 **位置与大小** 可输入精确数值或恢复自动高度。固定高度的文字框可在框内滚动。

- **开始** 调整选中文字的字体、字号、颜色和高亮，或设置段落、列表和样式。
- **插入** 添加表格、图片、附件、公式等对象。文件打印样式可以逐页插入 PDF。电子表格可导入 XLSX 的第一个工作表、CSV 或 TSV。屏幕剪辑通过 Windows 截图快捷键复制，再粘贴到画布。
- **绘图** 使用钢笔、荧光笔、橡皮擦、套索和直尺。在 **设置背景格式** 中选择横线、网格或点阵，也可设置纸张颜色、背景图和新建页面的默认背景。

按 **Ctrl+Z** 撤销，按 **Ctrl+Y** 或 **Ctrl+Shift+Z** 重做，按 **Ctrl+S** 手动保存。选中文字框、表格、图片或笔迹后，按 **Delete** 删除。编辑正文或单元格时，按 **Esc** 退出编辑并保留对象选中状态，再按 **Delete** 可删除整个对象。

磁贴和快捷小窗按阅读顺序显示摘要，点击 **在主窗口编辑布局** 回到原页。

从侧栏底部进入 **设置**，选择竹青、海盐或胭脂配色，并独立设置明暗模式。在 **更多 → 导出自由笔记** 可保存包含版面、笔迹和内嵌资源的 `.floral-canvas.json`，从侧栏底部 **导入笔记 → 导入自由笔记** 可将其作为新页加入笔记库。

## 整理笔记并放到桌面

- **建立层级** 在侧栏右键点击一篇笔记，选择 **新建子笔记**。拖动已有笔记可以调整层级和顺序。
- **随手记录** 按 `Ctrl+Space` 或通过系统托盘打开快捷小窗。可在设置中自定义快捷键。
- **固定常用笔记** 在主窗口点击 **钉为磁贴**，即可在桌面上查阅常用清单或备忘。

## 导出与备份

- **导出单篇** 右键点击笔记，选择 **导出 Markdown**。导出的 `.md` 文件包含正文。预览中的文字颜色、背景色和字号另存在笔记目录的 `.floral-styles` 文件夹中。
- **备份整个笔记库** 默认数据目录为 `%USERPROFILE%\Documents\花笺`，其中包含笔记、层级和排序信息以及应用设置。备份时复制整个目录。如果在设置里指定了其他笔记目录，请同时备份自定义目录。

## 从源码启动

### Android 安装包与 Windows 扫码工具

构建需要 Windows、Python 3、Node.js、JDK、Android SDK Platform 35 或以上及 Android Build Tools。安装项目依赖后运行 `npm run build:android`，也可用 `python -X utf8 mobile/build.py --sdk <SDK目录>` 指定 SDK。输出在 `mobile/out`，含已签名 APK 和可独立分发的 ZIP。Windows 分发工具使用系统自带的 .NET Framework。

构建可覆盖安装的官方版本需要原发布签名。维护者应私下备份整个 `mobile/.signing/` 目录，换电脑时先恢复该目录。仓库只保存公开证书指纹，构建程序会校验签名身份。后续发版时更新 `mobile/version.json` 中的 `versionName` 并递增 `versionCode`，将验证后的分发 ZIP 放入 `mobile/downloads/` 并更新上表链接。

### Windows 桌面版

项目使用 Tauri 2、Rust 和 React。Windows 开发环境需要 Node.js 22.12 或更高版本、Rust MSVC 工具链、Visual Studio C++ Build Tools 和 Microsoft Edge WebView2。系统依赖的安装步骤见 [Tauri 的 Windows 开发环境说明](https://v2.tauri.app/zh-cn/start/prerequisites/#windows)。

```powershell
git clone https://github.com/Yea-007/FLOW_GRAPH_NODE.git
cd FLOW_GRAPH_NODE
npm ci
npm run tauri dev
```

运行前端和 Rust 测试，或构建 Windows x64 安装包。

```powershell
npm test
cargo test --manifest-path src-tauri/Cargo.toml --locked
npm run tauri build -- --target x86_64-pc-windows-msvc
```

x64 安装包位于 `src-tauri/target/x86_64-pc-windows-msvc/release/bundle/nsis/`。

# Codian

[English](https://github.com/windlandneko/Codian/blob/main/README.md)

Codian 在本地把源码引用画成可编辑的依赖图。你可以把文件和符号按职责整理成卡片，追踪一次改动会影响哪些文件，把架构规则和画板一起保存在 Markdown 里。

![Codian 自身的依赖总览，展示项目入口、源码分析、交互界面和画板核心之间的关系](https://raw.githubusercontent.com/windlandneko/Codian/main/docs/overview-map.zh-CN.svg)

[查看总览画板源文件](https://github.com/windlandneko/Codian/blob/main/.codian/总览.md) · [画板格式](https://github.com/windlandneko/Codian/blob/main/skills/codian/references/board-format.md) · [诊断规则](https://github.com/windlandneko/Codian/blob/main/docs/analysis.zh-CN.md) · [Agent Skill](https://github.com/windlandneko/Codian/blob/main/skills/codian/SKILL.md)

## 快速开始

在桌面版 VS Code 中运行「扩展: 从 VSIX 安装」，选择 Codian 安装包。打开受信任的项目，在命令面板运行「Codian: 从项目生成画板」或「Codian: 新建空白画板」。也可以使用 **Node.js 24+** 在命令行生成画板。

```sh
npx codian init
```

扩展和命令行都默认用项目根目录的文件夹名。在资源管理器中双击生成的 `.codian/<项目文件夹名>.md` 打开画布。通过「重新打开方式」切换 Codian 与文本编辑器。选中文件或符号后，在辅助侧栏查看依赖。画布跟随 VS Code 的语言和主题，按 `⌘/Ctrl+S` 保存。

扫描 Zig、C#、Kotlin、Swift、Lua、Dart、PHP 和 Ruby 无需另装语言扩展。各语言的[分析范围](https://github.com/windlandneko/Codian/blob/main/docs/analysis.zh-CN.md)有所不同。VS Code 语言服务可提供定义跳转和引用查找。命令行也支持 `pnpm dlx codian`，用 `-C <目录>` 指定项目。分析 Python 需要 **Python 3.10+**（`python3`）。

## 追踪变更影响

修改 `ui/api.js` 中接收扩展消息的 `listen` 函数，会影响哪些文件？选中画布上的符号，在右栏查看引用方，或在 Codian 仓库根目录运行以下命令。

```sh
npx codian impact 'ui/api.js#listen' --lang zh
```

```text
ui/api.js#listen 的潜在影响范围共 8 个文件
1 跳（6） ui/App.jsx、ui/inspector/index.js、ui/main.jsx、ui/summary.js、ui/useBoards.js、ui/add.js
2 跳（2） vite.config.js、ui/Canvas.jsx
```

六个文件相距一跳，两个文件相距两跳。每跨一个文件算一跳，同一文件只记最短距离。

![诊断与依赖图的局部图，smells.js 指向 graph.js](https://raw.githubusercontent.com/windlandneko/Codian/main/docs/detail.zh-CN.png)

图中左侧的 `smells.js` 使用右侧 `graph.js` 提供的依赖索引。文件行左侧的数字是引用它的文件数，右侧的数字是它直接依赖的文件数。

## 画板操作

卡片收录文件和符号，模块将卡片分组。在主画板拖动会保存位置。点击标题旁的 ↗ 进入本板预览，拖动只调整临时布局，编辑内容仍会写回画板。按 `Esc` 或点击编辑器标题栏的 ← 退出这一级预览。跨画板时用 VS Code 的“返回”。

| 操作           | 交互                                                                           |
| -------------- | ------------------------------------------------------------------------------ |
| 添加文件或目录 | 双击空白处或按 `Shift+A`                                                       |
| 分组           | 选中文件或符号后按 `⌘/Ctrl+G` 创建卡片，选中卡片后按同一快捷键或 `C` 创建模块  |
| 取消分组       | 选中模块后按 `⌘/Ctrl+Shift+G`，保留其中的卡片                                  |
| 移动           | 拖动标题，按住 `Alt` 暂停吸附。按住 `Shift` 多选后可拖动选区边框               |
| 调整大小       | 选中后拖动卡片左右边框，或拖动模块的边和角。卡片高度随内容变化                 |
| 重命名         | 双击模块或卡片标题，或选中后按 `F2`。画板文件在资源管理器中重命名              |
| 折叠或展开卡片 | 点击卡片标题左侧的箭头，单击标题选中卡片                                       |
| 展开符号       | 单击文件图标或双击文件行                                                       |
| 查看源码       | 按住 `⌘` 或 `Ctrl` 点击文件名或符号名                                          |
| 手动连线       | 从行两侧的数字拖出，或按 `A` 绘制箭头                                          |
| 平移           | 滚动、按住空格拖动或按住中键、右键拖动。`Shift` + 滚轮横向平移                 |
| 缩放           | 捏合或按住 `⌘/Ctrl` 滚动。`Shift+1` 查看全部，`Shift+2` 聚焦选区               |
| 查找文件或画板 | 按 `⌘/Ctrl+P` 快速打开。右键点击源码文件，选择「在 Codian 中显示」定位到画板。 |
| 查找模块或卡片 | 按 `⌘/Ctrl+Shift+P` 打开命令面板，运行「Codian: 转到模块或卡片」。             |
| 撤销           | `⌘/Ctrl+Z`                                                                     |

在 VS Code 设置中搜索 `codian.canvas.mouseWheelAction`，可将滚轮操作从平移（`pan`）改为缩放（`zoom`）。

在依赖矩阵中，行引用列。对角线下方的红点表示逆向依赖。

「复制提示词」提取选区或当前视图的摘要，「复制 Markdown」保留完整画板。

## 检查架构和变更

用卡片的 [rules 代码块](https://github.com/windlandneko/Codian/blob/main/skills/codian/references/board-format.md#架构规则) 指定依赖范围、公共接口和状态写入权限。`check [名称]` 每次检查一张画板。源码解析失败时检查不通过。基线保存和比较会检查所有画板的规则。下面的命令在 Codian 仓库中检查中文示例画板并保存基线。

```sh
npx codian check 总览
npx codian diff --save
```

改动后用 `diff` 查看变化。持续集成中可加 `--check`，只报告新增或恶化的问题。

```sh
npx codian diff
npx codian diff --check
```

出现新增或恶化的诊断、架构违规，或无法完成比较时，`diff --check` 返回 1。单纯移动行号不会触发失败。

基线保存在 `.codian/baseline.json`。重新执行 `diff --save` 会覆盖它。

## 导出

以下示例在 Codian 仓库根目录运行，卡片名和模块名来自[总览画板](https://github.com/windlandneko/Codian/blob/main/.codian/总览.md)。

```sh
npx codian render 总览 --group 诊断 --group 依赖图 --dark -o detail.png
npx codian render 总览 --module 画布 -o ui.svg
```

可混用或重复指定卡片和模块。局部导出独立排版，不修改画板。

## 命令行

在项目根目录运行 `npx codian <命令>` 或 `pnpm dlx codian <命令>`。省略命令时显示帮助。

| 命令                      | 用途                                                 |
| ------------------------- | ---------------------------------------------------- |
| `scan [路径…]`            | 输出文件、依赖和诊断摘要。用 `--json` 输出完整分析图 |
| `impact 文件[#符号]`      | 查询潜在影响范围。用 `--json` 输出文件到跳数的映射   |
| `init [名称]`             | 按目录与依赖生成画板，`--force` 会覆盖同名画板       |
| `check [名称]`            | 检查路径、收录范围与架构规则，支持 `--json`          |
| `render [名称] -o 图.png` | 导出整图或局部，支持 PNG、SVG 和 `--dark` 深色主题   |
| `diff --save`             | 保存或替换 `.codian/baseline.json`                   |
| `diff`                    | 比较依赖、诊断和架构违规，支持 `--json`              |
| `diff --check`            | 只检查新增和恶化的问题，适合持续集成，支持 `--json`  |
| `guide`                   | 打印画板格式参考                                     |

命令行默认跟随系统语言。可用 `--lang zh`、`--lang en` 或环境变量 `CODIAN_LANG` 指定语言。`init`、`check` 和 `render` 省略画板名时使用项目根目录的文件夹名，切换语言时名称保持一致。指定画板时使用不含 `.md` 的文件名。相对输出路径以执行命令的目录为准。

扫描 Rust 和 C/C++ 时，Codian 会自动使用本机已有的 `rust-analyzer` 和 `clangd`。想加快扫描或查看不受信任的项目时，请加上 `--no-semantic`。

## 开发

- [analysis](https://github.com/windlandneko/Codian/tree/main/analysis) 解析源码，生成依赖和诊断。
- [board](https://github.com/windlandneko/Codian/tree/main/board) 读写 Markdown，计算布局和连线。
- [ui](https://github.com/windlandneko/Codian/tree/main/ui) 提供画布、矩阵和检查器。

```sh
git clone https://github.com/windlandneko/Codian.git
cd Codian
pnpm install
pnpm vsix
```

安装 `dist/` 中适用于当前平台的 VSIX。开发时先运行 `pnpm build`，再执行 `code --extensionDevelopmentPath="$PWD" .`。

```sh
pnpm test
pnpm lint
pnpm build
```

## 许可

[MIT + No Capture 1.1](https://github.com/windlandneko/Codian/blob/main/LICENSE)（MITNC-1.1），源码可用，使用和分发受条款限制。[第三方声明](https://github.com/windlandneko/Codian/blob/main/NOTICE)

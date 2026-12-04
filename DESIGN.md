---
name: 收藏
description: 图标与名称组成的私人网页起始页
colors:
  background: "#f7f8fa"
  surface: "#ffffff"
  text: "#202630"
  muted: "#606b7a"
  border: "#dce1e8"
  accent: "#285fde"
  accent-soft: "#eaf0ff"
  danger: "#b52936"
  dark-background: "#14181f"
  dark-surface: "#1c222c"
  dark-text: "#e6ebf3"
  dark-muted: "#a0adbf"
  dark-border: "#364151"
  dark-accent: "#88b1ff"
  dark-accent-soft: "#253750"
typography:
  body:
    fontFamily: '"Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif'
  bookmark-label:
    fontSize: "13px"
    fontWeight: 500
    lineHeight: 1.5
  dialog-title:
    fontSize: "19px"
    fontWeight: 650
rounded:
  control: "8px"
  search: "10px"
  bookmark: "12px"
  dialog: "16px"
components:
  button-primary:
    backgroundColor: "{colors.accent}"
    textColor: "#ffffff"
    rounded: "{rounded.control}"
    padding: "10px 15px"
---

# Design System: 收藏

## Overview

简洁桌面式工具，以打开网址、快速找到收藏为中心。图标与短标题是主内容，不引入壁纸、分类侧栏、营销标题或信息卡片。视觉记录来自已实现的 `web/styles.css`，不是另一套待实现的设计方案。

## Colors

中性背景与蓝色强调。强调色用于添加按钮、焦点、选中标签和当前页；辅助文本色也用于非当前页圆点，不能退回低对比度边框色。

浅深模式遵循系统 `prefers-color-scheme`。深色主按钮使用深色文字以保持对比度，错误和删除使用危险色。具体颜色以 frontmatter 和 CSS 对应变量为准。

## Typography

使用本机中英文字体栈，不请求外部字体服务。书签名单行截断，可通过标题提示或编辑窗口查看完整名称；手机字号为 11px。页面标题与表单标题克制，不使用大尺寸装饰字体。

## Layout

- 视口锁定为 `100dvh`（`overflow: clip`），顶部为单行极简栏（无底部分隔线和品牌标题）：居中为可展开搜索图标，右上角为单个聚合菜单图标。单区最大宽度 `1600px`，多区或界面编辑时放宽至 `1800px`。
- 顶部栏与内容区之间保留居中的按需状态条，空闲时不显示收藏总数；仅在搜索、标签筛选、书签编辑模式或保存中出现。
- 基于 N 叉分割树支持多区域布局（最多 12 个区域、6 层嵌套）。每个区域拥有独立的书签列表、排序和 `overflow-y: auto` 纵向滚动（`overscroll-behavior: contain`、`scrollbar-gutter: stable` 与边缘滚动阴影提示）。
- 单区模式无外框、无底色，默认使用个人设置的电脑/手机列数；多区模式各区域采用低干扰浅底卡片（`--pane-bg` + `1px` `--pane-border`，`16px` 圆角、无投影），默认按容器宽度 `auto-fill` 自适应排布，也可为单个区域固定 2–12 列，并通过 `@container region` 缩放窄区域图标尺寸。
- 700px 以下保持单行顶部栏（36px 图标）并启用手机列数；多区时在顶部展示可横向滚动的区域 Tab（支持左右滑动切换），进入「编辑界面」时展示堆叠区域卡片。

## Elevation & Depth

书签列表与多区域面板没有卡片投影。投影只用于浮层、对话框和拖动中的图标：浅色为 `0 16px 48px rgb(22 34 52 / 12%)`，深色为 `0 16px 48px rgb(0 0 0 / 30%)`。

## Shapes

细描边、柔和圆角。普通按钮 8px、搜索胶囊 999px（收起为 40px/36px 圆形图标，展开最大宽度 380px）、书签交互区 12px、弹出菜单 12px、多区面板与对话框 16px。桌面图标 56px（窄容器 48px/44px）、手机 46px，网址 favicon 无外框直接以 contain 展示；加载失败或留空时使用无边框浅底首字图标（桌面 `30px` / `font-weight: 700`，窄容器 `26px` / `24px`，手机 `25px`）。

## Components

- **搜索框**：默认收起为居中搜索图标，点击、聚焦或直接键入时向两侧展开为 380px 胶囊输入框；输入框常驻挂载以兼容中文输入法，组合输入期间只更新显示内容，上屏后才更新检索词，空值失焦或按 Escape 收起。多区模式下按区域就地筛选并显示命中数。
- **右上角聚合菜单**：单个 `Ellipsis` 圆形按钮打开原生 `popover="auto"` 面板，收纳「添加书签」「标签筛选」「编辑书签」「编辑界面」「账号」；点击「标签筛选」在面板内切换为多选标签视图（`aria-pressed`、底部清空），有选中标签时按钮右上角显示强调色圆点。
- **编辑界面（可视化布局编辑）**：顶部展开预设与操作条，提供 8 种预设（单区、左右、左窄右宽、上下、三栏、左一右二、上一下二、四宫格）、一键均分、默认列数入口及取消/保存；画布内支持区域内联命名（留空则隐藏标题栏）、每区列数（自动或 2–12 列）、左右/上下拆分、交换位置、删除区域（书签自动安全合并至相邻区域并提示），以及支持拖拽（含吸附与实时百分比气泡）、双击均分和键盘方向键微调的分隔线。所有改动均为草稿，点击「保存布局」才写入后端。
- **书签**：图标上、名称下，无悬浮背景框。普通模式点击打开链接、拖动调整区内顺序或跨区移动（含拖入空区域）；右键任意书签或从右上角菜单进入编辑模式；编辑模式暂停拖动，图标居中显示虚线框铅笔提示、右上角显示圆角删除按钮，点击图标修改（多区时可选「所属区域」与区内位置）、点击删除需二次确认，点击空白处、按 Escape 或点「完成」返回普通模式。
- **表单**：原生 dialog 管理焦点、滚动隔离（`dialog:modal` 与 `dialog::backdrop` 均设置 `overscroll-behavior: contain`）和关闭（`closedby="any"` + 指针按下/抬起位置回退），保存中禁用重复提交；错误保持可见，删除需确认。
- **动效**：约 100–200ms 的状态反馈，拖动使用 transform；遵循 `prefers-reduced-motion`。

## Do's and Don'ts

- 保持共享顺序与页面展示分离；搜索不能改变手工排列。
- 所有图标按钮提供可访问名称，保留清晰的键盘焦点。
- 不用图片承载核心文字或交互，不预填虚构收藏。
- 不把行数设置解释为拉伸间距，不添加手动建页按钮。
- 不使用低对比度边框色作为唯一的分页指示。

生产界面不包含生成位图：Lucide 图标由 SVG 呈现，favicon 来源于用户收藏的网址。效果图只是设计参考，不作为生产资源加载。

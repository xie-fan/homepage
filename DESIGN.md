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

- 主区域最大宽度 1600px，顶部为单行极简栏（无底部分隔线和品牌标题）：居中为可展开搜索图标，右上角为单个聚合菜单图标。
- 顶部栏与网格之间保留居中的按需状态条，空闲时不显示收藏总数；仅在搜索、标签筛选、编辑模式或保存中出现。
- 网格列数由个人设置决定。行数决定分页容量，不用于把行高拉满整个视口。
- 电脑网格自动行高 136px；手机 108px，保持紧凑排列，空余空间留在网格下方。
- 700px 以下保持单行顶部栏（36px 图标）并启用手机网格配置；弹出面板锚定在顶部栏下方，不得遮挡搜索。高度不足允许纵向滚动，不缩小到不可操作。
- 底部不显示左侧标语，仅在超过 1 页时居中显示无名称分页圆点与右侧页码。

## Elevation & Depth

书签列表没有卡片投影。投影只用于浮层、对话框和拖动中的图标：浅色为 `0 16px 48px rgb(22 34 52 / 12%)`，深色为 `0 16px 48px rgb(0 0 0 / 30%)`。

## Shapes

细描边、柔和圆角。普通按钮 8px、搜索胶囊 999px（收起为 40px/36px 圆形图标，展开最大宽度 380px）、书签交互区 12px、弹出菜单 12px、对话框 16px。桌面图标 56px、手机 46px，网址 favicon 无外框直接以 contain 展示；加载失败或留空时使用无边框浅底首字图标。

## Components

- **搜索框**：默认收起为居中搜索图标，点击、聚焦或直接键入时向两侧展开为 380px 胶囊输入框；输入框常驻挂载以兼容中文输入法，组合输入期间只更新显示内容，上屏后才更新检索词，空值失焦或按 Escape 收起。
- **右上角聚合菜单**：单个 `Ellipsis` 圆形按钮打开原生 `popover="auto"` 面板，收纳「添加书签」「标签筛选」「编辑书签」「布局设置」「账号」；点击「标签筛选」在面板内切换为多选标签视图（`aria-pressed`、底部清空），有选中标签时按钮右上角显示强调色圆点。
- **书签**：图标上、名称下，无悬浮背景框。普通模式点击打开链接、拖动调整顺序，右键任意书签或从右上角菜单进入编辑模式；编辑模式暂停拖动，图标居中显示虚线框铅笔提示、右上角显示圆角删除按钮，点击图标修改、点击删除需二次确认，点击空白处、按 Escape 或点「完成」返回普通模式。
- **分页**：仅多页时展示圆点和前后箭头，隐藏视觉名称但提供“第 N 页”的可访问名称和当前页状态。
- **表单**：原生 dialog 管理焦点和关闭，保存中禁用重复提交；错误保持可见，删除需确认。
- **动效**：约 100–200ms 的状态反馈，拖动使用 transform；遵循 `prefers-reduced-motion`。

## Do's and Don'ts

- 保持共享顺序与页面展示分离；搜索不能改变手工排列。
- 所有图标按钮提供可访问名称，保留清晰的键盘焦点。
- 不用图片承载核心文字或交互，不预填虚构收藏。
- 不把行数设置解释为拉伸间距，不添加手动建页按钮。
- 不使用低对比度边框色作为唯一的分页指示。

生产界面不包含生成位图：Lucide 图标由 SVG 呈现，favicon 来源于用户收藏的网址。效果图只是设计参考，不作为生产资源加载。

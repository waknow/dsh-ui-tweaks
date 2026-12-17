# @waknow/dsh-ui-tweaks

> 中文说明 · [English](README.en.md)

[DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（DSH）的 Web 界面 UI 调整插件包。每个主题都是一个独立的插件包，拥有自己的开关；本插件包把它们作为插件页中的独立行安装。

## 主题

| 主题 | 插件包 | 作用 |
| --- | --- | --- |
| 网页图标指示器 | [`dsh-web-icon-indicator`](https://github.com/waknow/dsh-web-icon-indicator) | 用浏览器标签页 favicon 反映会话状态（待机 / 运行中 / 提问 / 完成），颜色与特效可配置，并在多个 agent 忙碌时显示活跃数量。 |
| 自动置顶工作区 | `dsh-auto-pin-workspaces` | 把近期有会话活动的工作区自动排到工作区列表最前，保持置顶顺序稳定；不活跃后退出。工作区行悬浮按钮和菜单提供手动置顶/取消置顶，手动置顶永久保留。 |

## 安装

从 npm 安装：

```sh
dsh plugin --profile web add @waknow/dsh-ui-tweaks
```

从 GitHub 安装：

```sh
dsh plugin --profile web add github:waknow/dsh-ui-tweaks
```

从本地检出安装：

```sh
npm install
dsh plugin --profile web add /absolute/path/to/dsh-ui-tweaks
```

本地目录以链接方式安装时使用自己的 `node_modules`，所以请先在本仓库执行 `npm install`。

安装后打开 **设置 → 插件**，选中 **UI 调整** 插件包，即可单独开启或关闭各个主题。每个主题保留自己的配置，打开对应主题的设置页即可修改颜色、特效或时长。

既可以安装整个插件包，也可以单独安装某一个主题。但不要同时启用两者：它们挂载的是同一个插件行。

## 添加主题

每个主题都是独立包，因为 DSH 只会把包的浏览器半部挂到以裸包名命名的那一行。这样每个主题才能在插件页保留独立开关。

1. 将主题发布为 DSH 插件包。带浏览器界面的主题声明 `dsh.client` 并导出 `./client`；它也可以声明自己的 `dsh.bundle.patch`。
2. 把该包加入 `package.json` 的 `dependencies`。
3. 在 `cordis.patch.yml` 中插入它的插件行。若主题自带 patch，沿用其中的 `id` 与 `name`；否则把包名同时用作两者。
4. 把主题加入 `README.md`（中文）与 `README.en.md`（英文）的主题表格。
5. 执行 `npm install`，再执行 `npm test`。

每个主题独立维护版本号。本插件包的版本号描述的是这个合集，而不是单个主题。

## 开发

要求 DSH `^0.3.0-rc.3`。本项目没有构建步骤，只包含 ESM 入口、语言 JSON、插件包补丁和 SVG 图标。

```sh
npm install
npm test
```

`npm test` 会校验插件包清单、补丁行、语言元数据、图标、已安装的主题包，以及两份 README 是否都列出了每个主题。

## 许可证

[MIT](LICENSE)

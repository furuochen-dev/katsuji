# 活字.js · Katsuji

浏览器里的 CJKV 方块字排版引擎，可用于静态网页。

[安装](INSTALL.md) · [参与开发](DEVELOPMENT.md) · [路线图](ROADMAP.md)

从 3.1.0 起，长文章可以用 [`await Katsuji.typeset(root, options)`](INSTALL.md#长文章首屏优先) 先排视口里的段落，再分批排完全文。现有页面仍可同步调用 `apply` 和 `applyHangAvoidance`。

## 从 2.x 升级

请同时更新 `katsuji.js` 和 `katsuji.css`。3.0 默认对正文行长取整，并自动处理混排间距和断字，已有页面可能重新分行。需要保留原行长时设置 `snapToEm: false`，需要关闭自动断字时设置 `hyphenate: false`。

## 排版过程

每段都按字素和行内盒生成不可拆分组、断点与间距。汉字密排、标点禁则、熟语 Ruby、词距、断字及中西文间距按正文自动处理。悬挂可以单独开启。`lineBreakStrategy` 可独立选择逐行挤推或整段寻优。

正文框默认取能容纳的整数 em，先给实际需要悬挂的边留足空间，再把正文框尽量居中。取整会挤坏不可拆分组时，按该组实测所需的宽度放宽。横排取宽，竖排和侧排取高。需要保留任意行长时传 [`snapToEm: false`](INSTALL.md#正文行长)。字形和行内盒仍由浏览器实测。

[完整流程](process/TYPESET.md) · [标点与连写](process/PUNCT.md) · [悬挂](process/HANG.md) · [量宽](process/MEASURE.md) · [候选行与整段评分](process/PLANNING.md)

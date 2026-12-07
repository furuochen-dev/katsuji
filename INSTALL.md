# 安装与使用

Katsuji 是浏览器端脚本：在标点外侧插入 `ts-gap`，再做避头避尾与行宽余量。挂载全局 `**Katsuji**`。

---

## 下载

任选一种方式拿到 `katsuji.css`、`katsuji.js`。支持 HTML 竖排：页面写 `writing-mode: vertical-rl` 或 `vertical-lr` 即可，不必另装。


| 文件                             | 必需  | 说明                                                                |
| ------------------------------ | --- | ----------------------------------------------------------------- |
| `katsuji.css`                  | 是   | `ts-gap` 等样式                                                      |
| `katsuji.js`                   | 是   | 主逻辑，`window.Katsuji`                                              |


### npm

```bash
npm install katsuji
```

文件在 `node_modules/katsuji/dist/`。拷到你的静态资源目录，或由打包工具引用该路径。

版本见 [npm · katsuji](https://www.npmjs.com/package/katsuji)。

### CDN（jsDelivr，来自 npm 包）

固定版本（推荐，把 `2.0.6` 换成你要的版本）：

```html
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/katsuji@2.0.6/dist/katsuji.css">
<script src="https://cdn.jsdelivr.net/npm/katsuji@2.0.6/dist/katsuji.js"></script>
```

### 本地

- **[GitHub Releases](https://github.com/furuochen-dev/katsuji/releases)**：下载 `dist` 打包（有发布时）。
- **自己构建**：克隆仓库 → `npm install` → `npm run build`，产物在 `dist/`（见 [DEVELOPMENT.md](DEVELOPMENT.md)）。
- **CI 产物**：仓库 **Actions** → 最新 **Build** → 下载 **dist** artifact，解压后拷贝上述文件。

---

## 使用

适合博客、静态站、任意能写 HTML 的页面。用 **HTTP** 打开（`npm run demo` 或任意静态服务器），不要用 `file://`。

### 基本页面

把下面里的 `katsuji.css` / `katsuji.js` 换成你**下载方式**对应的路径即可（相对路径、npm 拷出来的路径、或上一节 CDN 完整 URL）。

```html
<!DOCTYPE html>
<html lang="zh-Hans">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>示例</title>
  <link rel="stylesheet" href="katsuji.css" />
</head>
<body>
  <article id="content">
    <p>他说，《红楼梦》是一部奇书，而「脂砚斋」批语更让读者着迷：你怎么看？</p>
  </article>

  <script src="katsuji.js"></script>
  <script>
    var root = document.getElementById('content');

    // ① 按禁则在标点外侧插入 ts-gap（必须先做）
    Katsuji.apply(root);

    // ② 组合符号 + 避头避尾 + 行宽余量
    Katsuji.applyHangAvoidance(root);
  </script>
</body>
</html>
```

**调用顺序固定：先 `Katsuji.apply`，再 `Katsuji.applyHangAvoidance`。**

### 用 CDN 时

只需把 `href` / `src` 换成 jsDelivr 地址，例如：

```html
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/katsuji@2.0.6/dist/katsuji.css">
<!-- … -->
<script src="https://cdn.jsdelivr.net/npm/katsuji@2.0.6/dist/katsuji.js"></script>
```

`apply` / `applyHangAvoidance` 写法不变。

### 路径与多页

- 多个文章块：对每个根节点分别调用，或包一层父元素后对父元素调用一次。
- 动态插入 DOM 后需对新内容再跑一遍 `apply` 与 `applyHangAvoidance`。

### 仓库内示例

先 `npm run build`，再 `npm run demo`：


| 页面                                                           | 说明                     |
| ------------------------------------------------------------ | ---------------------- |
| [examples/static.html](examples/static.html) | 最小静态页 |
| [examples/demo.html](examples/demo.html)     | 调试面板   |


---

## API

```js
Katsuji.apply(root);
Katsuji.applyHangAvoidance(root, options);
Katsuji.applyComboSymbols(root);
Katsuji.applyLineSurplusPaddingByVisualWidth(block);
Katsuji.unrelaxBuiltinLineBreak(root);
Katsuji.setHangConfig(hangOptions);
Katsuji.setPunctConfig(punctOptions);
Katsuji.applyPunctPreset('jis-strict');
Katsuji.defaultStrategyDecider(tieBreak);
```

`applyHangAvoidance` 默认在容器上设置 `line-break: anywhere`，排完后仍保留。避头尾流程依赖这个设置来量到浏览器初排时落在禁则位置的断点。`relaxBuiltinLineBreak: false` 只跳过本次自动设置，`unrelaxBuiltinLineBreak(root)` 可恢复引擎接管前的值。 [排版流程](process/TYPESET.md)

`applyHangAvoidance` 常用选项：

```js
Katsuji.applyHangAvoidance(root, {
  hang: { strategyDecider: Katsuji.defaultStrategyDecider('pull') },
  hangingPunctuation: { hangLeftIndent: true, hangLeft: false, hangRight: 'stops' },
});
```

行宽填满不在默认流水线里。需要时在避头尾之后自己调：

```js
Katsuji.applyHangAvoidance(root);
root.querySelectorAll('p, h1, h2, h3, h4, h5, h6, li').forEach(function (block) {
  Katsuji.applyLineSurplusPaddingByVisualWidth(block);
});
```

### 标点悬挂（`hangingPunctuation`）

无参 `applyHangAvoidance` 不开悬挂。打开后默认只挂行尾 `，` `。` `、`，并打开**缩进左挂**；**全局左挂**默认关。在块现有 padding 上左右各再加 0.5em 当沟（对称）。

```js
Katsuji.applyHangAvoidance(root, {
  hangingPunctuation: { hangLeftIndent: true, hangLeft: false, hangRight: 'stops' },
});
```

`hangRight`：`'none'` 不挂 / `'stops'` 句读 / `'all'` 后有空（含 `？` `！`）/ `'exceptCenterFixed'` 后有空减去 `置中固定`。打开置中时固定表默认空，`'exceptCenterFixed'` 与 `'all'` 相同。`hangLeftIndent`（打开时的默认）：段首行且 `text-indent ≥ 0.5em` 时把开括号推进缩进；没有缩进不推。`hangLeft`：每一行再推进左沟。

### 熟语（`jukugo`）

作者自己标。没标的一字一 ruby 不合成。仍先 `apply` 再 `applyHangAvoidance`。合成发生在 `applyHangAvoidance` 里（[TYPESET.md 5′](process/TYPESET.md)），不是 `apply`：汉字收成一串，假名收成一条 rt。量宽见 [MEASURE.md · 熟语](process/MEASURE.md#ruby-熟语)。

```html
<jukugo>
  <ruby>承<rt>うけたまわ</rt></ruby><ruby>知<rt>し</rt></ruby>
</jukugo>

<ruby jukugo>承<rt>うけたまわ</rt>知<rt>し</rt></ruby>
```

关键字默认 `jukugo`，须在 `applyHangAvoidance` 之前设。改成 `'熟语'` 就认 `<熟语>` 和 `<ruby 熟语>`。不要给外包标签设成 block。`katsuji.css` 给标记过的熟语写 `ruby-align: space-around`，不改其它 ruby。

```js
Katsuji.setHangConfig({ jukugo: 'jukugo' });
```

### 挤进 / 推出策略（`hang.strategyDecider`）

避头避尾在「拉上一行空隙」与「推下一行空隙」之间择一时，由 `strategyDecider` 决定。函数签名：

```js
(pullAmountEm, pullGapCount, pushAmountEm, pushGapCount) => 'push' | 'pull' | 'none'
```

- `'push'`：采用推出（正 margin，可能包半角 span）
- `'pull'`：采用挤进（负 margin；压入量 ≤ 0 时不抽缝）
- `'none'`：两侧皆不可用，本行跳过

内置默认策略 `Katsuji.defaultStrategyDecider(tieBreak)`：`tieBreak` 为 `'pull'` 或 `'push'`。压入不超过 `0.6em`（允许多 `0.01em`）。压入量 ≤ 0 仍压入、可以没有可调缝；压入量 > 0 才要有缝来摊。然后比较两侧 per-gap 绝对量，更小者胜出；差值低于 `1e-6` 时采用 `tieBreak`。推出量不是正数、或每条缝不到 `0.01em`，当没这回事。

根据 JIS X 4051:2004，我们的默认是相等时拉入；虽说 JIS 说的是所有情况都优先拉入，若这符合你的偏好，可以如下自定义。

```js
// 全局默认：接近相等时优先拉
Katsuji.setHangConfig({ strategyDecider: Katsuji.defaultStrategyDecider('pull') });

// 单次覆盖：接近相等时优先推
Katsuji.applyHangAvoidance(root, {
  hang: { strategyDecider: Katsuji.defaultStrategyDecider('push') },
});
```

### 标点分类（`setPunctConfig` / `applyPunctPreset`）

三类标点决定 `ts-gap` 插入（`before` 左空 / `after` 右空 / `none` 无空）。行首禁则另加一张 `行头不可` 表。

- **行首禁则**：`after`、`none`，以及 `jisStrict` 填入的 `行头不可`（小假名、长音、叠字）
- **行尾禁则**：`before`（左空）不得出现在行尾

**须在 `Katsuji.apply` 之前配置**；修改后需重新 `apply` 与 `applyHangAvoidance`。

```js
Katsuji.setPunctConfig({
  jisStrict: true, // JIS 严格：小假名、长音、叠字 → 行头不可（不进两侧无空）
  vertical: true,  // 没有 CSS writing-mode 时手动叠问叹；块已是竖排则不必设
  rotateColon: true, // 默认 false。日标：竖排：；转 90°，留后有空可收半角；默认国标竖直、两侧无空
  punctAlign: 'center', // 默认 'corner'。可调置中（含？！）两边半倍空、可挂、连写包置中字
  comboCenterPunct: true, // 默认 true；false = 可调置中不进第 4 步成对
  gapBefore: null, // 传入字符串则整类替换（null 用预设叠加后的默认）
  gapNone: null,
  gapAfter: null,
});

Katsuji.applyPunctPreset('jis-strict');
Katsuji.applyPunctPreset('vertical');
Katsuji.applyPunctPreset('default'); // 恢复横排默认三类

Katsuji.config.punct;
```

竖排：页面自己写 `writing-mode: vertical-rl` 或 `vertical-lr`。Katsuji 按块检测，不必 `applyPunctPreset('vertical')`。竖排把全角 `？` `！` 从 `后有空` 改到 `两侧无空`（半角 `!?` 不动）。全角 `：` `；` 默认国标竖直，同样改到 `两侧无空`。`setPunctConfig({ rotateColon: true })` 按日标转 90°，竖排里 `：` `；` 留在 `后有空`、可收半角。横排默认 `：` `；` 可收半角。

调试 / 量宽：

```js
Katsuji.buildBlockLayout(block);
Katsuji.measureRootVisualLines(root);
Katsuji.measureLineVisualMetricsPx(block, items, start, end);
```


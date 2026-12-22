# 安装与使用

Katsuji 在浏览器里处理断行、标点、间距和注音，加载后可通过全局对象 `window.Katsuji` 调用。

**从 2.x 升级**请同时更新 JS 和 CSS。3.0 默认将正文行长取整到整数 em，并自动处理混排间距和断词，原有页面的换行位置可能改变。要保留作者指定的行长，请传 `snapToEm: false`。要关闭自动断字，请传 `hyphenate: false`。这两个选项相互独立。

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

建议固定版本，并让 JS 和 CSS 使用同一版本。

```html
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/katsuji@3.1.0/dist/katsuji.css">
<script src="https://cdn.jsdelivr.net/npm/katsuji@3.1.0/dist/katsuji.js"></script>
```

### 本地

- 从 [GitHub Releases](https://github.com/furuochen-dev/katsuji/releases) 下载同一版本的 `katsuji.css` 和 `katsuji.js`。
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

同步调用时先执行 `Katsuji.apply`，再执行 `Katsuji.applyHangAvoidance`。长文章也可以用下面的单次调用。

### 长文章首屏优先

`Katsuji.typeset` 从 3.1.0 起提供。要让可见段落先排好，用下面的一次调用替换上面的 `apply` 和 `applyHangAvoidance`。

```js
async function layout(root) {
  const completed = await Katsuji.typeset(root, {
    onFirstScreen() {
      // 初始视口中的段落已经排好，可以移除页面自己的加载提示。
    },
  });
  if (completed) {
    // 全文排好了。需要量整篇的页数或行数时，从这里开始。
  }
}

document.fonts.ready.then(() => layout(root)).catch(console.error);
```

- 容器宽度和正文字体就绪后调用 `layout(root)`。排版期间保持正文可见，`display: none` 下无法测量。横排、竖排、跳到锚点或恢复滚动位置都按调用时的视口选段。无可见段落时也会触发一次回调。回调表示 DOM 已写好，实际显示由浏览器安排。
- 选项沿用 `applyHangAvoidance`。每段开始时才插标点缝，处理最内层的 `p`、`h1` 至 `h6`、`li`，容器里散落在段落外的文字保持原样。按完整段落交还执行权，单个很长的段落仍需一次排完。整段寻优不会在屏幕边界截断。
- 改字、切换字体或改变栏宽后可以直接对同一个容器再次调用。新一轮会取消旧一轮。同步调用 `apply`、`applyHangAvoidance`、`stepHangAvoidance` 或 `resetHangAdjustments` 也会取消该容器的异步任务。避免在父子容器上同时排版。
- 离开页面时可以传入 `signal: controller.signal` 并调用 `controller.abort()`。取消时已完成的段落保留，未开始的段落不会再写入。Promise 在排完时返回 `true`，取消时返回 `false`，异常会拒绝。需要回到排版前的状态时另行调用 `resetHangAdjustments(root)` 清掉调整并保留标点缝。

### 用 CDN 时

把 `href` 和 `src` 换成 jsDelivr 地址。

```html
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/katsuji@3.1.0/dist/katsuji.css">
<!-- … -->
<script src="https://cdn.jsdelivr.net/npm/katsuji@3.1.0/dist/katsuji.js"></script>
```

同步调用和首屏优先的写法都与本地文件相同。

### 路径与多页

- 多个文章块：对每个根节点分别调用，或包一层父元素后对父元素调用一次。
- 动态插入正文后，对容器重新调用 `typeset`。使用同步接口的页面重新调用 `apply` 和 `applyHangAvoidance`。

### 仓库内示例

先 `npm run build`，再 `npm run demo`：


| 页面                                                           | 说明                     |
| ------------------------------------------------------------ | ---------------------- |
| [examples/static.html](examples/static.html) | 最小静态页 |
| [examples/demo.html](examples/demo.html)     | 调试面板   |
| [examples/mixed.html](examples/mixed.html)   | 断行策略、横竖排和行尾实测 |


---

## API

```js
Katsuji.apply(root);
Katsuji.applyHangAvoidance(root, options);
Katsuji.stepHangAvoidance(root, options);
Katsuji.resetHangAdjustments(root);
Katsuji.measureBlockVisualLines(block);
Katsuji.measurePlannedLines(block);
Katsuji.applyComboSymbols(root);
Katsuji.applyLineSurplusPaddingByVisualWidth(block);
Katsuji.unrelaxBuiltinLineBreak(root);
Katsuji.setHangConfig(hangOptions);
Katsuji.setPunctConfig(punctOptions);
Katsuji.applyPunctPreset('jis-strict');
Katsuji.defaultStrategyDecider(tieBreak);
```

`applyHangAvoidance` 默认在容器上设置 `line-break: anywhere`，排完后仍保留。避头尾流程依赖这个设置来量到浏览器初排时落在禁则位置的断点。`relaxBuiltinLineBreak: false` 只跳过本次自动设置，网页重写容器样式后，重排会重新接管断行。`unrelaxBuiltinLineBreak(root)` 可恢复最近一次接管前的值和优先级。 [排版流程](process/TYPESET.md)

正文框尺寸、字形或字距发生变化时，需要再次调用 `applyHangAvoidance`。字体加载结束、窗口大小变化或切换横竖排都可能改变字宽，即使段落外框仍是原尺寸。可参考[混排样张](examples/mixed.html)，把同一帧内的多次通知合并为一次重排。等重排完成后再读取各行的实际位置。

`applyHangAvoidance` 常用选项：

```js
Katsuji.applyHangAvoidance(root, {
  hang: { strategyDecider: Katsuji.defaultStrategyDecider('pull') },
  hangingPunctuation: { hangLeftIndent: true, hangLeft: false, hangRight: 'stops' },
});
```

排版已经按候选行分配可调间距。旧接口 `applyLineSurplusPaddingByVisualWidth` 只适合手动处理仍由浏览器折行的段落。对已经固定断点的行再次分配空白会破坏行宽。

```js
Katsuji.applyHangAvoidance(root);
root.querySelectorAll('p, h1, h2, h3, h4, h5, h6, li').forEach(function (block) {
  Katsuji.applyLineSurplusPaddingByVisualWidth(block);
});
```

### 正文行长

默认开启 `snapToEm`。正文框按段落字号向下取到整数 em，零头留在两侧。横排限制宽度，竖排和侧排限制高度。首行缩进只影响该行。只在取整会挤坏不可拆分组时，用两侧的余量把正文框放宽到能容纳该组。若无法容纳一格或作者设定的最小尺寸不允许收窄，保留原框，本段不向框外悬挂。

例如外框长 270px，字号 21px，没有边框和内边距。不开悬挂时正文排 12em，两端各余 9px。按默认档位开启悬挂时，行首只挂进缩进。正文仍有 12em，起侧留 7.5px，末侧留足 10.5px。若再开全局行首悬挂，两端都要留足半格，正文排 11em，两端各留 19.5px。短行保留自然行长。实际断点还取决于字体、标点、注音和其他行内内容的实测宽度。

```js
Katsuji.applyHangAvoidance(root, { snapToEm: false }); // 本次沿用原行长
Katsuji.setHangConfig({ snapToEm: false });             // 后续调用默认沿用原行长
Katsuji.applyHangAvoidance(root, { snapToEm: true });  // 单次重新开启
```

单次选项优先于 `options.hang.snapToEm` 和全局设置。`stepHangAvoidance` 支持同样的选项。栏宽或字体变化后重新调用排版，计算会从作者的原始尺寸开始。

**升级时请检查原页面的断行。** 取整会改变可用行长，纯汉文也可能换行。需要保留原先的行长时传 `snapToEm: false`。例如上面的 270px 外框开启默认悬挂，关闭取整后两侧各预留 10.5px，正文有 249px，排 11 个宽 21px 的字后余 18px。取整后正文有 252px，正好排 12 个字。

取整和汉字补白分别控制。整数 em 只限定正文框的长度。即使没有设置字距，字体和浏览器也会影响实际字幅。例如字号为 16px、正文框为 6em（96px）时，若一个汉字实测宽约 16.32px，六个字就需要约 97.92px。保持密排时这一行只能排五个字，行尾余约 14.4px。换成同一字号下六字实测宽 96px 的字体就能排满。字偶距也会影响整串宽度。比如有些字体会把「ページ」排得比三个单字的宽度之和稍窄。引擎保留作者的 `font-kerning` 设置。详见[定版心](process/TYPESET.md#2-定版心)。

窄栏里如果有很多长单词或不可拆的数值，取整有时会让一整组内容移到下一行。比如字号 18px、不开悬挂时，158.75px 的栏宽取整后是 144px。两个不允许词内断字的单词连同最窄词距若需 150px，就只能分行。此类栏目可以单独传 `snapToEm: false`，也可以为西文正确标出 `lang` 并保留自动断字。样张的「整数 em 行长」开关可用来对照断点。

开启自动断字后也值得比较一次。用同一段带小数边框和内边距的横排文字，分别看[整数 em 行长](examples/dom.html?fixture=box-border-fractional&mode=horizontal-tb&profile=158.75&snap=1&hyphenate=auto)和[保留原行长](examples/dom.html?fixture=box-border-fractional&mode=horizontal-tb&profile=158.75&snap=0&hyphenate=auto)。观察 `optical` 有没有断开，再比较整段的最大缺口。断点随字体而变。

用同一段带边框和内边距的竖排文字试一下[关闭断字](examples/dom.html?fixture=inline-geometry-slice&mode=vertical-rl&profile=158.75&snap=1&hyphenate=off)和[自动断字](examples/dom.html?fixture=inline-geometry-slice&mode=vertical-rl&profile=158.75&snap=1&hyphenate=auto)。两页都保留整数 em 行长并关闭汉字间补白。对照包含 `optical` 的那一列，看看相邻单词能否移入，再看整段的最大缺口。

### 词距、断字和汉字密排

加载同一构建的 `katsuji.js` 和 `katsuji.css`。正文无需按语言分段或额外包标签。以下两行就会处理禁则、词间断行、数值保护和中西文间距。

```js
Katsuji.apply(root);
Katsuji.applyHangAvoidance(root);
```

例如 `中文ABC`、`中文 ABC` 和 `中文<wbr>ABC` 在交界处都只留一条自然宽为 `1/6em` 的缝。同行时它与词距、标点侧空按自然留白的同一倍率伸缩。某处达到上下限后，其他缝继续按比例分担。词距最多收掉自然宽的 40%，中西文交界最多收掉一半，仍至少有 `1/12em`。详见[各类留白的上下限](process/PLANNING.md#候选行如何量宽)。普通词距收窄后至少保留空格字号的 `1/6em`，原来更窄的词距及西文标点旁的空白保持原宽。从交界断开时两行都不留这条缝。汉字之间的可折叠空白归零，`&nbsp;` 和 CSS 明确保留的空白仍然有效。竖排直立字母和纵中横按方块单元接排。没有额外约束时，纯方块字沿用原有断行和字距。

补齐按行决定。用完允许的空间也够不到末边时，这一行保留自然间距，其他行照常补齐。整段寻优先减小最差一行的偏差，再尽量少用汉字补白，最后按同一套规则比较间距、断字和末行。如果自动拆词后仍然是短行，而当前行可以排下整词且余文也排得下，就保留整词。作者指定的软连字符仍可用。

以下选项直接传给 `applyHangAvoidance` 或 `stepHangAvoidance`，作用于本轮的所有段落。

| 选项 | 默认行为 | 设置为 `false` |
| --- | --- | --- |
| `hanFallback` | 显式整段寻优或正文自身需要固定断点时，普通间距和标点余量都用尽后才允许给相邻汉字补白。单纯修正浏览器侧排错位不启用补白 | 始终禁止汉字间补白，无法齐边时保留缺口 |
| `hyphenate` | 根据继承的 `lang` 寻找词内断字位置，也可传入词典函数 | 关闭自动断字，保留词间断点、作者软连字符和间距 |

`lang` 用于选择断字词典。普通单词识别、间距和数值保护无需语言标记。可用 `&shy;` 指定软连字符，用 `<wbr>` 指定不加连字符的断点。自有词典可用 `hyphenate(word, lang, getDefaultOffsets)` 接入。返回词内 UTF-16 偏移数组，空数组禁断该词。未收录时可返回 `getDefaultOffsets()` 沿用默认断点。见[词典接口与补充示例](process/PLANNING.md#系统和词典断字)。

支持 `hyphenate-limit-chars` 的浏览器还可以设定自动断字的长度限制。例如 `hyphenate-limit-chars: 6 3 3` 要求整词至少六个字母、断点两侧各至少三个字母。组合重音不单独算一个字母。自定义词典仍返回原文的 UTF-16 偏移。

### 断行策略与单步排版

`lineBreakStrategy` 决定怎么从同一批合法断点中选行。

| 值 | 断点如何确定 |
| --- | --- |
| `'auto'`（默认） | 保留浏览器初排和逐行挤推。新增词内断点、间距或成形测量要求显式控制折行时，用整段搜索。受浏览器行内盒错位影响的 `sideways-lr` 段落也会固定断点。作者提供了 `hang.strategyDecider` 则逐行选择 |
| `'local'` | 逐行选择。即使需要固定词边界，也按相邻候选的实测量调用挤推函数 |
| `'optimal'` | 比较整段的合法路径。可用于纯方块字，断点可能变化。此时不调用逐行挤推函数 |

`root` 可以是一个段落或包含段落的容器。宽度、字体或样式改变后重新调用 `applyHangAvoidance`。正文或标点分类改变后先重新 `apply`。排版时引擎暂时接管 `justify` 和自动行长平衡，避免浏览器再次拉开汉字或重选断点。复位后恢复原声明。分栏、RTL、浮动等不满足候选测量条件的块保留浏览器折行，详见[排版流程](process/TYPESET.md#断行策略)。

```js
const options = { hanFallback: false, lineBreakStrategy: 'local' };
Katsuji.apply(root);
const first = Katsuji.stepHangAvoidance(root, options);
const second = Katsuji.stepHangAvoidance(root, options);
Katsuji.resetHangAdjustments(root);
```

单步从第一次调用起沿用同一组选项，每次落实一行，完成后返回 `null`。复位会清除行进度和临时排版，保留预处理的标点缝。重新调用完整入口也会从头开始。

`Katsuji.measurePlannedLines(block)` 的 `cost` 表示[统一评分](process/PLANNING.md#路径评分)中的单行代价，包含断字和末行代价。数值与旧版评分不直接可比。

用 `Katsuji.measureBlockVisualLines(block).lines` 查看实际行。`renderedResidual` 是到正文边的距离，单位为 CSS px。正值表示缺口。软行尾会报告距离。段末和作者硬断前若原本放不下，收回全角句读或西文标点并悬挂时也会报告距离。自然收尾的短行返回 `null`。固定断点时还可以用 `Katsuji.measurePlannedLines(block)` 查看候选行的计划余量、断字符与分配结果，浏览器自行折行的段落在这个接口返回空数组。见[余量和坐标的含义](process/PLANNING.md#应用重排和检查)。

### 标点悬挂（`hangingPunctuation`）

初始配置关闭悬挂。传入 `hangingPunctuation: true` 时，默认挂行尾 `，` `。` `、` 以及词尾的 `,` 和 `.`，同时开启**缩进左挂**，**全局左挂**保持关闭。若传入选项对象，省略 `hangRight` 表示行尾不悬挂。

默认[正文行长](#正文行长)取整时，开启行尾悬挂会在末侧至少留出半格。只有开启全局行首悬挂才要求起侧也留出半格。单独挂进缩进不占额外空间。关闭取整后，只要启用悬挂就沿用两侧各加半格内边距的方式。

```js
Katsuji.applyHangAvoidance(root, {
  hangingPunctuation: { hangLeftIndent: true, hangLeft: false, hangRight: 'stops' },
});
```

`hangRight`：`'none'` 不挂 / `'stops'` 句读 / `'all'` 后有空（含 `？` `！`）/ `'exceptCenterFixed'` 后有空减去 `置中固定`。打开置中时固定表默认空，`'exceptCenterFixed'` 与 `'all'` 相同。`hangLeftIndent`（打开时的默认）：段首行且 `text-indent ≥ 0.5em` 时把开括号推进缩进；没有缩进不推。`hangLeft`：每一行再推进左沟。

在 `all` 和 `exceptCenterFixed` 下，自动断字和软连字符产生的 `‐` 或 `-` 在行尾统一向末侧悬挂，最多半格。`stops` 和 `none` 不允许断字符挂出。

### 熟语（`jukugo`）

熟语由作者标出。仍先调用 `apply`，再调用 `applyHangAvoidance`。第二步将同行的熟语底字合成一串，假名合成一条注音。没标记的独立 Ruby 保持分注。[排版流程](process/TYPESET.md#5-同行熟语)和[量宽规则](process/MEASURE.md#ruby-熟语)分别说明断点和盒宽。

```html
<jukugo>
  <ruby>承<rt>うけたまわ</rt></ruby><ruby>知<rt>し</rt></ruby>
</jukugo>

<ruby jukugo>承<rt>うけたまわ</rt>知<rt>し</rt></ruby>
```

第一种写法允许在相邻 Ruby 之间换行。合注变宽时，引擎会核对底字是否还在原行，必要时保留原来的分注节点来合排，或在合法边界退行。第二种写法把一整颗 Ruby 作为不可拆分组。两种写法在复位后都还原作者的节点。

行尾和部分侧排环境会临时给注音加隔离盒。引擎会保留 `p > ruby`、`p > ruby > rt` 等规则指定的字体、字距、颜色和文字装饰。排版期间 DOM 的父子关系可能改变，需要按原结构编辑时先调用 `resetHangAdjustments`。

关键字默认 `jukugo`，须在 `applyHangAvoidance` 之前设。改成 `'熟语'` 就认 `<熟语>` 和 `<ruby 熟语>`。不要给外包标签设成 block。`katsuji.css` 只给标记过的熟语写 `ruby-align: space-around`。

从下往上排的 `sideways-lr` 段落里，若浏览器把均分间距的底字或注音画到盒外，引擎会临时把这段普通 Ruby 和熟语的 `space-around`、`space-between` 改为居中。作者指定的 `start` 和 `center` 保持原样。调用 `resetHangAdjustments` 后恢复原样式。

```js
Katsuji.setHangConfig({ jukugo: 'jukugo' });
```

### 挤进 / 推出策略（`hang.strategyDecider`）

`setHangConfig` 设全局默认值。通过排版选项传入的 `hang`、`jukugo`、`hangingPunctuation` 只在这一轮生效。逐行选择时，挤推函数依次收到压入量（em）、可压缩缝数、推出后余量（em）、可拉伸缝数。

```js
(pullAmountEm, pullGapCount, pushAmountEm, pushGapCount) => 'push' | 'pull' | 'none'
```

- `'push'` 选较短的候选行，在可调缝里分配余量。
- `'pull'` 尝试挤进下一组。需要固定断点时，只能选用有足够压缩容量且余文排得完的候选。
- `'none'` 放弃此次挤推，保留自然间距。标点连写和悬挂规则仍独立生效。

内置策略 `Katsuji.defaultStrategyDecider(tieBreak)` 的 `tieBreak` 可选 `'pull'` 或 `'push'`。压入不超过 `0.6em`（允许多 `0.01em`）。只剩一条半倍缝时上限减半。剩余足够时，无缝也能压入。需压缩时必须有可用缝。两边都可行且推出量大于 `0.25em`、压入量小于 `0.55em` 时优先压入。其余情况比较单位权的调整量，绝对值小的一边优先，差值低于 `1e-6` 时采用 `tieBreak`。推出量非正或单位权不到 `0.01em` 时不推出。浏览器逐行折行时会在调用策略之前[复核临界行的实际余量](process/MEASURE.md)。

引擎使用内置策略时，置中点号两侧的两条半倍缝合计按一条计算。自定义函数收到的仍是实际条数。在回调里自行调用内置函数时，四个参数中没有权重信息，函数会把每条缝按一条满权缝计算。

默认 `auto` 还会复核同一硬断区间的实际缺口和过宽的标点缝。必要时比较保留预留量、多处标点分担和把下一组留在下行的排法。多处标点分担时总压缩量可超过逐行上限，每处仍限半格，置中标点每侧限四分之一格。使用 `local` 或提供挤推回调时，保留逐行决定。详见[整段齐边复核](process/TYPESET.md#整段齐边复核)。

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
  rotateColon: true, // 当前字体已把竖排的全角冒号和分号转了 90° 时选 true
  punctAlign: 'center', // 仅用于标点字形实际居中的字体。偏角字形沿用默认 'corner'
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

页面用 `writing-mode: vertical-rl` 或 `vertical-lr` 设置竖排。Katsuji 按块检测。竖排时全角 `？` `！` 归入 `两侧无空`，半角 `!?` 保持原样。

先用页面实际的字体、语言和书写方向看一眼未经处理的「架。」。句号靠在字身一角时，保留默认的 `punctAlign: 'corner'`。圆圈在字身中央时才用 `'center'`。填反时，即使字框读数是 0px，圆圈也可能压在正文边上。详见[标点位置](process/PUNCT.md)。

`rotateColon` 由作者按当前字体在竖排中的实际字形设置。全角 `：` `；` 保持直立时用默认值 `false`，归入 `两侧无空`。如果字形已经旋转 90°，用 `true` 保留 `后有空`。此设置只决定标点分类，字形方向由浏览器和字体决定。横排默认归入 `后有空`。

调试 / 量宽：

```js
Katsuji.buildBlockLayout(block);
Katsuji.measureRootVisualLines(root);
Katsuji.measureLineVisualMetricsPx(block, items, start, end);
```


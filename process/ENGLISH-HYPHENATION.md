# 英语自动断字覆盖率实测

2026-12-22，macOS 26.7.3，Playwright 1.63.0 自带 WebKit。本页记录实验和建议。当前行为见[系统和词典断字](PLANNING.md#系统和词典断字)。

## 为何两个来源都跳过 affine

[《美国传统词典》](https://www.ahdictionary.com/word/search.html?q=affine)把数学义标作 `af·fine`。这个位置有词典依据。系统的排版接口仍可能不给它。

1. 按 [WebKit 的 Core Foundation 实现](https://github.com/WebKit/WebKit/blob/main/Source/WebCore/platform/text/cf/HyphenationCF.cpp)，直接调用 `CFStringGetHyphenationLocationBeforeIndex`，搜索范围为完整单词，选项为 1。从词尾逐次向前查。三种语言的可用性查询都为真。
2. 对单独的词使用 Georgia 粗体 18px、行高 32px、自动断字和普通折行，从 1px 到自然宽逐个整数宽度试排。另在实验中关闭项目探针的 TeX 回退，单独检查系统路径。三种方法均在 `en` 和 `en-US` 返回空，在 `en-GB` 返回偏移 2。同条件下 `en` 的 affix、office、archive 都可在偏移 2 断开。系统内部为何拒绝某个位置无法从返回值确定。不能由此断言缺词，也不能推断所有设备一致。
3. [内置美式模式](../src/katsuji/modules/process/hyphenation/english.js)来自 [TeX hyph-en-us](https://github.com/hyphenation/tex-hyphen/blob/master/hyph-utf8/tex/generic/hyph-utf8/patterns/tex/hyph-en-us.tex)。左留 2、右留 3，本词要检查偏移 2 和 3。偏移 2 同时命中 `4f1f`、`1fi` 和 `2fin`，最大值 2 为偶数。偏移 3 命中 `aff4`，最大值 4 也为偶数。没有整词例外。放宽最少字母数也不能让偶数变成奇数。
4. [候选生成](../src/katsuji/modules/process/hyphenation/hyphen.js)先查系统，系统没给位置才对美式英语回退。两处都为空时，整段规划器没有词内候选，降低断字代价无效。

## 样本与结果

取 [Google 10000 English](https://github.com/first20hours/google-10000-english/blob/master/google-10000-english.txt) 中匹配 `^[a-z]{5,}$` 的 7,781 个不同词，按词等权。`affine` 不在样本内。分母包含单音节词、专名及缩写，指标仅表示有至少一个候选的比例，不代表正确率或文章齐边率。

| 来源 | 有断点的词 | 候选位置总数 |
| --- | ---: | ---: |
| 仅美式 TeX | 5,417 | 8,266 |
| 仅本机系统 en，左右各留 2 | 5,955 | 9,411 |
| 当前系统优先，TeX 回退 | 5,964 | 9,420 |
| 系统与美式 TeX 取并集 | 5,964 | 9,503 |
| 当前策略再查整词表 | 6,129 | 9,595 |
| 当前策略再查经另一套模式核对的整词表 | 6,045 | 9,502 |

实际在 WebKit 对全部样本运行项目的 `createHyphenator()`，逐词比较系统接口加回退的预测，位置集合差异为零。其余方案为离线模拟。取并集只给已有断点的 66 个词增加 83 个位置。系统只在给不出位置时才查 TeX，因此单改并集无法增加可断词数。

整词表取 [Moby Hyphenator II](https://github.com/elitejake/Moby-Project/tree/main/Moby%20Hyphenator%20II) 的 mhyph.txt，按字节 0xA5 分段。只取小写 ASCII、单一记录、左留 2 右留 3 的位置，排除已有美式 TeX 断点和 TeX 明确整词禁断项。第二种模拟再与 [英式 TeX](https://github.com/hyphenation/tex-hyphen/tree/master/hyph-utf8/tex/generic/hyph-utf8/patterns/txt) 同一拼写的候选取交集。两种均独立得到 `af-fine`。按带短横词形、空格分隔、gzip 估算，完整增量表分别为 10,904 词约 40 KB 和 5,184 词约 20 KB。无系统词典时，两种方案分别给纯 TeX 增加 212 和 100 个样本词。

**不能直接把以上增量当作美式断字标准。** 整词表存在 `co-mes` 等需要区分语义、读音的记录。另把已有系统答案而 TeX 无断点的词留作对照，整词表建议的 50 个位置中只有 17 个与系统一致，加英式模式核对后为 20 个中 7 个一致。这个子集小且专挑了困难词，系统本身也会漏报。该结果无法证明交集更准确。

## 接入边界

引擎提供[断词回调](PLANNING.md#系统和词典断字)，本次不增加内置词表。外部词典负责选词、语言变体、核验、许可和版本。网页可按需要决定覆盖、仅补缺或合并默认候选。引擎检查作者禁断、字素边界与长度限制，再由排版算法选择断点。

评估外部词典时，应先用独立的美式分词标注检查位置准确率、召回率及禁断误报。再固定排版参数，对同一批真实段落比较短行数、最大缺口、连续断词和耗时。

数据版本以 SHA-256 前 12 位标识。常用词表为 `9c965d384526`，Moby 为 `5cf3ce87be48`，英式模式与例外为 `651b89b4a0d4` 和 `947b7b8e76f6`，项目美式模式文件为 `03054e06a871`。

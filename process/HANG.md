# 悬挂选项

给 `applyHangAvoidance` 传入 `hangingPunctuation` 可以打开悬挂。`hangLeft` 和 `hangRight` 分别指书写方向上的行首、行尾。第 2′ 步确定悬挂沟，第 3 步处理行首，第 5 步按 [PUNCT.md](PUNCT.md) 的表判断行尾标点能否挂出。

流水线见 [TYPESET.md](TYPESET.md)。量宽见 [MEASURE.md](MEASURE.md)。

传入 `true` 时开启缩进左挂，关闭全局左挂。行尾用 `'stops'`，只有在 `置中固定` 表非空时才改用 `'exceptCenterFixed'`。当前内置配置的固定表为空。

传入对象时，省略 `hangRight` 表示 `'none'`。若开启行尾悬挂或全局左挂，同时默认开启缩进左挂，可以用 `hangLeftIndent: false` 关闭。

```js
Katsuji.applyHangAvoidance(root, {
  hangingPunctuation: { hangLeftIndent: true, hangLeft: false, hangRight: 'stops' },
});
```

| `hangRight` | 可悬挂 |
|---|---|
| `'none'` | 无字 |
| `'stops'` | `，` `。` `、` |
| `'all'` | 在 `后有空`（横排置中时含可调置中的 `？` `！`） |
| `'exceptCenterFixed'` | 在 `后有空` 且不在 `置中固定` |

`置中固定` 为空时，`'all'` 与 `'exceptCenterFixed'` 相同。

| 行首挂 | 何时推盒 |
|---|---|
| `hangLeftIndent`（打开悬挂时的默认） | 段首行且 `text-indent ≥ 0.5em`，墨进缩进 |
| `hangLeft`（默认关） | 每一行，墨进 2′ 行头沟；段首同时开了缩进行首挂时先吃缩进 |

默认取整数 em 时，开启全局行首悬挂要求起侧至少留 0.5em，开启行尾悬挂要求末侧至少留 0.5em。只挂进缩进时不另扣起侧半格。关闭取整时沿用原设置，只要开启悬挂就两侧各留 0.5em。正文框取整后多出的边距不增大标点的悬挂量。步骤见 [TYPESET.md · 2′](TYPESET.md#2-定版心) 和 [第 3 步](TYPESET.md#3-行首开括号顶格每行)。

## 西文行边

同一悬挂档位适用于所有行。右挂 `stops` 允许逗号、句号，`all` 和 `exceptCenterFixed` 还包括西文问叹号、冒号、分号、闭括号和闭引号。左挂档位控制开括号和开引号。数值内部符号保留在数值内。实际扣减以成形后的行边标点推进宽和沟宽中较小者为准。见[西文标点悬挂](PLANNING.md#西文标点悬挂)。

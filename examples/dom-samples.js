// Shared source markup for the interactive examples and the browser matrix.
const words = 'AVATAR office affine, optical typography.';
const tail = ' 後段には narrow columns と classical spacing。最後は glyph shape で終わる。';
export const fixtures = [
  ['inline-styles', '甲<a href="#outside"><u><em>AVATAR office</em></u></a>乙<strong>affine, optical</strong> 丙<s>spacing</s>。'],
  ['kerning-features', '甲<span style="font-kerning:normal">AV To VA Wo</span>乙<span style="font-kerning:none;font-variant-ligatures:none">AV To office ff</span>丙<span style="font-feature-settings:\'kern\' 1, \'liga\' 1">affine flow</span>。'],
  ['font-metrics', '甲<small style="font-variant-caps:small-caps">office defaults</small>乙<span style="font-size:1.18em;font-stretch:condensed;letter-spacing:-0.055em;word-spacing:0.12em">optical spacing</span>丙<sup>exponent</sup><sub>index</sub>。'],
  ['contextual-font', '甲<em>efficient office</em>乙<strong>AV To Wa</strong>丙。', '', 'p:first-of-type em { font: italic 26px Georgia; letter-spacing: 0.08em; } p:first-of-type strong { font: bold 13px Times; }'],
  ['text-transform', '甲<span lang="tr" style="text-transform:uppercase">istanbul izmir</span>乙<span lang="de" style="text-transform:capitalize">offene straße</span>丙<mark style="text-transform:full-width">office</mark>。'],
  ['inline-geometry-slice', '甲<span style="box-decoration-break:slice;padding-inline:7px 11px;border-inline:2px solid;margin-inline:3px 5px">AVATAR office affine optical typography</span>乙。'],
  ['inline-geometry-clone', '甲<span style="box-decoration-break:clone;padding-inline:4px 8px;border-inline:1px solid;margin-inline:3px 5px">AVATAR office affine optical typography</span>乙。'],
  ['inline-contents', '甲<span style="display:contents"><em>office flow</em><span style="display:none">ignored text</span> <i>To AV</i></span>乙<strong>optical kerning</strong>。'],
  ['inline-pseudo', '甲<span class="chip">optical spacing</span>乙<i>artful movement</i>丙。', '', 'p:first-of-type .chip::before { content: "Note "; font: bold 24px Georgia; } p:first-of-type .chip::after { content: " [...]"; }'],
  ['ruby', '甲「<ruby>活字<rp>(</rp><rt>かつじ</rt><rp>)</rp></ruby>」<em>optical layout</em>、<jukugo><ruby>熟<rt>じゅく</rt></ruby><ruby>語<rt>ご</rt></ruby></jukugo>乙。'],
  ['custom-jukugo', '甲<phonetic-run><ruby>熟<rt>じゅく</rt></ruby><ruby>語<rt>ご</rt></ruby></phonetic-run>乙<em>office flow</em>。'],
  ['custom-inline', '甲<text-chip><em>AV To</em> optical typography</text-chip>乙<strong>fine movement</strong>。', '', 'p:first-of-type text-chip { font:italic 24px Georgia; padding-inline:0.2em; }'],
  ['independent-boxes', '甲<span style="display:inline-flex;gap:3px;padding-inline:.18em;border:1px solid"><em>AV</em><strong>To</strong></span>乙<span style="display:inline-grid;grid-auto-flow:column">small caps</span>丙<code>font-size</code><i> italic text</i>。'],
  ['inline-widget', '甲<button type="button" style="inline-size:2.8em">AV</button>乙<svg width="18" height="12"><rect width="18" height="12"/></svg>丙<span role="img">🧑🏽‍💻</span><i> optical design</i>。'],
  ['inline-chrome', '甲<span style="position:relative;inset-inline-start:2px">office flow</span><span style="position:absolute;inline-size:800px">ignore structure</span>乙<span style="visibility:hidden">AV </span>丙<em>italic span</em>。'],
  ['bidi-isolates', '甲<bdi dir="ltr">AV 12</bdi>乙<em>layout flow</em>丙。'],
  ['orientation', '甲<span style="text-orientation:upright">ABC</span>乙<span style="text-orientation:sideways"><em>AV office</em></span>丙<span style="text-combine-upright:all">70</span>%丁。'],
  ['rotated-box', '甲<span style="display:inline-block;transform:rotate(-15deg);padding-inline:3px">office</span>乙<span style="display:inline-block;writing-mode:vertical-rl">縦AB</span>丙<i>AV To flow</i>。'],
  ['spaces-breaks', '甲<span style="white-space:pre-wrap"> AV  To\toffice\n</span>乙office <wbr>flow <span style="white-space:nowrap">AB&nbsp;CD</span><br>丙elegant&shy;type。', 'tab-size:3'],
  ['break-spaces', '甲<span style="white-space:break-spaces"> AV  To   office </span>乙<span>fine&nbsp;type</span>丙。'],
  ['numbers-combos', '甲（「 AV office 」）、増減：<b>−1,240.05</b><i> %</i>；<em>To optical</em> 乙「斜体」。'],
  ['unicode-clusters', '吉と𠮷、<em>caf<span>e</span><span>́</span> coöperate</em> 乙\u{1F9D1}🏽‍💻 丙、葛󠄀と<em>flow</em>。'],
  ['text-indent', '甲<strong>AV To</strong>乙<span lang="en">optical spacing</span>丙。', 'padding-inline:8px 3px;text-indent:1em;text-align-last:end'],
  ['calc-indent', '甲<em>AV To optical spacing</em>乙<strong>slanted office</strong>丙。<br>甲<strong>flow text</strong> 丙。', 'text-indent:calc(7px + 5%) hanging each-line'],
  ['box-border-fractional', '甲<em>efficient AV office</em>乙<strong>optical spacing</strong>丙。', 'box-sizing:border-box;border-inline:2px solid;padding-inline:4.25px 9.5px;text-indent:0.65em'],
  ['author-justify', '甲<u>office files</u>乙<em>optical spacing</em>丙。', 'text-align:justify;text-justify:inter-word;text-align-last:center'],
  ['inline-zoom', '甲<span style="zoom:1.25">中文，<em style="zoom:.8">AV To fine typography,</em>印刷</span>乙。<i style="zoom:.875">Earth and sky.</i>'],
  ['zoom-selector', '<i>春风，AV To</i> 秋月<strong>Times, Type.</strong>乙。', 'zoom:1.125;padding-inline:3px',
    'p:first-of-type i {zoom:1.2} p:first-of-type strong {zoom:.85}'],
  ['zoom-span', '甲<span>缩放，AV To 字形</span>乙，<em>fine print</em>。', '',
    'p:first-of-type span {zoom:1.125}'],
  ['nested-quotes', '“(<a href="#word">Time</a>)” 印刷，<em>“office,”</em> 与 <strong>(AV, To.)</strong>。', 'font-kerning:normal;text-indent:.75em'],
];

export const profiles = [
  { size: 158.75, hangingPunctuation: false, hyphenate: false, punct: {} },
  { size: 213.5, hangingPunctuation: { hangRight: 'all' }, hyphenate: 'default', punct: { jisStrict: true } },
  { size: 278.25, hangingPunctuation: { hangLeft: true, hangRight: 'exceptCenterFixed' },
    hyphenate: 'custom', punct: { rotateColon: true, punctAlign: 'center', comboCenterPunct: false } },
];
export const modes = ['horizontal-tb', 'vertical-rl', 'vertical-lr', 'sideways-rl', 'sideways-lr'];

export function sampleSection([name, html, css = '', rule = ''], mode, profile) {
  const section = document.createElement('section');
  section.dataset.fixture = name;
  if (rule) {
    const style = document.createElement('style');
    style.textContent = rule.replaceAll('p:first-of-type', `[data-fixture="${name}"] > p:first-of-type`);
    section.append(style);
  }
  const p = document.createElement('p');
  p.lang = 'en';
  p.style.cssText = `font:18px/1.45 Georgia,serif;writing-mode:${mode};inline-size:${profile.size}px;
    block-size:auto;max-inline-size:none;max-block-size:none;margin:0;${css}`;
  p.innerHTML = html + tail + words;
  section.append(p);
  return section;
}

export function sampleOptions(profile, snapToEm) {
  const options = { snapToEm, hanFallback: false, hangingPunctuation: profile.hangingPunctuation, jukugo: 'phonetic-run' };
  if (profile.hyphenate !== 'default') options.hyphenate = profile.hyphenate === 'custom'
    ? (word) => word.toLowerCase() === 'typography' ? [2, 5] : [] : false;
  return options;
}

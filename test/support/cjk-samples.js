// Keep the bundle comparison and the independent DOM edge checks on the
// same corpus, including the order used by saved comparisons.
export const cjkModes = ['horizontal-tb', 'vertical-rl', 'vertical-lr', 'sideways-rl', 'sideways-lr'];

const samples = [
  '既可以横书和纵书，是一种独属于汉文化圈的文字性质。但在现代，经过大幅度西方化，欧洲化。',
  '「𠮷野家」『東京』。（甲）「乙……」丙——丁。' + '子丑寅卯辰巳午未申酉戌亥',
  '「首行」有字。<br>「次行」有字，<em>天地</em>玄黃，<u>宇宙</u>洪荒。<br>尾。',
  '序<ruby>漢<rt>かんかんかん</rt></ruby>字，<jukugo><ruby>一<rt>いち</rt></ruby><ruby>期<rt>ご</rt></ruby><ruby>一<rt>いち</rt></ruby><ruby>会<rt>え</rt></ruby></jukugo>。相會之後又見故人。',
  '今日<ruby jukugo>承<rt>うけたまわ</rt>知<rt>し</rt></ruby>。前人如此記載：「和歌のこと。」次の一行。',
  '曰：「天、地」。朝，夕。空？！「『海』」：山；川。さっきのページには小さなぁ。',
  '天地玄黃宇宙洪荒日月盈昃辰宿列張寒來暑往秋收冬藏',
  '「第一節」金額１２３４５６７８９０元、百分之百。「ＡＢＣＤ」改訂版。',
  '導入「<span>東京</span>」漢字、<span style="white-space:nowrap">大和言葉</span>の世界。詩歌の一節。',
  '唐詩、宋詞。<ruby>𠮷<rt>kichi</rt></ruby>野山の桜は、今日も美しい。<span hidden>English text</span>終。',
  '《古籍》「甲」　「乙」──第三章、……短句。<br><br>天地玄黃……——宇宙洪荒。',
];

// An upright Latin run and tate-chu-yoko are square only in vertical modes.
const upright = '第一章<span style="text-orientation:upright">ABC</span>、図<span style="text-combine-upright:all">12</span>%の続き。結末。';
const sizes = [[16, 98.5], [18.5, 159.25], [21.6, 270], [21.6, 604.8]];
const configurations = [
  [{}, false],
  [{ punctAlign: 'center', rotateColon: true }, { hangRight: 'stops', hangLeftIndent: true }],
  [{ jisStrict: true }, { hangRight: 'all', hangLeft: true }],
];

export function cjkCases(mode, dimensions = sizes) {
  const texts = mode.startsWith('vertical-') ? samples.concat(upright) : samples;
  const cases = [];
  for (const [size, width] of dimensions) {
    for (const [punct, hangingPunctuation] of configurations) {
      for (const [index, html] of texts.entries()) {
        cases.push({ mode, size, width, punct, hangingPunctuation, index, html });
      }
    }
  }
  return cases;
}

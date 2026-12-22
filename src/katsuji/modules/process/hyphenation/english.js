import { exceptions, patterns } from './english-patterns.js';

function readExceptions() {
  const out = new Map();
  for (const entry of exceptions.split(' ')) {
    const chunks = entry.split('-');
    const offsets = [];
    let offset = 0;
    for (const chunk of chunks.slice(0, -1)) {
      offset += chunk.length;
      offsets.push(offset);
    }
    out.set(chunks.join(''), offsets);
  }
  return out;
}

function buildTrie() {
  const root = { next: Object.create(null) };
  for (const pattern of patterns.trim().split(/\s+/)) {
    let node = root;
    const scores = [0];
    for (const ch of pattern) {
      if (/[0-9]/.test(ch)) {
        scores[scores.length - 1] = Number(ch);
      } else {
        if (!node.next[ch]) node.next[ch] = { next: Object.create(null) };
        node = node.next[ch];
        scores.push(0);
      }
    }
    node.scores = scores;
  }
  return root;
}

let trie;
let exceptionMap;

export function englishOffsets(word) {
  if (!/^[A-Za-z]{5,}$/.test(word) || /^[A-Z]+$/.test(word)) return [];
  const lower = word.toLowerCase();
  exceptionMap ||= readExceptions();
  if (exceptionMap.has(lower)) return exceptionMap.get(lower);
  trie ||= buildTrie();
  const wrapped = '.' + lower + '.';
  const weights = new Uint8Array(wrapped.length + 1);
  for (let from = 0; from < wrapped.length; from++) {
    let node = trie;
    for (let to = from; to < wrapped.length; to++) {
      node = node.next[wrapped[to]];
      if (!node) break;
      if (!node.scores) continue;
      for (let i = 0; i < node.scores.length; i++) {
        weights[from + i] = Math.max(weights[from + i], node.scores[i]);
      }
    }
  }
  const offsets = [];
  for (let i = 2; i <= lower.length - 3; i++) {
    if (weights[i + 1] % 2) offsets.push(i);
  }
  return offsets;
}

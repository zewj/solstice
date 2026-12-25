// node plugins/romanize.test.mjs: small vowels, small ka/ke and decomposed text (the basics are in lyrics.test.mjs).
import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const window = {};
const solstice = { ready: Promise.resolve(), storage: () => ({ get: (_, d) => d }), commands: { register() {} }, ui: {} };
vm.runInNewContext(readFileSync(new URL("./romanize.js", import.meta.url), "utf8"), { window, solstice, console });
await new Promise((r) => setImmediate(r));
const { kana, hangul, lines } = window.solsticeRomanize;

const ja = {
  もぅ: "mou", だろぅ: "darou", おぅ: "ou", だぜぃ: "dazei", なぁ: "naa", ねぇ: "nee", んぁ: "n'a", イェイ: "yei", イェーイ: "yeei",
  クォーター: "kwootaa", グァム: "gwamu", ファ: "fa", フォ: "fo", ティ: "ti", ディ: "di", トゥ: "tu", ドゥ: "du", ウィ: "wi", ウォ: "wo",
  チェ: "che", シェ: "she", ジェ: "je", ツァ: "tsa", ヴァ: "va", 一ヶ月: "一ka月", っしょ: "ssho", まっちゃ: "matcha", ざっし: "zasshi",
  あっ: "a", こんにゃく: "konnyaku", きんよう: "kin'you", しんゆう: "shin'yuu", ギュッと: "gyutto", ラーメン: "raamen", さんぽ: "sanpo",
};
for (const [k, v] of Object.entries(ja)) assert.equal(kana(k), v, k);
const ko = { 좋아: "joa", 없어: "eopseo", 빨리: "ppalli", 있어: "isseo", 밖에: "bakke", 꽃: "kkot", 영어: "yeongeo", 부엌: "bueok", 값: "gap", 닭: "dak", 읽어: "ilgeo", 의사: "uisa", 왜: "wae" };
for (const [k, v] of Object.entries(ko)) assert.equal(hangul(k), v, k);
assert.deepEqual([...lines(["がんばれ".normalize("NFD")]).out], ["ganbare"]);
assert.deepEqual([...lines(["사랑".normalize("NFD")]).out], ["sarang"]);
console.log("romanize tests passed");

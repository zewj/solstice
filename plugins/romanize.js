// Romanize: romaji for Japanese kana and Revised Romanization for Korean under each lyric line.
//   Palette: "Romanize: toggle romanized lines" (in the Lyrics and Karaoke views), "Romanize: show romanized lyrics"
// Kanji stay as written and Chinese isn't supported: both need a dictionary to read.
(async () => {
  await solstice.ready;
  const store = solstice.storage("romanize");
  const toast = (t) => solstice.ui.toast(`Romanize: ${t}`);

  // Hepburn, hiragana only; katakana is shifted down to hiragana first.
  const KANA = {};
  const rows = {
    あいうえお: "a i u e o", かきくけこ: "ka ki ku ke ko", さしすせそ: "sa shi su se so", たちつてと: "ta chi tsu te to",
    なにぬねの: "na ni nu ne no", はひふへほ: "ha hi fu he ho", まみむめも: "ma mi mu me mo", やゆよ: "ya yu yo",
    らりるれろ: "ra ri ru re ro", わゐゑをん: "wa i e o n", がぎぐげご: "ga gi gu ge go", ざじずぜぞ: "za ji zu ze zo",
    だぢづでど: "da ji zu de do", ばびぶべぼ: "ba bi bu be bo", ぱぴぷぺぽ: "pa pi pu pe po", ぁぃぅぇぉ: "a i u e o",
    ゃゅょゎゔ: "ya yu yo wa vu", ゕゖ: "ka ka",
  };
  for (const [k, v] of Object.entries(rows)) [...k].forEach((c, i) => (KANA[c] = v.split(" ")[i]));
  const SMALL_Y = "ゃゅょ";
  const SMALL_V = "ぁぃぅぇぉ";

  // A small vowel changes the sound only after these (ファ fa, ティ ti, ウィ wi, クォ kwo); elsewhere it lengthens (もぅ mou).
  function smallVowel(r, v) {
    if (r === "n") return "n'" + v;
    if (r.endsWith(v)) return r + v;
    if (r === "u") return "w" + v;
    if (r === "i" && v === "e") return "ye";
    if (r === "ku" || r === "gu") return r[0] + "w" + v;
    if (/.u$|^(sh|ch|j)/.test(r) || (/^[td]e$/.test(r) && v === "i") || (/^[td]o$/.test(r) && v === "u")) return r.slice(0, -1) + v;
    return r + v;
  }

  // shortcut: は/へ/を as particles come out ha/he/o (needs word splitting), fine for reading along.
  function kana(text) {
    const chars = [...text].map((c) => {
      const n = c.codePointAt(0);
      return n >= 0x30a1 && n <= 0x30f6 ? String.fromCodePoint(n - 0x60) : c;
    });
    let out = "";
    let geminate = false;
    for (let i = 0; i < chars.length; i++) {
      const c = chars[i];
      const next = chars[i + 1];
      if (c === "っ") {
        geminate = true;
        continue;
      }
      if (c === "ー") {
        out += out.match(/[aeiou]$/)?.[0] ?? "";
        continue;
      }
      let r = KANA[c];
      if (r === undefined) {
        geminate = false;
        out += c;
        continue;
      }
      if (next && SMALL_Y.includes(next) && r.length > 1) {
        const y = KANA[next];
        r = /^(sh|ch|j)/.test(r) ? r.slice(0, -1) + y.slice(1) : r.slice(0, -1) + y;
        i++;
      } else if (next && SMALL_V.includes(next)) {
        r = smallVowel(r, KANA[next]);
        i++;
      }
      if (geminate) r = (r.startsWith("ch") ? "t" : r[0].match(/[aeioun]/) ? "" : r[0]) + r;
      geminate = false;
      if (r === "n" && next && /^[aeiouy]/.test(KANA[next] ?? "")) r = "n'";
      out += r;
    }
    return out;
  }

  // Revised Romanization from the Unicode syllable layout: (initial*21 + vowel)*28 + final.
  const L = "g kk n d tt r m b pp s ss _ j jj ch k t p h".split(" ").map((x) => (x === "_" ? "" : x));
  const V = "a ae ya yae eo e yeo ye o wa wae oe yo u wo we wi yu eu ui i".split(" ");
  const T = ",k,k,k,n,n,n,t,l,k,m,l,l,l,p,l,m,p,p,t,t,ng,t,t,k,t,p,t".split(","); // final before a consonant
  const TV = ",g,kk,ks,n,nj,n,d,r,lg,lm,lb,ls,lt,lp,r,m,b,ps,s,ss,ng,j,ch,k,t,p,".split(","); // carried onto a following vowel
  const syl = (c) => {
    const n = c?.codePointAt(0) - 0xac00;
    return n >= 0 && n < 11172 ? [Math.floor(n / 588), Math.floor((n % 588) / 28), n % 28] : null;
  };
  // shortcut: only liaison and l+l are applied, not the other sound changes (nasalisation, palatalisation).
  function hangul(text) {
    const chars = [...text];
    let out = "";
    chars.forEach((c, i) => {
      const s = syl(c);
      if (!s) return (out += c);
      const prev = syl(chars[i - 1]);
      const next = syl(chars[i + 1]);
      let init = L[s[0]];
      if (s[0] === 5 && prev && prev[2] === 8) init = "l"; // ㄹㄹ -> ll
      if (s[0] === 11 && prev && prev[2]) init = ""; // consonant already carried over by the previous syllable
      out += init + V[s[1]] + (next && next[0] === 11 ? TV[s[2]] : T[s[2]]);
    });
    return out;
  }

  const KANA_RE = /[ぁ-ゖァ-ヺー]/;
  const HANGUL_RE = /[가-힣]/;
  const HAN_RE = /[一-鿿㐀-䶿]/;

  // Decide the language from all the lines together: one kanji-only line in a Japanese song is still Japanese.
  function lines(texts) {
    // Some lyrics come with voicing marks and Hangul letters as separate characters: compose them first.
    const all = texts.join("\n").normalize("NFC");
    if (KANA_RE.test(all) || HANGUL_RE.test(all)) {
      const note = KANA_RE.test(all) && HAN_RE.test(all) ? "Kanji are left as written: reading them needs a dictionary." : null;
      return { out: texts.map((t) => hangul(kana(t.normalize("NFC")))), note };
    }
    if (HAN_RE.test(all)) return { out: null, note: "Chinese can't be romanized here: it needs a dictionary of readings." };
    return { out: null, note: null };
  }

  const on = () => store.get("on", false);
  window.solsticeRomanize = { on, lines, kana, hangul };

  async function getLyrics(item) {
    if (window.solsticeLyrics) return window.solsticeLyrics.get(item);
    const custom = solstice.storage("lyrics").get(`custom:${item.uri}`, null);
    if (custom?.plain) return { plain: custom.plain };
    const q = new URLSearchParams({ track_name: item.name, artist_name: item.artists?.[0]?.name || "" });
    const r = await fetch(`https://lrclib.net/api/search?${q}`);
    if (!r.ok) throw new Error(`LRCLIB answered ${r.status}`);
    // The search matches single words, so only a hit of about the same length is this song.
    const dur = (item.duration?.milliseconds || 0) / 1000;
    const hit = (await r.json())?.find?.((x) => x.plainLyrics && (!dur || Math.abs((x.duration || 0) - dur) <= 5));
    return { plain: hit?.plainLyrics ?? null };
  }

  async function showOwn() {
    const item = solstice.player.state()?.item;
    if (!item) return toast("nothing playing");
    let res;
    try {
      res = await getLyrics(item);
    } catch (e) {
      console.warn("[romanize]", e);
      return toast(`couldn't reach LRCLIB (${e.message})`);
    }
    const texts = res?.synced ? res.synced.map((l) => l.text) : res?.plain ? res.plain.split(/\r?\n/) : null;
    if (!texts) return toast("no lyrics found for this track");
    const rom = lines(texts);
    if (!rom.out) return toast(rom.note || "nothing to romanize: these lyrics are already in Latin letters");
    const body = document.createElement("div");
    if (rom.note) body.append(Object.assign(document.createElement("p"), { textContent: rom.note }));
    const list = document.createElement("ol");
    list.style.cssText = "list-style:none;margin:0;padding:0;line-height:1.5";
    texts.forEach((t, i) => {
      const li = document.createElement("li");
      li.style.cssText = "padding:4px 0;font-weight:600";
      li.textContent = t || " ";
      if (rom.out[i] !== t) {
        const r = document.createElement("div");
        r.textContent = rom.out[i];
        r.style.cssText = "font-weight:400;color:var(--text-subdued,#b3b3b3)";
        li.appendChild(r);
      }
      list.appendChild(li);
    });
    body.appendChild(list);
    solstice.ui.dialog({ title: `Romanized: ${item.name}`, body, width: "min(560px,92vw)" });
  }

  function setOn(v) {
    store.set("on", v);
    window.dispatchEvent(new Event("solstice:romanize"));
  }

  let settings;
  solstice.commands.register({
    id: "romanize.toggle",
    title: "Romanize: toggle romanized lines",
    keywords: "romaji romanization korean japanese lyrics",
    run() {
      const now = !on();
      setOn(now);
      settings?.refresh();
      const viewOpen = document.getElementById("solstice-lyrics-view") || document.getElementById("solstice-karaoke");
      if (now && !viewOpen) return showOwn();
      toast(now ? "on" : "off");
    },
  });
  solstice.commands.register({
    id: "romanize.show",
    title: "Romanize: show romanized lyrics",
    keywords: "romaji romanization korean japanese lyrics",
    run: showOwn,
  });
  settings = solstice.settings?.register?.({
    file: "romanize.js",
    fields: [
      {
        type: "toggle",
        label: "Show romanized lines",
        help: "Under each Japanese or Korean line in the Lyrics and Karaoke views. Kanji stay as written, and Chinese isn't supported.",
        get: on,
        set: setOn,
      },
    ],
    hideCommands: ["romanize.toggle"],
  });
})();

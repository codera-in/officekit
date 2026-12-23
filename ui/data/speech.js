// What was said, as people read it (tests/app-speech.test.mjs). A transcript becomes a conversation, meeting notes become
// lines a person can edit without seeing Markdown, and a Speech Coach session becomes the one thing to work on. Pure:
// nothing here reads, stores or sends anything, and nothing is said that the engine did not measure.
(() => {
  /* ── A transcript: "[11:42] Others: We agreed." → who, when and the words ── */
  const LABEL = /^\[((?:\d+:)?\d{2}:\d{2})\] (?:(You|Others): )?/;
  const oneLine = s => String(s || '').replace(/\s+/g, ' ').trim();

  /** [{ who, items: [{ i, time, text }] }]: following lines by the same side are one turn. `i` is the line edited. */
  function turns(text) {
    const out = [];
    String(text || '').split('\n').forEach((line, i) => {
      const m = LABEL.exec(line), words = m ? line.slice(m[0].length) : line, last = out[out.length - 1];
      if (!m && !words.trim()) return;
      const item = { i, time: m ? m[1] : '', text: words.trim() };
      if (last && (!m || last.who === (m[2] || ''))) last.items.push(item);
      else out.push({ who: (m && m[2]) || '', items: [item] });
    });
    return out;
  }
  const isConversation = text => String(text || '').split('\n').some(line => LABEL.test(line));
  /** The same transcript with new words on line `i`; its time and name stay. */
  function setTurn(text, i, words) {
    const lines = String(text || '').split('\n');
    if (lines[i] === undefined) return text;
    const m = LABEL.exec(lines[i]);
    lines[i] = (m ? m[0] : '') + oneLine(words);
    return lines.join('\n');
  }

  /* ── Meeting notes: Markdown from POST /api/dictate/format-notes ── */
  const MARKS = /\\([\\`*_{}[\]()#+\-.!|>~<&])/g;
  const plain = s => s.replace(MARKS, '$1').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  const escaped = s => oneLine(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/[\\`*_{}[\]#|~]/g, '\\$&');
  const EMPTY = /^No (discussion points were extracted|formal decisions were recorded|action items were identified)\.?$/;
  const SOURCE = /^(Summary by Apple Intelligence|Picked out by keyword rules|\d+ of \d+ parts? of the meeting)/;
  const ITEM = /^- (?:\[([ xX])\] )?(.*)$/;
  const TAIL = /^(.*?)((?: \((?:\d+:)?\d{2}:\d{2}\))?)$/;
  const HEAD = '## Full Transcript';

  /** The notes without their transcript, and the transcript out of its fence ('' when there is none). */
  function split(markdown) {
    const md = String(markdown || ''), at = md.startsWith(HEAD) ? 0 : md.lastIndexOf(`\n${HEAD}`);
    if (at < 0) return { body: md, rest: '', transcript: '' };
    const rest = md.slice(at), m = /(`{3,})text\n([\s\S]*?)\n\1\s*$/.exec(rest);
    return m ? { body: md.slice(0, at), rest, transcript: m[2] } : { body: md, rest: '', transcript: '' };
  }

  /** [{ title, own, lines: [{ i, kind: 'item'|'task'|'text', text, who, time, done, empty }] }] and the source lines. */
  function notes(markdown) {
    const sections = [], source = [];
    let now = null;
    split(markdown).body.split('\n').forEach((line, i) => {
      if (/^# /.test(line)) return;
      if (/^## /.test(line)) { now = { i, title: plain(line.slice(3).trim()), own: /^## Your Notes\s*$/.test(line), lines: [] }; sections.push(now); return; }
      if (!line.trim()) return;
      if (!now && SOURCE.test(line)) { source.push(line); return; }
      if (!now) { now = { i: -1, title: '', own: false, lines: [] }; sections.push(now); }
      const m = now.own ? null : ITEM.exec(line);
      if (!m) { now.lines.push({ i, kind: 'text', text: now.own ? line : plain(line), who: '', time: '', done: false, empty: false }); return; }
      const [, body, tail] = TAIL.exec(m[2]), who = /^(You|Others): /.exec(body);
      now.lines.push({ i, kind: m[1] === undefined ? 'item' : 'task', text: plain(who ? body.slice(who[0].length) : body), who: who ? who[1] : '',
        time: tail.replace(/[ ()]/g, ''), done: /x/i.test(m[1] || ''), empty: EMPTY.test(body) });
    });
    return { source, sections };
  }
  const change = (markdown, fn) => { const lines = String(markdown || '').split('\n'); fn(lines); return lines.join('\n'); };
  const parts = line => { const m = ITEM.exec(line); if (!m) return null; const [, body, tail] = TAIL.exec(m[2]), who = /^(You|Others): /.exec(body); return { mark: line.slice(0, line.length - m[2].length), who: who ? who[0] : '', tail }; };
  const setLine = (markdown, i, words, own) => change(markdown, lines => { const p = own ? null : parts(lines[i] || ''); lines[i] = p ? p.mark + p.who + escaped(words) + p.tail : own ? oneLine(words) : escaped(words); });
  const tick = (markdown, i, done) => change(markdown, lines => { lines[i] = lines[i].replace(/^- \[[ xX]\]/, done ? '- [x]' : '- [ ]'); });
  /** A new empty line after line `i`, of the kind asked for ('item', 'task' or 'text'). Its number is i + 1. */
  const addLine = (markdown, i, kind) => change(markdown, lines => { lines.splice(i + 1, 0, kind === 'task' ? '- [ ] ' : kind === 'item' ? '- ' : ''); });
  const dropLine = (markdown, i) => change(markdown, lines => { lines.splice(i, 1); });
  /** What the person wrote themselves, so making the notes again keeps it. */
  const ownNotes = markdown => (notes(markdown).sections.find(s => s.own)?.lines || []).map(l => l.text).join('\n');

  /* ── Speech Coach: what a session's numbers say ── */
  const MIN = 110, MAX = 160;
  const FEW = 2; // filler words in every 100: up to here there is nothing to point at
  const rateOf = s => { const words = Number(s?.recognizedWords) || 0; return words >= 20 ? (Number(s.fillerWords) || 0) * 100 / words : null; };
  const paceOf = s => (Number.isFinite(s?.paceWpm) ? s.paceWpm : null);
  const range = settings => ({ min: Number(settings?.targetPaceMin) || MIN, max: Number(settings?.targetPaceMax) || MAX });
  const hides = (s, id) => (s?.dismissedPatterns || []).includes(id);
  const corrections = s => (Array.isArray(s?.corrections) ? s.corrections : []).filter(c => typeof c?.said === 'string' && typeof c?.better === 'string')
    .map(c => ({ said: c.said, better: c.better, why: String(c.why || ''), times: Math.max(1, Number(c.times) || 1) })).sort((a, b) => b.times - a.times);
  const times = n => (n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`);

  /** The one thing to improve in this session, in words: { key, headline, detail }. */
  function glance(session, settings) {
    const pace = paceOf(session), rate = rateOf(session), { min, max } = range(settings), fix = corrections(session)[0], n = Number(session?.fillerWords) || 0;
    const say = {
      pace: () => (pace === null || (pace >= min && pace <= max) ? null : pace > max
        ? { headline: 'Slow down a little', detail: `You spoke at ${pace} words a minute. Your range is ${min} to ${max}.` }
        : { headline: 'Pick up the pace a little', detail: `You spoke at ${pace} words a minute. Your range is ${min} to ${max}.` }),
      fillers: () => (rate === null || rate <= FEW || hides(session, 'filler_words') ? null
        : { headline: 'Pause instead of saying “um”', detail: `You used ${n} filler words, about ${Math.round(rate)} in every 100.` }),
      words: () => (fix ? { headline: `Say “${fix.better}”`, detail: `You said “${fix.said}” ${times(fix.times)}.${fix.why ? ` ${fix.why.replace(/[.\s]+$/, '')}.` : ''}` } : null),
    };
    const first = { fillers: 'fillers', grammar: 'words', vocabulary: 'words' }[settings?.focus] || 'pace';
    for (const key of [first, 'pace', 'fillers', 'words']) { const s = say[key](); if (s) return { key, ...s }; }
    if (pace === null && rate === null) return { key: 'short', headline: 'Too short to measure', detail: 'Speak for at least 10 seconds, and about 20 words, to see your pace.' };
    const good = [pace === null ? '' : `your pace was in range, at ${pace} words a minute`, rate === null || hides(session, 'filler_words') ? '' : n ? `only ${n} filler ${n === 1 ? 'word' : 'words'}` : 'no filler words'].filter(Boolean).join(', with ');
    return { key: 'good', headline: 'That went well', detail: good ? `${good[0].toUpperCase()}${good.slice(1)}.` : '' };
  }

  const kindOf = s => (s?.meeting ? 'meeting' : s?.context || 'casual');
  /** Sessions like this one, oldest first, that have the number asked for: only like is compared with like. */
  function trend(sessions, session, what, limit = 30) {
    const value = what === 'pace' ? paceOf : s => (hides(s, 'filler_words') ? null : rateOf(s));
    return (Array.isArray(sessions) ? sessions : []).filter(s => kindOf(s) === kindOf(session)).map(s => ({ id: s.id, at: s.startedAt, value: value(s) })).filter(p => p.value !== null).slice(-limit);
  }
  /** How this session compares with the ones like it before: the change from their average, or null without any. */
  function against(points, id) {
    const at = points.findIndex(p => p.id === id); if (at < 1) return null;
    const before = points.slice(Math.max(0, at - 5), at);
    return { change: points[at].value - before.reduce((a, p) => a + p.value, 0) / before.length, count: before.length };
  }

  window.OfficeKitSpeech = Object.freeze({ turns, isConversation, setTurn, split, notes, setLine, tick, addLine, dropLine, ownNotes, glance, trend, against, corrections, rateOf, paceOf, range, times, kindOf });
})();

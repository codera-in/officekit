// The five "drag to see it" jobs on Home without a key. Each is a before and an after drawn on the same spots.
const num = n => n.toLocaleString('en-US', { minimumFractionDigits: 2 });
let left = 184250;
const ROWS = [['01 Dec', 'Salary, Acme Ltd', 0, 92000], ['02 Dec', 'Rent, Hill Road', 38000, 0], ['04 Dec', 'City Power', 2460, 0], ['07 Dec', 'Card, grocery', 5315, 0], ['11 Dec', 'Invoice 0142 paid', 0, 26500], ['15 Dec', 'Broadband', 1180, 0]].map(([d, w, o, i]) => [d, w, o && num(o), i && num(i), num(left = left - o + i)]);
const grid = (h, cls) => `<div class="st ${cls}"><p class="sth">${h}</p><div class="r hd"><i>Date</i><i>Details</i><i>Money out</i><i>Money in</i><i>Balance</i></div>${ROWS.map(r => `<div class="r">${r.map(c => `<i>${c || ''}</i>`).join('')}</div>`).join('')}</div>`;
// The masks follow the app's own Mask (engine_pii_redaction.py, _mask_value)
const PEOPLE = [['Maya Fernandes', '98200 14417', 'maya.f@example.com', '5500 0000 0000 0004'], ['Arjun Rao', '98330 52096', 'arjun@example.com', '4111 1111 1111 1111'], ['Leah Thomas', '97690 81534', 'leah.t@example.com', '4000 0000 0000 0002'], ['Omar Siddiqui', '99870 30271', 'omar.s@example.com', '5105 1051 0510 5100'], ['Tara Menon', '98190 66482', 'tara@example.com', '4242 4242 4242 4242']];
const mask = [v => v.replace(/[A-Za-z]+/g, w => w[0] + '•'.repeat(Math.max(2, w.length - 1))), v => tail(v), v => v.replace(/^(.)(.*)(?=@)/, (_, a, b) => a + '•'.repeat(Math.max(3, b.length))), v => tail(v)];
const tail = v => { const n = v.replace(/\W/g, '').length; let i = 0; return v.replace(/\w/g, c => ++i > n - 4 ? c : '•'); };
const list = on => `<div class="ppl"><h4>Deposit list</h4><div class="q qh"><i>Name</i><i>Phone</i><i>Email</i><i>Card</i></div>${PEOPLE.map(r => `<div class="q">${r.map((c, i) => `<i>${on ? `<b class="hid">${mask[i](c)}</b>` : c}</i>`).join('')}</div>`).join('')}</div>`;
const WAVE = Array.from({ length: 62 }, (_, i) => Math.round(24 + 120 * Math.abs(Math.sin(i * .9) * Math.cos(i * .37)) + (i * 37 % 23)));
const TALK = '<h5>Summary</h5><p>The launch moves to the 14th so the printer gets files in time. The budget has 40,000 left.</p><h5>Action items</h5>' + ['Send files to the printer by Friday', 'Tell the shop about the new date', 'Share the new plan tonight'].map(x => `<p class="todo">${x}</p>`).join('') + '<h5>Full transcript</h5><p><b>Maya</b> Thanks for joining. Two things today, the launch date and the budget.</p><p><b>Omar</b> The printer needs the files a week early…</p>';
const shot = after => `<div class="inv"><div class="ihd"><b>Invoice 0142</b><span>Due 14 January</span></div>${[['Design, 12 hours', '18,000.00'], ['Printing', '6,500.00'], ['Delivery', '2,000.00']].map(([a, b]) => `<p><span>${a}</span><span>${b}</span></p>`).join('')}<p class="tot"><span>Total</span><b>28,500.00</b></p><p class="acct"><span>Pay to account</span><span ${after ? 'class="blur"' : ''}>0042 7719 3308</span></p>${after ? '<span class="ring"></span><em>Should be 26,500<svg viewBox="0 0 60 24" aria-hidden="true"><path d="M4 12h50M43 3l11 9-11 9"/></svg></em>' : ''}</div>`;
const PEN = '<path d="M8 44C22 8 38 4 34 30s-10 22 2 6 18-22 20-8-6 18 6 6 14-14 16-4 0 12 10 2 20-24 26-14-12 24 2 18 22-18 30-12 18 10 42-4"/>';
const signed = (who, day, pen) => `<div><span class="pen">${pen ? `<svg viewBox="0 0 200 60" aria-hidden="true">${pen}</svg><b>${day}</b>` : ''}</span><p>${who}</p></div>`;
const deed = after => `<div class="deed"><h4>Agreement</h4><p>1. The work starts on 5 January and ends on 30 June.</p><p>2. Either side may end this with 30 days’ notice.</p><p>3. ${after ? '<mark>Payment is due within 14 days of each invoice.</mark>' : 'Payment is due within 14 days of each invoice.'}</p><div class="sig2">${signed('Acme Ltd', '19 Dec 2026', '<path d="M10 40c10-26 22-34 24-18s-14 26-6 26 18-30 28-30-6 26 4 26 16-22 26-22 0 18 10 18 24-10 60-14"/>')}${signed('You', '21 Dec 2026', after ? PEN : '')}</div></div>`;
const JOBS = [
  ['Bank statement to spreadsheet', 'Rows checked against the running balance.', grid('NORTH BANK, DECEMBER', 'old'), grid('statement.xlsx', 'new'), 41.8],
  ['Hide personal details', 'Names, numbers and emails, found for you.', list(0), list(1), 23.6],
  ['Turn a call into notes', 'A summary, action items and the full transcript.', `<div class="snd"><h4>Team call.m4a</h4><div class="wv">${WAVE.map(h => `<i style="height:${h}px"></i>`).join('')}</div></div>`, `<div class="snd"><div class="who"><h4>Team call</h4><p>Meeting notes</p></div><div class="nt">${TALK}</div></div>`, 40],
  ['Mark up a screenshot', 'Point at the mistake, blur what is private, send it.', shot(0), shot(1), 34.5],
  ['Sign a contract', 'Sign, date and highlight without printing a page.', deed(0), deed(1), 47.5]
];
// The call comes first, so it is the one Home opens on (owner, 2026-12-21)
export const SCENES = [JOBS[2], ...JOBS.filter((_, i) => i !== 2)];

/* ================= API ================= */
// חיבור לגיליון דרך Apps Script. הכתובת והמפתח נשמרים רק במכשיר (מגיעים מקישור ההגדרה)
const CFG_KEY = 'monthly-finance.config';
function readConfig() {
  const h = new URLSearchParams(location.hash.slice(1));
  if (h.get('api') && h.get('key')) {
    const cfg = { api: h.get('api'), key: h.get('key') };
    try { localStorage.setItem(CFG_KEY, JSON.stringify(cfg)); } catch (e) {}
    history.replaceState(null, '', location.pathname + location.search);
    return cfg;
  }
  try { return JSON.parse(localStorage.getItem(CFG_KEY) || 'null'); } catch (e) { return null; }
}
const CFG = readConfig();
async function API(fn, ...args) {
  if (window.MOCK_API) return window.MOCK_API(fn, ...args);
  if (!CFG) throw 'האפליקציה עוד לא מחוברת לגיליון';
  let res;
  try {
    res = await fetch(CFG.api, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
                                  body: JSON.stringify({ key: CFG.key, fn, args }) });
  } catch (e) { throw 'אין חיבור לאינטרנט'; }
  let j; try { j = await res.json(); } catch (e) { throw 'תשובה לא תקינה מהשרת'; }
  if (!j.ok) throw j.error === 'unauthorized' ? 'המפתח לא תקין. פתח שוב את קישור ההגדרה' : j.error;
  return j.result;
}

const YEAR = 2027;
const MONTHS = ['ינואר','פברואר','מרץ','אפריל','מאי','יוני','יולי','אוגוסט','ספטמבר','אוקטובר','נובמבר','דצמבר'];
const CUR = ['₪','$','€'];
let D = null;               // data from sheet
let tab = 'add';
const now = new Date();
let month = now.getFullYear() === YEAR ? now.getMonth() + 1 : 1;
let lastLoad = 0;
let moreTab = 'partners';
let listFilter = { q: '', cat: '' };
let form = null;            // current add/edit form state
let showMore = false;

/* ================= helpers ================= */
const $ = s => document.querySelector(s);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt = (n, d = 0) => (n == null || isNaN(n)) ? '-' : Number(n).toLocaleString('he-IL', { minimumFractionDigits: d, maximumFractionDigits: d });
const ils = (n, d = 0) => (n < 0 ? '−' : '') + '₪' + fmt(Math.abs(n), d);
const sgn = n => (n < 0 ? '−' : '') + '₪' + fmt(Math.abs(n));
const todayIso = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
const mOf = iso => iso ? Number(iso.slice(5, 7)) : 0;
const yOf = iso => iso ? Number(iso.slice(0, 4)) : 0;
const dayLabel = iso => { const d = new Date(iso + 'T12:00'); return d.toLocaleDateString('he-IL', { weekday: 'long', day: 'numeric', month: 'long' }); };
const sum = (arr, f) => arr.reduce((a, x) => a + (f ? f(x) : x), 0);
function toast(msg, err) { const t = $('#toast'); t.textContent = msg; t.className = 'toast show' + (err ? ' err' : ''); clearTimeout(t._h); t._h = setTimeout(() => t.className = 'toast', err ? 4000 : 2000); }
function ilsOf(t) {
  if (t.ils) return t.ils;
  const r = t.cur === '₪' ? 1 : (t.rate || D.settings.rates[t.cur] || 1);
  return Math.round(t.amt * r * 100) / 100;
}
const isFam = t => (t.acc || 'משפחה') === 'משפחה';
const txYear = () => D.tx.filter(t => yOf(t.date) === YEAR);
const catSet = type => new Set((type === 'הכנסה' ? D.settings.inc : D.settings.exp).filter(c => c.maaser).map(c => c.name));

/* ================= load ================= */
async function load(silent) {
  if (!silent) $('#loading').classList.remove('hidden');
  $('#sync').textContent = 'מסנכרן…';
  try {
    D = JSON.parse(await API('getData'));
    lastLoad = Date.now();
    $('#sync').textContent = 'עודכן ' + new Date().toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' });
    if (!form) resetForm();
    render();
  } catch (e) {
    $('#sync').textContent = 'שגיאה';
    toast('לא הצלחתי לקרוא את הגיליון: ' + e, true);
  } finally { $('#loading').classList.add('hidden'); }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && Date.now() - lastLoad > 20000 && !(form && form.id)) load(true);
});
$('#refreshBtn').onclick = () => load(true);
$('#nav').onclick = e => {
  const b = e.target.closest('button'); if (!b) return;
  tab = b.dataset.tab;
  document.querySelectorAll('#nav button').forEach(x => x.classList.toggle('on', x === b));
  render(); window.scrollTo(0, 0);
};

function render() {
  if (!D) return;
  ({ add: renderAdd, list: renderList, sum: renderSum, flow: renderFlow, more: renderMore })[tab]();
}

/* ================= add / edit ================= */
function lastMethod() {
  const t = [...D.tx].reverse().find(x => x.method && x.type === 'הוצאה');
  return t ? t.method : (D.settings.methods[0] || '');
}
function resetForm() {
  form = { id: null, type: 'הוצאה', date: todayIso(), cat: '', desc: '', amt: '', cur: '₪', rate: '',
           method: D ? lastMethod() : '', inst: '', acc: 'משפחה', note: '' };
  showMore = false;
}
function merchantsFor(cat) {
  const freq = {};
  D.tx.forEach(t => { if (t.cat === cat && t.desc) freq[t.desc] = (freq[t.desc] || 0) + 1; });
  (D.settings.merchants[cat] || []).forEach((m, i) => { freq[m] = (freq[m] || 0) + 0.5 - i / 1000; });
  return Object.keys(freq).sort((a, b) => freq[b] - freq[a]);
}
function allMerchants() {
  const s = new Set(); D.tx.forEach(t => t.desc && s.add(t.desc));
  Object.values(D.settings.merchants).forEach(a => a.forEach(m => s.add(m)));
  return [...s];
}

function renderAdd() {
  const f = form;
  const cats = f.type === 'הכנסה' ? D.settings.inc : D.settings.exp;
  const sugg = f.cat ? merchantsFor(f.cat).slice(0, 8) : [];
  const rate = f.cur === '₪' ? 1 : (f.rate || D.settings.rates[f.cur]);
  $('#main').innerHTML = `
  ${f.id ? `<div class="editbar">עריכת תנועה <button id="cancelEdit">ביטול</button></div>` : ''}
  <div class="card">
    <div class="seg type" id="typeSeg">${['הוצאה','הכנסה'].map(v => `<button data-v="${v}" class="${f.type === v ? 'on' : ''}">${v}</button>`).join('')}</div>
    <div class="amount">
      <input id="amt" type="text" inputmode="decimal" placeholder="0" value="${esc(f.amt)}" autocomplete="off">
      <select id="cur">${CUR.map(c => `<option ${c === f.cur ? 'selected' : ''}>${c}</option>`).join('')}</select>
    </div>
    <div class="rate-note" id="rateNote">${f.cur !== '₪' ? `שער ${fmt(rate, 3)} · ${f.amt ? ils(Number(f.amt) * rate, 2) : ''}` : ''}</div>

    <label class="f">קטגוריה</label>
    <div class="chips" id="cats">${cats.map(c => `<button class="chip ${c.name === f.cat ? 'on' : ''}" data-v="${esc(c.name)}">${esc(c.name)}</button>`).join('')}</div>

    <label class="f">${f.type === 'הכנסה' ? 'מקור / תיאור' : 'עסק / תיאור'}</label>
    <input class="in" id="desc" list="dl" value="${esc(f.desc)}" placeholder="למשל: רמי לוי" autocomplete="off">
    <datalist id="dl">${allMerchants().map(m => `<option value="${esc(m)}">`).join('')}</datalist>
    ${sugg.length ? `<div class="chips" style="margin-top:6px" id="sugg">${sugg.map(m => `<button class="chip sm" data-v="${esc(m)}">${esc(m)}</button>`).join('')}</div>` : ''}

    <div class="row">
      <div class="grow"><label class="f">תאריך</label><input class="in" type="date" id="date" value="${esc(f.date)}"></div>
      <div class="grow"><label class="f">אמצעי תשלום</label>
        <select class="in" id="method"><option value=""></option>${D.settings.methods.map(m => `<option ${m === f.method ? 'selected' : ''}>${esc(m)}</option>`).join('')}</select></div>
    </div>

    <label class="f">על חשבון</label>
    <div class="seg" id="accSeg">${D.settings.partners.map(p => `<button data-v="${esc(p)}" class="${p === f.acc ? 'on' : ''}">${esc(p)}</button>`).join('')}</div>

    <button class="more-toggle" id="moreT">${showMore ? '− פחות' : '+ תשלומים, שער, הערה'}</button>
    <div id="moreBox" class="${showMore ? '' : 'hidden'}">
      <div class="row">
        <div class="grow"><label class="f">תשלומים (למשל 2/3)</label><input class="in" id="inst" value="${esc(f.inst)}" placeholder="2/3"></div>
        <div class="grow"><label class="f">שער (ריק = השער היום)</label><input class="in" id="rate" inputmode="decimal" value="${esc(f.rate)}" ${f.cur === '₪' ? 'disabled' : ''}></div>
      </div>
      <label class="f">הערה</label><input class="in" id="note" value="${esc(f.note)}">
    </div>
  </div>
  <button class="btn" id="save">${f.id ? 'עדכון' : 'שמירה'}</button>
  ${f.id ? `<div style="height:8px"></div><button class="btn danger" id="del">מחיקת התנועה</button>` : ''}
  ${!f.id ? recentHtml() : ''}
  `;
  const bind = (id, k, ev = 'input') => { const el = $('#' + id); if (el) el.addEventListener(ev, () => { f[k] = el.value; if (k === 'amt' || k === 'rate') updRate(); }); };
  bind('amt', 'amt'); bind('date', 'date', 'change'); bind('method', 'method', 'change'); bind('inst', 'inst'); bind('rate', 'rate'); bind('note', 'note');
  $('#desc').addEventListener('input', e => { f.desc = e.target.value; });
  $('#desc').addEventListener('change', e => autoFromMerchant(e.target.value));
  $('#cur').onchange = e => { f.cur = e.target.value; if (f.cur === '₪') f.rate = ''; renderAdd(); };
  $('#typeSeg').onclick = e => { const b = e.target.closest('button'); if (!b) return; f.type = b.dataset.v; f.cat = ''; renderAdd(); };
  $('#accSeg').onclick = e => { const b = e.target.closest('button'); if (!b) return; f.acc = b.dataset.v; document.querySelectorAll('#accSeg button').forEach(x => x.classList.toggle('on', x === b)); };
  $('#cats').onclick = e => { const b = e.target.closest('button'); if (!b) return; f.cat = b.dataset.v; renderAdd(); };
  const sg = $('#sugg'); if (sg) sg.onclick = e => { const b = e.target.closest('button'); if (!b) return; f.desc = b.dataset.v; $('#desc').value = f.desc; autoFromMerchant(f.desc, true); };
  $('#moreT').onclick = () => { showMore = !showMore; renderAdd(); };
  $('#save').onclick = save;
  if ($('#del')) $('#del').onclick = del;
  if ($('#cancelEdit')) $('#cancelEdit').onclick = () => { resetForm(); renderAdd(); };
  bindTxClicks();
  function updRate() {
    const r = f.cur === '₪' ? 1 : (Number(f.rate) || D.settings.rates[f.cur]);
    $('#rateNote').textContent = f.cur !== '₪' ? `שער ${fmt(r, 3)} · ${f.amt ? ils(Number(f.amt) * r, 2) : ''}` : '';
  }
}
function autoFromMerchant(name, keepCat) {
  const prev = [...D.tx].reverse().find(t => t.desc === name && t.type === form.type);
  if (!prev) return;
  let changed = false;
  if (!form.cat && !keepCat) { form.cat = prev.cat; changed = true; }
  if (prev.method && form.type === 'הוצאה') { form.method = prev.method; changed = true; }
  if (changed) { const a = $('#amt').value; form.amt = a; renderAdd(); }
}
function recentHtml() {
  const rec = [...D.tx].sort((a, b) => (b.date + b.row).localeCompare(a.date + a.row)).slice(0, 6);
  if (!rec.length) return '';
  return `<div class="card" style="margin-top:12px"><h2>אחרונות</h2>${rec.map(txHtml).join('')}</div>`;
}

async function save() {
  const f = form;
  const amt = Number(String(f.amt).replace(/,/g, ''));
  if (!(amt > 0)) return toast('חסר סכום', true);
  if (!f.cat) return toast('בחר קטגוריה', true);
  if (!f.date) return toast('חסר תאריך', true);
  const t = { ...f, amt, rate: f.cur === '₪' ? '' : (Number(f.rate) || D.settings.rates[f.cur]) };
  const btn = $('#save'); btn.disabled = true; btn.textContent = 'שומר…';
  try {
    if (f.id) {
      await API('updateTransaction', JSON.stringify(t));
      const i = D.tx.findIndex(x => x.id === f.id);
      if (i >= 0) D.tx[i] = { ...D.tx[i], ...t, ils: 0 };
      toast('עודכן בגיליון');
    } else {
      const r = JSON.parse(await API('addTransaction', JSON.stringify(t)));
      D.tx.push({ ...t, id: r.id, row: r.row, ils: 0 });
      toast('נשמר בגיליון ✓');
    }
    const keep = { type: f.type, date: f.date, method: f.method, acc: f.acc };
    resetForm(); Object.assign(form, keep);
    render();
  } catch (e) { toast('השמירה נכשלה: ' + e, true); btn.disabled = false; btn.textContent = f.id ? 'עדכון' : 'שמירה'; }
}
async function del() {
  if (!confirm('למחוק את התנועה מהגיליון?')) return;
  try {
    await API('deleteTransaction', form.id);
    D.tx = D.tx.filter(x => x.id !== form.id);
    toast('נמחק'); resetForm(); render();
  } catch (e) { toast('המחיקה נכשלה: ' + e, true); }
}
function editTx(id) {
  const t = D.tx.find(x => x.id === id); if (!t) return;
  form = { id: t.id, type: t.type, date: t.date, cat: t.cat, desc: t.desc, amt: String(t.amt), cur: t.cur || '₪',
           rate: t.cur === '₪' ? '' : (t.rate || ''), method: t.method, inst: t.inst, acc: t.acc || 'משפחה', note: t.note };
  showMore = !!(t.inst || t.note || (t.cur !== '₪'));
  tab = 'add';
  document.querySelectorAll('#nav button').forEach(x => x.classList.toggle('on', x.dataset.tab === 'add'));
  render(); window.scrollTo(0, 0);
}

/* ================= list ================= */
function txHtml(t) {
  const inc = t.type === 'הכנסה', p = !isFam(t);
  const sub = [t.cat, t.method, t.inst ? 'תשלום ' + t.inst : '', p ? 'על חשבון ' + t.acc : '', t.cur !== '₪' ? t.cur + fmt(t.amt, 2) : ''].filter(Boolean).join(' · ');
  return `<div class="tx" data-id="${esc(t.id)}">
    <div class="ic ${inc ? 'inc' : ''} ${p ? 'p' : ''}">${esc((t.desc || t.cat || '?').trim().charAt(0))}</div>
    <div class="mid"><b>${esc(t.desc || t.cat)}</b><small>${esc(sub)}</small></div>
    <div class="amt ${inc ? 'pos' : ''}">${inc ? '+' : ''}${ils(ilsOf(t), 2)}</div></div>`;
}
function bindTxClicks() {
  document.querySelectorAll('.tx[data-id]').forEach(el => el.onclick = () => editTx(el.dataset.id));
}
function monthPicker() {
  return `<div class="month-pick"><button id="mPrev">›</button><b>${MONTHS[month - 1]} ${YEAR}</b><button id="mNext">‹</button></div>`;
}
function bindMonth() {
  $('#mPrev').onclick = () => { if (month > 1) { month--; render(); } };
  $('#mNext').onclick = () => { if (month < 12) { month++; render(); } };
}
function renderList() {
  const cats = [...D.settings.exp, ...D.settings.inc].map(c => c.name);
  let rows = txYear().filter(t => mOf(t.date) === month);
  if (listFilter.cat) rows = rows.filter(t => t.cat === listFilter.cat);
  if (listFilter.q) { const q = listFilter.q.toLowerCase(); rows = rows.filter(t => (t.desc + ' ' + t.note + ' ' + t.cat + ' ' + t.method + ' ' + t.acc).toLowerCase().includes(q)); }
  rows.sort((a, b) => (b.date + String(b.row).padStart(5, '0')).localeCompare(a.date + String(a.row).padStart(5, '0')));
  const exp = sum(rows.filter(t => t.type === 'הוצאה' && isFam(t)), ilsOf), inc = sum(rows.filter(t => t.type === 'הכנסה' && isFam(t)), ilsOf);
  let html = '', lastD = '';
  rows.forEach(t => { if (t.date !== lastD) { html += `<div class="day-h">${dayLabel(t.date)}</div>`; lastD = t.date; } html += txHtml(t); });
  $('#main').innerHTML = `${monthPicker()}
    <div class="card">
      <div class="row"><input class="in grow" id="q" placeholder="חיפוש…" value="${esc(listFilter.q)}">
        <select class="in" id="fc" style="width:40%"><option value="">כל הקטגוריות</option>${cats.map(c => `<option ${c === listFilter.cat ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></div>
      <div class="muted" style="margin-top:8px">${rows.length} תנועות · הוצאות משפחה ${ils(exp)} · הכנסות ${ils(inc)}</div>
    </div>
    <div class="card">${html || '<div class="empty">אין תנועות בחודש הזה</div>'}</div>`;
  bindMonth(); bindTxClicks();
  const q = $('#q'); q.oninput = () => { listFilter.q = q.value; clearTimeout(q._t); q._t = setTimeout(() => { renderList(); const n = $('#q'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); }, 250); };
  $('#fc').onchange = e => { listFilter.cat = e.target.value; renderList(); };
}

/* ================= summary ================= */
function monthTotals(m) {
  const rows = txYear().filter(t => mOf(t.date) === m && isFam(t));
  const exp = {}, inc = {};
  rows.forEach(t => { const o = t.type === 'הכנסה' ? inc : exp; o[t.cat] = (o[t.cat] || 0) + ilsOf(t); });
  return { exp, inc, E: sum(Object.values(exp)), I: sum(Object.values(inc)) };
}
function renderSum() {
  const T = monthTotals(month);
  const budget = sum(D.settings.exp, c => c.budget || 0);
  const byYear = MONTHS.map((_, i) => monthTotals(i + 1));
  const maxY = Math.max(1, ...byYear.map(x => Math.max(x.E, x.I)));
  const expCats = D.settings.exp.map(c => ({ ...c, v: T.exp[c.name] || 0, y26: (D.y2026[c.name] || {}).months ? D.y2026[c.name].months[month - 1] : null }));
  Object.keys(T.exp).forEach(k => { if (!expCats.find(c => c.name === k)) expCats.push({ name: k, budget: null, v: T.exp[k] }); });
  expCats.sort((a, b) => b.v - a.v);
  const ytdE = sum(byYear.slice(0, month), x => x.E), ytdI = sum(byYear.slice(0, month), x => x.I);
  $('#main').innerHTML = `${monthPicker()}
  <div class="kpis">
    <div class="kpi"><small>הוצאות</small><b>${ils(T.E)}</b></div>
    <div class="kpi"><small>הכנסות</small><b>${ils(T.I)}</b></div>
    <div class="kpi"><small>מאזן</small><b class="${T.I - T.E < 0 ? 'neg' : 'pos'}">${sgn(T.I - T.E)}</b></div>
  </div>
  <div class="card"><h2>הוצאות לפי קטגוריה <span class="muted">· תקציב ${ils(budget)}</span></h2>
    ${expCats.filter(c => c.v || c.budget).map(c => {
      const b = c.budget || 0, pct = b ? Math.min(100, c.v / b * 100) : (c.v ? 100 : 0);
      return `<div class="bar-row"><div class="top"><span>${esc(c.name)}</span><span>${ils(c.v)}${b ? ' / ' + ils(b) : ''}${c.y26 ? ' · 2026: ' + ils(c.y26) : ''}</span></div>
        <div class="bar"><i class="${b && c.v > b ? 'over' : ''}" style="width:${pct}%"></i></div></div>`;
    }).join('')}
  </div>
  <div class="card"><h2>הכנסות</h2>
    ${Object.keys(T.inc).length ? `<table class="t">${Object.entries(T.inc).map(([k, v]) => `<tr><td>${esc(k)}</td><td class="n">${ils(v)}</td></tr>`).join('')}</table>` : '<div class="muted">אין הכנסות רשומות בחודש הזה</div>'}
  </div>
  <div class="card"><h2>${YEAR} לפי חודשים</h2>
    <div class="ybars">${byYear.map((x, i) => `<div data-m="${i + 1}" class="${i + 1 === month ? 'cur' : ''}"><div class="pair"><i style="height:${x.E / maxY * 100}%"></i><i class="inc" style="height:${x.I / maxY * 100}%"></i></div><small>${MONTHS[i].slice(0, 3)}</small></div>`).join('')}</div>
    <div class="legend"><span><i style="background:var(--brand2)"></i>הוצאות</span><span><i style="background:#81c784"></i>הכנסות</span></div>
    <table class="t" style="margin-top:10px">
      <tr><td>הוצאות מתחילת השנה</td><td class="n">${ils(ytdE)}</td></tr>
      <tr><td>הכנסות מתחילת השנה</td><td class="n">${ils(ytdI)}</td></tr>
      <tr><td><b>מאזן מתחילת השנה</b></td><td class="n"><b class="${ytdI - ytdE < 0 ? 'neg' : 'pos'}">${sgn(ytdI - ytdE)}</b></td></tr>
    </table>
    <div class="muted" style="margin-top:6px">לא כולל הוצאות והחזרים של ${esc(D.settings.partners.filter(p => p !== 'משפחה').join(' ו'))}</div>
  </div>`;
  bindMonth();
  document.querySelectorAll('.ybars [data-m]').forEach(el => el.onclick = () => { month = Number(el.dataset.m); renderSum(); });
}

/* ================= flow ================= */
function renderFlow() {
  const F = D.flow;
  const upd = F.updated ? new Date(F.updated + 'T12:00') : new Date();
  const fromDay = upd.getDate();
  const items = F.items.filter(i => i.on).sort((a, b) => (a.day || 99) - (b.day || 99));
  const pending = items.filter(i => i.day == null || i.day > fromDay);
  let run = F.balance;
  const rows = pending.map(i => { run += i.amt; return { ...i, run }; });
  const cards = F.items.filter(i => i.est != null && i.est !== '');
  const loansTot = sum(F.loans, l => l.bal), pay = sum(F.loans, l => l.pay || 0);
  $('#main').innerHTML = `
  <div class="card"><h2>יתרת עו"ש</h2>
    <div class="row"><span class="big ${F.balance < 0 ? 'neg' : ''}">${sgn(F.balance)}</span><span class="grow"></span><span class="muted">עודכן ${F.updated ? new Date(F.updated + 'T12:00').toLocaleDateString('he-IL') : '-'}</span></div>
    <div class="row" style="margin-top:10px"><input class="in grow" id="bal" inputmode="decimal" placeholder="יתרה חדשה מהבנק" style="direction:ltr;text-align:right"><button class="btn" style="width:auto" id="balSave">עדכון</button></div>
  </div>
  <div class="card"><h2>צפי עד סוף החודש <span class="muted">· מה שעוד לא ירד (אחרי יום ${fromDay})</span></h2>
    ${rows.length ? `<table class="t"><tr><th>יום</th><th>פריט</th><th>סכום</th><th>יתרה</th></tr>
      ${rows.map(r => `<tr><td>${r.day || '-'}</td><td>${esc(r.name)}</td><td class="n ${r.amt < 0 ? 'neg' : 'pos'}">${sgn(r.amt)}</td><td class="n ${r.run < 0 ? 'neg' : ''}"><b>${sgn(r.run)}</b></td></tr>`).join('')}</table>`
      : '<div class="muted">אין פריטים פתוחים</div>'}
    <div style="margin-top:10px">יתרה צפויה: <b class="${run < 0 ? 'neg' : 'pos'}">${sgn(run)}</b></div>
    <div class="muted" style="margin-top:4px">הסכומים והימים נערכים בלשונית "תזרים" בגיליון</div>
  </div>
  ${cards.length ? `<div class="card"><h2>הערכת חיובי אשראי <span class="muted">· לפי התנועות בחודש הקודם</span></h2>
    <table class="t"><tr><th>כרטיס</th><th>בתזרים</th><th>לפי התנועות</th></tr>
    ${cards.map(c => `<tr><td>${esc(c.name)}</td><td class="n">${sgn(c.amt)}</td><td class="n">${sgn(c.est)}</td></tr>`).join('')}</table></div>` : ''}
  <div class="card"><h2>הלוואות מבנקים</h2>
    <table class="t"><tr><th>הלוואה</th><th>יתרה</th><th>ריבית</th><th>החזר</th></tr>
    ${F.loans.map(l => `<tr><td>${esc(l.name)}</td><td class="n">${ils(l.bal)}</td><td class="n">${l.rate ? (l.rate * 100).toFixed(2) + '%' : '-'}</td><td class="n">${l.pay ? ils(l.pay) : '-'}</td></tr>`).join('')}
    <tr><td><b>סה"כ</b></td><td class="n"><b>${ils(loansTot)}</b></td><td></td><td class="n"><b>${ils(pay)}</b></td></tr></table>
  </div>`;
  $('#balSave').onclick = async () => {
    const v = Number($('#bal').value.replace(/,/g, ''));
    if (isNaN(v) || $('#bal').value === '') return toast('הזן יתרה', true);
    try { await API('setBalance', v); D.flow.balance = v; D.flow.updated = todayIso(); toast('היתרה עודכנה בגיליון'); renderFlow(); }
    catch (e) { toast('העדכון נכשל: ' + e, true); }
  };
}

/* ================= more ================= */
function renderMore() {
  const tabs = [['partners', D.settings.partners.filter(p => p !== 'משפחה').join(' ו') || 'שותפים'], ['maaser', 'מעשרות'], ['savings', 'חסכונות וחובות'], ['esti', 'שעות נוספות']];
  $('#main').innerHTML = `<div class="sub-tabs">${tabs.map(([k, l]) => `<button class="chip ${k === moreTab ? 'on' : ''}" data-k="${k}">${l}</button>`).join('')}</div><div id="moreBody"></div>`;
  document.querySelectorAll('.sub-tabs .chip').forEach(b => b.onclick = () => { moreTab = b.dataset.k; renderMore(); });
  ({ partners: morePartners, maaser: moreMaaser, savings: moreSavings, esti: moreEsti })[moreTab]();
}
function morePartners() {
  const ps = D.settings.partners.filter(p => p !== 'משפחה');
  const ty = txYear();
  $('#moreBody').innerHTML = ps.map(p => {
    let bal = D.partnersOpening[p] || 0; const open = bal;
    const rows = MONTHS.map((m, i) => {
      const ch = sum(ty.filter(t => t.acc === p && t.type === 'הוצאה' && mOf(t.date) === i + 1), ilsOf);
      const rp = sum(ty.filter(t => t.acc === p && t.type === 'הכנסה' && mOf(t.date) === i + 1), ilsOf);
      bal += ch - rp; return { m, ch, rp, bal, i };
    }).filter((r, i) => r.ch || r.rp || i + 1 === month);
    const cur = rows.length ? rows[rows.length - 1].bal : bal;
    const fin = bal;
    return `<div class="card"><h2>${esc(p)}</h2>
      <div class="row"><span class="big">${ils(fin)}</span><span class="grow"></span><span class="muted">${fin > 0 ? 'חייב לך' : fin < 0 ? 'אתה חייב לו' : 'מאוזן'}</span></div>
      <table class="t" style="margin-top:8px"><tr><th>חודש</th><th>חויב בכרטיס</th><th>העביר</th><th>יתרה</th></tr>
      ${open ? `<tr><td>פתיחה</td><td></td><td></td><td class="n">${ils(open)}</td></tr>` : ''}
      ${rows.map(r => `<tr class="pm" style="cursor:pointer"><td>${r.m} <span class="muted">▾</span></td><td class="n">${ils(r.ch)}</td><td class="n">${ils(r.rp)}</td><td class="n"><b>${ils(r.bal)}</b></td></tr><tr class="hidden"><td colspan="4" style="background:var(--bg)">${partnerDetail(ty, p, r.i + 1)}</td></tr>`).join('')}</table>
      <div class="muted" style="margin-top:6px">לחיצה על חודש מציגה את כל החיובים וההעברות שלו</div>
      <div class="muted" style="margin-top:6px">הוצאה שלו: "על חשבון ${esc(p)}". כסף שהעביר: הכנסה, "החזר על שימוש בכרטיס", "על חשבון ${esc(p)}"</div></div>`;
  }).join('');
  document.querySelectorAll('#moreBody tr.pm').forEach(tr => tr.onclick = () => tr.nextElementSibling.classList.toggle('hidden'));
}
function partnerDetail(ty, p, m) {
  const list = ty.filter(t => t.acc === p && mOf(t.date) === m).sort((a, b) => a.date.localeCompare(b.date));
  if (!list.length) return '<span class="muted">אין תנועות בחודש הזה</span>';
  return `<table class="t">${list.map(t => `<tr><td>${t.date.slice(8, 10)}/${t.date.slice(5, 7)}</td><td>${t.type === 'הכנסה' ? 'העברה' : esc(t.desc || t.cat)}</td><td class="n ${t.type === 'הכנסה' ? 'pos' : ''}">${t.type === 'הכנסה' ? '−' : ''}${ils(ilsOf(t), 2)}</td></tr>`).join('')}</table>`;
}
function moreMaaser() {
  const incSet = catSet('הכנסה'), expSet = catSet('הוצאה'), pct = D.settings.maaserPct;
  const ty = txYear().filter(isFam);
  let bal = D.maaserOpening;
  const rows = MONTHS.map((m, i) => {
    const inc = sum(ty.filter(t => t.type === 'הכנסה' && incSet.has(t.cat) && mOf(t.date) === i + 1), ilsOf);
    const don = sum(ty.filter(t => t.type === 'הוצאה' && expSet.has(t.cat) && mOf(t.date) === i + 1), ilsOf);
    bal += inc * pct - don; return { m, inc, due: inc * pct, don, bal, i };
  });
  const shown = rows.filter(r => r.inc || r.don || r.i + 1 <= month);
  const donations = ty.filter(t => t.type === 'הוצאה' && expSet.has(t.cat));
  const byTo = {}; donations.forEach(t => byTo[t.desc || 'ללא שם'] = (byTo[t.desc || 'ללא שם'] || 0) + ilsOf(t));
  $('#moreBody').innerHTML = `<div class="card"><h2>יתרה לתרום</h2>
    <span class="big ${bal > 0 ? 'neg' : 'pos'}">${ils(bal)}</span> <span class="muted">${bal > 0 ? 'עוד לתרום' : 'תרמת מעבר לחובה'} · ${Math.round(pct * 100)}% מההכנסות</span>
    <table class="t" style="margin-top:8px"><tr><th>חודש</th><th>הכנסות</th><th>מעשר</th><th>נתרם</th><th>יתרה</th></tr>
    ${shown.map(r => `<tr><td>${r.m}</td><td class="n">${ils(r.inc)}</td><td class="n">${ils(r.due)}</td><td class="n">${ils(r.don)}</td><td class="n"><b>${ils(r.bal)}</b></td></tr>`).join('')}</table></div>
    <div class="card"><h2>תרומות ${YEAR} לפי מקבל</h2>
    ${Object.keys(byTo).length ? `<table class="t">${Object.entries(byTo).sort((a, b) => b[1] - a[1]).map(([k, v]) => `<tr><td>${esc(k)}</td><td class="n">${ils(v)}</td></tr>`).join('')}</table>` : '<div class="muted">עוד אין תרומות השנה</div>'}</div>`;
}
function lastVal(a) { for (let i = a.vals.length - 1; i >= 0; i--) if (a.vals[i] != null) return { v: a.vals[i], i }; return { v: null, i: -1 }; }
const SAV_COLS = ['סוף 2026', ...MONTHS];
function moreSavings() {
  const S = D.savings;
  const curCol = new Date().getFullYear() === YEAR ? new Date().getMonth() + 1 : 0;
  let li = -1; S.accounts.forEach(a => { const l = lastVal(a); if (l.i > li) li = l.i; });
  const latest = sum(S.accounts, a => lastVal(a).v || 0);
  // שינוי: רק חשבונות שעודכנו בחודש האחרון, מול הערך הקודם של אותו חשבון
  let chg = null;
  S.accounts.forEach(a => {
    if (li < 1 || a.vals[li] == null) return;
    for (let i = li - 1; i >= 0; i--) if (a.vals[i] != null) { chg = (chg || 0) + a.vals[li] - a.vals[i]; break; }
  });
  const fd = iso => iso ? new Date(iso + 'T12:00').toLocaleDateString('he-IL') : '';
  const tan = sum(S.tanchum, x => x.amt || 0);
  const loanRow = l => `<tr><td>${esc(l.name)}${l.date ? `<br><span class="muted">${fd(l.date)}</span>` : ''}</td><td class="n">${ils(l.start)}</td><td class="n">${l.cur != null ? ils(l.cur) : '-'}</td></tr>`;
  $('#moreBody').innerHTML = `
  <div class="kpis"><div class="kpi"><small>חסכונות ופנסיות</small><b>${ils(latest)}</b></div>
    <div class="kpi"><small>שינוי ב${li >= 0 ? SAV_COLS[li] : ''}</small><b class="${chg < 0 ? 'neg' : 'pos'}">${chg == null ? '-' : sgn(chg)}</b></div>
    <div class="kpi"><small>עודכן</small><b style="font-size:15px">${li >= 0 ? fd(S.dates[li]) : '-'}</b></div></div>
  <div class="card"><h2>עדכון יתרה</h2>
    <label class="f">חשבון</label><select class="in" id="svName">${S.accounts.map(a => `<option>${esc(a.name)}</option>`).join('')}</select>
    <div class="row"><div class="grow"><label class="f">חודש</label><select class="in" id="svCol">${SAV_COLS.map((m, i) => `<option value="${i}" ${i === curCol ? 'selected' : ''}>${m}</option>`).join('')}</select></div>
    <div class="grow"><label class="f">יתרה</label><input class="in" id="svBal" inputmode="decimal" style="direction:ltr;text-align:right"></div></div>
    <div style="height:10px"></div><button class="btn" id="svSave">עדכון בגיליון</button></div>
  <div class="card"><h2>חסכונות ופנסיות</h2><table class="t"><tr><th>חשבון</th><th>יתרה אחרונה</th></tr>
    ${S.accounts.map(a => { const l = lastVal(a); return `<tr><td>${esc(a.name)}<br><span class="muted">${esc(a.type)}${l.i >= 0 ? ' · ' + SAV_COLS[l.i] : ''}</span></td><td class="n">${l.v == null ? '-' : ils(l.v)}</td></tr>`; }).join('')}
    <tr><td><b>סה"כ</b></td><td class="n"><b>${ils(latest)}</b></td></tr></table></div>
  <div class="card"><h2>משכנתא והלוואות</h2><table class="t"><tr><th></th><th>סוף 2025</th><th>עדכני</th></tr>
    ${loanRow(S.mortgage)}${S.loans.map(loanRow).join('')}</table></div>
  <div class="card"><h2>הלוואה - תנחום</h2><span class="big ${tan < 0 ? 'neg' : ''}">${sgn(tan)}</span>
    <table class="t" style="margin-top:8px">${S.tanchum.map(x => `<tr><td>${fd(x.date)}</td><td>${esc(x.desc)}</td><td class="n">${sgn(x.amt)}</td></tr>`).join('')}</table></div>
  ${S.debts.length ? `<div class="card"><h2>חובות</h2><table class="t">${S.debts.map(d => `<tr><td>${esc(d.name)}</td><td class="n">${d.cur}${fmt(d.amt)}</td><td class="n">${ils(d.ils)}</td></tr>`).join('')}</table></div>` : ''}
  <div class="card"><h2>הבנות</h2><table class="t"><tr><th></th><th>כסף של הבנות</th><th>חיסכון לכל ילד</th></tr>
    ${S.girls.money.map(g => { const k = S.girls.kids.find(x => x.name === g.name) || {}; return `<tr><td>${esc(g.name)}</td><td class="n">${ils(g.amt)}</td><td class="n">${k.amt != null ? ils(k.amt, 2) : '-'}</td></tr>`; }).join('')}
    <tr><td><b>סה"כ</b></td><td class="n"><b>${ils(sum(S.girls.money, g => g.amt))}</b></td><td class="n"><b>${ils(sum(S.girls.kids, k => k.amt || 0), 2)}</b></td></tr></table>
    <div class="muted" style="margin-top:6px">נערך בלשונית "הבנות" בגיליון</div></div>`;
  $('#svSave').onclick = async () => {
    const name = $('#svName').value, col = Number($('#svCol').value), bal = Number($('#svBal').value.replace(/,/g, ''));
    if (!name || $('#svBal').value === '' || isNaN(bal)) return toast('חסרה יתרה', true);
    try { await API('addSnapshot', JSON.stringify({ name, col, bal, date: todayIso() })); toast('עודכן בגיליון'); load(true); }
    catch (e) { toast('נכשל: ' + e, true); }
  };
}
function moreEsti() {
  const E = D.esti;
  $('#moreBody').innerHTML = `
  <div class="card"><h2>שעות נוספות</h2>
    <div class="row"><div class="grow"><label class="f">תאריך</label><input class="in" type="date" id="oDate" value="${todayIso()}"></div>
      <div class="grow"><label class="f">משעה</label><input class="in" type="time" id="oFrom"></div>
      <div class="grow"><label class="f">עד שעה</label><input class="in" type="time" id="oTo"></div></div>
    <label class="f">סיבה</label><input class="in" id="oWhy">
    <div style="height:10px"></div><button class="btn" id="oSave">הוספה</button></div>
  <div class="card"><h2>מילוי מקום</h2>
    <div class="row"><div class="grow"><label class="f">תאריך</label><input class="in" type="date" id="sDate" value="${todayIso()}"></div>
      <div class="grow"><label class="f">שעה</label><input class="in" type="time" id="sTime"></div>
      <div class="grow"><label class="f">מס' שעות</label><input class="in" id="sHours" inputmode="decimal" value="1"></div></div>
    <div class="row"><div class="grow"><label class="f">שיעור</label><input class="in" id="sLesson"></div>
      <div class="grow"><label class="f">מחליפה את המורה</label><input class="in" id="sTeacher"></div></div>
    <div style="height:10px"></div><button class="btn" id="sSave">הוספה</button></div>
  <div class="card"><h2>סיכום ${YEAR}</h2><table class="t"><tr><th>חודש</th><th>שעות נוספות</th><th>מילוי מקום</th></tr>
    ${MONTHS.map((m, i) => (E.overtime[i] || E.subst[i]) ? `<tr><td>${m}</td><td class="n">${fmt(E.overtime[i], 2)}</td><td class="n">${fmt(E.subst[i], 1)}</td></tr>` : '').join('')}
    <tr><td><b>סה"כ</b></td><td class="n"><b>${fmt(sum(E.overtime), 2)}</b></td><td class="n"><b>${fmt(sum(E.subst), 1)}</b></td></tr></table></div>`;
  $('#oSave').onclick = async () => {
    if (!$('#oFrom').value || !$('#oTo').value) return toast('חסרות שעות', true);
    try { await API('addEsti', JSON.stringify({ kind: 'overtime', date: $('#oDate').value, from: $('#oFrom').value, to: $('#oTo').value, reason: $('#oWhy').value })); toast('נוסף לגיליון'); load(true); }
    catch (e) { toast('נכשל: ' + e, true); }
  };
  $('#sSave').onclick = async () => {
    try { await API('addEsti', JSON.stringify({ kind: 'subst', date: $('#sDate').value, time: $('#sTime').value, lesson: $('#sLesson').value, teacher: $('#sTeacher').value, hours: $('#sHours').value })); toast('נוסף לגיליון'); load(true); }
    catch (e) { toast('נכשל: ' + e, true); }
  };
}

window.addEventListener('hashchange', () => { if (location.hash.includes('key=')) location.reload(); });
if (CFG || window.MOCK_API) load();
else {
  $('#loading').classList.add('hidden');
  $('#main').innerHTML = `<div class="card"><h2>חיבור לגיליון</h2>
    <p>כדי להתחבר, פתח פעם אחת את קישור ההגדרה האישי שלך (הוא מכיל את המפתח), או הדבק אותו כאן:</p>
    <input class="in" id="setupLink" placeholder="https://shmuelse.github.io/monthly-finance/#api=…" style="direction:ltr">
    <div style="height:10px"></div><button class="btn" id="setupBtn">התחברות</button></div>`;
  $('#setupBtn').onclick = () => {
    const v = $('#setupLink').value.trim(); const i = v.indexOf('#');
    if (i < 0) return toast('הקישור לא תקין', true);
    location.hash = v.slice(i + 1); location.reload();
  };
}

if ('serviceWorker' in navigator && !window.MOCK_API) navigator.serviceWorker.register('sw.js');

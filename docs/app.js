'use strict';
/* Site da república: lê e grava na planilha através do Apps Script (config.js → API_URL).
   Nenhum dado fica neste código: nomes, valores e escalas vêm da planilha depois do login. */

const MES = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro',
];
const MES3 = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const TOKEN_KEY = 'rep_token';
const $ = id => document.getElementById(id);

let token = localStorage.getItem(TOKEN_KEY) || '';
let D = null; // dados vindos da planilha
let PEOPLE = [];
let ALL = [];
let NAME = {};
let COLOR = {};
let peopleKey = '';
let allKey = '';

let months = {};
let cur = null;
let draft = null;
let unit = 'ars';
let dirty = false;
let saveTimer = null;
let saving = Promise.resolve();

let limp = {};
let bid = {};
let SOON = new Set();

/* ---------------- API ---------------- */

async function api(acao, extra, opts) {
  if (!window.API_URL) {
    throw new Error('O endereço da API ainda não foi configurado (config.js).');
  }
  const authToken = opts && opts.token !== undefined ? opts.token : token;
  const init = {
    method: 'POST',
    body: JSON.stringify(Object.assign({ acao, token: authToken }, extra || {})),
  };
  if (opts && opts.keepalive) init.keepalive = true;

  const res = await fetch(window.API_URL, init);
  const r = await res.json();
  if (!r.ok && r.erro === 'sessao') {
    logout(r.mensagem);
    throw new Error(r.mensagem);
  }
  if (!r.ok) throw new Error(r.mensagem || r.erro || 'erro');
  return r;
}

/* ---------------- formatação ---------------- */

const nf = (n, loc) => Number(n).toLocaleString(loc, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const ars = n => (n == null || isNaN(n) ? '—' : '$ ' + nf(n, 'es-AR'));
const brl = n => (n == null || isNaN(n) ? '—' : 'R$ ' + nf(n, 'pt-BR'));
const usd = n => (n == null || isNaN(n) ? '—' : 'US$ ' + Number(n).toLocaleString('pt-BR', { maximumFractionDigits: 2 }));
const plain = n => (n == null || isNaN(n) ? '' : Number(n).toLocaleString('es-AR', { maximumFractionDigits: 2 }));

function parseNum(s) {
  if (s == null) return null;
  s = String(s).trim().replace(/[^\d.,-]/g, '');
  if (!s) return null;
  if (s.includes(',')) {
    s = s.replace(/\./g, '').replace(',', '.');
  } else {
    const p = s.split('.');
    if (p.length > 2 || (p.length === 2 && p[1].length === 3)) {
      s = p.join('');
    }
  }
  const v = parseFloat(s);
  return isNaN(v) ? null : v;
}

const labelOf = id => {
  const [y, m] = id.split('-');
  return MES[+m - 1] + '/' + y.slice(2);
};

const nextId = id => {
  let [y, m] = id.split('-').map(Number);
  m++;
  if (m > 12) {
    m = 1;
    y++;
  }
  return y + '-' + String(m).padStart(2, '0');
};

const prevId = id => {
  let [y, m] = id.split('-').map(Number);
  m--;
  if (m < 1) {
    m = 12;
    y--;
  }
  return y + '-' + String(m).padStart(2, '0');
};

const clone = o => JSON.parse(JSON.stringify(o));
const ids = () => Object.keys(months).sort();

const el = (tag, cls, txt) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (txt != null) e.textContent = txt;
  return e;
};

function setStatus(t, err) {
  const s = $('status');
  s.textContent = t || '';
  s.classList.toggle('err', !!err);
}

/* ---------------- cálculo ---------------- */

function calc(m) {
  const contas = m.contas || [];
  const dolar = m.dolar || null;
  const real = m.real || null;
  const n = PEOPLE.length || 1;
  const total = contas.reduce((a, c) => a + (c.valor || 0), 0);
  const share = total / n;

  const per = {};
  PEOPLE.forEach(p => {
    const u = (m.aluguel || {})[p.id] || 0;
    const alug = dolar ? u * dolar : null;
    const tot = alug == null ? null : alug + share;
    per[p.id] = {
      usd: u,
      alug,
      share,
      tot,
      brl: tot != null && real ? tot / real : null,
    };
  });

  const payers = {};
  contas.forEach(c => {
    if (!c.pagaPor) return;
    payers[c.pagaPor] = payers[c.pagaPor] || { valor: 0, nomes: [] };
    payers[c.pagaPor].valor += (c.valor || 0) / n;
    payers[c.pagaPor].nomes.push(c.nome);
  });

  const missing = contas.filter(c => c.valor == null).length;
  return { total, share, per, payers, missing, dolar, real };
}

/* ---------------- render: mês ---------------- */

function renderMonthSelect() {
  const sel = $('month');
  sel.textContent = '';
  ids().slice().reverse().forEach(id => {
    const o = el('option', null, labelOf(id));
    o.value = id;
    sel.appendChild(o);
  });
  if (cur) sel.value = cur;
  const list = ids();
  const i = list.indexOf(cur);
  $('prev').disabled = i <= 0;
  $('next').disabled = i < 0 || i >= list.length - 1;
}

const openP = new Set();

function renderPeople() {
  const c = calc(draft);
  const box = $('people');
  box.textContent = '';

  PEOPLE.forEach(p => {
    const d = c.per[p.id];
    const card = el('article', 'person');
    card.style.setProperty('--pc', COLOR[p.id]);

    const name = el('div', 'name');
    name.append(el('span', null, p.nome), el('span', 'label', 'total do mês'));
    const big = el('div', 'big', brl(d.brl));

    const dl = el('dl');
    [
      ['Em pesos', ars(d.tot)],
      ['Aluguel ' + usd(d.usd), ars(d.alug)],
      [`Contas (1/${PEOPLE.length})`, ars(d.share)],
    ].forEach(([a, b]) => dl.append(el('dt', null, a), el('dd', null, b)));

    const dep = el('div', 'dep');
    Object.keys(c.payers).filter(to => to !== p.id).forEach(to => {
      const key = p.id + '>' + to;
      const done = !!(draft.depositos || {})[key];
      const r = el('div', 'dep-row' + (done ? ' done' : ''));
      const lab = el('label');
      const cb = el('input');
      cb.type = 'checkbox';
      cb.checked = done;
      lab.append(cb, el('span', 'muted', 'Depositou para ' + (NAME[to] || to)));
      cb.addEventListener('change', () => {
        draft.depositos = draft.depositos || {};
        draft.depositos[key] = cb.checked;
        r.classList.toggle('done', cb.checked);
        save();
      });
      r.append(lab, el('span', 'num', ars(c.payers[to].valor)));
      dep.appendChild(r);
    });

    if (openP.has(p.id)) card.classList.add('open');
    const tog = () => {
      if (openP.has(p.id)) openP.delete(p.id);
      else openP.add(p.id);
      card.classList.toggle('open', openP.has(p.id));
    };
    name.addEventListener('click', tog);
    big.addEventListener('click', tog);

    card.append(name, big, dl, dep);
    box.appendChild(card);
  });

  $('ftTotal').textContent = ars(c.total);
  $('ftShare').textContent = ars(c.share);

  const pm = months[prevId(cur)];
  const fd = $('ftDelta');
  fd.textContent = '';
  if (pm) fd.appendChild(deltaEl(c.total, calc(pm).total));

  const chip = $('billsChip');
  chip.textContent = '';
  const s = el('span');
  if (c.missing) {
    s.className = 'chip warn';
    s.textContent = c.missing === 1 ? 'Falta 1 valor' : `Faltam ${c.missing} valores`;
  } else if (!c.dolar || !c.real) {
    s.className = 'chip warn';
    s.textContent = 'Falta a cotação';
  } else {
    s.className = 'chip ok';
    s.textContent = 'Mês completo';
  }
  chip.appendChild(s);

  const tu = PEOPLE.reduce((a, p) => a + ((draft.aluguel || {})[p.id] || 0), 0);
  $('peekRates').textContent = `US$ ${c.dolar ? plain(c.dolar) : '—'} · R$ ${c.real ? plain(c.real) : '—'}`;
  $('rentTotal').textContent = `Aluguel total: ${usd(tu)}${c.dolar ? ' = ' + ars(tu * c.dolar) : ''}`;
}

function buildRentFields() {
  const box = $('rates');
  box.querySelectorAll('.rent').forEach(x => x.remove());
  PEOPLE.forEach(p => {
    const f = el('label', 'field rent');
    const inp = el('input', 'num');
    inp.id = 'al-' + p.id;
    inp.inputMode = 'decimal';
    f.append(el('span', 'label', 'Aluguel ' + p.nome + ' (US$)'), inp);
    box.appendChild(f);
    inp.addEventListener('change', e => {
      draft.aluguel = draft.aluguel || {};
      draft.aluguel[p.id] = parseNum(e.target.value) || 0;
      e.target.value = plain(draft.aluguel[p.id]);
      save();
    });
  });
}

function renderEditor() {
  $('dolar').value = plain(draft.dolar);
  $('real').value = plain(draft.real);
  $('obs').value = draft.obs || '';
  PEOPLE.forEach(p => {
    const i = $('al-' + p.id);
    if (i) i.value = plain((draft.aluguel || {})[p.id]);
  });

  const tb = $('billsBody');
  tb.textContent = '';

  (draft.contas || []).forEach((b, i) => {
    const tr = el('tr', b.valor == null ? 'missing' : '');
    const td = () => {
      const t = el('td');
      tr.appendChild(t);
      return t;
    };

    const venc = el('input', 'venc');
    venc.placeholder = 'dd/mm';
    venc.value = b.venc || '';
    venc.setAttribute('aria-label', 'Vencimento');
    venc.addEventListener('change', () => {
      draft.contas[i].venc = venc.value.trim();
      save();
    });
    td().appendChild(venc);

    const nome = el('input', 'nome');
    nome.value = b.nome || '';
    nome.setAttribute('aria-label', 'Serviço');
    nome.addEventListener('change', () => {
      draft.contas[i].nome = nome.value.trim().toUpperCase();
      save();
    });
    td().appendChild(nome);

    const t3 = td();
    t3.className = 'r';
    const val = el('input', 'valor num');
    val.inputMode = 'decimal';
    val.placeholder = 'valor';
    val.value = plain(b.valor);
    val.setAttribute('aria-label', 'Valor total');
    t3.appendChild(val);

    const prevVal = () => {
      const pm = months[prevId(cur)];
      if (!pm) return null;
      const pb = (pm.contas || []).find(
        x => (x.nome || '').toUpperCase() === (draft.contas[i].nome || '').toUpperCase()
      );
      return pb ? pb.valor : null;
    };

    const dl = td();
    dl.className = 'r';
    dl.appendChild(deltaEl(b.valor, prevVal()));

    const share = td();
    share.className = 'r num';
    share.textContent = ars(b.valor == null ? null : b.valor / PEOPLE.length);

    val.addEventListener('change', () => {
      draft.contas[i].valor = parseNum(val.value);
      val.value = plain(draft.contas[i].valor);
      tr.classList.toggle('missing', draft.contas[i].valor == null);
      share.textContent = ars(draft.contas[i].valor == null ? null : draft.contas[i].valor / PEOPLE.length);
      dl.textContent = '';
      dl.appendChild(deltaEl(draft.contas[i].valor, prevVal()));
      save();
    });

    const sel = el('select');
    sel.setAttribute('aria-label', 'Quem paga');
    const emptyOpt = el('option', null, '—');
    emptyOpt.value = '';
    sel.appendChild(emptyOpt);
    PEOPLE.forEach(p => {
      const o = el('option', null, p.nome);
      o.value = p.id;
      sel.appendChild(o);
    });
    sel.value = PEOPLE.some(p => p.id === b.pagaPor) ? b.pagaPor : '';
    sel.addEventListener('change', () => {
      draft.contas[i].pagaPor = sel.value;
      save();
    });
    td().appendChild(sel);

    const lab = el('label', 'paid');
    const cb = el('input');
    cb.type = 'checkbox';
    cb.checked = !!b.pago;
    const sp = el('span', null, b.pago ? 'sim' : 'não');
    cb.addEventListener('change', () => {
      draft.contas[i].pago = cb.checked;
      sp.textContent = cb.checked ? 'sim' : 'não';
      save();
    });
    lab.append(cb, sp);
    td().appendChild(lab);

    const del = el('button', 'ghost', '×');
    del.setAttribute('aria-label', 'Remover ' + (b.nome || 'conta'));
    del.addEventListener('click', () => {
      draft.contas.splice(i, 1);
      renderEditor();
      save();
    });
    td().appendChild(del);

    const LBL = ['Vencimento', 'Serviço', 'Total (AR$)', 'vs mês ant.', 'Por pessoa', 'Quem paga', 'Pago', ''];
    [...tr.children].forEach((c, k) => {
      c.dataset.label = LBL[k];
      if (k === 1) c.classList.add('c-nome');
      if (k === 7) c.classList.add('c-del');
    });

    tb.appendChild(tr);
  });

  renderPeople();
}

/* ---------------- histórico ---------------- */

function conv(v, c) {
  if (v == null) return null;
  if (unit === 'ars') return v;
  if (unit === 'brl') return c.real ? v / c.real : null;
  return c.dolar ? v / c.dolar : null;
}

function fmtU(v) {
  if (unit === 'ars') return ars(v);
  if (unit === 'brl') return brl(v);
  return v == null || isNaN(v) ? '—' : 'US$ ' + nf(v, 'pt-BR');
}

function setUnit(u) {
  unit = u;
  [['uArs', 'ars'], ['uBrl', 'brl'], ['uUsd', 'usd']].forEach(([id, k]) => {
    $(id).setAttribute('aria-pressed', String(k === u));
  });
  renderHistory();
}

function deltaEl(v, p) {
  const s = el('span', 'delta');
  if (v == null || p == null || !p) {
    s.textContent = '—';
    s.classList.add('muted');
    return s;
  }
  const d = ((v - p) / p) * 100;
  s.textContent = (d > 0 ? '+' : '') + d.toLocaleString('pt-BR', { maximumFractionDigits: 0 }) + '%';
  s.classList.add(d >= 1 ? 'up' : d <= -1 ? 'down' : 'muted');
  s.title = 'Mês anterior: ' + ars(p);
  return s;
}

function niceStep(x) {
  const p = Math.pow(10, Math.floor(Math.log10(x || 1)));
  const f = x / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p;
}

function short(v) {
  if (v >= 1e6) return (v / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' mi';
  if (v >= 1e3) return (v / 1e3).toLocaleString('pt-BR', { maximumFractionDigits: 0 }) + ' mil';
  return String(Math.round(v));
}

function renderHistory() {
  const list = ids();
  $('histPanel').hidden = !list.length;
  if (!list.length) return;

  const shown = list.slice(-12);
  const svc = [];
  shown.forEach(id => {
    (months[id].contas || []).forEach(c => {
      const n = (c.nome || '?').toUpperCase();
      if (!svc.includes(n)) svc.push(n);
    });
  });

  const color = n => `var(--s${Math.min(svc.indexOf(n), 6) + 1})`;
  const rows = shown.map(id => {
    const m = id === cur && draft ? draft : months[id];
    const c = calc(m);
    const parts = svc.map(n =>
      conv(
        (m.contas || [])
          .filter(x => (x.nome || '?').toUpperCase() === n)
          .reduce((a, x) => a + (x.valor || 0), 0),
        c
      ) || 0
    );
    return { id, parts, sum: parts.reduce((a, b) => a + b, 0) };
  });

  const W = 760;
  const H = 240;
  const L = 64;
  const R = 10;
  const T = 12;
  const B = 28;
  const max = Math.max(1, ...rows.map(r => r.sum));
  const step = niceStep(max / 4);
  const top = Math.ceil(max / step) * step;
  const y = v => T + (H - T - B) * (1 - v / top);
  const bw = (W - L - R) / rows.length;
  const ns = 'http://www.w3.org/2000/svg';

  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', 'Contas da casa por mês, empilhadas por serviço');

  const mk = (tag, attrs, txt) => {
    const e = document.createElementNS(ns, tag);
    for (const k in attrs) e.setAttribute(k, attrs[k]);
    if (txt != null) e.textContent = txt;
    svg.appendChild(e);
    return e;
  };

  for (let v = 0; v <= top + 1e-9; v += step) {
    mk('line', { x1: L, x2: W - R, y1: y(v), y2: y(v), stroke: 'var(--line)', 'stroke-width': 1 });
    mk('text', {
      x: L - 6,
      y: y(v) + 4,
      'text-anchor': 'end',
      'font-size': 10,
      fill: 'var(--muted)',
      'font-family': 'IBM Plex Mono, monospace',
    }, short(v));
  }

  rows.forEach((r, i) => {
    let acc = 0;
    const x = L + i * bw + bw * 0.18;
    const w = bw * 0.64;
    r.parts.forEach((v, j) => {
      if (!v) return;
      const rect = mk('rect', {
        x,
        y: y(acc + v),
        width: w,
        height: Math.max(0, y(acc) - y(acc + v)),
        fill: color(svc[j]),
      });
      const t = document.createElementNS(ns, 'title');
      t.textContent = `${labelOf(r.id)} · ${svc[j]}: ${fmtU(v)}`;
      rect.appendChild(t);
      acc += v;
    });
    const [yy, mm] = r.id.split('-');
    mk('text', {
      x: x + w / 2,
      y: H - 10,
      'text-anchor': 'middle',
      'font-size': 11,
      fill: r.id === cur ? 'var(--fg)' : 'var(--muted)',
      'font-weight': r.id === cur ? 700 : 400,
    }, MES3[+mm - 1] + '/' + yy.slice(2));
  });

  const box = $('chart');
  box.textContent = '';
  box.appendChild(svg);

  const lg = $('legend');
  lg.textContent = '';
  svc.forEach(n => {
    const s = el('span');
    const i = el('i');
    i.style.background = color(n);
    s.append(i, document.createTextNode(n));
    lg.appendChild(s);
  });

  const hb = $('histCards');
  hb.textContent = '';
  list.slice().reverse().forEach(id => {
    const m = id === cur && draft ? draft : months[id];
    const c = calc(m);
    const card = el('button', 'hcard' + (id === cur ? ' cur' : ''));
    card.type = 'button';
    const inc = c.missing || !c.dolar || !c.real;
    const hd = el('div', 'hd');
    hd.append(el('b', null, labelOf(id)), el('span', 'chip ' + (inc ? 'warn' : 'ok'), inc ? 'incompleto' : 'completo'));

    const dl = el('dl');
    const row = (label, val, col) => {
      const dt = el('dt');
      if (col) {
        const i = el('i');
        i.style.background = col;
        dt.appendChild(i);
      }
      dt.appendChild(document.createTextNode(label));
      dl.append(dt, el('dd', null, val));
    };

    row('Contas da casa', fmtU(conv(c.total, c)));
    const alT = PEOPLE.reduce((a, p) => a + (c.per[p.id].alug == null ? NaN : c.per[p.id].alug), 0);
    row('Aluguel', fmtU(isNaN(alT) ? null : conv(alT, c)));
    PEOPLE.forEach(p => row(p.nome + ' (total)', fmtU(conv(c.per[p.id].tot, c)), COLOR[p.id]));

    card.append(
      hd,
      dl,
      el('div', 'rates-line', `US$ 1 = $${c.dolar ? plain(c.dolar) : '—'} · R$ 1 = $${c.real ? plain(c.real) : '—'}`)
    );
    card.addEventListener('click', () => {
      openMonth(id);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
    hb.appendChild(card);
  });
}

/* ---------------- resumo ---------------- */

function resumoText() {
  const m = draft;
  const c = calc(m);
  const L = [];
  L.push(`*Contas ${labelOf(cur)}* 🏠`);
  L.push(`Dólar: ${c.dolar ? plain(c.dolar) : '—'} | Real: ${c.real ? plain(c.real) : '—'}`);
  L.push('');
  (m.contas || []).forEach(b => {
    L.push(`• ${b.nome}${b.venc ? ' (vence ' + b.venc + ')' : ''}: ${ars(b.valor)} → ${ars(b.valor == null ? null : b.valor / PEOPLE.length)} c/u`);
  });
  L.push(`Total contas: ${ars(c.total)} → ${ars(c.share)} c/u`);
  L.push('');
  L.push('*Depósitos das contas*');
  Object.keys(c.payers).forEach(to => {
    const outros = PEOPLE.filter(p => p.id !== to).map(p => p.nome).join(' e ');
    L.push(`Para ${NAME[to] || to} (${c.payers[to].nomes.join(', ')}): ${ars(c.payers[to].valor)} de cada um (${outros})`);
  });
  L.push('');
  L.push('*Total do mês com aluguel*');
  PEOPLE.forEach(p => {
    const d = c.per[p.id];
    L.push(`${p.nome}: ${brl(d.brl)} (${ars(d.tot)} | aluguel US$ ${plain(d.usd)})`);
  });
  if (m.obs) L.push(`\nObs.: ${m.obs}`);
  if (c.missing) L.push(`\n⚠️ Ainda faltam ${c.missing} valor(es).`);
  return L.join('\n');
}

/* ---------------- limpeza ---------------- */

const WEEK = 7 * 864e5;
let ANCHOR = 0;
let COZ = [];
let BAN = [];

function todayUTC() {
  const n = new Date();
  return Date.UTC(n.getFullYear(), n.getMonth(), n.getDate());
}

function weekOf(n) {
  const d = new Date(ANCHOR + n * WEEK);
  const at = arr => (arr.length ? arr[((n % arr.length) + arr.length) % arr.length] : '');
  return {
    n,
    id: d.toISOString().slice(0, 10),
    label: d.getUTCDate() + '/' + String(d.getUTCMonth() + 1).padStart(2, '0'),
    coz: at(COZ),
    ban: at(BAN),
  };
}

function periodNow() {
  return Math.floor((todayUTC() - ANCHOR) / WEEK);
}

let lMonth = (() => {
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
})();

function renderLimpeza() {
  $('soonLimp').hidden = !SOON.has('limpeza');
  $('limpPanel').hidden = SOON.has('limpeza') || !ANCHOR || !COZ.length;
  if ($('limpPanel').hidden) return;

  const box = $('weeks');
  box.textContent = '';

  {
    const w = weekOf(periodNow());
    $('peekLimp').textContent = `esta semana: ${NAME[w.coz] || '—'} (cozinha) · ${NAME[w.ban] || '—'} (banheiro)`;
  }

  const [y, m] = lMonth.split('-').map(Number);
  $('lMonth').textContent = MES[m - 1] + ' ' + y;

  const first = Date.UTC(y, m - 1, 1);
  const last = Date.UTC(y, m, 0);
  const today = todayUTC();
  const pn = periodNow();
  const n0 = Math.floor((first - ANCHOR) / WEEK);
  const n1 = Math.floor((last - ANCHOR) / WEEK);

  const startDow = new Date(ANCHOR).getUTCDay();
  const DOW = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
  const dow = el('div', 'dow');
  for (let i = 0; i < 7; i++) dow.appendChild(el('span', null, DOW[(startDow + i) % 7]));
  box.appendChild(dow);

  for (let n = n0; n <= n1; n++) {
    const w = weekOf(n);
    const st = limp[w.id] || {};
    const start = ANCHOR + n * WEEK;
    const wk = el('div', 'wk' + (n === pn ? ' now' : ''));

    const days = el('div', 'days');
    for (let i = 0; i < 7; i++) {
      const t = start + i * 864e5;
      const d = new Date(t);
      days.appendChild(
        el('span', 'day' + (d.getUTCMonth() !== m - 1 ? ' out' : '') + (t === today ? ' today' : ''), d.getUTCDate())
      );
    }

    const end = new Date(start + 6 * 864e5);
    const per = el('div', 'period');
    const b = el('span', null, n === pn ? 'semana atual' : '');
    b.style.fontWeight = '600';
    b.style.color = 'var(--accent)';
    per.append(
      el('span', null, `Semana de ${w.label} a ${end.getUTCDate()}/${String(end.getUTCMonth() + 1).padStart(2, '0')}`),
      b
    );

    const tasks = el('div', 'tasks');
    [['coz', 'Cozinha, sala e panos', 'cozinha'], ['ban', 'Banheiro', 'banheiro']].forEach(([k, t, f]) => {
      if (!w[k]) return;
      const task = el('div', 'task' + (st[f] ? ' done' : ''));
      task.style.setProperty('--pc', COLOR[w[k]] || 'var(--muted)');

      const tl = el('div', 'tl');
      tl.append(el('small', null, t), el('b', null, NAME[w[k]] || w[k]));

      const lab = el('label');
      const cb = el('input');
      cb.type = 'checkbox';
      cb.checked = !!st[f];
      lab.append(cb, el('span', null, 'feito'));
      cb.addEventListener('change', async () => {
        task.classList.toggle('done', cb.checked);
        limp[w.id] = Object.assign({}, limp[w.id] || {}, { [f]: cb.checked });
        try {
          await api('limpeza', { semana: w.id, campo: f, feito: cb.checked });
          setStatus('Salvo');
        } catch (e) {
          setStatus('Não foi possível salvar a limpeza: ' + e.message, true);
        }
      });

      task.append(tl, lab);
      tasks.appendChild(task);
    });

    wk.append(per, days, tasks);
    box.appendChild(wk);
  }
}

/* ---------------- bidones ---------------- */

const fmtB = v => (v == null || !v ? '—' : Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 2 }));
const r2 = v => Math.round(v * 100) / 100;

function renderBidones() {
  const rows = Object.values(bid).sort((a, b) => (a.data || '').localeCompare(b.data || '') || a.id.localeCompare(b.id));
  $('soonBid').hidden = !SOON.has('bidones');
  $('bidPanel').hidden = SOON.has('bidones');
  if (SOON.has('bidones')) return;

  const tot = {};
  const pes = {};
  const con = {};
  const pag = {};
  ALL.forEach(p => {
    tot[p.id] = 0;
    pes[p.id] = 0;
    con[p.id] = 0;
    pag[p.id] = 0;
  });

  rows.forEach(r => {
    ALL.forEach(p => {
      const v = (r.split || {})[p.id] || 0;
      tot[p.id] += v;
      pes[p.id] += (r.pesos || {})[p.id] || 0;
      if (v > 0) con[p.id] += v;
      else pag[p.id] -= v;
    });
  });

  const sum = r => Object.values(r.split || {}).reduce((a, b) => a + b, 0);
  const tc = rows.map(sum).filter(v => v > 0).reduce((a, b) => a + b, 0);
  const tp = -rows.map(sum).filter(v => v < 0).reduce((a, b) => a + b, 0);
  $('peekBid').textContent = 'dívida: ' + (fmtB(r2(tc - tp)) || '0') + ' bid.';

  const bt = $('bidTot');
  bt.textContent = '';
  [['Comprados', tc], ['Pagos', tp], ['Dívida total', tc - tp]].forEach(([t, v]) => {
    const d = el('div');
    d.append(el('span', 'label', t), el('b', null, fmtB(r2(v))));
    bt.appendChild(d);
  });

  const sb = $('bidSaldo');
  sb.textContent = '';
  ALL.forEach(p => {
    const d = el('div');
    const saldoFmt = fmtB(r2(tot[p.id]));
    d.append(
      el('span', 'label', p.nome),
      el('b', null, (saldoFmt === '—' ? '0' : saldoFmt) + ' bid.'),
      el('small', null, `consumiu ${fmtB(r2(con[p.id]))} · pagou ${fmtB(r2(pag[p.id]))}`)
    );
    if (pes[p.id]) d.appendChild(el('span', 'hint', '+ ' + ars(pes[p.id]) + ' (dívida antiga em pesos)'));
    sb.appendChild(d);
  });

  const hd = $('bidHead');
  hd.textContent = '';
  const htr = el('tr');
  [['Data'], ['Detalhe'], ['Bidones', 'r']]
    .concat(ALL.map(p => [p.nome, 'r']))
    .concat([['']])
    .forEach(([t, c]) => htr.appendChild(el('th', c || '', t)));
  hd.appendChild(htr);

  const tb = $('bidBody');
  tb.textContent = '';
  rows.slice().reverse().forEach(r => {
    const tr = el('tr');
    const cells = [
      r.data ? r.data.split('-').reverse().join('/') : '—',
      r.detalhe || '',
      fmtB(r2(sum(r))),
    ].concat(
      ALL.map(p => {
        const v = (r.split || {})[p.id];
        const pp = (r.pesos || {})[p.id];
        return ((v ? fmtB(v) : '') + (pp ? (v ? ' + ' : '') + ars(pp) : '')) || '—';
      })
    );

    cells.forEach((t, i) => tr.appendChild(el('td', i >= 2 ? 'r num' : '', t)));

    const td = el('td');
    const del = el('button', 'ghost', '×');
    del.setAttribute('aria-label', 'Apagar lançamento');
    del.addEventListener('click', async () => {
      if (del.dataset.armed) {
        try {
          await api('bidonDel', { id: r.id });
          delete bid[r.id];
          renderBidones();
          setStatus('Lançamento apagado');
        } catch (e) {
          setStatus('Não foi possível apagar: ' + e.message, true);
        }
      } else {
        del.dataset.armed = '1';
        del.textContent = 'Apagar?';
        setTimeout(() => {
          del.textContent = '×';
          delete del.dataset.armed;
        }, 3000);
      }
    });
    td.appendChild(del);
    tr.appendChild(td);
    tb.appendChild(tr);
  });
}

function initBidForm() {
  const w = $('bWho');
  w.textContent = '';
  ALL.forEach(p => {
    const l = el('label');
    const c = el('input');
    c.type = 'checkbox';
    c.id = 'bw-' + p.id;
    c.value = p.id;
    c.checked = p.tipo === 'morador';
    l.append(c, document.createTextNode(p.nome));
    w.appendChild(l);
  });
  if (!$('bData').value) {
    try {
      $('bData').value = new Date(Date.now() - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
    } catch (e) {}
  }
}

$('bidForm').addEventListener('submit', async e => {
  e.preventDefault();
  const tipo = $('bTipo').value;
  const qtd = parseNum($('bQtd').value);
  const who = ALL.map(p => p.id).filter(k => $('bw-' + k) && $('bw-' + k).checked);
  if (!qtd || qtd <= 0 || !who.length) {
    $('bMsg').textContent = 'Informe uma quantidade maior que zero e marque ao menos uma pessoa.';
    return;
  }
  const split = {};
  who.forEach(k => {
    split[k] = (tipo === 'compra' ? 1 : -1) * Math.round((qtd / who.length) * 10000) / 10000;
  });
  const lanc = {
    data: $('bData').value || '',
    tipo,
    detalhe: $('bDet').value.trim() || (tipo === 'compra' ? qtd + ' bidones' : 'Pagamento'),
    split,
  };
  $('bMsg').textContent = 'Lançando…';
  try {
    const r = await api('bidonAdd', { lanc });
    bid[r.id] = Object.assign({ id: r.id, pesos: {} }, lanc);
    renderBidones();
    $('bMsg').textContent = 'Lançado.';
    $('bQtd').value = '';
    $('bDet').value = '';
  } catch (err) {
    $('bMsg').textContent = 'Não foi possível lançar: ' + err.message;
  }
});

/* ---------------- notificações ---------------- */
let LOG = null;
let notifOpen = false;
const seenKey = () => 'rep_log_visto_' + ((D && D.eu && D.eu.id) || '');

function fmtWhen(q) {
  const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})/.exec(q || '');
  return m ? `${m[3]}/${m[2]} ${m[4]}:${m[5]}` : q || '';
}

function mesAtualId() {
  const n = new Date();
  return n.getFullYear() + '-' + String(n.getMonth() + 1).padStart(2, '0');
}

// data de vencimento "dd/mm" dentro do mês de referência (pode cair no mês seguinte)
function vencDate(venc, mesId) {
  const m = /^(\d{1,2})\/(\d{1,2})$/.exec(venc || '');
  if (!m) return null;
  let [y, mm] = mesId.split('-').map(Number);
  const vm = Number(m[2]);
  if (vm < mm - 6) y++;
  return Date.UTC(y, vm - 1, Number(m[1]));
}

function importantes() {
  const out = [];
  if (!D) return out;
  const eu = D.eu.id;
  const id = months[mesAtualId()] ? mesAtualId() : ids().slice(-1)[0];
  const m = id && (id === cur && draft ? draft : months[id]);
  const hoje = todayUTC();
  if (m) {
    const rot = labelOf(id);
    const c = calc(m);
    (m.contas || []).forEach(b => {
      if (b.valor == null) {
        out.push({ nivel: 'warn', ic: '✏️', txt: `Falta lançar o valor de ${b.nome}`, sub: rot });
        return;
      }
      if (b.pago) return;
      const v = vencDate(b.venc, id);
      if (v == null) return;
      const dias = Math.round((v - hoje) / 864e5);
      const quem = NAME[b.pagaPor] || b.pagaPor || '—';
      if (dias < 0) out.push({ nivel: 'bad', ic: '⏰', txt: `${b.nome} venceu em ${b.venc} e não está marcada como paga`, sub: `Quem paga: ${quem}` });
      else if (dias <= 3) out.push({ nivel: 'warn', ic: '📅', txt: `${b.nome} vence ${dias === 0 ? 'hoje' : dias === 1 ? 'amanhã' : 'em ' + dias + ' dias'} (${b.venc})`, sub: `${ars(b.valor)} · quem paga: ${quem}` });
    });
    if (!m.dolar || !m.real) out.push({ nivel: 'warn', ic: '💱', txt: `Faltam as cotações de ${rot}`, sub: 'Sem elas o aluguel e o total em R$ ficam em aberto' });
    else if (/provis/i.test(m.obs || '')) out.push({ nivel: 'info', ic: '💱', txt: `As cotações de ${rot} são provisórias`, sub: `Dólar ${plain(m.dolar)} · Real ${plain(m.real)}` });
    if (!c.missing) {
      const deps = m.depositos || {};
      Object.keys(c.payers).forEach(to => {
        if (to !== eu && PEOPLE.some(p => p.id === eu) && !deps[eu + '>' + to])
          out.push({ nivel: 'warn', ic: '💸', txt: `Você ainda não marcou o depósito de ${ars(c.payers[to].valor)} para ${NAME[to] || to}`, sub: rot + ' · ' + c.payers[to].nomes.join(', ') });
      });
      if (c.payers[eu]) {
        const falta = PEOPLE.filter(p => p.id !== eu && !deps[p.id + '>' + eu]).map(p => p.nome);
        if (falta.length) out.push({ nivel: 'info', ic: '💰', txt: `${falta.join(' e ')} ainda não ${falta.length > 1 ? 'marcaram' : 'marcou'} o depósito de ${ars(c.payers[eu].valor)} para você`, sub: rot });
      }
    }
  }
  if (LOG) {
    const limite = new Date(Date.now() - 7 * 864e5);
    const lim = limite.toISOString().slice(0, 10);
    const rec = LOG.filter(r => r.acao === 'login recusado' && r.quando.slice(0, 10) >= lim);
    if (rec.length) {
      const alvos = [...new Set(rec.map(r => NAME[r.usuario] || r.usuario))].join(', ');
      out.push({ nivel: 'bad', ic: '🔐', txt: `${rec.length} tentativa${rec.length > 1 ? 's' : ''} de login recusada${rec.length > 1 ? 's' : ''} nos últimos 7 dias`, sub: 'Usuários tentados: ' + alvos });
    }
  }
  const ordem = { bad: 0, warn: 1, info: 2 };
  return out.sort((a, b) => ordem[a.nivel] - ordem[b.nivel]);
}

function logsNovos() {
  if (!LOG || !D) return [];
  const visto = localStorage.getItem(seenKey()) || '';
  return LOG.filter(r => r.quando > visto && r.usuario !== D.eu.id && r.acao !== 'acesso');
}

function renderNotif() {
  const imp = importantes();
  const novos = logsNovos();
  const urgentes = imp.filter(n => n.nivel !== 'info').length;
  const total = urgentes + novos.length;
  const badge = $('notifBadge');
  badge.hidden = !total;
  badge.textContent = total > 99 ? '99+' : String(total);
  $('btnNotif').title = total ? `${urgentes} aviso(s) e ${novos.length} atividade(s) nova(s)` : 'Sem novidades';

  const box = $('notifImp');
  box.textContent = '';
  if (!imp.length) {
    const ok = el('div', 'nitem ok');
    ok.append(el('span', 'ic', '✅'), el('span', null, 'Tudo em dia no mês.'));
    box.appendChild(ok);
  }
  imp.forEach(n => {
    const it = el('div', 'nitem ' + n.nivel);
    const t = el('span', null, n.txt);
    if (n.sub) t.appendChild(el('small', null, n.sub));
    it.append(el('span', 'ic', n.ic), t);
    box.appendChild(it);
  });
  renderLog(novos);
}

function renderLog(novos) {
  const sel = $('logWho');
  const keep = sel.value;
  if (sel.options.length <= 1) PEOPLE.forEach(p => { const o = el('option', null, p.nome); o.value = p.id; sel.appendChild(o); });
  sel.value = keep;
  const list = $('logList');
  list.textContent = '';
  if (!LOG) { list.appendChild(el('div', 'hint', 'O registro ainda não está disponível.')); return; }
  const novosSet = new Set(novos || logsNovos());
  const rows = LOG.filter(r => !sel.value || r.usuario === sel.value);
  if (!rows.length) { list.appendChild(el('div', 'hint', 'Nada registrado ainda.')); return; }
  rows.forEach(r => {
    const row = el('div', 'logrow' + (r.acao === 'login recusado' ? ' warn' : '') + (novosSet.has(r) ? ' new' : ''));
    const who = el('span', 'who', NAME[r.usuario] || r.usuario);
    who.style.setProperty('--pc', COLOR[r.usuario] || 'var(--line)');
    const what = el('span', 'what');
    what.append(el('b', null, r.acao));
    if (r.detalhe) what.append(document.createTextNode(' '), el('span', null, r.detalhe));
    row.append(el('span', 'when', fmtWhen(r.quando)), who, what);
    list.appendChild(row);
  });
}

function setNotif(open) {
  notifOpen = open;
  $('notifPanel').hidden = !open;
  $('notifBack').hidden = !open;
  $('btnNotif').setAttribute('aria-expanded', String(open));
  if (open) {
    renderNotif();
    $('notifClose').focus();
  } else if (LOG && LOG.length) {
    localStorage.setItem(seenKey(), LOG[0].quando);
    renderNotif();
  }
}
$('btnNotif').addEventListener('click', () => setNotif(!notifOpen));
$('notifClose').addEventListener('click', () => setNotif(false));
$('notifBack').addEventListener('click', () => setNotif(false));
document.addEventListener('keydown', e => { if (e.key === 'Escape' && notifOpen) setNotif(false); });
$('logWho').addEventListener('change', () => renderLog());

/* ---------------- dados ---------------- */

function applyData(d) {
  D = d;
  ALL = d.moradores;
  PEOPLE = ALL.filter(p => p.tipo === 'morador');
  NAME = {};
  COLOR = {};
  ALL.forEach((p, i) => {
    NAME[p.id] = p.nome;
    COLOR[p.id] = `var(--p${i % 5})`;
  });

  const titulo = d.config.titulo || 'República';
  document.title = titulo;
  $('title').textContent = titulo;
  $('subtitle').textContent =
    PEOPLE.map(p => p.nome).join(', ').replace(/, ([^,]*)$/, ' e $1') +
    ` · contas divididas por ${PEOPLE.length}, aluguel em dólares`;
  $('whoami').textContent = d.eu.nome;

  const ini = /^\d{4}-\d{2}-\d{2}$/.test(d.config.limpeza_inicio || '')
    ? d.config.limpeza_inicio.split('-').map(Number)
    : null;
  ANCHOR = ini ? Date.UTC(ini[0], ini[1] - 1, ini[2]) : 0;
  COZ = (d.config.limpeza_cozinha || '').split(',').map(s => s.trim()).filter(Boolean);
  BAN = (d.config.limpeza_banheiro || '').split(',').map(s => s.trim()).filter(Boolean);
  $('limpHint').textContent =
    'Cada pessoa tem a semana inteira. Cozinha, sala e panos: ' +
    COZ.map(k => NAME[k] || k).join(' → ') +
    '. Banheiro: ' +
    BAN.map(k => NAME[k] || k).join(' → ') +
    '.';
  SOON = new Set((d.config.em_breve || '').split(',').map(x => x.trim().toLowerCase()).filter(Boolean));
  limp = d.limpeza || {};
  bid = {};
  (d.bidones || []).forEach(b => {
    bid[b.id] = b;
  });

  const editing = document.activeElement && document.activeElement.closest && document.activeElement.closest('#main');
  months = clone(d.meses || {});
  if (cur && dirty) months[cur] = clone(draft);
  if (!cur || !months[cur]) {
    const now = new Date();
    const nowId = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0');
    cur = months[nowId] ? nowId : (ids().slice(-1)[0] || null);
    draft = cur ? clone(months[cur]) : null;
  } else if (!dirty && !editing) {
    draft = clone(months[cur]);
  }

  const nextPeopleKey = PEOPLE.map(p => p.id + ':' + p.nome).join('|');
  if (nextPeopleKey !== peopleKey) {
    peopleKey = nextPeopleKey;
    buildRentFields();
  }
  const nextAllKey = ALL.map(p => p.id + ':' + p.nome + ':' + p.tipo).join('|');
  if (nextAllKey !== allKey) {
    allKey = nextAllKey;
    initBidForm();
  }
  if (!$('delWrap').children.length) resetDel();

  if (editing && !dirty) {
    renderMonthSelect();
    renderHistory();
  } else {
    renderAll();
  }
  LOG = Array.isArray(d.log) ? d.log : null;
  renderLimpeza();
  renderBidones();
  renderNotif();
}

async function load(quiet) {
  if (!quiet) setStatus('Carregando…');
  try {
    const r = await api('dados');
    applyData(r.dados);
    if (!quiet) setStatus('');
  } catch (e) {
    if (token) setStatus('Não foi possível carregar: ' + e.message, true);
  }
}

function renderAll() {
  const has = ids().length > 0;
  $('emptyState').hidden = has;
  $('main').hidden = !has || !draft;
  renderMonthSelect();
  if (draft) renderEditor();
  renderHistory();
}

function openMonth(id) {
  if (!months[id]) return;
  flush();
  cur = id;
  draft = clone(months[id]);
  resetDel();
  renderAll();
}

function save() {
  if (!draft) return;
  dirty = true;
  renderPeople();
  renderHistory();
  renderNotif();
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flush, 700);
}

function flush(opts) {
  clearTimeout(saveTimer);
  if (!dirty || !draft) return saving;
  dirty = false;
  const body = clone(draft);
  const authToken = token;
  months[cur] = body;
  setStatus('Salvando…');
  saving = saving
    .then(() => api('salvarMes', { mes: body }, { keepalive: !!(opts && opts.keepalive), token: authToken }))
    .then(() => {
      setStatus('Salvo na planilha');
      setTimeout(() => { if (!dirty && token) load(true); }, 1500);
    })
    .catch(e => {
      dirty = true;
      setStatus('Não foi possível salvar: ' + e.message, true);
    });
  return saving;
}

async function createMonth(id) {
  if (months[id]) return openMonth(id);
  const last = ids().slice(-1)[0];
  const base = last ? months[last] : null;
  const svc = D.servicos && D.servicos.length
    ? D.servicos
    : base
      ? base.contas.map(c => ({ nome: c.nome, pagaPor: c.pagaPor }))
      : [];
  const aluguel = base ? clone(base.aluguel || {}) : {};
  const m = {
    mes: id,
    dolar: null,
    real: null,
    obs: '',
    aluguel,
    contas: svc.map(s => ({ nome: s.nome, pagaPor: s.pagaPor, valor: null, venc: '', pago: false })),
    depositos: {},
  };
  flush();
  months[id] = m;
  cur = id;
  draft = clone(m);
  renderAll();
  setStatus('Criando ' + labelOf(id) + '…');
  try {
    await api('salvarMes', { mes: m });
    setStatus(labelOf(id) + ' criado. Lance os valores e as cotações.');
  } catch (e) {
    setStatus('Não foi possível criar o mês: ' + e.message, true);
  }
}

function resetDel() {
  const w = $('delWrap');
  w.textContent = '';
  const b = el('button', 'ghost', 'Apagar este mês');
  b.addEventListener('click', askDel);
  w.appendChild(b);
}

function askDel() {
  const w = $('delWrap');
  w.textContent = '';
  const s = el('span', 'confirm');
  const y = el('button', null, 'Apagar');
  y.style.color = 'var(--bad)';
  const n = el('button', null, 'Cancelar');
  n.addEventListener('click', resetDel);
  y.addEventListener('click', async () => {
    const id = cur;
    dirty = false;
    clearTimeout(saveTimer);
    try {
      await api('apagarMes', { id });
      delete months[id];
      cur = ids().slice(-1)[0] || null;
      draft = cur ? clone(months[cur]) : null;
      resetDel();
      renderAll();
      setStatus(labelOf(id) + ' apagado');
    } catch (e) {
      setStatus('Não foi possível apagar: ' + e.message, true);
    }
  });
  s.append(el('span', null, `Apagar ${labelOf(cur)}?`), y, n);
  w.appendChild(s);
}

/* ---------------- login ---------------- */

function showLogin(msg) {
  $('appView').hidden = true;
  $('loginView').hidden = false;
  $('lErr').textContent = msg || '';
  setTimeout(() => $('lUser').focus(), 0);
}

function showApp() {
  $('loginView').hidden = true;
  $('appView').hidden = false;
}

function logout(msg) {
  token = '';
  localStorage.removeItem(TOKEN_KEY);
  D = null;
  months = {};
  cur = null;
  draft = null;
  peopleKey = '';
  allKey = '';
  showLogin(msg);
}

$('loginForm').addEventListener('submit', async e => {
  e.preventDefault();
  const btn = $('lBtn');
  btn.disabled = true;
  $('lErr').textContent = 'Entrando…';
  try {
    const r = await api('login', { usuario: $('lUser').value.trim(), senha: $('lPass').value });
    token = r.token;
    localStorage.setItem(TOKEN_KEY, token);
    $('lPass').value = '';
    showApp();
    await load();
  } catch (err) {
    $('lErr').textContent = err.message;
  } finally {
    btn.disabled = false;
  }
});

$('btnSair').addEventListener('click', async () => {
  const btn = $('btnSair');
  btn.disabled = true;
  try {
    await flush();
  } finally {
    btn.disabled = false;
    logout();
  }
});

$('btnSenha').addEventListener('click', () => {
  $('senhaPanel').hidden = false;
  $('sAtual').focus();
});

$('senhaClose').addEventListener('click', () => {
  $('senhaPanel').hidden = true;
});

$('senhaForm').addEventListener('submit', async e => {
  e.preventDefault();
  $('sMsg').textContent = 'Salvando…';
  try {
    const r = await api('trocarSenha', { atual: $('sAtual').value, nova: $('sNova').value });
    token = r.token;
    localStorage.setItem(TOKEN_KEY, token);
    $('sAtual').value = '';
    $('sNova').value = '';
    $('sMsg').textContent = 'Senha trocada. Os outros aparelhos vão pedir login de novo.';
  } catch (err) {
    $('sMsg').textContent = err.message;
  }
});

/* ---------------- eventos ---------------- */

$('month').addEventListener('change', e => openMonth(e.target.value));
$('prev').addEventListener('click', () => {
  const l = ids();
  const i = l.indexOf(cur);
  if (i > 0) openMonth(l[i - 1]);
});
$('next').addEventListener('click', () => {
  const l = ids();
  const i = l.indexOf(cur);
  if (i < l.length - 1) openMonth(l[i + 1]);
});

$('newMonth').addEventListener('click', () => {
  const l = ids();
  const now = new Date();
  const nowId = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0');
  const next = l.length
    ? months[nowId]
      ? nextId(l[l.length - 1])
      : nowId > l[l.length - 1]
        ? nowId
        : nextId(l[l.length - 1])
    : nowId;
  createMonth(next);
});

$('createFirst').addEventListener('click', () => {
  const n = new Date();
  createMonth(n.getFullYear() + '-' + String(n.getMonth() + 1).padStart(2, '0'));
});

$('addBill').addEventListener('click', () => {
  draft.contas.push({ nome: '', valor: null, venc: '', pagaPor: (PEOPLE[0] && PEOPLE[0].id) || '', pago: false });
  renderEditor();
  save();
});

[['dolar', 'dolar'], ['real', 'real']].forEach(([id, k]) => {
  $(id).addEventListener('change', e => {
    draft[k] = parseNum(e.target.value);
    e.target.value = plain(draft[k]);
    save();
  });
});

$('obs').addEventListener('change', e => {
  draft.obs = e.target.value.trim();
  e.target.value = draft.obs;
  save();
});

$('uArs').addEventListener('click', () => setUnit('ars'));
$('uBrl').addEventListener('click', () => setUnit('brl'));
$('uUsd').addEventListener('click', () => setUnit('usd'));

$('copyResumo').addEventListener('click', async () => {
  const t = resumoText();
  $('resumoText').value = t;
  $('resumoPanel').hidden = false;
  try {
    await navigator.clipboard.writeText(t);
    $('resumoHint').textContent = 'Copiado. É só colar no grupo.';
  } catch (e) {
    $('resumoText').select();
    $('resumoHint').textContent = 'Selecionei o texto: copie e cole no grupo.';
  }
});

$('resumoClose').addEventListener('click', () => {
  $('resumoPanel').hidden = true;
});

$('lPrev').addEventListener('click', () => {
  lMonth = prevId(lMonth);
  renderLimpeza();
});

$('lNext').addEventListener('click', () => {
  lMonth = nextId(lMonth);
  renderLimpeza();
});

function initFold() {
  let st = {};
  try {
    st = JSON.parse(localStorage.getItem('fold') || '{}');
  } catch (e) {}

  document.querySelectorAll('section.panel').forEach(sec => {
    if (sec.id === 'resumoPanel' || sec.id === 'senhaPanel' || sec.classList.contains('soon')) return;
    const head = sec.querySelector(':scope > .panel-head');
    if (!head) return;
    const key = head.querySelector('h2').textContent.trim();
    sec.classList.add('fold');
    sec.classList.toggle('collapsed', !st[key]);
    head.tabIndex = 0;
    head.setAttribute('role', 'button');
    head.setAttribute('aria-expanded', String(!!st[key]));

    const tog = () => {
      const open = sec.classList.toggle('collapsed') === false;
      head.setAttribute('aria-expanded', String(open));
      st[key] = open;
      try {
        localStorage.setItem('fold', JSON.stringify(st));
      } catch (e) {}
    };

    head.addEventListener('click', e => {
      if (e.target.closest('button,select,input,label,a,textarea')) return;
      tog();
    });
    head.addEventListener('keydown', e => {
      if (e.target !== head) return;
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        tog();
      }
    });
  });
}

initFold();

window.addEventListener('pagehide', () => flush({ keepalive: true }));
document.addEventListener('visibilitychange', () => {
  if (document.hidden) flush({ keepalive: true });
  else if (token && !dirty) load(true);
});
setInterval(() => {
  if (token && !dirty && !document.hidden) load(true);
}, 90000);

/* ---------------- início ---------------- */

if (token) {
  showApp();
  load();
} else {
  showLogin(window.API_URL ? '' : 'Site ainda não configurado.');
}

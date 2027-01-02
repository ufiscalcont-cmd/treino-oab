(function () {
  'use strict';

  const LS = 'oab2027:v1';
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const LETRAS = 'ABCDEF';
  const ED = window.EDITAL;
  const MAT = window.MATERIAS;
  const MAP = Object.fromEntries(MAT.map((m, i) => [m.k, Object.assign({}, m, { ordem: i })]));
  const app = $('#app');

  /* ---------- estado salvo no navegador ---------- */
  function estadoPadrao() {
    return { stats: {}, historico: [], custom: [], config: { dataProva: ED.dataProva, embaralhar: true }, simAtual: null };
  }
  function carregar() {
    try {
      const r = localStorage.getItem(LS);
      if (r) {
        const o = JSON.parse(r), d = estadoPadrao();
        return Object.assign(d, o, { config: Object.assign(d.config, o.config || {}) });
      }
    } catch (e) { /* sem storage */ }
    return estadoPadrao();
  }
  let S = carregar();
  /* questões importadas ficam no IndexedDB, que aguenta milhares de questões */
  const IDB = {
    abrir() { return new Promise((ok, erro) => { if (!window.indexedDB) return erro(new Error('sem IndexedDB')); const r = indexedDB.open('oab2027', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => ok(r.result); r.onerror = () => erro(r.error); }); },
    async ler(k) { const db = await this.abrir(); return new Promise((ok, erro) => { const r = db.transaction('kv').objectStore('kv').get(k); r.onsuccess = () => ok(r.result); r.onerror = () => erro(r.error); }); },
    async gravar(k, v) { const db = await this.abrir(); return new Promise((ok, erro) => { const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').put(v, k); t.oncomplete = () => ok(); t.onerror = () => erro(t.error); }); }
  };
  let customSalvo = null;
  async function pedirPersistencia() {
    try { if (navigator.storage?.persist && !(await navigator.storage.persisted())) await navigator.storage.persist(); } catch (e) { /* navegador sem suporte */ }
  }
  async function infoEspaco() {
    try {
      const est = navigator.storage?.estimate ? await navigator.storage.estimate() : null;
      const fixo = navigator.storage?.persisted ? await navigator.storage.persisted() : false;
      if (!est) return '';
      const mb = v => (v / 1048576).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' MB';
      return `Espaço usado: <b>${mb(est.usage || 0)}</b> de <b>${mb(est.quota || 0)}</b> disponíveis. ${fixo ? 'Armazenamento permanente ativado: o navegador não apaga as questões sozinho.' : 'Armazenamento permanente ainda não concedido pelo navegador.'}`;
    } catch (e) { return ''; }
  }
  function salvar() {
    NUVEM.agendar();
    try { const c = S.custom; S.custom = undefined; localStorage.setItem(LS, JSON.stringify(S)); S.custom = c; } catch (e) { /* ignora */ }
    if (S.custom !== customSalvo) { customSalvo = S.custom; IDB.gravar('custom', S.custom || []).catch(() => toast('Não consegui guardar as questões importadas neste navegador.')); }
  }

  /* ---------- progresso na conta do aluno (Supabase) ----------
     O navegador guarda uma cópia; a conta guarda a oficial. Ao abrir, as duas são mescladas:
     para cada questão vale a resposta mais recente, o histórico de simulados é unido e,
     no diário, fica o dia com mais registros. Questões importadas não sobem. */
  function mesclar(a, b) {
    const zer = Math.max(a.zerado || 0, b.zerado || 0), r = Object.assign(estadoPadrao(), a);
    r.zerado = zer || undefined;
    const vivo = (x, ms) => !zer || (ms || 0) >= zer;
    r.stats = {};
    for (const o of [a.stats || {}, b.stats || {}]) for (const id in o) { const v = o[id]; if (!vivo(v, v.d)) continue; if (!r.stats[id] || (v.d || 0) > (r.stats[id].d || 0)) r.stats[id] = v; }
    r.rev = {};
    for (const id in r.stats) { const dono = (b.stats?.[id] === r.stats[id]) ? b : a; if (dono.rev?.[id]) r.rev[id] = dono.rev[id]; else if (!dono.rev && r.stats[id].u === 0) r.rev[id] = { n: 0, prox: 0 }; }
    const hist = {}; for (const h of (a.historico || []).concat(b.historico || [])) if (vivo(h, h.data)) hist[h.data + '|' + h.nome] = h;
    r.historico = Object.values(hist).sort((x, y) => x.data - y.data);
    r.diario = {}; const zd = zer ? new Date(zer).toISOString().slice(0, 10) : '';
    for (const o of [a.diario || {}, b.diario || {}]) for (const k in o) { if (zd && k < zd) continue; if (!r.diario[k] || o[k].t > r.diario[k].t) r.diario[k] = o[k]; }
    if (!a.diario && !b.diario) delete r.diario;
    const imp = {}; for (const y of (a.impressas || []).concat(b.impressas || [])) { if (!imp[y.id] || (y.corrigida && !imp[y.id].corrigida)) imp[y.id] = y; }
    r.impressas = Object.values(imp).sort((p, q) => p.id - q.id).slice(-20);
    r.simAtual = a.simAtual || b.simAtual || null;
    const ri = [a.retaIni, b.retaIni].filter(Boolean); r.retaIni = ri.length ? Math.min(...ri) : undefined;
    r.config = Object.assign({}, b.config || {}, a.config || {});
    return r;
  }
  const NUVEM = {
    t: null, pronto: false, falhou: false, ult: 0,
    disponivel() { return !!(window.ACESSO?.sb && window.ACESSO.uid && !window.ACESSO.nuvem?.erro); },
    iniciar() {
      const A = window.ACESSO; if (!A?.uid) return;
      if (S.dono && S.dono !== A.uid) { const c = S.custom; S = estadoPadrao(); S.custom = c; } // outro aluno usou este navegador
      S.dono = A.uid;
      if (A.nuvem?.dados) { const c = S.custom; S = mesclar(S, A.nuvem.dados); S.custom = c; S.dono = A.uid; }
      this.pronto = true;
      if (this.disponivel()) this.enviar();
    },
    agendar() { if (!this.pronto || !this.disponivel()) return; clearTimeout(this.t); this.t = setTimeout(() => this.enviar(), 4000); },
    async enviar() {
      clearTimeout(this.t); this.t = null;
      if (!this.disponivel()) return;
      const d = Object.assign({}, S); delete d.custom; delete d.dono;
      try {
        const r = await window.ACESSO.sb.from('progresso').upsert({ user_id: window.ACESSO.uid, dados: d, atualizado: new Date().toISOString() });
        if (r.error) throw r.error;
        this.falhou = false; this.ult = Date.now();
      } catch (e) { this.falhou = true; }
      const el = document.getElementById('nuvem-status'); if (el) el.innerHTML = NUVEM.status();
    },
    status() {
      if (!window.ACESSO?.uid) return 'Progresso guardado só neste navegador.';
      if (!this.disponivel()) return 'Não consegui falar com o servidor ao abrir: por enquanto o progresso fica só neste navegador.';
      if (this.falhou) return 'A última sincronização falhou. Tento de novo na próxima resposta.';
      return this.ult ? `Progresso salvo na sua conta às ${new Date(this.ult).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}. Entre em outro aparelho e ele estará lá.` : 'Progresso sincronizado com a sua conta.';
    }
  };
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && NUVEM.t) NUVEM.enviar(); });

  /* ---------- banco ---------- */
  let BANCO = [], IDX = {};
  function montarBanco() {
    const extra = (S.custom || []).map(q => Object.assign({ custom: true }, q));
    BANCO = (window.BANCO || []).concat(extra).filter(q => MAP[q.m] && Array.isArray(q.a) && q.a.length >= 2);
    IDX = Object.fromEntries(BANCO.map(q => [q.id, q]));
  }
  montarBanco();

  const embaralhar = arr => { const a = arr.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const correta = q => Number.isInteger(q.c) ? q.c : 0;
  const ordemAlt = q => { const idx = q.a.map((_, i) => i); return S.config.embaralhar ? embaralhar(idx) : idx; };
  const priorizar = lista => embaralhar(lista).sort((x, y) => (S.stats[x.id]?.t || 0) - (S.stats[y.id]?.t || 0));
  function registrar(id, ok) {
    const s = S.stats[id] || (S.stats[id] = { t: 0, a: 0 });
    s.t++; if (ok) s.a++; s.u = ok ? 1 : 0; s.d = Date.now();
    anotarDia(id, ok, s.d);
    agendarRevisao(id, ok, s.d);
    USO.somar(1, ok ? 1 : 0, 0);
  }
  /* revisão espaçada: errou, volta amanhã; acertou uma vez, volta em 3 dias; acertou de novo, sai da fila */
  const DIA = 86400000;
  const inicioDia = ms => { const d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); };
  function agendarRevisao(id, ok, ms) {
    S.rev = S.rev || {};
    const r = S.rev[id];
    if (!ok) S.rev[id] = { n: 0, prox: inicioDia(ms) + DIA };
    else if (r) { if (r.n >= 1) delete S.rev[id]; else S.rev[id] = { n: 1, prox: inicioDia(ms) + 3 * DIA }; }
  }
  /* quem já tinha erros antes da revisão espaçada: entram todos para hoje */
  function garantirRevisao() {
    if (S.rev) return;
    S.rev = {};
    for (const id in S.stats) if (S.stats[id].u === 0 && IDX[id]) S.rev[id] = { n: 0, prox: inicioDia(Date.now()) };
    salvar();
  }
  const revVencidas = () => { const agora = Date.now(); return BANCO.filter(q => S.rev?.[q.id] && S.rev[q.id].prox <= agora); };
  const revFuturas = () => { const h = inicioDia(Date.now()), r = { amanha: 0, depois: 0 }; for (const id in S.rev || {}) { if (!IDX[id]) continue; const p = S.rev[id].prox; if (p > Date.now()) (p < h + 2 * DIA ? r.amanha++ : r.depois++); } return r; };
  /* diário: respostas por dia, matéria e origem, usado no painel de desempenho */
  const chaveDia = ms => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  function anotarDia(id, ok, ms) {
    const q = IDX[id]; if (!q) return;
    S.diario = S.diario || {};
    const k = chaveDia(ms), d = S.diario[k] || (S.diario[k] = { t: 0, a: 0, m: {}, o: [0, 0] });
    d.t++; if (ok) d.a++;
    const m = d.m[q.m] || (d.m[q.m] = [0, 0]); m[0]++; if (ok) m[1]++;
    if (q.custom && (q.p || q.ord)) { d.o[0]++; if (ok) d.o[1]++; }
  }
  /* quem já estudava antes do diário: reconstrói um dia por questão, pela última resposta */
  function garantirDiario() {
    if (S.diario) return;
    S.diario = {}; S.diarioAprox = true;
    for (const id in S.stats) { const st = S.stats[id]; if (st.d && IDX[id]) anotarDia(id, st.u === 1, st.d); }
    salvar();
  }

  /* ---------- contagem de uso enviada ao servidor (vista pelo administrador) ---------- */
  const USO = {
    k: 'oab2027:usoPend', t: null, enviando: false,
    ler() { try { return Object.assign({ r: 0, a: 0, s: 0 }, JSON.parse(localStorage.getItem(this.k) || '{}')); } catch (e) { return { r: 0, a: 0, s: 0 }; } },
    gravar(v) { try { localStorage.setItem(this.k, JSON.stringify(v)); } catch (e) { /* ignora */ } },
    somar(r, a, s) { const p = this.ler(); p.r += r; p.a += a; p.s += s; this.gravar(p); clearTimeout(this.t); this.t = setTimeout(() => this.enviar(), 4000); },
    async enviar() {
      const sb = window.ACESSO && window.ACESSO.sb; if (!sb || this.enviando) return;
      this.enviando = true;
      try {
        let p = this.ler();
        while (p.r > 0 || p.s > 0) {
          const r = Math.min(p.r, 300), a = Math.min(p.a, r), s = Math.min(p.s, 5);
          const res = await sb.rpc('registrar_uso', { p_resolvidas: r, p_acertos: a, p_simulados: s });
          if (res.error) break;
          p = this.ler(); p.r -= r; p.a = Math.max(0, p.a - a); p.s -= s; this.gravar(p);
        }
      } catch (e) { /* tenta de novo depois */ }
      this.enviando = false;
    }
  };
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') USO.enviar(); });
  setTimeout(() => USO.enviar(), 3000);

  /* ---------- formatação ---------- */
  const fmtData = iso => { const [a, m, d] = iso.split('-'); return `${d}/${m}/${a}`; };
  const fmtDataHora = ms => new Date(ms).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' });
  const fmtMin = m => { const h = Math.floor(m / 60), r = Math.round(m % 60); return h ? `${h}h${r ? String(r).padStart(2, '0') : ''}` : `${r} min`; };
  const fmtRelogio = ms => { const t = Math.max(0, Math.round(ms / 1000)); const h = Math.floor(t / 3600), m = Math.floor(t % 3600 / 60), s = t % 60; return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`; };
  const pct = (a, t) => t ? Math.round(a / t * 100) : 0;
  const barra = f => `<span class="barra"><i style="width:${Math.round(f * 100)}%" class="${f >= .5 ? 'b-ok' : 'b-nok'}"></i></span><span class="barra-n">${Math.round(f * 100)}%</span>`;
  const card = (t, v, sub) => `<div class="card"><span>${t}</span><b>${v}</b>${sub ? `<small>${sub}</small>` : ''}</div>`;
  const resumo = (s, n = 95) => s.length > n ? s.slice(0, n).trim() + '…' : s;
  const texto = s => esc(s).replace(/\n/g, '<br>');
const diasAte = () => diasPlano();
  // dias de calendário até a prova: o plano e a tarefa do dia usam esta conta, que não muda com a hora do dia
  const diasPlano = () => { const [y, m, d] = S.config.dataProva.split('-').map(Number); return Math.round((new Date(y, m - 1, d) - inicioDia(Date.now())) / 86400000); };

  function resumoGeral() {
    let t = 0, a = 0, vistas = 0;
    for (const id in S.stats) { if (!IDX[id]) continue; t += S.stats[id].t; a += S.stats[id].a; vistas++; }
    return { t, a, vistas };
  }
  function porMateria() {
    const r = {};
    MAT.forEach(m => r[m.k] = { t: 0, a: 0, total: 0, vistas: 0, erradas: 0 });
    BANCO.forEach(q => { const x = r[q.m]; x.total++; const s = S.stats[q.id]; if (s) { x.t += s.t; x.a += s.a; x.vistas++; if (s.u === 0) x.erradas++; } });
    return r;
  }

  /* ---------- modal ---------- */
  function modal(html, botoes) {
    return new Promise(res => {
      const d = document.createElement('div');
      d.className = 'modal-fundo';
      d.innerHTML = `<div class="modal" role="dialog">${html}<div class="modal-bt">${botoes.map((b, i) => `<button class="btn ${b.cls || 'btn-linha'}" data-i="${i}">${b.t}</button>`).join('')}</div></div>`;
      document.body.appendChild(d);
      d.addEventListener('click', e => {
        const b = e.target.closest('[data-i]');
        if (b || e.target === d) { d.remove(); res(b ? botoes[+b.dataset.i].v : null); }
      });
    });
  }
  function toast(msg) {
    const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg;
    document.body.appendChild(t); setTimeout(() => t.remove(), 3200);
  }

  /* ---------- peças de questão ---------- */
  function htmlAlternativas(q, it, modo) {
    const travada = modo === 'revisao';
    return it.ordem.map((orig, pos) => {
      let cls = 'alt';
      if (travada) { if (orig === correta(q)) cls += ' certa'; else if (it.resp === orig) cls += ' errada'; }
      else if (it.resp === orig) cls += ' sel';
      if ((it.riscadas || []).includes(orig)) cls += ' riscada';
      return `<div class="alt-linha"><button class="${cls}" data-alt="${orig}" ${travada ? 'disabled' : ''}><span class="letra">${LETRAS[pos]}</span><span class="txt">${texto(q.a[orig])}</span></button>${travada ? '' : `<button class="risca" data-risca="${orig}" title="Riscar alternativa (eliminação)" aria-label="Riscar alternativa ${LETRAS[pos]}">✕</button>`}</div>`;
    }).join('');
  }
  const ehOficial = q => !!(q.custom && (q.p || q.ord));
  const ehSimulador = q => !q.custom;
  function origem(q) {
    if (q.o) return q.o;
    return q.custom ? 'Origem não informada' : 'Criada pelo Claude (padrão FGV/OAB)';
  }
  function htmlQuestao(q, it, modo) {
    return `<article class="questao"><div class="q-meta"><span class="tag">${esc(MAP[q.m].n)}</span>${q.custom ? '<span class="tag tag-c">importada</span>' : ''}<span class="tag tag-o" title="Origem da questão">${esc(origem(q))}</span></div><p class="enunciado">${texto(q.e)}</p><div class="alts">${htmlAlternativas(q, it, modo)}</div></article>`;
  }
  function htmlComentario(q, it) {
    const ok = it.resp === correta(q);
    const letra = LETRAS[it.ordem.indexOf(correta(q))];
    return `<div class="coment ${ok ? 'ok' : 'nok'}"><p><b>${it.resp == null ? 'Em branco.' : ok ? 'Acertou.' : 'Errou.'}</b> Gabarito: <b>${letra}</b>.</p>${q.x ? `<p>${texto(q.x)}</p>` : ''}${q.f ? `<p class="fund">Fundamento: ${esc(q.f)}</p>` : ''}</div>`;
  }
  function toggleRisca(it, orig) {
    it.riscadas = it.riscadas || [];
    const i = it.riscadas.indexOf(orig);
    if (i >= 0) it.riscadas.splice(i, 1); else it.riscadas.push(orig);
  }
  function tabelaHist(lista) {
    return `<table class="tab"><thead><tr><th>Data</th><th>Tipo</th><th>Acertos</th><th>Tempo</th></tr></thead><tbody>${lista.map(h => `<tr><td>${fmtDataHora(h.data)}</td><td>${esc(h.nome)}</td><td><a href="#resultado/${h.id}" class="${h.acertos / h.total >= .5 ? 'txt-ok' : 'txt-nok'}">${h.acertos}/${h.total} (${pct(h.acertos, h.total)}%)</a></td><td>${fmtRelogio(h.tempo)}</td></tr>`).join('')}</tbody></table>`;
  }

  /* ---------- roteamento ---------- */
  let sessao = null, preSel = null;
  const rotas = { inicio: vInicio, estudar: vEstudar, simulado: vSimulado, impressa: vImpressa, resultado: vResultado, erros: vErros, desempenho: vDesempenho, edital: vEdital, config: vConfig, admin: vAdmin };
  function navegar(r) { if (location.hash === '#' + r) render(); else location.hash = r; }
  function render() {
    const r = (location.hash.slice(1) || 'inicio').split('/')[0];
    $$('.nav a').forEach(a => a.classList.toggle('ativo', a.dataset.r === (r === 'impressa' ? 'simulado' : r)));
    app.onclick = null; app.oninput = null;
    app.onmousemove = null; app.onmouseleave = null; app.onchange = null;
    document.body.classList.remove('modo-impressao');
    (rotas[r] || vInicio)();
    window.scrollTo(0, 0);
  }
  window.addEventListener('hashchange', render);

  /* ---------- CONTADOR GLOBAL (todos os usuários) ---------- */
  const CONT = {
    url: 'https://abacus.jasoncameron.dev',
    ns: 'treino-oab-2027-ufiscal', key: 'simulados',
    kPend: 'oab2027:contPend', kCache: 'oab2027:contCache',
    ler(k) { try { return +localStorage.getItem(k) || 0; } catch (e) { return 0; } },
    gravar(k, v) { try { localStorage.setItem(k, String(v)); } catch (e) {} },
    mostrar(v) { const el = document.getElementById('cont-global'); if (el && v != null) el.textContent = Number(v).toLocaleString('pt-BR'); },
    async enviar() {
      let pend = this.ler(this.kPend);
      while (pend > 0) {
        try {
          const r = await fetch(`${this.url}/hit/${this.ns}/${this.key}`, { cache: 'no-store' });
          if (!r.ok) break;
          const j = await r.json(); pend--; this.gravar(this.kPend, pend);
          if (typeof j.value === 'number') { this.gravar(this.kCache, j.value); this.mostrar(j.value); }
        } catch (e) { break; }
      }
    },
    somar() { this.gravar(this.kPend, this.ler(this.kPend) + 1); this.enviar(); },
    async atualizar() {
      const c = this.ler(this.kCache); if (c) this.mostrar(c);
      if (this.ler(this.kPend)) return this.enviar();
      try {
        const r = await fetch(`${this.url}/get/${this.ns}/${this.key}`, { cache: 'no-store' });
        if (r.ok) { const j = await r.json(); if (typeof j.value === 'number') { this.gravar(this.kCache, j.value); this.mostrar(j.value); } }
        else if (r.status === 404) this.mostrar(0);
      } catch (e) {}
    }
  };

  /* ---------- ADMINISTRAÇÃO DE ALUNOS ---------- */
  async function vAdmin() {
    app.dataset.view = 'admin';
    const AC = window.ACESSO;
    if (!AC || !AC.admin) { app.innerHTML = '<section class="painel"><h1>Área restrita</h1><p class="mudo">Só o administrador vê esta página.</p></section>'; return; }
    app.innerHTML = '<section class="painel"><h1>Alunos</h1><p class="mudo">Carregando…</p></section>';
    const r = await AC.sb.from('perfis').select('id,email,nome,status,criado_em,atualizado_em').order('criado_em', { ascending: false });
    if (r.error) { app.innerHTML = `<section class="painel"><h1>Alunos</h1><p class="txt-nok">${esc(r.error.message)}</p></section>`; return; }
    const ru = await AC.sb.from('uso').select('user_id,resolvidas,acertos,simulados,ultimo_uso');
    const U = Object.fromEntries((ru.data || []).map(x => [x.user_id, x]));
    const tot = (ru.data || []).reduce((t, x) => ({ r: t.r + x.resolvidas, a: t.a + x.acertos, s: t.s + x.simulados }), { r: 0, a: 0, s: 0 });
    const lista = r.data, filtro = sessionStorage.getItem('admFiltro') || 'pendente';
    const cont = s => lista.filter(x => x.status === s).length;
    const ver = filtro === 'todos' ? lista : lista.filter(x => x.status === filtro);
    const rot = { pendente: 'Aguardando', liberado: 'Liberado', bloqueado: 'Bloqueado' };
    app.innerHTML = `
      <section class="cards">${card('Aguardando liberação', cont('pendente'))}${card('Liberados', cont('liberado'))}${card('Bloqueados', cont('bloqueado'))}${card('Total de cadastros', lista.length)}</section>
      <section class="cards">${card('Questões resolvidas (todos)', tot.r.toLocaleString('pt-BR'))}${card('Acerto geral', tot.r ? pct(tot.a, tot.r) + '%' : '—')}${card('Simulados entregues', tot.s.toLocaleString('pt-BR'))}${card('Alunos que já usaram', (ru.data || []).filter(x => x.resolvidas > 0).length)}</section>
      <section class="painel"><div class="painel-topo"><h2>Alunos</h2>
        <div class="filtros">${['pendente', 'liberado', 'bloqueado', 'todos'].map(f => `<button class="chip ${f === filtro ? 'on' : ''}" data-f="${f}">${f === 'todos' ? 'Todos' : rot[f]}</button>`).join('')}</div></div>
        <input type="search" id="adm-busca" placeholder="Buscar por nome ou e-mail" class="busca">
        ${ver.length ? `<table class="tab tab-adm"><thead><tr><th>Nome</th><th>E-mail</th><th>Cadastro</th><th>Resolvidas</th><th>Acerto</th><th>Simulados</th><th>Último uso</th><th>Situação</th><th></th></tr></thead><tbody>
        ${ver.map(x => `<tr data-busca="${esc((x.nome + ' ' + x.email).toLowerCase())}"><td>${esc(x.nome || '—')}</td><td>${esc(x.email)}</td><td>${fmtDataHora(new Date(x.criado_em).getTime())}</td><td class="num">${(U[x.id]?.resolvidas || 0).toLocaleString('pt-BR')}</td><td class="num">${U[x.id]?.resolvidas ? pct(U[x.id].acertos, U[x.id].resolvidas) + '%' : '—'}</td><td class="num">${U[x.id]?.simulados || 0}</td><td>${U[x.id]?.ultimo_uso ? fmtDataHora(new Date(U[x.id].ultimo_uso).getTime()) : '—'}</td><td><span class="st st-${x.status}">${rot[x.status]}</span></td>
          <td class="acoes">${x.status !== 'liberado' ? `<button class="btn btn-sm btn-ouro" data-st="liberado" data-id="${x.id}">Liberar</button>` : ''}${x.status !== 'bloqueado' ? `<button class="btn btn-sm btn-perigo" data-st="bloqueado" data-id="${x.id}">Bloquear</button>` : ''}</td></tr>`).join('')}
        </tbody></table>` : '<p class="mudo">Ninguém nesta lista.</p>'}
      </section>
      <section class="painel"><h2>Atualizar questões do servidor</h2>
        <p class="mudo">Envie o arquivo <b>atualizacao-questoes.json</b> gerado no repositório privado. As questões com o mesmo código são substituídas; as demais ficam como estão. Os alunos recebem a versão nova na próxima vez que abrirem o site.</p>
        <label class="btn btn-linha">Escolher arquivo<input type="file" id="fQuest" accept=".json,application/json" hidden></label>
        <p id="adm-up" class="mudo"></p>
      </section>`;
    app.onchange = async e => {
      if (e.target.id !== 'fQuest') return;
      const st = $('#adm-up');
      try {
        const rows = await lerArquivo(e.target);
        if (!Array.isArray(rows) || !rows.every(x => x && x.id && x.m && x.dados && Array.isArray(x.dados.a))) throw new Error('Arquivo fora do formato esperado.');
        if (!(await modal(`<h3>Atualizar ${rows.length} questões?</h3><p>Elas substituem as versões atuais no servidor.</p>`, [{ t: 'Cancelar', v: false }, { t: 'Atualizar', v: true, cls: 'btn-ouro' }]))) return;
        for (let i = 0; i < rows.length; i += 400) {
          const r = await AC.sb.from('questoes').upsert(rows.slice(i, i + 400));
          if (r.error) throw new Error(`lote ${i + 1}: ${r.error.message}`);
          st.textContent = `Enviadas ${Math.min(i + 400, rows.length)} de ${rows.length}…`;
        }
        st.textContent = `Pronto: ${rows.length} questões atualizadas.`; toast('Questões atualizadas no servidor.');
      } catch (err) { st.textContent = 'Não foi possível atualizar: ' + err.message; }
      e.target.value = '';
    };
    app.oninput = e => { if (e.target.id === 'adm-busca') { const t = e.target.value.toLowerCase(); $$('.tab-adm tbody tr').forEach(tr => tr.style.display = tr.dataset.busca.includes(t) ? '' : 'none'); } };
    app.onclick = async e => {
      const f = e.target.closest('[data-f]'); if (f) { sessionStorage.setItem('admFiltro', f.dataset.f); return vAdmin(); }
      const b = e.target.closest('[data-st]'); if (!b) return;
      const al = lista.find(x => x.id === b.dataset.id), novo = b.dataset.st;
      if (novo === 'bloqueado' && !(await modal(`<h3>Bloquear ${esc(al.nome || al.email)}?</h3><p>A pessoa perde o acesso às questões na próxima vez que abrir o site.</p>`, [{ t: 'Cancelar', v: false }, { t: 'Bloquear', v: true, cls: 'btn-perigo' }]))) return;
      b.disabled = true;
      const u = await AC.sb.from('perfis').update({ status: novo }).eq('id', al.id).select();
      if (u.error || !u.data.length) { toast('Não consegui alterar: ' + (u.error ? u.error.message : 'sem permissão')); b.disabled = false; return; }
      toast(novo === 'liberado' ? 'Acesso liberado.' : 'Acesso bloqueado.');
      vAdmin();
    };
  }

  /* ---------- INÍCIO ---------- */
  function saudacao() {
    const p = window.ACESSO && window.ACESSO.perfil;
    if (!p) return '';
    const cap = w => w.length <= 3 && /^(d[aeo]s?|e)$/i.test(w) ? w.toLowerCase() : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
    const partes = String(p.nome || '').trim().split(/\s+/).filter(Boolean);
    let nome = partes.length ? partes.map(cap).filter(w => !/^(d[aeo]s?|e)$/.test(w)).slice(0, 2).join(' ') : '';
    if (!nome) nome = String(p.email || '').split('@')[0];
    const h = new Date().getHours();
    const turno = h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite';
    return `${turno}! Bem-vindo(a), <strong>${esc(nome)}</strong>`;
  }

  function vInicio() {
    app.dataset.view = 'inicio';
    const g = resumoGeral(), pm = porMateria(), dias = diasAte();
    const fracas = MAT.map(m => Object.assign({}, m, pm[m.k])).filter(x => x.t >= 3).sort((a, b) => a.a / a.t - b.a / b.t).slice(0, 5);
    const ult = S.historico.slice(-3).reverse();
    app.innerHTML = `
      ${S.simAtual ? `<div class="aviso">Tem um simulado em andamento (${esc(S.simAtual.nome)}) e o relógio está correndo. <a href="#simulado" class="btn btn-sm btn-ouro">Voltar para a prova</a></div>` : ''}
      <section class="hero">
        <div>
          ${saudacao() ? `<p class="boas-vindas">${saudacao()}</p>` : ''}
          <p class="sobre">${esc(ED.exame)} · 1ª fase</p>
          <h1>${dias > 0 ? `Faltam <strong>${dias}</strong> dias` : dias === 0 ? 'A prova é hoje' : 'Prova já realizada'}</h1>
          <p>${fmtData(S.config.dataProva)}, ${esc(ED.horario)} · ${ED.totalQuestoes} questões · ${fmtMin(ED.duracaoMin)} · aprovação com ${ED.notaMinima} acertos</p>
        </div>
        <div class="hero-acoes"><a class="btn btn-ouro" href="#simulado">Fazer simulado</a><a class="btn btn-claro" href="#estudar">Estudar por matéria</a></div>
      </section>
      ${htmlRetaFinal(dias)}
      <section class="cards">
        ${card('Questões no banco', BANCO.length)}${card('Questões já vistas', g.vistas)}${card('Taxa de acerto', g.t ? pct(g.a, g.t) + '%' : '—')}<div class="card card-global"><span>Simulados feitos no site</span><b id="cont-global">…</b><small>somando todos que usam o link · seus: ${S.historico.length}</small></div>
      </section>
      <div class="duas">
        <section class="painel"><h2>Onde você está perdendo pontos</h2>
          ${fracas.length ? `<ul class="lista-fraca">${fracas.map(f => `<li><span>${esc(f.n)}</span>${barra(f.a / f.t)}<button class="lnk" data-estudar="${f.k}">treinar</button></li>`).join('')}</ul>` : '<p class="mudo">Responda pelo menos 3 questões de uma matéria para ela aparecer aqui.</p>'}
        </section>
        <section class="painel"><h2>Últimos simulados</h2>
          ${ult.length ? tabelaHist(ult) : '<p class="mudo">Nenhum simulado ainda. Um rápido, de 20 questões, já mostra onde está o problema.</p>'}
        </section>
      </div>
      <section class="painel"><div class="painel-topo"><h2>Peso de cada matéria na prova</h2><a class="lnk" href="#edital">ver regras do edital</a></div>
        <div class="pesos">${MAT.map(m => `<button class="peso" data-estudar="${m.k}"><b>${m.q}</b><span>${esc(m.n)}</span></button>`).join('')}</div>
      </section>`;
    CONT.atualizar();
    const det = $('.reta-plano'); if (det) det.ontoggle = () => det.open ? sessionStorage.setItem('planoAberto', 1) : sessionStorage.removeItem('planoAberto');
    app.onclick = e => {
      const t = e.target.closest('[data-estudar]');
      if (t) { preSel = [t.dataset.estudar]; sessao = null; navegar('estudar'); return; }
      const r = e.target.closest('[data-reta]'); if (!r) return;
      const n = +r.dataset.n;
      if (r.dataset.reta === 'refazer') { const h = S.historico.find(x => x.id === +r.dataset.id); if (h && confirm('Refazer o simulado de hoje com as mesmas questões e o mesmo tempo? Vale o resultado mais recente no plano.')) refazerSimulado(h); return; }
      if (r.dataset.reta === 'rev') { sessao = null; iniciarSessao(priorizar(revVencidas())); }
      else if (r.dataset.reta === 'bloco') { sessao = null; iniciarBlocoFoco(n); }
      else if (r.dataset.reta === 'leve') { sessao = null; iniciarSessao(priorizar(BANCO.filter(q => q.m === 'etica' && (ehOficial(q) || ehSimulador(q)))).slice(0, n)); }
      else if (r.dataset.reta === 'sim') { if (S.simAtual) return navegar('simulado'); criarSimulado(n, n === ED.totalQuestoes ? ED.duracaoMin : Math.round(n * ED.duracaoMin / ED.totalQuestoes), n === ED.totalQuestoes ? 'Simulado completo' : 'Meio simulado'); }
    };
  }

  /* matérias que mais podem render pontos: peso na prova × o quanto ainda erra */
  function prioMaterias() {
    const pm = porMateria();
    return MAT.map(m => { const x = pm[m.k], ap = x.t ? x.a / x.t : null; return { m, x, ap, prio: m.q * (ap == null ? 0.6 : 1 - ap) * (x.vistas < 5 ? 1.15 : 1) }; }).sort((a, b) => b.prio - a.prio);
  }
  /* reta final: uma tarefa principal por dia, conforme quantos dias faltam */
  function tarefaDoDia(d) {
    if (d === 1) return { tipo: 'leve', n: 20, t: 'Véspera: revisão leve', s: '20 questões de Ética e as revisões do dia. Sem simulado: durma cedo.' };
    if (d === 7 || d === 3) return { tipo: 'sim', n: 80, t: 'Simulado completo', s: '80 questões em 5 horas, no horário da prova (13h às 18h), se puder.' };
    if (d % 2 === 0) return { tipo: 'sim', n: 40, t: 'Meio simulado', s: '40 questões proporcionais em 2h30.' };
    return { tipo: 'bloco', n: 30, t: 'Bloco de pontos fracos', s: '30 questões nas 3 matérias que mais podem render pontos agora.' };
  }
  function tarefaFeita(tf) {
    const h = inicioDia(Date.now()), hoje = S.diario?.[chaveDia(h)];
    if (tf.tipo === 'sim') return S.historico.some(x => x.data >= h && x.total >= tf.n);
    return (hoje?.t || 0) >= tf.n;
  }
  function iniciarBlocoFoco(n) {
    const foco = prioMaterias().slice(0, 3), soma = foco.reduce((t, f) => t + f.m.q, 0);
    let sel = [];
    foco.forEach(f => { const k = Math.round(n * f.m.q / soma); sel = sel.concat(priorizar(BANCO.filter(q => q.m === f.m.k && (ehOficial(q) || ehSimulador(q)))).slice(0, k)); });
    iniciarSessao(embaralhar(sel));
  }
  /* plano dia a dia, do início da reta final até a prova, com marcador automático do que foi feito */
  function resultadoDia(ini, tf) {
    const k = chaveDia(ini), d = S.diario?.[k] || { t: 0, a: 0 };
    const sims = S.historico.filter(x => x.data >= ini && x.data < ini + DIA);
    const sim = sims.filter(x => x.total >= tf.n).pop();
    const feito = tf.tipo === 'sim' ? !!sim : d.t >= tf.n;
    let det = '';
    if (tf.tipo === 'sim' && sim) det = `${sim.acertos}/${sim.total} · ${pct(sim.acertos, sim.total)}%`;
    else if (d.t) det = `${d.t} quest. · ${pct(d.a, d.t)}%`;
    const ap = tf.tipo === 'sim' && sim ? sim.acertos / sim.total : d.t ? d.a / d.t : null;
    return { feito, det, ap, parcial: !feito && d.t > 0, t: d.t };
  }
  function htmlPlano(dias) {
    const hoje = inicioDia(Date.now()), prova = hoje + dias * DIA;
    // o plano começa no dia em que foi aberto pela primeira vez e fica fixo a partir daí
    if (!S.retaIni || S.retaIni > hoje || S.retaIni < prova - 30 * DIA) { S.retaIni = hoje; salvar(); }
    const ini = S.retaIni;
    const linhas = []; let feitos = 0, passados = 0;
    for (let dia = ini; dia < prova; dia += DIA) {
      const rest = Math.round((prova - dia) / DIA), tf = tarefaDoDia(rest), r = resultadoDia(dia, tf), dt = new Date(dia);
      const quando = dia < hoje ? 'passado' : dia === hoje ? 'hoje' : 'futuro';
      if (quando === 'passado') { passados++; if (r.feito) feitos++; }
      const cls = r.ap == null ? '' : r.ap >= .6 ? 'bom' : r.ap >= .5 ? 'medio' : 'ruim';
      const marca = r.feito ? `<span class="pl-m ok">✓</span>` : quando === 'passado' ? `<span class="pl-m nok">✗</span>` : quando === 'hoje' ? `<span class="pl-m hj">${r.parcial ? '…' : '○'}</span>` : `<span class="pl-m fut">○</span>`;
      const res = r.det ? `<span class="pl-r ${cls}">${r.det}</span>` : quando === 'futuro' ? '<span class="pl-r mudo">a fazer</span>' : quando === 'hoje' ? '<span class="pl-r mudo">hoje</span>' : '<span class="pl-r mudo">não feito</span>';
      linhas.push(`<li class="pl-${quando}">${marca}<b>${String(dt.getDate()).padStart(2, '0')}/${String(dt.getMonth() + 1).padStart(2, '0')}</b><span class="pl-t">${tf.t}${tf.tipo !== 'sim' ? ` <small>(${tf.n} q.)</small>` : ''}</span>${res}</li>`);
    }
    linhas.push(`<li class="pl-prova"><span class="pl-m">★</span><b>${fmtData(S.config.dataProva).slice(0, 5)}</b><span class="pl-t">Prova. Chegue cedo, com documento e caneta preta transparente.</span><span class="pl-r"></span></li>`);
    const resumo = passados ? `${feitos} de ${passados} dia(s) cumpridos` : 'começa hoje';
    return `<details class="reta-plano"${sessionStorage.getItem('planoAberto') ? ' open' : ''}><summary>Ver o plano até a prova <small class="mudo">· ${resumo}</small></summary><ul class="plano">${linhas.join('')}</ul><p class="mudo pl-leg">✓ cumprido · ✗ não cumprido · a porcentagem é o seu acerto no dia (verde a partir de 60%, amarelo de 50% a 59%, vermelho abaixo de 50%).</p></details>`;
  }
  function htmlRetaFinal(dias) {
    if (!(dias > 0 && dias <= 30)) return '';
    const dp = diasPlano();
    const tf = tarefaDoDia(dp), feita = tarefaFeita(tf), venc = revVencidas().length, foco = prioMaterias().slice(0, 3);
    const simHoje = tf.tipo === 'sim' && feita ? S.historico.filter(x => x.data >= inicioDia(Date.now()) && x.total >= tf.n).pop() : null;
    const btn = feita ? `<span class="ok-tag">✓ feito hoje</span>${simHoje ? ` <button class="btn btn-linha btn-sm" data-reta="refazer" data-id="${simHoje.id}">Refazer</button>` : ''}` : tf.tipo === 'sim' ? `<button class="btn btn-ouro btn-sm" data-reta="sim" data-n="${tf.n}">Começar</button>` : `<button class="btn btn-ouro btn-sm" data-reta="${tf.tipo}" data-n="${tf.n}">Começar</button>`;
    const plano = htmlPlano(dp);
    return `<section class="painel reta">
      <div class="painel-topo"><h2>Reta final · hoje</h2><span class="mudo">faltam ${dias} dia(s)</span></div>
      <ol class="reta-hoje">
        <li class="${venc ? '' : 'feito'}"><div><b>Revisões do dia</b><small>${venc ? `${venc} questão(ões) que você errou voltaram para revisão.` : 'Nenhuma revisão pendente hoje.'}</small></div>${venc ? '<button class="btn btn-ouro btn-sm" data-reta="rev">Revisar</button>' : '<span class="ok-tag">✓ em dia</span>'}</li>
        <li class="${feita ? 'feito' : ''}"><div><b>${tf.t}</b><small>${tf.s}${tf.tipo === 'bloco' ? ` Hoje: ${foco.map(f => esc(f.m.n)).join(', ')}.` : ''}</small></div>${btn}</li>
      </ol>
      ${plano}
    </section>`;
  }

  /* ---------- ESTUDO POR MATÉRIA ---------- */
  function vEstudar() {
    if (sessao) return sessao.fim ? vFimEstudo() : vQuestaoEstudo();
    app.dataset.view = 'config';
    const pm = porMateria();
    const sel = new Set(preSel || MAT.map(m => m.k)); preSel = null;
    app.innerHTML = `
      <h1 class="titulo">Estudar por matéria</h1>
      <p class="mudo">Correção na hora, com comentário e base legal. Atalhos: A–D (ou 1–4) para responder, Enter para avançar, ← para voltar.</p>
      <section class="painel form-linha">
        <label>Origem das questões<select id="origem">${(() => { const no = BANCO.filter(ehOficial).length, ns = BANCO.filter(ehSimulador).length, sv = sessionStorage.getItem('estOrigem') || 'ambas'; return [['ambas', `Ambas (${(no + ns).toLocaleString('pt-BR')})`], ['oficial', `Só provas oficiais da OAB (${no.toLocaleString('pt-BR')})`], ['simulador', `Só questões do simulador (${ns.toLocaleString('pt-BR')})`]].map(([v, t]) => `<option value="${v}" ${v === sv ? 'selected' : ''}>${t}</option>`).join(''); })()}</select></label>
        <label>Quais questões<select id="filtro"><option value="todas">Todas (as menos vistas primeiro)</option><option value="ineditas">Só as que nunca respondi</option><option value="erradas">Só as que errei da última vez</option></select></label>
        <label>Quantidade<select id="qtd"><option>10</option><option selected>20</option><option>30</option><option>50</option><option value="0">Todas disponíveis</option></select></label>
        <button class="btn btn-ouro" data-acao="iniciar">Começar</button>
      </section>
      <section class="painel"><details class="mat-det" id="matDet"${window.innerWidth > 820 ? ' open' : ''}><summary>Matérias <small id="matResumo"></small></summary>
        <div class="painel-topo"><span class="mudo">Marque as que quer treinar</span><div class="grupo-bt"><button class="btn btn-sm btn-linha" data-acao="todas">Todas</button><button class="btn btn-sm btn-linha" data-acao="nenhuma">Nenhuma</button></div></div>
        <div class="grade-mat">${MAT.map(m => { const x = pm[m.k]; return `<label class="mat"><input type="checkbox" name="mat" value="${m.k}" ${sel.has(m.k) ? 'checked' : ''}><span class="mat-n">${esc(m.n)} <small>(${m.q} na prova)</small></span><span class="mat-i">${x.total} no banco · ${x.t ? pct(x.a, x.t) + '% de acerto' : 'não iniciada'}${x.erradas ? ` · ${x.erradas} a revisar` : ''}</span></label>`; }).join('')}</div>
      </details></section>
      <p id="msg" class="msg"></p>`;
    const resumoMat = () => { const n = $$('input[name=mat]:checked').length; $('#matResumo').textContent = n === MAT.length ? 'todas as ' + n : n ? n + ' de ' + MAT.length : 'nenhuma marcada'; };
    resumoMat(); app.onchange = e => { if (e.target.name === 'mat') resumoMat(); };
    app.onclick = e => {
      const a = e.target.closest('[data-acao]')?.dataset.acao;
      if (a === 'todas' || a === 'nenhuma') { $$('input[name=mat]').forEach(c => c.checked = a === 'todas'); resumoMat(); }
      if (a === 'iniciar') {
        const mats = new Set($$('input[name=mat]:checked').map(c => c.value));
        if (!mats.size) { $('#msg').textContent = 'Marque pelo menos uma matéria.'; $('#matDet').open = true; return; }
        const f = $('#filtro').value, n = +$('#qtd').value, o = $('#origem').value;
        sessionStorage.setItem('estOrigem', o);
        let pool = BANCO.filter(q => mats.has(q.m));
        if (o === 'oficial') pool = pool.filter(ehOficial);
        else if (o === 'simulador') pool = pool.filter(ehSimulador);
        else pool = pool.filter(q => ehOficial(q) || ehSimulador(q));
        if (o === 'oficial' && !BANCO.some(ehOficial)) { $('#msg').innerHTML = 'Ainda não há provas oficiais neste aparelho. Importe o arquivo das provas da FGV em <a href="#config">Configurações</a> e volte aqui.'; return; }
        if (f === 'ineditas') pool = pool.filter(q => !S.stats[q.id]);
        if (f === 'erradas') pool = pool.filter(q => S.stats[q.id]?.u === 0);
        if (!pool.length) { $('#msg').textContent = 'Nenhuma questão com esses filtros. Escolha outras matérias ou mude o filtro.'; return; }
        pool = priorizar(pool);
        if (n) pool = pool.slice(0, n);
        iniciarSessao(pool);
      }
    };
  }
  function iniciarSessao(qs) {
    sessao = { itens: qs.map(q => ({ id: q.id, ordem: ordemAlt(q), resp: null, riscadas: [] })), i: 0, fim: false };
    navegar('estudar');
  }
  function vQuestaoEstudo() {
    app.dataset.view = 'estudo';
    const it = sessao.itens[sessao.i], q = IDX[it.id];
    const feitas = sessao.itens.filter(x => x.resp != null);
    const ac = feitas.filter(x => x.resp === correta(IDX[x.id])).length;
    const respondida = it.resp != null;
    const ultima = sessao.i === sessao.itens.length - 1;
    app.innerHTML = `
      <div class="barra-sessao"><span>Questão <b>${sessao.i + 1}</b> de ${sessao.itens.length}</span><span>${ac} acerto(s) em ${feitas.length}</span><button class="btn btn-sm btn-linha" data-acao="sair">Encerrar</button></div>
      <div class="progresso"><i style="width:${feitas.length / sessao.itens.length * 100}%"></i></div>
      ${htmlQuestao(q, it, respondida ? 'revisao' : 'estudo')}
      ${respondida ? htmlComentario(q, it) : ''}
      <div class="nav-q"><button class="btn btn-linha" data-acao="ant" ${sessao.i === 0 ? 'disabled' : ''}>← Anterior</button>
      <button class="btn ${respondida ? 'btn-ouro' : 'btn-linha'}" data-acao="prox">${ultima ? 'Ver resultado' : respondida ? 'Próxima →' : 'Pular →'}</button></div>`;
    app.onclick = e => {
      const ris = e.target.closest('[data-risca]'), alt = e.target.closest('[data-alt]');
      const a = e.target.closest('[data-acao]')?.dataset.acao;
      if (ris) { toggleRisca(it, +ris.dataset.risca); vQuestaoEstudo(); return; }
      if (alt && !respondida) { it.resp = +alt.dataset.alt; registrar(it.id, it.resp === correta(q)); salvar(); vQuestaoEstudo(); return; }
      if (a === 'ant') { sessao.i--; vQuestaoEstudo(); }
      if (a === 'prox') { if (!ultima) { sessao.i++; vQuestaoEstudo(); window.scrollTo(0, 0); } else { sessao.fim = true; vFimEstudo(); } }
      if (a === 'sair') { sessao.fim = true; vFimEstudo(); }
    };
  }
  function vFimEstudo() {
    app.dataset.view = 'fim';
    const feitas = sessao.itens.filter(x => x.resp != null);
    const erradas = feitas.filter(x => x.resp !== correta(IDX[x.id]));
    const ac = feitas.length - erradas.length;
    const por = {};
    feitas.forEach(x => { const q = IDX[x.id]; const p = por[q.m] || (por[q.m] = { t: 0, a: 0 }); p.t++; if (x.resp === correta(q)) p.a++; });
    app.innerHTML = `
      <section class="res-topo ${feitas.length && ac / feitas.length >= .5 ? 'ap' : 'rep'}"><div><p class="sobre">Sessão de estudo encerrada</p><h1>${ac} de ${feitas.length} <small>(${pct(ac, feitas.length)}%)</small></h1><p>${sessao.itens.length - feitas.length ? `${sessao.itens.length - feitas.length} questão(ões) pulada(s).` : 'Todas respondidas.'}</p></div></section>
      ${feitas.length ? `<section class="painel"><h2>Por matéria</h2><table class="tab"><tbody>${MAT.filter(m => por[m.k]).map(m => `<tr><td>${esc(m.n)}</td><td>${por[m.k].a}/${por[m.k].t}</td><td>${barra(por[m.k].a / por[m.k].t)}</td></tr>`).join('')}</tbody></table></section>` : ''}
      <div class="nav-q">${erradas.length ? `<button class="btn btn-ouro" data-acao="refazer">Refazer as ${erradas.length} que errei</button>` : ''}<button class="btn btn-linha" data-acao="nova">Nova sessão</button></div>`;
    app.onclick = e => {
      const a = e.target.closest('[data-acao]')?.dataset.acao;
      if (a === 'refazer') iniciarSessao(erradas.map(x => IDX[x.id]));
      if (a === 'nova') { sessao = null; vEstudar(); }
    };
  }

  /* ---------- SIMULADO ---------- */
  function distribuir(total) {
    const r = {}; let usado = 0;
    if (total < 10) {
      // poucas questões: sorteia as matérias pelo peso no Exame, para não cair sempre nas mesmas
      MAT.forEach(m => r[m.k] = 0);
      const soma = MAT.reduce((a, m) => a + m.q, 0);
      for (let i = 0; i < total; i++) { let x = Math.random() * soma; const m = MAT.find(m => (x -= m.q) < 0) || MAT[0]; r[m.k]++; }
      return r;
    }
    const fr = MAT.map(m => { const v = m.q * total / ED.totalQuestoes; r[m.k] = Math.floor(v); usado += r[m.k]; return { k: m.k, f: v - Math.floor(v), q: m.q }; })
      .sort((a, b) => b.f - a.f || b.q - a.q);
    let j = 0; while (usado < total) { r[fr[j % fr.length].k]++; usado++; j++; }
    return r;
  }
  const ORIG_NOME = { oficial: 'só provas oficiais', simulador: 'só simulador' };
  function poolOrigem(o) { return o === 'oficial' ? BANCO.filter(ehOficial) : o === 'simulador' ? BANCO.filter(ehSimulador) : BANCO.filter(q => ehOficial(q) || ehSimulador(q)); }
  function montarSelecao(total) {
    const o = S.config.simOrigem || 'ambas', pool = poolOrigem(o);
    if (!pool.length) { toast('Ainda não há provas oficiais neste aparelho. Importe o arquivo das provas da FGV em Configurações.'); return null; }
    const dist = distribuir(total);
    let sel = []; const usados = new Set();
    MAT.forEach(m => priorizar(pool.filter(q => q.m === m.k)).slice(0, dist[m.k]).forEach(q => { sel.push(q); usados.add(q.id); }));
    if (sel.length < total) sel = sel.concat(priorizar(pool.filter(q => !usados.has(q.id))).slice(0, total - sel.length));
    return { sel, o };
  }
  function criarSimulado(total, min, nome) {
    const ms = montarSelecao(total); if (!ms) return;
    let { sel, o } = ms;
    if (ORIG_NOME[o]) nome += ` · ${ORIG_NOME[o]}`;
    if (sel.length < total) { min = Math.max(1, Math.round(min * sel.length / total)); toast(`Só há ${sel.length} questões dessa origem. O simulado foi montado com ${sel.length}, e o tempo foi ajustado.`); }
    sel.sort((a, b) => MAP[a.m].ordem - MAP[b.m].ordem);
    const agora = Date.now();
    S.simAtual = { nome, corrigir: !!S.config.corrigirSim, total: sel.length, min, inicio: agora, fim: agora + min * 60000, i: 0, avisos: {}, itens: sel.map(q => ({ id: q.id, ordem: ordemAlt(q), resp: null, marcada: false, riscadas: [] })) };
    salvar();
    navegar('simulado');
  }
  /* refaz um simulado já entregue: mesmas questões, alternativas reembaralhadas, mesmo tempo */
  function refazerSimulado(r) {
    if (S.simAtual) { toast('Há um simulado em andamento. Termine ou desista dele antes de refazer outro.'); return navegar('simulado'); }
    const qs = r.itens.map(x => IDX[x.id]).filter(Boolean);
    if (!qs.length) { toast('As questões deste simulado não estão mais no banco.'); return; }
    const min = r.min || Math.max(1, Math.round(qs.length * ED.duracaoMin / ED.totalQuestoes)), agora = Date.now();
    const nome = /· refeito$/.test(r.nome) ? r.nome : `${r.nome} · refeito`;
    S.simAtual = { nome, corrigir: !!S.config.corrigirSim, total: qs.length, min, inicio: agora, fim: agora + min * 60000, i: 0, avisos: {}, itens: qs.map(q => ({ id: q.id, ordem: ordemAlt(q), resp: null, marcada: false, riscadas: [] })) };
    salvar();
    navegar('simulado');
  }
  function provasOficiais() {
    const g = {};
    BANCO.filter(q => q.p).forEach(q => (g[q.p] = g[q.p] || []).push(q));
    return Object.keys(g).map(p => ({ p, qs: g[p].sort((a, b) => a.n - b.n) })).sort((a, b) => (b.qs[0].ord || 0) - (a.qs[0].ord || 0) || a.p.localeCompare(b.p, 'pt'));
  }
  function simuladoOficial(p) {
    const prova = provasOficiais().find(x => x.p === p); if (!prova) return;
    const min = Math.round(ED.duracaoMin * prova.qs.length / ED.totalQuestoes), agora = Date.now();
    S.simAtual = { nome: p, corrigir: !!S.config.corrigirSim, total: prova.qs.length, min, inicio: agora, fim: agora + min * 60000, i: 0, avisos: {}, itens: prova.qs.map(q => ({ id: q.id, ordem: ordemAlt(q), resp: null, marcada: false, riscadas: [] })) };
    salvar(); navegar('simulado');
  }
  function vSimulado() { if (S.simAtual) return vSimRun(); vSimConfig(); }
  function vSimConfig() {
    app.dataset.view = 'config';
    const presets = [
      { n: 'Simulado completo', t: 80, m: ED.duracaoMin, d: 'Igual à prova: 80 questões na ordem e na proporção do Exame, em 5 horas.' },
      { n: 'Meio simulado', t: 40, m: ED.duracaoMin / 2, d: '40 questões proporcionais em 2h30. Cabe num dia de semana.' },
      { n: 'Simulado rápido', t: 20, m: ED.duracaoMin / 4, d: '20 questões em 1h15, no ritmo real de 3min45s por questão.' },
      { n: 'Cinco questões', t: 5, m: 19, d: '5 questões sorteadas pelo peso das matérias, em 19 minutos. Bom para um intervalo.' },
      { n: 'Uma questão', t: 1, m: 4, d: 'Uma questão com o tempo real da prova (cerca de 4 minutos). Para treinar o ritmo.' }
    ];
    app.innerHTML = `
      <h1 class="titulo">Simulados cronometrados</h1>
      <p class="mudo">O relógio continua correndo se você fechar a página. Quando o tempo acaba, a prova é entregue sozinha. Questões que você ainda não viu entram primeiro.</p>
      <label class="painel sel-orig">Origem das questões<select id="sOrigem">${(() => { const no = BANCO.filter(ehOficial).length, ns = BANCO.filter(ehSimulador).length, sv = S.config.simOrigem || 'ambas'; return [['ambas', `Ambas (${(no + ns).toLocaleString('pt-BR')})`], ['oficial', `Só provas oficiais da OAB (${no.toLocaleString('pt-BR')})`], ['simulador', `Só questões do simulador (${ns.toLocaleString('pt-BR')})`]].map(([v, t]) => `<option value="${v}" ${v === sv ? 'selected' : ''}>${t}</option>`).join(''); })()}</select></label>
      <label class="chk painel chk-corr"><input type="checkbox" id="cCorr" ${S.config.corrigirSim ? 'checked' : ''}> <span><b>Corrigir na hora:</b> ao responder, a questão já mostra se acertou e, quando errar, a explicação com o fundamento. A resposta fica travada. Desmarcado, o simulado funciona como a prova, com a correção só no fim.</span></label>
      <div class="presets">${presets.map((p, i) => `<div class="preset"><h3>${p.n}</h3><p class="grande">${p.t} <small>${p.t === 1 ? 'questão' : 'questões'} · ${fmtMin(p.m)}</small></p><p class="mudo">${p.d}</p><button class="btn btn-ouro" data-preset="${i}">Iniciar</button></div>`).join('')}
        <div class="preset"><h3>Personalizado</h3>
          <div class="form-col"><label>Questões<input type="number" id="pq" min="1" max="${BANCO.length}" value="30"></label><label>Minutos<input type="number" id="pmin" min="1" max="600" value="113"></label></div>
          <p class="mudo">Distribuição proporcional ao peso de cada matéria. O tempo sugerido segue o ritmo da prova.</p><button class="btn btn-ouro" data-acao="pers">Iniciar</button></div>
      </div>
      <section class="painel impr-painel">
        <h2>Prova impressa</h2>
        <p class="mudo">Gere um caderno de prova para imprimir ou salvar em PDF e faça no papel, como no dia do Exame. Vem com folha de respostas e, se quiser, o gabarito numa página separada no fim. Depois, lance as letras marcadas aqui para corrigir e somar ao seu desempenho.</p>
        <div class="form-col"><label>Questões<select id="iq">${[[80, '80 · prova completa (5h)'], [40, '40 · meia prova (2h30)'], [20, '20 questões (1h15)'], [10, '10 questões (38 min)'], [5, '5 questões (19 min)']].map(([v, t]) => `<option value="${v}">${t}</option>`).join('')}</select></label></div>
        <label class="chk"><input type="checkbox" id="iGab" ${S.config.imprGab !== false ? 'checked' : ''}> <span>Incluir o gabarito numa página separada no fim</span></label>
        <button class="btn btn-ouro" data-acao="impr">Gerar prova para imprimir</button>
        ${(S.impressas || []).length ? `<h3>Provas geradas</h3><table class="tab"><thead><tr><th>Data</th><th>Prova</th><th></th></tr></thead><tbody>${S.impressas.slice().reverse().map(x => `<tr><td>${fmtDataHora(x.data)}</td><td>${esc(x.nome)}${x.corrigida ? ' · <span class="txt-ok">corrigida</span>' : ''}</td><td class="acoes-imp"><a href="#impressa/${x.id}">Abrir / imprimir</a>${x.corrigida ? ` · <a href="#resultado/${x.corrigida}">Resultado</a>` : ` · <a href="#impressa/${x.id}/corrigir">Lançar respostas</a>`}</td></tr>`).join('')}</tbody></table>` : ''}
      </section>
      ${(() => { const pv = provasOficiais(); return pv.length ? `<h2 class="titulo">Provas oficiais da FGV</h2><p class="mudo">Refaça uma prova aplicada, na ordem original e com o tempo proporcional (5 horas para 80 questões). Questões anuladas ficam de fora.</p><div class="presets">${pv.map(x => { const st = x.qs.filter(q => S.stats[q.id]?.t).length; return `<div class="preset"><h3>${esc(x.p)}</h3><p class="grande">${x.qs.length} <small>questões · ${fmtMin(Math.round(ED.duracaoMin * x.qs.length / ED.totalQuestoes))}</small></p><p class="mudo">${st ? `${st} já respondida(s) em outras sessões.` : 'Ainda não feita.'}</p><button class="btn btn-ouro" data-oficial="${esc(x.p)}">Fazer esta prova</button></div>`; }).join('')}</div>` : `<p class="mudo">Para fazer provas oficiais da FGV, importe o arquivo de questões reais em ⚙ → Importar questões.</p>`; })()}`;
    app.oninput = e => { if (e.target.id === 'pq') $('#pmin').value = Math.max(1, Math.round((+e.target.value || 0) * ED.duracaoMin / ED.totalQuestoes)); };
    $('#cCorr').onchange = e => { S.config.corrigirSim = e.target.checked; salvar(); };
    $('#sOrigem').onchange = e => { S.config.simOrigem = e.target.value; salvar(); };
    $('#iGab').onchange = e => { S.config.imprGab = e.target.checked; salvar(); };
    app.onclick = e => {
      if (e.target.closest('[data-acao=impr]')) { gerarImpressa(+$('#iq').value); return; }
      const of = e.target.closest('[data-oficial]');
      if (of) { simuladoOficial(of.dataset.oficial); return; }
      const p = e.target.closest('[data-preset]');
      if (p) { const x = presets[+p.dataset.preset]; criarSimulado(x.t, x.m, x.n); return; }
      if (e.target.closest('[data-acao=pers]')) {
        const n = Math.min(BANCO.length, Math.max(1, +$('#pq').value || 0)), m = Math.max(1, +$('#pmin').value || 0);
        criarSimulado(n, m, `Personalizado (${n})`);
      }
    };
  }
  /* ---------- PROVA IMPRESSA ---------- */
  function gerarImpressa(total) {
    const ms = montarSelecao(total); if (!ms) return;
    const { sel, o } = ms;
    sel.sort((a, b) => MAP[a.m].ordem - MAP[b.m].ordem);
    const min = Math.max(1, Math.round(ED.duracaoMin * sel.length / ED.totalQuestoes));
    const id = Date.now();
    const x = { id, data: id, nome: `Prova impressa · ${sel.length} questões${ORIG_NOME[o] ? ' · ' + ORIG_NOME[o] : ''}`, min, gab: S.config.imprGab !== false, itens: sel.map(q => ({ id: q.id, ordem: embaralhar(q.a.map((_, i) => i)) })) };
    S.impressas = (S.impressas || []).concat(x).slice(-20);
    salvar();
    navegar('impressa/' + id);
  }
  function vImpressa() {
    const [, idS, sub] = location.hash.slice(1).split('/');
    const x = (S.impressas || []).find(y => y.id === +idS);
    if (!x) { app.innerHTML = '<p class="mudo">Prova não encontrada. Gere uma nova na tela de Simulado.</p>'; return; }
    if (sub === 'corrigir') return vImpressaCorrigir(x);
    app.dataset.view = 'impressa';
    document.body.classList.add('modo-impressao');
    const itens = x.itens.filter(i => IDX[i.id]);
    const quem = window.ACESSO?.perfil ? (window.ACESSO.perfil.nome || window.ACESSO.perfil.email || '') : '';
    let matAnt = '';
    const qs = itens.map((it, n) => {
      const q = IDX[it.id];
      const cab = q.m !== matAnt ? `<h3 class="pi-mat">${esc(MAP[q.m].n)}</h3>` : ''; matAnt = q.m;
      return `${cab}<div class="pi-q"><p class="pi-e"><b>${n + 1}.</b> ${texto(q.e)}</p><ol class="pi-a">${it.ordem.map((orig, pos) => `<li><b>(${LETRAS[pos]})</b> ${texto(q.a[orig])}</li>`).join('')}</ol></div>`;
    }).join('');
    const bolhas = itens.map((_, n) => `<div class="pi-fr-l"><span>${String(n + 1).padStart(2, '0')}</span>${'ABCD'.split('').map(l => `<i>${l}</i>`).join('')}</div>`).join('');
    const gab = itens.map((it, n) => `<span><b>${n + 1}</b> ${LETRAS[it.ordem.indexOf(correta(IDX[it.id]))]}</span>`).join('');
    app.innerHTML = `
      <div class="pi-barra nao-imprimir">
        <a class="btn btn-linha btn-sm" href="#simulado">← Voltar</a>
        <button class="btn btn-ouro" data-acao="imprimir">Imprimir ou salvar em PDF</button>
        <a class="btn btn-linha" href="#impressa/${x.id}/corrigir">Lançar respostas</a>
        <label class="chk"><input type="checkbox" id="pGab" ${x.gab ? 'checked' : ''}> <span>Gabarito no fim</span></label>
        <p class="mudo">Para PDF, escolha "Salvar como PDF" no destino da impressão. Papel A4, sem cabeçalhos do navegador.</p>
      </div>
      <div class="pi-doc">
        <section class="pi-capa">
          <p class="pi-sobre">Treino OAB · simulação da 1ª fase · ${esc(ED.exame || 'Exame de Ordem Unificado')}</p>
          <h1>Caderno de prova</h1>
          <p class="pi-info">${itens.length} questões objetivas · duração: ${fmtMin(x.min)} · gerada em ${fmtDataHora(x.data)} · código ${String(x.id).slice(-6)}</p>
          <div class="pi-campos"><span>Nome: ______________________________________________</span><span>Início: ____:____</span><span>Término: ____:____</span></div>
          <ol class="pi-instr">
            <li>Cada questão tem quatro alternativas e apenas uma correta.</li>
            <li>Marque as respostas na folha de respostas, no fim do caderno. Vale só o que estiver na folha.</li>
            <li>Use caneta azul ou preta e não rasure a folha de respostas.</li>
            <li>Nota mínima para aprovação: ${ED.notaMinima} de ${ED.totalQuestoes} (50%)${itens.length !== ED.totalQuestoes ? `; nesta prova, ${Math.ceil(itens.length * ED.notaMinima / ED.totalQuestoes)} de ${itens.length}` : ''}.</li>
            <li>Ao terminar, lance suas respostas em Simulado → Prova impressa → Lançar respostas para ver a correção comentada.</li>
          </ol>
        </section>
        <section class="pi-qs">${qs}</section>
        <section class="pi-folha"><h2>Folha de respostas</h2><p class="pi-info">Código ${String(x.id).slice(-6)} · preencha completamente a letra escolhida</p><div class="pi-fr">${bolhas}</div></section>
        <section class="pi-gab ${x.gab ? '' : 'oculto'}"><h2>Gabarito</h2><p class="pi-info">Código ${String(x.id).slice(-6)} · não olhe antes de terminar</p><div class="pi-gab-l">${gab}</div></section>
        ${quem ? `<p class="pi-marca">Uso pessoal de ${esc(quem)}</p>` : ''}
      </div>`;
    $('#pGab').onchange = e => { x.gab = e.target.checked; salvar(); $('.pi-gab').classList.toggle('oculto', !x.gab); };
    app.onclick = e => { if (e.target.closest('[data-acao=imprimir]')) window.print(); };
  }
  function vImpressaCorrigir(x) {
    app.dataset.view = 'impressa-corr';
    const itens = x.itens.filter(i => IDX[i.id]);
    const resp = x.resp || (x.resp = itens.map(() => null));
    const desenhar = () => {
      const feitas = resp.filter(v => v != null).length;
      app.innerHTML = `
        <h1 class="titulo">Lançar respostas</h1>
        <p class="mudo">${esc(x.nome)} · código ${String(x.id).slice(-6)} · ${fmtDataHora(x.data)}</p>
        <section class="painel"><p>Toque na letra que você marcou em cada questão. Deixe sem marcar as que ficaram em branco. ${feitas}/${itens.length} lançadas.</p>
          <label>Letras em sequência (opcional)<input type="text" id="seq" placeholder="ex.: ABDCA..." autocomplete="off" style="text-transform:uppercase"></label>
          <div class="lc-grade">${itens.map((_, n) => `<div class="lc-l"><span>${n + 1}</span>${'ABCD'.split('').map((l, p) => `<button class="${resp[n] === p ? 'sel' : ''}" data-l="${n}:${p}">${l}</button>`).join('')}</div>`).join('')}</div>
          <div class="form-col"><label>Tempo gasto (minutos)<input type="number" id="tmin" min="1" max="600" value="${x.tempoMin || x.min}"></label></div>
          <div class="acoes"><button class="btn btn-ouro" data-acao="corr">Corrigir</button><a class="btn btn-linha" href="#impressa/${x.id}">Voltar à prova</a></div>
        </section>`;
      $('#seq').oninput = e => { const v = e.target.value.toUpperCase().replace(/[^A-D\-_ ]/g, ''); v.split('').slice(0, itens.length).forEach((c, n) => { resp[n] = 'ABCD'.includes(c) ? 'ABCD'.indexOf(c) : null; }); $$('.lc-l').forEach((l, n) => l.querySelectorAll('button').forEach((b, p) => b.classList.toggle('sel', resp[n] === p))); };
      $('#tmin').onchange = e => { x.tempoMin = Math.max(1, +e.target.value || x.min); salvar(); };
    };
    desenhar();
    app.onclick = e => {
      const b = e.target.closest('[data-l]');
      if (b) { const [n, p] = b.dataset.l.split(':').map(Number); resp[n] = resp[n] === p ? null : p; salvar(); b.parentNode.querySelectorAll('button').forEach((y, k) => y.classList.toggle('sel', resp[n] === k)); return; }
      if (e.target.closest('[data-acao=corr]')) {
        const br = resp.filter(v => v == null).length;
        if (br && !confirm(`${br} questão(ões) em branco. Corrigir mesmo assim?`)) return;
        const tempo = Math.max(1, +$('#tmin').value || x.min) * 60000;
        const por = {}; let ac = 0;
        const its = itens.map((it, n) => {
          const q = IDX[it.id], orig = resp[n] == null ? null : it.ordem[resp[n]], ok = orig === correta(q);
          const pm = por[q.m] || (por[q.m] = { t: 0, a: 0 }); pm.t++; if (ok) { pm.a++; ac++; }
          if (orig != null) registrar(it.id, ok);
          return { id: it.id, ordem: it.ordem, resp: orig };
        });
        const r = { id: Date.now(), nome: x.nome, data: Date.now(), total: its.length, acertos: ac, brancos: br, tempo, min: x.min, auto: false, por, itens: its };
        S.historico.push(r); if (S.historico.length > 60) S.historico.shift();
        x.corrigida = r.id;
        salvar(); CONT.somar(); USO.somar(0, 0, 1);
        navegar('resultado/' + r.id);
      }
    };
  }
  function vSimRun() {
    app.dataset.view = 'sim';
    const sim = S.simAtual, it = sim.itens[sim.i], q = IDX[it.id];
    const resp = sim.itens.filter(x => x.resp != null).length;
    app.innerHTML = `
      <div class="sim-topo"><div class="sim-nome"><b>${esc(sim.nome)}</b><span class="mudo">${resp}/${sim.total} respondidas${sim.corrigir ? ' · correção na hora' : ''}</span></div><div id="timer" class="timer" title="Tempo restante">--:--:--</div><button class="btn btn-sm btn-ouro" data-acao="entregar">Entregar</button></div>
      <div class="sim-corpo">
        <div class="sim-q">
          <div class="q-num">Questão ${sim.i + 1} de ${sim.total}</div>
          ${q ? (sim.corrigir && it.resp != null ? htmlQuestao(q, it, 'revisao') + (it.resp === correta(q) ? `<div class="coment ok"><p><b>Acertou.</b></p></div>` : htmlComentario(q, it)) : htmlQuestao(q, it, 'sim')) : '<p class="aviso">Esta questão não existe mais no banco.</p>'}
          <div class="nav-q"><button class="btn btn-linha" data-acao="ant" ${sim.i === 0 ? 'disabled' : ''}>← Anterior</button><button class="btn btn-linha ${it.marcada ? 'marcada' : ''}" data-acao="marcar">${it.marcada ? '★ Marcada' : '☆ Marcar (M)'}</button><button class="btn btn-linha" data-acao="prox" ${sim.i === sim.total - 1 ? 'disabled' : ''}>Próxima →</button></div>
        </div>
        <aside class="sim-grade"><h3>Cartão-resposta</h3>
          <div class="grade">${sim.itens.map((x, i) => `<button data-ir="${i}" class="g ${x.resp != null ? 'resp' : ''} ${x.marcada ? 'marc' : ''} ${i === sim.i ? 'atual' : ''}" title="${esc(MAP[IDX[x.id]?.m]?.n || '')}">${i + 1}</button>`).join('')}</div>
          <p class="legenda"><span class="g resp"></span> respondida <span class="g marc"></span> marcada</p>
        </aside>
      </div>`;
    tick();
    app.onclick = async e => {
      const ris = e.target.closest('[data-risca]'), alt = e.target.closest('[data-alt]'), ir = e.target.closest('[data-ir]');
      const a = e.target.closest('[data-acao]')?.dataset.acao;
      if (ris) { toggleRisca(it, +ris.dataset.risca); salvar(); vSimRun(); return; }
      if (alt) { const v = +alt.dataset.alt; if (sim.corrigir) { if (it.resp == null) it.resp = v; } else it.resp = it.resp === v ? null : v; salvar(); vSimRun(); return; }
      if (ir) { sim.i = +ir.dataset.ir; salvar(); vSimRun(); return; }
      if (a === 'ant' && sim.i > 0) { sim.i--; salvar(); vSimRun(); }
      if (a === 'prox' && sim.i < sim.total - 1) { sim.i++; salvar(); vSimRun(); }
      if (a === 'marcar') { it.marcada = !it.marcada; salvar(); vSimRun(); }
      if (a === 'entregar') {
        const brancos = sim.itens.filter(x => x.resp == null).length, marc = sim.itens.filter(x => x.marcada).length;
        const ok = await modal(`<h3>Entregar a prova?</h3><p>${brancos ? `<b>${brancos}</b> questão(ões) em branco. ` : 'Todas respondidas. '}${marc ? `<b>${marc}</b> marcada(s) para revisar.` : ''}</p><p class="mudo">Ainda restam ${fmtRelogio(sim.fim - Date.now())}.</p>`, [{ t: 'Continuar a prova', v: false }, { t: 'Entregar', v: true, cls: 'btn-ouro' }]);
        if (ok) finalizarSimulado(false);
      }
    };
  }
  function tick() {
    const sim = S.simAtual; if (!sim) return;
    const rest = sim.fim - Date.now();
    if (rest <= 0) { finalizarSimulado(true); return; }
    const el = $('#timer');
    if (el) {
      el.textContent = fmtRelogio(rest);
      el.classList.toggle('alerta', rest < 30 * 60000);
      el.classList.toggle('critico', rest < 5 * 60000);
    }
    sim.avisos = sim.avisos || {};
    [[30, 'Faltam 30 minutos.'], [5, 'Faltam 5 minutos. Confira o cartão-resposta.']].forEach(([m, msg]) => {
      if (sim.min > m && rest < m * 60000 && !sim.avisos[m]) { sim.avisos[m] = 1; salvar(); toast(msg); }
    });
  }
  setInterval(tick, 1000);
  function finalizarSimulado(auto) {
    const sim = S.simAtual; if (!sim) return;
    S.simAtual = null;
    const itens = sim.itens.filter(x => IDX[x.id]);
    const por = {}; let ac = 0;
    itens.forEach(x => {
      const q = IDX[x.id], ok = x.resp === correta(q);
      const p = por[q.m] || (por[q.m] = { t: 0, a: 0 }); p.t++;
      if (ok) { p.a++; ac++; }
      if (x.resp != null) registrar(x.id, ok);
    });
    const r = { id: Date.now(), nome: sim.nome, data: Date.now(), total: itens.length, acertos: ac, brancos: itens.filter(x => x.resp == null).length, tempo: Math.min(Date.now(), sim.fim) - sim.inicio, min: sim.min, auto: !!auto, por, itens: itens.map(x => ({ id: x.id, ordem: x.ordem, resp: x.resp })) };
    S.historico.push(r);
    if (S.historico.length > 60) S.historico.shift();
    salvar();
    CONT.somar();
    USO.somar(0, 0, 1);
    navegar('resultado/' + r.id);
  }

  function vResultado() {
    app.dataset.view = 'resultado';
    const id = +location.hash.split('/')[1];
    const r = S.historico.find(h => h.id === id);
    if (!r) { app.innerHTML = '<p class="mudo">Resultado não encontrado.</p>'; return; }
    const f = r.total ? r.acertos / r.total : 0, ap = f >= ED.notaMinima / ED.totalQuestoes;
    const corte = Math.ceil(r.total * ED.notaMinima / ED.totalQuestoes);
    app.innerHTML = `
      ${r.auto ? '<div class="aviso">O tempo acabou e a prova foi entregue automaticamente.</div>' : ''}
      <section class="res-topo ${ap ? 'ap' : 'rep'}">
        <div><p class="sobre">${esc(r.nome)} · ${fmtDataHora(r.data)}</p><h1>${r.acertos} de ${r.total} <small>(${pct(r.acertos, r.total)}%)</small></h1>
        <p>${ap ? `Passou da linha de corte (${corte} acertos). Na prova real, estaria aprovado na 1ª fase.` : `Faltaram ${corte - r.acertos} acerto(s) para a linha de corte (${corte}).`}</p></div>
        <div class="res-info"><p>Tempo usado<b>${fmtRelogio(r.tempo)}</b><small>de ${fmtMin(r.min)}</small></p><p>Em branco<b>${r.brancos}</b></p><p>Por questão<b>${fmtRelogio(r.tempo / Math.max(1, r.total))}</b></p></div>
      </section>
      <section class="painel"><h2>Desempenho por matéria</h2><table class="tab"><thead><tr><th>Matéria</th><th>Acertos</th><th>Aproveitamento</th></tr></thead><tbody>${MAT.filter(m => r.por[m.k]).map(m => { const p = r.por[m.k]; return `<tr><td>${esc(m.n)}</td><td>${p.a}/${p.t}</td><td>${barra(p.a / p.t)}</td></tr>`; }).join('')}</tbody></table></section>
      <section class="painel"><div class="painel-topo"><h2>Correção comentada</h2><select id="fr"><option value="erradas">Erradas e em branco</option><option value="todas">Todas</option><option value="certas">Só as certas</option></select></div><div id="lista-rev"></div></section>
      <div class="nav-q"><a class="btn btn-linha" href="#simulado">Novo simulado</a><button class="btn btn-linha" data-acao="refazer-sim">Refazer este simulado</button>${r.total - r.acertos ? `<button class="btn btn-ouro" data-acao="treinar">Treinar as ${r.total - r.acertos} que errei</button>` : ''}</div>`;
    const pintar = () => {
      const fv = $('#fr').value;
      const lista = r.itens.map((x, i) => ({ x, i, q: IDX[x.id] })).filter(o => o.q).filter(o => { const ok = o.x.resp === correta(o.q); return fv === 'todas' || (fv === 'erradas' ? !ok : ok); });
      $('#lista-rev').innerHTML = lista.map(o => { const ok = o.x.resp === correta(o.q); return `<details class="rev"><summary><span class="n ${ok ? 'n-ok' : 'n-nok'}">${o.i + 1}</span><span class="rev-m">${esc(MAP[o.q.m].n)}</span><span class="rev-e">${esc(resumo(o.q.e))}</span></summary>${htmlQuestao(o.q, o.x, 'revisao')}${htmlComentario(o.q, o.x)}</details>`; }).join('') || '<p class="mudo">Nada nesta lista.</p>';
    };
    pintar();
    $('#fr').onchange = pintar;
    app.onclick = e => {
      if (e.target.closest('[data-acao=refazer-sim]')) { if (confirm('Refazer este simulado com as mesmas questões e o mesmo tempo? As alternativas mudam de ordem.')) refazerSimulado(r); return; }
      if (e.target.closest('[data-acao=treinar]')) iniciarSessao(r.itens.filter(x => IDX[x.id] && x.resp !== correta(IDX[x.id])).map(x => IDX[x.id]));
    };
  }

  /* ---------- CADERNO DE ERROS ---------- */
  function vErros() {
    app.dataset.view = 'erros';
    const errs = BANCO.filter(q => S.stats[q.id]?.u === 0);
    app.innerHTML = `
      <h1 class="titulo">Caderno de erros</h1>
      <p class="mudo">Questões que você errou na última vez que respondeu. Quando acertar de novo, ela sai daqui.</p>
      ${(() => { const v = revVencidas().length, f = revFuturas(); return `<section class="painel rev-esp"><div><h2>Revisão espaçada</h2><p class="mudo">A questão errada volta no dia seguinte. Acertou, volta em 3 dias. Acertou de novo, sai da fila.</p><p>${v ? `<b>${v}</b> para revisar hoje` : 'Nada para revisar hoje'} · ${f.amanha} amanhã · ${f.depois} nos próximos dias</p></div>${v ? '<button class="btn btn-ouro" data-acao="revisar">Revisar as de hoje</button>' : ''}</section>`; })()}
      ${errs.length ? `<section class="painel form-linha"><label>Matéria<select id="fm"><option value="">Todas (${errs.length})</option>${MAT.map(m => { const n = errs.filter(q => q.m === m.k).length; return n ? `<option value="${m.k}">${esc(m.n)} (${n})</option>` : ''; }).join('')}</select></label><button class="btn btn-ouro" data-acao="refazer">Refazer estas questões</button></section><div id="lista-err"></div>` : '<section class="painel"><p class="mudo">Nenhum erro pendente. Ou você ainda não começou, ou está indo muito bem.</p></section>'}`;
    app.onclick = e => { if (e.target.closest('[data-acao=revisar]')) { sessao = null; iniciarSessao(priorizar(revVencidas())); } };
    if (!errs.length) return;
    const filtradas = () => { const m = $('#fm').value; return errs.filter(q => !m || q.m === m); };
    const pintar = () => {
      $('#lista-err').innerHTML = filtradas().map(q => { const it = { ordem: q.a.map((_, i) => i), resp: null }; return `<details class="rev"><summary><span class="rev-m">${esc(MAP[q.m].n)}</span><span class="rev-e">${esc(resumo(q.e))}</span></summary>${htmlQuestao(q, it, 'revisao')}${htmlComentario(q, Object.assign(it, { resp: -1 })).replace('Errou.', 'Revisão.')}</details>`; }).join('');
    };
    pintar();
    $('#fm').onchange = pintar;
    app.onclick = e => { if (e.target.closest('[data-acao=revisar]')) { sessao = null; iniciarSessao(priorizar(revVencidas())); } else if (e.target.closest('[data-acao=refazer]')) iniciarSessao(priorizar(filtradas())); };
  }

  /* ---------- DESEMPENHO ---------- */
  function grafico(hist) {
    if (hist.length < 2) return '';
    const W = 640, H = 180, p = 28, n = hist.length;
    const x = i => p + i * (W - 2 * p) / (n - 1), y = v => H - p - v * (H - 2 * p);
    const pts = hist.map((h, i) => `${x(i)},${y(h.acertos / h.total)}`).join(' ');
    return `<svg viewBox="0 0 ${W} ${H}" class="graf" role="img" aria-label="Evolução dos simulados">
      <line x1="${p}" x2="${W - p}" y1="${y(.5)}" y2="${y(.5)}" class="g-corte"/><text x="${W - p}" y="${y(.5) - 6}" text-anchor="end" class="g-txt">linha de corte 50%</text>
      <line x1="${p}" x2="${W - p}" y1="${y(0)}" y2="${y(0)}" class="g-eixo"/>
      <polyline points="${pts}" class="g-linha"/>
      ${hist.map((h, i) => `<circle cx="${x(i)}" cy="${y(h.acertos / h.total)}" r="5" class="g-pt" data-tip="${esc(h.nome)} · ${fmtDataHora(h.data)}<br><b>${pct(h.acertos, h.total)}%</b> (${h.acertos} de ${h.total})"></circle>`).join('')}
    </svg>`;
  }
  const diaMs = 86400000;
  const hojeIni = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); };
  const fmtDiaCurto = k => { const [, m, d] = k.split('-'); return `${d}/${m}`; };
  /* soma o diário entre dois instantes (início incluído, fim excluído) */
  function somaDiario(ini, fim) {
    const r = { t: 0, a: 0, m: {}, o: [0, 0], dias: 0 };
    for (const k in S.diario) {
      const ms = new Date(k + 'T12:00:00').getTime(); if (ms < ini || ms >= fim) continue;
      const d = S.diario[k]; r.t += d.t; r.a += d.a; r.o[0] += d.o[0]; r.o[1] += d.o[1]; if (d.t) r.dias++;
      for (const m in d.m) { const x = r.m[m] || (r.m[m] = [0, 0]); x[0] += d.m[m][0]; x[1] += d.m[m][1]; }
    }
    return r;
  }
  function sequenciaDias() {
    let n = 0, t = hojeIni();
    if (!S.diario[chaveDia(t)]) t -= diaMs; // ainda não estudou hoje: conta a partir de ontem
    while (S.diario[chaveDia(t)]) { n++; t -= diaMs; }
    return n;
  }
  const seta = (pp, n) => {
    if (n < 10 || pp == null) return '<span class="tend tend-0" title="Poucas respostas para comparar">—</span>';
    if (Math.abs(pp) < 3) return `<span class="tend tend-0" title="Estável">→ ${pp > 0 ? '+' : ''}${pp} pp</span>`;
    return pp > 0 ? `<span class="tend tend-up" title="Melhorou">▲ +${pp} pp</span>` : `<span class="tend tend-down" title="Piorou">▼ ${pp} pp</span>`;
  };
  const largGraf = () => Math.max(320, Math.min(680, (app.clientWidth || 680) - 48));
  function grafDiario(dias) {
    const W = largGraf(), H = 200, pe = 34, pd = 10, pt = 12, pb = 26, n = dias.length;
    const max = Math.max(4, ...dias.map(d => d.t)), passo = Math.ceil(max / 4);
    const topo = passo * 4, bw = (W - pe - pd) / n, larg = Math.max(2, Math.min(18, bw - 3));
    const y = v => H - pb - v * (H - pt - pb) / topo;
    const grade = [0, 1, 2, 3, 4].map(i => `<line x1="${pe}" x2="${W - pd}" y1="${y(i * passo)}" y2="${y(i * passo)}" class="${i ? 'g-grade' : 'g-eixo'}"/><text x="${pe - 6}" y="${y(i * passo) + 4}" text-anchor="end" class="g-txt">${i * passo}</text>`).join('');
    const cada = Math.ceil(n / Math.max(3, Math.floor(W / 80)));
    const barras = dias.map((d, i) => {
      const cx = pe + i * bw + bw / 2, x0 = cx - larg / 2, e = d.t - d.a;
      const ya = y(d.a), ye = y(d.t), r = Math.min(4, larg / 2);
      const tip = `<b>${fmtDiaCurto(d.k)}</b><br>${d.t ? `${d.a} acerto(s) · ${e} erro(s)<br>${pct(d.a, d.t)}% de aproveitamento` : 'sem estudo'}`;
      let g = '';
      if (d.a) g += `<rect x="${x0}" y="${ya}" width="${larg}" height="${y(0) - ya}" rx="${e ? 0 : r}" class="g-ok"/>`;
      if (e) g += `<rect x="${x0}" y="${ye}" width="${larg}" height="${Math.max(0, ya - ye - (d.a ? 2 : 0))}" rx="${r}" class="g-nok"/>`;
      const lbl = (i % cada === 0 && n - 1 - i >= cada / 2) || i === n - 1 ? `<text x="${cx}" y="${H - 8}" text-anchor="middle" class="g-txt">${fmtDiaCurto(d.k)}</text>` : '';
      return `<g>${g}<rect x="${pe + i * bw}" y="${pt}" width="${bw}" height="${H - pt - pb}" class="g-hit" data-tip="${tip}"/>${lbl}</g>`;
    }).join('');
    return `<svg viewBox="0 0 ${W} ${H}" class="graf" role="img" aria-label="Questões respondidas por dia, acertos e erros">${grade}${barras}</svg>`;
  }
  function grafTendencia(dias) {
    /* aproveitamento acumulado dos últimos 7 dias, ponto a ponto */
    const pts = dias.map((d, i) => { let t = 0, a = 0; for (let j = Math.max(0, i - 6); j <= i; j++) { t += dias[j].t; a += dias[j].a; } return { k: d.k, t, a, v: t ? a / t : null }; });
    const validos = pts.filter(p => p.v != null && p.t >= 5);
    if (validos.length < 2) return '<p class="mudo">A linha de tendência aparece depois de alguns dias com pelo menos 5 respostas na semana.</p>';
    const W = largGraf(), H = 170, pe = 34, pd = 10, pt = 12, pb = 26, n = dias.length;
    const x = i => pe + (i + .5) * (W - pe - pd) / n, y = v => H - pb - v * (H - pt - pb);
    const grade = [0, .25, .5, .75, 1].map(v => `<line x1="${pe}" x2="${W - pd}" y1="${y(v)}" y2="${y(v)}" class="${v ? (v === .5 ? 'g-corte' : 'g-grade') : 'g-eixo'}"/><text x="${pe - 6}" y="${y(v) + 4}" text-anchor="end" class="g-txt">${v * 100}%</text>`).join('');
    let caminho = '', ant = false;
    pts.forEach((p, i) => { if (p.v != null && p.t >= 5) { caminho += `${ant ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.v).toFixed(1)} `; ant = true; } else ant = false; });
    const ult = pts.map((p, i) => ({ p, i })).filter(o => o.p.v != null && o.p.t >= 5).pop();
    return `<svg viewBox="0 0 ${W} ${H}" class="graf" role="img" aria-label="Tendência do aproveitamento, média dos últimos 7 dias">${grade}
      <text x="${W - pd}" y="${y(.5) - 6}" text-anchor="end" class="g-txt">corte 50%</text>
      <path d="${caminho}" class="g-linha"/>
      <circle cx="${x(ult.i)}" cy="${y(ult.p.v)}" r="5" class="g-pt"/>
      ${pts.map((p, i) => p.v != null && p.t >= 5 ? `<rect x="${x(i) - (W - pe - pd) / n / 2}" y="${pt}" width="${(W - pe - pd) / n}" height="${H - pt - pb}" class="g-hit" data-tip="<b>${fmtDiaCurto(p.k)}</b><br>últimos 7 dias: <b>${Math.round(p.v * 100)}%</b><br>${p.a} de ${p.t} respostas"/>` : '').join('')}
    </svg>`;
  }
  let periodoDesemp = 30;
  function vDesempenho() {
    app.dataset.view = 'desempenho';
    if (!S.diario) { app.innerHTML = '<h1 class="titulo">Desempenho</h1><p class="mudo">Carregando…</p>'; return; }
    const P = periodoDesemp, hoje = hojeIni(), fim = hoje + diaMs;
    const chaves = Object.keys(S.diario).sort();
    const primeiro = chaves.length ? new Date(chaves[0] + 'T00:00:00').getTime() : hoje;
    const ini = P ? fim - P * diaMs : Math.min(primeiro, hoje - 6 * diaMs);
    const atual = somaDiario(ini, fim), anterior = P ? somaDiario(ini - P * diaMs, ini) : null;
    const g = resumoGeral(), pm = porMateria();
    const ppAtual = atual.t ? pct(atual.a, atual.t) : null, ppAnt = anterior && anterior.t ? pct(anterior.a, anterior.t) : null;
    const delta = ppAtual != null && ppAnt != null && anterior.t >= 10 ? ppAtual - ppAnt : null;
    /* nota estimada: peso de cada matéria na prova × aproveitamento geral nela */
    let nota = 0, cobertas = 0;
    MAT.forEach(m => { const x = pm[m.k]; if (x.t) { nota += m.q * x.a / x.t; cobertas += m.q; } });
    const notaTxt = cobertas ? Math.round(nota + (ED.totalQuestoes - cobertas) * (g.t ? g.a / g.t : 0)) : null;
    /* tendência por matéria: últimos 14 dias contra tudo antes */
    const rec = somaDiario(fim - 14 * diaMs, fim), velho = somaDiario(0, fim - 14 * diaMs);
    const linhas = MAT.map(m => {
      const x = pm[m.k], ap = x.t ? x.a / x.t : null;
      const r = rec.m[m.k], v = velho.m[m.k];
      const tend = r && v && r[0] >= 5 && v[0] >= 5 ? Math.round((r[1] / r[0] - v[1] / v[0]) * 100) : null;
      const prio = m.q * (ap == null ? 0.6 : 1 - ap) * (x.vistas < 5 ? 1.15 : 1);
      return { m, x, ap, tend, nRec: r ? r[0] : 0, prio };
    });
    const ordem = sessionStorage.getItem('desOrdem') || 'prio';
    const ord = linhas.slice().sort(ordem === 'prova' ? (a, b) => MAP[a.m.k].ordem - MAP[b.m.k].ordem : ordem === 'aprov' ? (a, b) => (a.ap ?? 2) - (b.ap ?? 2) : (a, b) => b.prio - a.prio);
    const foco = linhas.slice().sort((a, b) => b.prio - a.prio).slice(0, 3);
    const fortes = linhas.filter(l => l.ap != null && l.x.t >= 10).sort((a, b) => b.ap - a.ap).slice(0, 3);
    const dias = []; for (let t = ini; t < fim; t += diaMs) { const k = chaveDia(t), d = S.diario[k]; dias.push({ k, t: d ? d.t : 0, a: d ? d.a : 0 }); }
    const diasMostrados = dias.slice(-Math.min(dias.length, 90));
    const oficiais = BANCO.filter(q => q.custom && (q.p || q.ord)), oSt = oficiais.reduce((r, q) => { const s = S.stats[q.id]; if (s) { r.t += s.t; r.a += s.a; } return r; }, { t: 0, a: 0 });
    const sSt = { t: g.t - oSt.t, a: g.a - oSt.a };
    const nomeP = P ? `últimos ${P} dias` : 'todo o período';
    app.innerHTML = `
      <h1 class="titulo">Desempenho</h1>
      <div class="filtro-per" role="group" aria-label="Período">${[[7, '7 dias'], [30, '30 dias'], [90, '90 dias'], [0, 'Tudo']].map(([v, t]) => `<button class="chip ${v === P ? 'on' : ''}" data-per="${v}">${t}</button>`).join('')}</div>
      ${S.diarioAprox ? '<p class="nota">O histórico diário anterior a hoje foi reconstruído pela data da última resposta de cada questão. Daqui para frente, cada resposta fica registrada no dia em que foi dada.</p>' : ''}
      <section class="cards">
        ${card('Respondidas', atual.t.toLocaleString('pt-BR'), nomeP)}
        <div class="card"><span>Acertos</span><b class="c-ok">${atual.a.toLocaleString('pt-BR')}</b><small>${nomeP}</small></div>
        <div class="card"><span>Erros</span><b class="c-nok">${(atual.t - atual.a).toLocaleString('pt-BR')}</b><small>${nomeP}</small></div>
        <div class="card"><span>Aproveitamento</span><b>${ppAtual != null ? ppAtual + '%' : '—'}</b><small>${delta != null ? `${seta(delta, 99)} contra os ${P} dias anteriores` : 'sem período anterior para comparar'}</small></div>
        <div class="card"><span>Sequência</span><b>${sequenciaDias()} dia(s)</b><small>${atual.dias} dia(s) com estudo no período</small></div>
        <div class="card card-nota"><span>Nota estimada na prova</span><b>${notaTxt != null ? notaTxt + '/80' : '—'}</b><small>${notaTxt != null ? (notaTxt >= 40 ? 'acima' : 'abaixo') + ' do corte de 40 acertos · pelo peso de cada matéria' : 'responda questões para estimar'}</small></div>
      </section>
      <section class="painel"><h2>Acertos e erros por dia</h2>
        <div class="legenda"><span><i class="lg lg-ok"></i>Acertos</span><span><i class="lg lg-nok"></i>Erros</span></div>
        ${atual.t ? grafDiario(diasMostrados) : '<p class="mudo">Nenhuma resposta neste período.</p>'}
        ${atual.t ? `<details class="tab-ver"><summary>Ver em tabela</summary><div class="tab-rol"><table class="tab"><thead><tr><th>Dia</th><th>Respondidas</th><th>Acertos</th><th>Erros</th><th>Aproveitamento</th></tr></thead><tbody>${dias.filter(d => d.t).reverse().map(d => `<tr><td>${fmtDiaCurto(d.k)}</td><td>${d.t}</td><td>${d.a}</td><td>${d.t - d.a}</td><td>${pct(d.a, d.t)}%</td></tr>`).join('')}</tbody></table></div></details>` : ''}
      </section>
      <section class="painel"><h2>Tendência do aproveitamento</h2><p class="mudo">Cada ponto é o aproveitamento somado dos 7 dias anteriores. Acima da linha dourada, você estaria aprovado.</p>${grafTendencia(diasMostrados)}</section>
      <section class="duas-col">
        <section class="painel"><h2>Onde focar agora</h2><p class="mudo">Matérias que mais podem render pontos: peso na prova × o quanto ainda erra.</p>
          <ol class="foco">${foco.map(l => `<li><div><b>${esc(l.m.n)}</b><small>${l.m.q} questões na prova · ${l.ap == null ? 'ainda não estudada' : pct(l.x.a, l.x.t) + '% de acerto'}</small></div><button class="btn btn-sm btn-ouro" data-estudar="${l.m.k}">Estudar</button></li>`).join('')}</ol></section>
        <section class="painel"><h2>Pontos fortes</h2>${fortes.length ? `<ol class="foco">${fortes.map(l => `<li><div><b>${esc(l.m.n)}</b><small>${pct(l.x.a, l.x.t)}% de acerto em ${l.x.t} respostas</small></div></li>`).join('')}</ol>` : '<p class="mudo">Aparecem quando você tiver pelo menos 10 respostas numa matéria.</p>'}
          <h2 class="sub">Por origem da questão</h2>
          <div class="orig-lin"><span>Provas oficiais da OAB</span>${oSt.t ? barra(oSt.a / oSt.t) + `<small class="mudo"> ${oSt.t} resp.</small>` : '<span class="mudo">—</span>'}</div>
          <div class="orig-lin"><span>Questões do simulador</span>${sSt.t ? barra(sSt.a / sSt.t) + `<small class="mudo"> ${sSt.t} resp.</small>` : '<span class="mudo">—</span>'}</div>
        </section>
      </section>
      <section class="painel"><div class="painel-cab"><h2>Por matéria</h2><label class="ord">Ordenar<select id="desOrd"><option value="prio" ${ordem === 'prio' ? 'selected' : ''}>Prioridade</option><option value="aprov" ${ordem === 'aprov' ? 'selected' : ''}>Menor aproveitamento</option><option value="prova" ${ordem === 'prova' ? 'selected' : ''}>Ordem da prova</option></select></label></div>
        <p class="mudo">Acertos e erros somam todo o histórico. A tendência compara os últimos 14 dias com o que veio antes.</p>
        <div class="tab-rol"><table class="tab tab-mat"><thead><tr><th>Matéria</th><th>Na prova</th><th>Vistas</th><th>Acertos</th><th>Erros</th><th>Aproveitamento</th><th>Tendência</th><th></th></tr></thead><tbody>
        ${ord.map(l => `<tr><td>${esc(l.m.n)}</td><td>${l.m.q}</td><td>${l.x.vistas}/${l.x.total}</td><td class="c-ok">${l.x.a}</td><td class="c-nok">${l.x.t - l.x.a}</td><td>${l.x.t ? barra(l.ap) : '<span class="mudo">—</span>'}</td><td>${seta(l.tend, l.nRec)}</td><td><button class="lnk" data-estudar="${l.m.k}">estudar</button>${l.x.erradas ? ` · <a class="lnk" href="#erros">${l.x.erradas} erro(s)</a>` : ''}</td></tr>`).join('')}
        </tbody></table></div></section>
      <section class="painel"><h2>Simulados</h2>${S.historico.length ? grafico(S.historico) + tabelaHist(S.historico.slice().reverse()) : '<p class="mudo">Nenhum simulado feito ainda.</p>'}</section>
      <div id="tip" class="tip" role="tooltip" hidden></div>`;
    app.onclick = e => {
      const t = e.target.closest('[data-estudar]'); if (t) { preSel = [t.dataset.estudar]; sessao = null; navegar('estudar'); return; }
      const p = e.target.closest('[data-per]'); if (p) { periodoDesemp = +p.dataset.per; vDesempenho(); }
    };
    $('#desOrd').onchange = e => { sessionStorage.setItem('desOrdem', e.target.value); vDesempenho(); };
    const tip = $('#tip');
    app.onmousemove = e => {
      const alvo = e.target.closest('[data-tip]');
      if (!alvo) { tip.hidden = true; return; }
      tip.innerHTML = alvo.dataset.tip; tip.hidden = false;
      const w = tip.offsetWidth, x = Math.min(window.innerWidth - w - 8, e.clientX + 14);
      tip.style.left = x + 'px'; tip.style.top = (e.clientY - tip.offsetHeight - 12) + 'px';
    };
    app.onmouseleave = () => { tip.hidden = true; };
  }

  /* ---------- EDITAL ---------- */
  function vEdital() {
    app.dataset.view = 'edital';
    const soma = MAT.reduce((s, m) => s + m.q, 0);
    const eticaGrupo = MAT.filter(m => ['etica', 'dh', 'filosofia'].includes(m.k)).reduce((s, m) => s + m.q, 0);
    app.innerHTML = `
      <h1 class="titulo">Regras do edital</h1>
      <section class="painel"><p><b>${esc(ED.exame)}</b> · edital de abertura publicado em ${fmtData(ED.publicacao)}.</p>
        <p class="mudo">Sempre confira se saiu edital mais novo ou retificação no site oficial da FGV antes de confiar nestas regras.</p>
        <div class="grupo-bt"><a class="btn btn-sm btn-ouro" href="${ED.linkEdital}" target="_blank" rel="noopener">Abrir edital (PDF)</a><a class="btn btn-sm btn-linha" href="${ED.linkFGV}" target="_blank" rel="noopener">Site da FGV</a></div></section>
      <section class="painel"><h2>Prova objetiva</h2><ul class="regras">${ED.regras.map(([n, t]) => `<li><span class="item">item ${n}</span>${esc(t)}</li>`).join('')}</ul>
        <p class="nota">Data de corte da legislação: normas que entraram em vigor depois de ${fmtData(ED.corteLegislacao)} não entram nesta prova.</p></section>
      <section class="painel"><h2>Distribuição usada nos simulados</h2>
        <p class="mudo">O edital lista as disciplinas mas não fixa quantas questões cada uma terá. O simulado completo segue o padrão das últimas provas da FGV, que soma ${soma} questões. Ética, Direitos Humanos e Filosofia juntas dão ${eticaGrupo} questões (${pct(eticaGrupo, soma)}%), dentro do mínimo de 15% do item 3.4.1.1.</p>
        <div class="tab-rol"><table class="tab"><thead><tr><th>Ordem</th><th>Disciplina</th><th>Questões</th></tr></thead><tbody>${(() => { let ini = 1; return MAT.map(m => { const r = `<tr><td>${ini}${m.q > 1 ? '–' + (ini + m.q - 1) : ''}</td><td>${esc(m.n)}</td><td>${m.q}</td></tr>`; ini += m.q; return r; }).join(''); })()}</tbody></table></div></section>`;
  }

  /* ---------- CONFIGURAÇÕES ---------- */
  function baixar(nome, obj) {
    const b = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = nome;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  function lerArquivo(input) {
    return new Promise((res, rej) => { const f = input.files[0]; if (!f) return rej(new Error('Nenhum arquivo')); const r = new FileReader(); r.onload = () => { try { res(JSON.parse(r.result)); } catch (e) { rej(new Error('O arquivo não é um JSON válido.')); } }; r.readAsText(f); });
  }
  function hash(s) { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36); }
  function vConfig() {
    app.dataset.view = 'config';
    app.innerHTML = `
      <h1 class="titulo">Configurações</h1>
      ${window.ACESSO ? `<section class="painel"><h2>Sua conta</h2><p class="mudo">Conectado como <b>${esc(window.ACESSO.perfil?.email || '')}</b>${window.ACESSO.admin ? ' (administrador)' : ''}.</p><button class="btn btn-linha" data-acao="sair">Sair da conta</button></section>` : ''}
      <section class="painel"><h2>Prova</h2><div class="form-linha">
        <label>Data da prova<input type="date" id="cData" value="${S.config.dataProva}"></label>
        <label class="chk"><input type="checkbox" id="cEmb" ${S.config.embaralhar ? 'checked' : ''}> Embaralhar a ordem das alternativas</label>
        <button class="btn btn-ouro" data-acao="salvar">Salvar</button></div></section>
      <section class="painel"><h2>Progresso e backup</h2>
        <p id="nuvem-status">${NUVEM.status()}</p>
        <p class="mudo">As questões da FGV importadas ficam só neste aparelho: em outro, importe o arquivo de novo. O backup em arquivo continua disponível.</p>
        <div class="grupo-bt"><button class="btn btn-linha" data-acao="exportar">Exportar progresso</button><label class="btn btn-linha">Importar progresso<input type="file" id="fBackup" accept=".json,application/json" hidden></label></div></section>
      <section class="painel"><h2>Questões extras</h2>
        <p class="mudo">Importe um arquivo JSON com mais questões (formato no README e no modelo). Hoje há <b>${(S.custom || []).length}</b> questão(ões) importada(s). Não há limite fixo: o espaço cresce conforme você importa.</p><p class="mudo" id="espaco"></p>
        <div class="grupo-bt"><button class="btn btn-linha" data-acao="modelo">Baixar modelo</button><label class="btn btn-linha">Importar questões<input type="file" id="fQuest" accept=".json,application/json" hidden></label>${(S.custom || []).length ? '<button class="btn btn-linha" data-acao="limparCustom">Remover importadas</button>' : ''}</div></section>
      <section class="painel perigo"><h2>Zerar tudo</h2><p class="mudo">Apaga estatísticas, caderno de erros e histórico de simulados deste navegador.</p><button class="btn btn-perigo" data-acao="zerar">Zerar progresso</button></section>`;
    infoEspaco().then(h => { const el = $('#espaco'); if (el) el.innerHTML = h; });
    app.onclick = async e => {
      const a = e.target.closest('[data-acao]')?.dataset.acao;
      if (a === 'sair') return window.ACESSO.sair();
      if (a === 'salvar') { S.config.dataProva = $('#cData').value || ED.dataProva; S.config.embaralhar = $('#cEmb').checked; salvar(); toast('Configurações salvas.'); }
      if (a === 'exportar') baixar(`oab-progresso-${new Date().toISOString().slice(0, 10)}.json`, S);
      if (a === 'modelo') baixar('modelo-questoes.json', [{ m: 'civil', e: 'Enunciado da questão.', a: ['Alternativa correta (sempre a primeira)', 'Errada 1', 'Errada 2', 'Errada 3'], x: 'Comentário explicando o gabarito.', f: 'CC, art. 000' }]);
      if (a === 'limparCustom') { if (await modal('<h3>Remover questões importadas?</h3>', [{ t: 'Cancelar', v: false }, { t: 'Remover', v: true, cls: 'btn-perigo' }])) { S.custom = []; salvar(); montarBanco(); vConfig(); } }
      if (a === 'zerar') { if (await modal('<h3>Zerar todo o progresso?</h3><p>Não dá para desfazer. Exporte um backup antes se quiser guardar.</p>', [{ t: 'Cancelar', v: false }, { t: 'Zerar', v: true, cls: 'btn-perigo' }])) { const c = S.config, cu = S.custom; S = estadoPadrao(); S.config = c; S.custom = cu; S.zerado = Date.now(); S.dono = window.ACESSO?.uid; salvar(); NUVEM.enviar(); sessao = null; toast('Progresso zerado.'); vConfig(); } }
    };
    $('#fBackup').onchange = async e => {
      try { const o = await lerArquivo(e.target); if (!o || typeof o !== 'object' || !o.stats) throw new Error('Esse arquivo não parece um backup do app.'); { const cu = S.custom; S = mesclar(S, o); S.custom = cu; S.dono = window.ACESSO?.uid; } salvar(); montarBanco(); toast('Progresso importado.'); vConfig(); }
      catch (err) { toast(err.message); }
    };
    $('#fQuest').onchange = async e => {
      try {
        const lista = await lerArquivo(e.target);
        if (!Array.isArray(lista)) throw new Error('O arquivo deve conter uma lista [ ... ] de questões.');
        const ok = [], ruins = [];
        lista.forEach((q, i) => {
          if (q && MAP[q.m] && typeof q.e === 'string' && Array.isArray(q.a) && q.a.length >= 2 && q.a.every(s => typeof s === 'string')) ok.push({ id: 'custom-' + hash(q.m + q.e), m: q.m, e: q.e, a: q.a, c: Number.isInteger(q.c) ? q.c : 0, x: q.x || '', f: q.f || '', o: typeof q.o === 'string' ? q.o : '', p: typeof q.p === 'string' ? q.p : '', n: Number.isInteger(q.n) ? q.n : 0, ord: Number.isInteger(q.ord) ? q.ord : 0 });
          else ruins.push(i + 1);
        });
        const pos = new Map((S.custom || []).map((q, i) => [q.id, i]));
        S.custom = (S.custom || []).slice();
        let novas = 0, atualizadas = 0;
        ok.forEach(q => { if (pos.has(q.id)) { S.custom[pos.get(q.id)] = q; atualizadas++; } else { S.custom.push(q); novas++; } });
        await pedirPersistencia(); salvar(); montarBanco();
        toast(`${novas} questão(ões) nova(s)${atualizadas ? `, ${atualizadas} atualizada(s)` : ''}${ruins.length ? `; ${ruins.length} ignorada(s) por formato inválido` : ''}.`);
        vConfig();
      } catch (err) { toast(err.message); }
    };
  }

  /* ---------- teclado ---------- */
  document.addEventListener('keydown', e => {
    if (e.target.matches('input,select,textarea') || e.ctrlKey || e.metaKey || e.altKey || $('.modal-fundo')) return;
    const v = app.dataset.view; if (v !== 'estudo' && v !== 'sim') return;
    const k = e.key.toLowerCase();
    let pos = 'abcd'.indexOf(k); if (pos < 0) pos = '1234'.indexOf(k);
    if (pos >= 0 && k.length === 1) { const b = $$('.alts .alt')[pos]; if (b && !b.disabled) { b.click(); e.preventDefault(); } return; }
    if (k === 'enter' || k === 'arrowright') { $('[data-acao=prox]')?.click(); e.preventDefault(); }
    if (k === 'arrowleft') $('[data-acao=ant]')?.click();
    if (k === 'm' && v === 'sim') $('[data-acao=marcar]')?.click();
  });

  (async () => {
    try {
      const c = await IDB.ler('custom');
      if (Array.isArray(c)) S.custom = c;
      else if ((S.custom || []).length) await IDB.gravar('custom', S.custom); // migra do localStorage
      customSalvo = S.custom; salvar();
    } catch (e) { /* sem IndexedDB: segue com o que houver */ }
    NUVEM.iniciar(); salvar();
    montarBanco(); garantirDiario(); garantirRevisao(); render();
  })();
})();

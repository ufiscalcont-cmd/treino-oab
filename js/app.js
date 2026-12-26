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
    try { const c = S.custom; S.custom = undefined; localStorage.setItem(LS, JSON.stringify(S)); S.custom = c; } catch (e) { /* ignora */ }
    if (S.custom !== customSalvo) { customSalvo = S.custom; IDB.gravar('custom', S.custom || []).catch(() => toast('Não consegui guardar as questões importadas neste navegador.')); }
  }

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
    USO.somar(1, ok ? 1 : 0, 0);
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
  const card = (t, v) => `<div class="card"><span>${t}</span><b>${v}</b></div>`;
  const resumo = (s, n = 95) => s.length > n ? s.slice(0, n).trim() + '…' : s;
  const texto = s => esc(s).replace(/\n/g, '<br>');
  const diasAte = () => Math.ceil((new Date(S.config.dataProva + 'T13:00:00-03:00') - new Date()) / 86400000);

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
  const rotas = { inicio: vInicio, estudar: vEstudar, simulado: vSimulado, resultado: vResultado, erros: vErros, desempenho: vDesempenho, edital: vEdital, config: vConfig, admin: vAdmin };
  function navegar(r) { if (location.hash === '#' + r) render(); else location.hash = r; }
  function render() {
    const r = (location.hash.slice(1) || 'inicio').split('/')[0];
    $$('.nav a').forEach(a => a.classList.toggle('ativo', a.dataset.r === r));
    app.onclick = null; app.oninput = null;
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
      </section>`;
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
    app.onclick = e => {
      const t = e.target.closest('[data-estudar]');
      if (t) { preSel = [t.dataset.estudar]; sessao = null; navegar('estudar'); }
    };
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
      <section class="painel">
        <div class="painel-topo"><h2>Matérias</h2><div class="grupo-bt"><button class="btn btn-sm btn-linha" data-acao="todas">Todas</button><button class="btn btn-sm btn-linha" data-acao="nenhuma">Nenhuma</button></div></div>
        <div class="grade-mat">${MAT.map(m => { const x = pm[m.k]; return `<label class="mat"><input type="checkbox" name="mat" value="${m.k}" ${sel.has(m.k) ? 'checked' : ''}><span class="mat-n">${esc(m.n)} <small>(${m.q} na prova)</small></span><span class="mat-i">${x.total} no banco · ${x.t ? pct(x.a, x.t) + '% de acerto' : 'não iniciada'}${x.erradas ? ` · ${x.erradas} a revisar` : ''}</span></label>`; }).join('')}</div>
      </section>
      <section class="painel form-linha">
        <label>Origem das questões<select id="origem">${(() => { const no = BANCO.filter(ehOficial).length, ns = BANCO.filter(ehSimulador).length, sv = sessionStorage.getItem('estOrigem') || 'ambas'; return [['ambas', `Ambas (${(no + ns).toLocaleString('pt-BR')})`], ['oficial', `Só provas oficiais da OAB (${no.toLocaleString('pt-BR')})`], ['simulador', `Só questões do simulador (${ns.toLocaleString('pt-BR')})`]].map(([v, t]) => `<option value="${v}" ${v === sv ? 'selected' : ''}>${t}</option>`).join(''); })()}</select></label>
        <label>Quais questões<select id="filtro"><option value="todas">Todas (as menos vistas primeiro)</option><option value="ineditas">Só as que nunca respondi</option><option value="erradas">Só as que errei da última vez</option></select></label>
        <label>Quantidade<select id="qtd"><option>10</option><option selected>20</option><option>30</option><option>50</option><option value="0">Todas disponíveis</option></select></label>
        <button class="btn btn-ouro" data-acao="iniciar">Começar</button>
      </section>
      <p id="msg" class="msg"></p>`;
    app.onclick = e => {
      const a = e.target.closest('[data-acao]')?.dataset.acao;
      if (a === 'todas' || a === 'nenhuma') $$('input[name=mat]').forEach(c => c.checked = a === 'todas');
      if (a === 'iniciar') {
        const mats = new Set($$('input[name=mat]:checked').map(c => c.value));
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
    const fr = MAT.map(m => { const v = m.q * total / ED.totalQuestoes; r[m.k] = Math.floor(v); usado += r[m.k]; return { k: m.k, f: v - Math.floor(v), q: m.q }; })
      .sort((a, b) => b.f - a.f || b.q - a.q);
    let j = 0; while (usado < total) { r[fr[j % fr.length].k]++; usado++; j++; }
    return r;
  }
  const ORIG_NOME = { oficial: 'só provas oficiais', simulador: 'só simulador' };
  function poolOrigem(o) { return o === 'oficial' ? BANCO.filter(ehOficial) : o === 'simulador' ? BANCO.filter(ehSimulador) : BANCO.filter(q => ehOficial(q) || ehSimulador(q)); }
  function criarSimulado(total, min, nome) {
    const o = S.config.simOrigem || 'ambas', pool = poolOrigem(o);
    if (!pool.length) { toast('Ainda não há provas oficiais neste aparelho. Importe o arquivo das provas da FGV em Configurações.'); return; }
    if (ORIG_NOME[o]) nome += ` · ${ORIG_NOME[o]}`;
    const dist = distribuir(total);
    let sel = []; const usados = new Set();
    MAT.forEach(m => priorizar(pool.filter(q => q.m === m.k)).slice(0, dist[m.k]).forEach(q => { sel.push(q); usados.add(q.id); }));
    if (sel.length < total) sel = sel.concat(priorizar(pool.filter(q => !usados.has(q.id))).slice(0, total - sel.length));
    if (sel.length < total) { min = Math.max(5, Math.round(min * sel.length / total)); toast(`Só há ${sel.length} questões dessa origem. O simulado foi montado com ${sel.length}, e o tempo foi ajustado.`); }
    sel.sort((a, b) => MAP[a.m].ordem - MAP[b.m].ordem);
    const agora = Date.now();
    S.simAtual = { nome, corrigir: !!S.config.corrigirSim, total: sel.length, min, inicio: agora, fim: agora + min * 60000, i: 0, avisos: {}, itens: sel.map(q => ({ id: q.id, ordem: ordemAlt(q), resp: null, marcada: false, riscadas: [] })) };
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
      { n: 'Simulado rápido', t: 20, m: ED.duracaoMin / 4, d: '20 questões em 1h15, no ritmo real de 3min45s por questão.' }
    ];
    app.innerHTML = `
      <h1 class="titulo">Simulados cronometrados</h1>
      <p class="mudo">O relógio continua correndo se você fechar a página. Quando o tempo acaba, a prova é entregue sozinha. Questões que você ainda não viu entram primeiro.</p>
      <label class="painel sel-orig">Origem das questões<select id="sOrigem">${(() => { const no = BANCO.filter(ehOficial).length, ns = BANCO.filter(ehSimulador).length, sv = S.config.simOrigem || 'ambas'; return [['ambas', `Ambas (${(no + ns).toLocaleString('pt-BR')})`], ['oficial', `Só provas oficiais da OAB (${no.toLocaleString('pt-BR')})`], ['simulador', `Só questões do simulador (${ns.toLocaleString('pt-BR')})`]].map(([v, t]) => `<option value="${v}" ${v === sv ? 'selected' : ''}>${t}</option>`).join(''); })()}</select></label>
      <label class="chk painel chk-corr"><input type="checkbox" id="cCorr" ${S.config.corrigirSim ? 'checked' : ''}> <span><b>Corrigir na hora:</b> ao responder, a questão já mostra se acertou e, quando errar, a explicação com o fundamento. A resposta fica travada. Desmarcado, o simulado funciona como a prova, com a correção só no fim.</span></label>
      <div class="presets">${presets.map((p, i) => `<div class="preset"><h3>${p.n}</h3><p class="grande">${p.t} <small>questões · ${fmtMin(p.m)}</small></p><p class="mudo">${p.d}</p><button class="btn btn-ouro" data-preset="${i}">Iniciar</button></div>`).join('')}
        <div class="preset"><h3>Personalizado</h3>
          <div class="form-col"><label>Questões<input type="number" id="pq" min="5" max="${BANCO.length}" value="30"></label><label>Minutos<input type="number" id="pmin" min="5" max="600" value="113"></label></div>
          <p class="mudo">Distribuição proporcional ao peso de cada matéria. O tempo sugerido segue o ritmo da prova.</p><button class="btn btn-ouro" data-acao="pers">Iniciar</button></div>
      </div>
      ${(() => { const pv = provasOficiais(); return pv.length ? `<h2 class="titulo">Provas oficiais da FGV</h2><p class="mudo">Refaça uma prova aplicada, na ordem original e com o tempo proporcional (5 horas para 80 questões). Questões anuladas ficam de fora.</p><div class="presets">${pv.map(x => { const st = x.qs.filter(q => S.stats[q.id]?.t).length; return `<div class="preset"><h3>${esc(x.p)}</h3><p class="grande">${x.qs.length} <small>questões · ${fmtMin(Math.round(ED.duracaoMin * x.qs.length / ED.totalQuestoes))}</small></p><p class="mudo">${st ? `${st} já respondida(s) em outras sessões.` : 'Ainda não feita.'}</p><button class="btn btn-ouro" data-oficial="${esc(x.p)}">Fazer esta prova</button></div>`; }).join('')}</div>` : `<p class="mudo">Para fazer provas oficiais da FGV, importe o arquivo de questões reais em ⚙ → Importar questões.</p>`; })()}`;
    app.oninput = e => { if (e.target.id === 'pq') $('#pmin').value = Math.round((+e.target.value || 0) * ED.duracaoMin / ED.totalQuestoes); };
    $('#cCorr').onchange = e => { S.config.corrigirSim = e.target.checked; salvar(); };
    $('#sOrigem').onchange = e => { S.config.simOrigem = e.target.value; salvar(); };
    app.onclick = e => {
      const of = e.target.closest('[data-oficial]');
      if (of) { simuladoOficial(of.dataset.oficial); return; }
      const p = e.target.closest('[data-preset]');
      if (p) { const x = presets[+p.dataset.preset]; criarSimulado(x.t, x.m, x.n); return; }
      if (e.target.closest('[data-acao=pers]')) {
        const n = Math.min(BANCO.length, Math.max(5, +$('#pq').value || 0)), m = Math.max(5, +$('#pmin').value || 0);
        criarSimulado(n, m, `Personalizado (${n})`);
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
      <div class="nav-q"><a class="btn btn-linha" href="#simulado">Novo simulado</a>${r.total - r.acertos ? `<button class="btn btn-ouro" data-acao="treinar">Treinar as ${r.total - r.acertos} que errei</button>` : ''}</div>`;
    const pintar = () => {
      const fv = $('#fr').value;
      const lista = r.itens.map((x, i) => ({ x, i, q: IDX[x.id] })).filter(o => o.q).filter(o => { const ok = o.x.resp === correta(o.q); return fv === 'todas' || (fv === 'erradas' ? !ok : ok); });
      $('#lista-rev').innerHTML = lista.map(o => { const ok = o.x.resp === correta(o.q); return `<details class="rev"><summary><span class="n ${ok ? 'n-ok' : 'n-nok'}">${o.i + 1}</span><span class="rev-m">${esc(MAP[o.q.m].n)}</span><span class="rev-e">${esc(resumo(o.q.e))}</span></summary>${htmlQuestao(o.q, o.x, 'revisao')}${htmlComentario(o.q, o.x)}</details>`; }).join('') || '<p class="mudo">Nada nesta lista.</p>';
    };
    pintar();
    $('#fr').onchange = pintar;
    app.onclick = e => {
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
      ${errs.length ? `<section class="painel form-linha"><label>Matéria<select id="fm"><option value="">Todas (${errs.length})</option>${MAT.map(m => { const n = errs.filter(q => q.m === m.k).length; return n ? `<option value="${m.k}">${esc(m.n)} (${n})</option>` : ''; }).join('')}</select></label><button class="btn btn-ouro" data-acao="refazer">Refazer estas questões</button></section><div id="lista-err"></div>` : '<section class="painel"><p class="mudo">Nenhum erro pendente. Ou você ainda não começou, ou está indo muito bem.</p></section>'}`;
    if (!errs.length) return;
    const filtradas = () => { const m = $('#fm').value; return errs.filter(q => !m || q.m === m); };
    const pintar = () => {
      $('#lista-err').innerHTML = filtradas().map(q => { const it = { ordem: q.a.map((_, i) => i), resp: null }; return `<details class="rev"><summary><span class="rev-m">${esc(MAP[q.m].n)}</span><span class="rev-e">${esc(resumo(q.e))}</span></summary>${htmlQuestao(q, it, 'revisao')}${htmlComentario(q, Object.assign(it, { resp: -1 })).replace('Errou.', 'Revisão.')}</details>`; }).join('');
    };
    pintar();
    $('#fm').onchange = pintar;
    app.onclick = e => { if (e.target.closest('[data-acao=refazer]')) iniciarSessao(priorizar(filtradas())); };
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
      ${hist.map((h, i) => `<circle cx="${x(i)}" cy="${y(h.acertos / h.total)}" r="4" class="g-pt"><title>${fmtDataHora(h.data)}: ${pct(h.acertos, h.total)}%</title></circle>`).join('')}
    </svg>`;
  }
  function vDesempenho() {
    app.dataset.view = 'desempenho';
    const pm = porMateria(), g = resumoGeral();
    app.innerHTML = `
      <h1 class="titulo">Desempenho</h1>
      <section class="cards">${card('Respostas dadas', g.t)}${card('Acertos', g.a)}${card('Aproveitamento', g.t ? pct(g.a, g.t) + '%' : '—')}${card('Cobertura do banco', pct(g.vistas, BANCO.length) + '%')}</section>
      <section class="painel"><h2>Por matéria</h2><div class="tab-rol"><table class="tab"><thead><tr><th>Matéria</th><th>Na prova</th><th>Vistas</th><th>Aproveitamento</th><th></th></tr></thead><tbody>
        ${MAT.map(m => { const x = pm[m.k]; return `<tr><td>${esc(m.n)}</td><td>${m.q}</td><td>${x.vistas}/${x.total}</td><td>${x.t ? barra(x.a / x.t) : '<span class="mudo">—</span>'}</td><td><button class="lnk" data-estudar="${m.k}">estudar</button></td></tr>`; }).join('')}
      </tbody></table></div></section>
      <section class="painel"><h2>Simulados</h2>${S.historico.length ? grafico(S.historico) + tabelaHist(S.historico.slice().reverse()) : '<p class="mudo">Nenhum simulado feito ainda.</p>'}</section>`;
    app.onclick = e => { const t = e.target.closest('[data-estudar]'); if (t) { preSel = [t.dataset.estudar]; sessao = null; navegar('estudar'); } };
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
      <section class="painel"><h2>Backup do progresso</h2>
        <p class="mudo">O progresso fica guardado só neste navegador. Para usar em outro computador ou celular, exporte aqui e importe lá.</p>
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
      if (a === 'zerar') { if (await modal('<h3>Zerar todo o progresso?</h3><p>Não dá para desfazer. Exporte um backup antes se quiser guardar.</p>', [{ t: 'Cancelar', v: false }, { t: 'Zerar', v: true, cls: 'btn-perigo' }])) { const c = S.config, cu = S.custom; S = estadoPadrao(); S.config = c; S.custom = cu; salvar(); sessao = null; toast('Progresso zerado.'); vConfig(); } }
    };
    $('#fBackup').onchange = async e => {
      try { const o = await lerArquivo(e.target); if (!o || typeof o !== 'object' || !o.stats) throw new Error('Esse arquivo não parece um backup do app.'); S = Object.assign(estadoPadrao(), o); salvar(); montarBanco(); toast('Progresso importado.'); vConfig(); }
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
    montarBanco(); render();
  })();
})();

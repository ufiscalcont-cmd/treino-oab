/* Controle de acesso: login, fila de liberação e carga das questões do servidor.
   As questões ficam no Supabase e só são entregues a quem o administrador liberou
   (regra aplicada no próprio banco de dados, por Row Level Security). */
(function () {
  'use strict';

  var SUPA_URL = 'https://iukelpbgkhzwldupykca.supabase.co';
  var SUPA_KEY = 'sb_publishable_4UnKRskWtYc9oFCUgaBUVQ_EGdX90z5'; // chave pública, feita para ficar no navegador
  var CACHE_DB = 'oab2027-banco';
  // Aviso por e-mail ao administrador a cada novo cadastro (serviço FormSubmit)
  var AVISO_URL = 'https://formsubmit.co/ajax/marcioalvesdodireito@gmail.com';
  function avisarAdmin(nome, email) {
    try {
      fetch(AVISO_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
        body: JSON.stringify({
          _subject: 'Treino OAB: novo cadastro aguardando liberação',
          _template: 'table', _captcha: 'false',
          Nome: nome, 'E-mail': email,
          'Data e hora': new Date().toLocaleString('pt-BR'),
          'Para liberar': location.origin + location.pathname + '#admin'
        })
      }).catch(function () {});
    } catch (e) { /* o cadastro segue mesmo se o aviso falhar */ }
  }

  var app = document.getElementById('app');
  var nav = document.querySelector('.nav');
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };

  if (!window.supabase || !window.supabase.createClient) {
    app.innerHTML = '<section class="painel acesso"><h1>Não foi possível carregar</h1><p class="mudo">Verifique a conexão com a internet e recarregue a página.</p></section>';
    return;
  }
  var sb = window.supabase.createClient(SUPA_URL, SUPA_KEY, { auth: { persistSession: true, autoRefreshToken: true } });
  window.ACESSO = { sb: sb, admin: false, perfil: null };

  function travarNav(sim) { if (nav) nav.style.display = sim ? 'none' : ''; }

  function tela(html, extra) { travarNav(true); app.innerHTML = '<section class="painel acesso">' + html + '</section>' + (extra || ''); }

  /* ---------- prévia pública: 10 questões ---------- */
  var NOMES = {}; (window.MATERIAS || []).forEach(function (m) { NOMES[m.k] = m.n; });
  var demo = { i: 0, acertos: 0, ordem: null, resp: null };
  function embaralhar(n) { var a = []; for (var k = 0; k < n; k++) a.push(k); for (var j = n - 1; j > 0; j--) { var r = Math.floor(Math.random() * (j + 1)); var t = a[j]; a[j] = a[r]; a[r] = t; } return a; }
  function demoHtml() {
    var D = window.DEMO || [];
    if (!D.length) return '';
    var topo = '<div class="painel-topo"><h2>Experimente: 10 questões</h2><span class="mudo">' + Math.min(demo.i + 1, D.length) + ' de ' + D.length + '</span></div>';
    if (demo.i >= D.length) {
      return '<section class="painel demo">' + topo.replace(/<span class="mudo">[^<]*<\/span>/, '') +
        '<p class="demo-fim">Você acertou <b>' + demo.acertos + ' de ' + D.length + '</b>.</p>' +
        '<p>No sistema completo são 4.000 questões no padrão FGV, separadas pelas 20 matérias do edital, simulados cronometrados de 80 questões, caderno de erros e acompanhamento do desempenho por matéria.</p>' +
        '<p><button class="btn btn-ouro" data-demo="cadastro">Criar minha conta</button> <button class="lnk" data-demo="reiniciar">Refazer a prévia</button></p></section>';
    }
    var q = D[demo.i];
    if (!demo.ordem) demo.ordem = embaralhar(q.a.length);
    var alts = demo.ordem.map(function (orig, pos) {
      var cls = 'alt';
      if (demo.resp != null) { if (orig === 0) cls += ' certa'; else if (orig === demo.resp) cls += ' errada'; }
      return '<button class="' + cls + '" data-dalt="' + orig + '"' + (demo.resp != null ? ' disabled' : '') + '><span class="letra">' + 'ABCD'[pos] + '</span><span class="txt">' + esc(q.a[orig]) + '</span></button>';
    }).join('');
    var coment = demo.resp == null ? '' :
      '<div class="coment ' + (demo.resp === 0 ? 'ok' : 'nok') + '"><p><b>' + (demo.resp === 0 ? 'Acertou.' : 'Errou. A resposta é a ' + 'ABCD'[demo.ordem.indexOf(0)] + '.') + '</b> ' + esc(q.x) + '</p><p class="fund">' + esc(q.f) + '</p></div>' +
      '<p style="margin-top:1rem"><button class="btn btn-ouro" data-demo="prox">' + (demo.i + 1 < D.length ? 'Próxima questão' : 'Ver resultado') + '</button></p>';
    return '<section class="painel demo">' + topo + '<article class="questao"><div class="q-meta"><span class="tag">' + esc(NOMES[q.m] || q.m) + '</span></div><p class="enunciado">' + esc(q.e) + '</p><div class="alts">' + alts + '</div></article>' + coment + '</section>';
  }
  function ligarDemo() {
    var box = app.querySelector('.demo'); if (!box) return;
    box.onclick = function (e) {
      var a = e.target.closest('[data-dalt]'), b = e.target.closest('[data-demo]');
      if (a && demo.resp == null) { demo.resp = +a.dataset.dalt; if (demo.resp === 0) demo.acertos++; }
      else if (b && b.dataset.demo === 'prox') { demo.i++; demo.resp = null; demo.ordem = null; }
      else if (b && b.dataset.demo === 'reiniciar') { demo = { i: 0, acertos: 0, ordem: null, resp: null }; }
      else if (b && b.dataset.demo === 'cadastro') { telaEntrar('', 'cadastro'); window.scrollTo(0, 0); return; }
      else return;
      box.outerHTML = demoHtml(); ligarDemo();
    };
  }

  /* ---------- telas ---------- */
  function telaEntrar(msg, modo) {
    modo = modo || 'entrar';
    var cad = modo === 'cadastro';
    tela(
      '<h1>' + (cad ? 'Criar conta' : 'Entrar') + '</h1>' +
      '<p class="mudo">' + (cad ? 'Depois do cadastro, seu acesso fica aguardando liberação.' : 'Use o e-mail e a senha cadastrados.') + '</p>' +
      (msg ? '<div class="aviso">' + msg + '</div>' : '') +
      '<form id="f-acesso" class="form-acesso" autocomplete="on">' +
      (cad ? '<label>Nome completo<input name="nome" required maxlength="120" autocomplete="name"></label>' : '') +
      '<label>E-mail<input name="email" type="email" required autocomplete="email"></label>' +
      '<label>Senha<input name="senha" type="password" required minlength="8" autocomplete="' + (cad ? 'new-password' : 'current-password') + '"></label>' +
      (cad ? '<p class="mudo pequeno">Mínimo de 8 caracteres.</p>' : '') +
      '<button class="btn btn-ouro" type="submit">' + (cad ? 'Cadastrar' : 'Entrar') + '</button>' +
      '</form>' +
      '<p class="troca">' + (cad ? 'Já tem conta? <button class="lnk" data-modo="entrar">Entrar</button>' : 'Ainda não tem conta? <button class="lnk" data-modo="cadastro">Criar conta</button>') +
      (cad ? '' : ' · <button class="lnk" data-modo="esqueci">Esqueci a senha</button>') + '</p>',
      demoHtml()
    );
    ligarDemo();
    app.querySelectorAll('.acesso [data-modo]').forEach(function (b) {
      b.onclick = function () { b.dataset.modo === 'esqueci' ? telaEsqueci() : telaEntrar('', b.dataset.modo); };
    });
    document.getElementById('f-acesso').onsubmit = async function (e) {
      e.preventDefault();
      var f = e.target, bt = f.querySelector('button[type=submit]');
      bt.disabled = true; bt.textContent = 'Aguarde…';
      var email = f.email.value.trim(), senha = f.senha.value;
      try {
        if (cad) {
          var r = await sb.auth.signUp({ email: email, password: senha, options: { data: { nome: f.nome.value.trim() }, emailRedirectTo: location.origin + location.pathname } });
          if (r.error) throw r.error;
          avisarAdmin(f.nome.value.trim(), email);
          if (!r.data.session) return telaEntrar('Cadastro feito. Confirme o e-mail pelo link que enviamos e depois entre aqui.', 'entrar');
        } else {
          var r2 = await sb.auth.signInWithPassword({ email: email, password: senha });
          if (r2.error) throw r2.error;
        }
        iniciar();
      } catch (err) {
        bt.disabled = false; bt.textContent = cad ? 'Cadastrar' : 'Entrar';
        telaEntrar(traduzir(err), modo);
      }
    };
  }

  function telaEsqueci() {
    tela('<h1>Recuperar senha</h1><p class="mudo">Enviaremos um link para você criar uma nova senha.</p>' +
      '<form id="f-esq" class="form-acesso"><label>E-mail<input name="email" type="email" required></label><button class="btn btn-ouro" type="submit">Enviar link</button></form>' +
      '<p class="troca"><button class="lnk" data-v>Voltar</button></p>');
    app.querySelector('[data-v]').onclick = function () { telaEntrar(); };
    document.getElementById('f-esq').onsubmit = async function (e) {
      e.preventDefault();
      var r = await sb.auth.resetPasswordForEmail(e.target.email.value.trim(), { redirectTo: location.origin + location.pathname });
      telaEntrar(r.error ? traduzir(r.error) : 'Se o e-mail estiver cadastrado, o link chega em alguns minutos.');
    };
  }

  function telaNovaSenha() {
    tela('<h1>Nova senha</h1><form id="f-ns" class="form-acesso"><label>Nova senha<input name="senha" type="password" minlength="8" required autocomplete="new-password"></label><button class="btn btn-ouro" type="submit">Salvar</button></form>');
    document.getElementById('f-ns').onsubmit = async function (e) {
      e.preventDefault();
      var r = await sb.auth.updateUser({ password: e.target.senha.value });
      if (r.error) return alert(traduzir(r.error));
      history.replaceState(null, '', location.pathname);
      iniciar();
    };
  }

  function telaAguardando(p) {
    var bloq = p && p.status === 'bloqueado';
    tela('<h1>' + (bloq ? 'Acesso bloqueado' : 'Aguardando liberação') + '</h1>' +
      '<p>' + (bloq ? 'Seu acesso foi suspenso. Fale com o responsável pela ferramenta.' : 'Seu cadastro foi recebido. Assim que o acesso for liberado, é só entrar de novo.') + '</p>' +
      '<p class="mudo">Conta: ' + esc(p ? p.email : '') + '</p>' +
      '<p><button class="btn btn-claro-escuro" data-r>Verificar de novo</button> <button class="lnk" data-sair>Sair</button></p>');
    app.querySelector('[data-r]').onclick = iniciar;
    app.querySelector('[data-sair]').onclick = sair;
  }

  function traduzir(err) {
    var m = (err && (err.message || err.error_description)) || String(err);
    if (/Invalid login credentials/i.test(m)) return 'E-mail ou senha incorretos.';
    if (/Email not confirmed/i.test(m)) return 'Confirme o e-mail pelo link enviado antes de entrar.';
    if (/User already registered/i.test(m)) return 'Esse e-mail já tem cadastro. Use "Entrar".';
    if (/Password should be at least/i.test(m)) return 'A senha precisa ter pelo menos 8 caracteres.';
    if (/email rate limit|over_email_send_rate_limit/i.test(m + ' ' + (err && err.code))) return 'O cadastro não foi concluído: o servidor atingiu o limite de e-mails de confirmação por hora. Tente de novo mais tarde ou avise o responsável pela ferramenta.';
    if (/rate limit|too many/i.test(m)) return 'Muitas tentativas seguidas. Espere alguns minutos e tente de novo.';
    if (/Failed to fetch|NetworkError/i.test(m)) return 'Sem conexão com o servidor. Verifique a internet.';
    return esc(m);
  }

  async function sair() {
    await sb.auth.signOut();
    try { indexedDB.deleteDatabase(CACHE_DB); } catch (e) { /* ignora */ }
    location.hash = '';
    location.reload();
  }
  window.ACESSO.sair = sair;

  /* ---------- questões ---------- */
  async function baixarQuestoes(progresso) {
    var todas = [], passo = 1000, de = 0;
    for (;;) {
      var r = await sb.from('questoes').select('id,m,ordem,dados').order('ordem', { ascending: true }).range(de, de + passo - 1);
      if (r.error) throw r.error;
      todas = todas.concat(r.data);
      if (progresso) progresso(todas.length);
      if (r.data.length < passo) break;
      de += passo;
    }
    return todas.map(function (x) { return Object.assign({ id: x.id, m: x.m }, x.dados); });
  }

  function carregarApp() {
    travarNav(false);
    if (window.ACESSO.admin && nav && !nav.querySelector('[data-r=admin]')) {
      var a = document.createElement('a'); a.href = '#admin'; a.dataset.r = 'admin'; a.innerHTML = '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="8" r="3.5"/><path d="M2 20c0-4 3-6 7-6s7 2 7 6M16 4.5a3.5 3.5 0 0 1 0 7M18 14c2.5.6 4 2.5 4 6"/></svg><span>Alunos</span>';
      nav.insertBefore(a, nav.querySelector('[data-r=config]'));
    }
    var s = document.createElement('script'); s.src = 'js/app.js?v=19'; document.body.appendChild(s);
  }

  async function iniciar() {
    if (/type=recovery/.test(location.hash)) {
      // o cliente processa o link e cria a sessão; depois pedimos a nova senha
      await sb.auth.getSession();
      return telaNovaSenha();
    }
    tela('<p class="mudo">Verificando acesso…</p>');
    var sess = (await sb.auth.getSession()).data.session;
    if (!sess) return telaEntrar();

    var adm = await sb.rpc('is_admin');
    window.ACESSO.admin = adm.data === true;
    var pr = await sb.from('perfis').select('*').eq('id', sess.user.id).maybeSingle();
    window.ACESSO.perfil = pr.data || { email: sess.user.email, status: 'pendente' };

    if (!window.ACESSO.admin && window.ACESSO.perfil.status !== 'liberado') return telaAguardando(window.ACESSO.perfil);

    tela('<p class="mudo">Carregando questões… <span id="prog"></span></p>');
    try {
      window.BANCO = await baixarQuestoes(function (n) { var el = document.getElementById('prog'); if (el) el.textContent = n + ' recebidas'; });
    } catch (e) {
      return tela('<h1>Não consegui carregar as questões</h1><p class="mudo">' + traduzir(e) + '</p><p><button class="btn btn-ouro" onclick="location.reload()">Tentar de novo</button></p>');
    }
    try {
      var pg = await sb.from('progresso').select('dados,atualizado').eq('user_id', sess.user.id).maybeSingle();
      window.ACESSO.nuvem = pg.error ? { erro: true } : { dados: pg.data ? pg.data.dados : null };
    } catch (e) { window.ACESSO.nuvem = { erro: true }; }
    window.ACESSO.uid = sess.user.id;
    carregarApp();
  }

  sb.auth.onAuthStateChange(function (ev) { if (ev === 'PASSWORD_RECOVERY') telaNovaSenha(); });
  iniciar();
})();

/*
 * DADOS DO EDITAL VIGENTE
 * -----------------------------------------------------------------
 * Atualize este arquivo sempre que sair um novo edital da OAB/FGV.
 * Fonte: Edital de Abertura do 48º Exame de Ordem Unificado (21/09/2026)
 * https://s.oab.org.br/arquivos/2026/09/fb43fb37-838e-4d33-a863-99fa1f98b921.pdf
 * Página oficial: https://oab.fgv.br
 */
window.EDITAL = {
  exame: "48º Exame de Ordem Unificado",
  publicacao: "2026-09-21",
  dataProva: "2027-01-10",
  horario: "13h às 18h (horário de Brasília)",
  duracaoMin: 300,            // item 3.1.1: 5 horas
  totalQuestoes: 80,          // item 3.4.1: 80 questões, 4 alternativas (A–D), uma correta
  notaMinima: 40,             // item 4.1.3: 50% de acertos (40 pontos)
  minimoEticaDHFilo: 0.15,    // item 3.4.1.1: mínimo de 15% (EAOAB, RG, CED, DH e Filosofia, em conjunto)
  permanenciaMinMin: 120,     // item 3.6.19: mínimo de 2 horas no local
  levarCadernoAposMin: 240,   // item 3.6.19.1: caderno só nos últimos 60 minutos
  corteLegislacao: "2026-09-21", // item 3.6.14.4: lei que entrar em vigor depois da publicação do edital não é cobrada
  linkEdital: "https://s.oab.org.br/arquivos/2026/09/fb43fb37-838e-4d33-a863-99fa1f98b921.pdf",
  linkFGV: "https://oab.fgv.br",
  regras: [
    ["3.4.1", "Prova objetiva sem consulta, com 80 questões de múltipla escolha, quatro alternativas (A, B, C e D) e uma única resposta correta. Cada questão vale 1 ponto."],
    ["3.4.1.1", "No mínimo 15% das questões tratam, em conjunto, do Estatuto da Advocacia e da OAB, Regulamento Geral, Código de Ética e Disciplina, Direitos Humanos e Filosofia do Direito."],
    ["3.4.1.2", "As questões podem exigir a jurisprudência pacificada dos Tribunais Superiores."],
    ["3.1.1", "Duração de 5 horas, em 10/01/2027, das 13h às 18h (Brasília)."],
    ["3.6.19", "Permanência mínima de 2 horas no local. O caderno de questões só pode ser levado nos últimos 60 minutos."],
    ["3.6.14.4", "Lei que entrar em vigor depois da publicação do edital, e alterações posteriores, não são cobradas."],
    ["4.1.3", "Aprovado na 1ª fase quem fizer 40 pontos ou mais (50% de acertos)."]
  ]
};

/*
 * DISCIPLINAS NA ORDEM DA PROVA
 * O edital lista as disciplinas, mas NÃO fixa a quantidade por matéria.
 * Os números abaixo são o padrão aplicado pela FGV nas últimas edições
 * (20 disciplinas, somando 80). Ética + DH + Filosofia = 12 questões = 15%,
 * o que cumpre o item 3.4.1.1.
 */
window.MATERIAS = [
  { k: "etica",            n: "Ética Profissional",       q: 8 },
  { k: "filosofia",        n: "Filosofia do Direito",     q: 2 },
  { k: "constitucional",   n: "Direito Constitucional",   q: 6 },
  { k: "dh",               n: "Direitos Humanos",         q: 2 },
  { k: "eleitoral",        n: "Direito Eleitoral",        q: 2 },
  { k: "internacional",    n: "Direito Internacional",    q: 2 },
  { k: "financeiro",       n: "Direito Financeiro",       q: 2 },
  { k: "tributario",       n: "Direito Tributário",       q: 5 },
  { k: "administrativo",   n: "Direito Administrativo",   q: 5 },
  { k: "ambiental",        n: "Direito Ambiental",        q: 2 },
  { k: "civil",            n: "Direito Civil",            q: 6 },
  { k: "eca",              n: "ECA",                      q: 2 },
  { k: "consumidor",       n: "Direito do Consumidor",    q: 2 },
  { k: "empresarial",      n: "Direito Empresarial",      q: 4 },
  { k: "processocivil",    n: "Processo Civil",           q: 6 },
  { k: "penal",            n: "Direito Penal",            q: 6 },
  { k: "processopenal",    n: "Processo Penal",           q: 6 },
  { k: "previdenciario",   n: "Direito Previdenciário",   q: 2 },
  { k: "trabalho",         n: "Direito do Trabalho",      q: 5 },
  { k: "processotrabalho", n: "Processo do Trabalho",     q: 5 }
];

/* Registro das questões. Cada arquivo em data/ chama registrar("materia", [ ... ]).
   Uma matéria pode ter vários arquivos; o id segue a ordem de carregamento do manifesto. */
window.BANCO = [];
window._contador = {};
window.registrar = function (m, lista) {
  lista.forEach(function (q) {
    window._contador[m] = (window._contador[m] || 0) + 1;
    window.BANCO.push(Object.assign({ id: m + "-" + window._contador[m], m: m }, q));
  });
};

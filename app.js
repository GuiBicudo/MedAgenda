/* =====================================================================================
   MedAgenda — calendário de estudos com sugestão automática de revisões.

   Como funciona, em uma frase: você registra o que estudou num dia (com horário, se
   quiser) e o sistema já espalha as revisões desse assunto pelo calendário, usando os
   intervalos configurados (padrão: 1, 7, 15, 30 e 60 dias depois do estudo).

   Regra importante do agendamento: as datas de revisão são SEMPRE contadas a partir da
   data do estudo. Concluir uma revisão atrasada não empurra as seguintes, e pular uma não
   desmonta o ciclo inteiro. Se quiser mexer numa data específica, dá pra mover a revisão
   na mão — aí ela fica "presa" naquela data e não volta sozinha pro lugar calculado.

   Este arquivo cuida só do calendário. Login, aprovações, usuários e tickets ficam em
   conta.js e auth.js (reaproveitados do ShopStock/gestão de lojas).
   ===================================================================================== */

/* ===================== Configuração ===================== */

const INTERVALOS_PADRAO = [1, 7, 15, 30, 60];

// Sugestões de cor para as matérias: começam pela paleta da marca (rosa/plum/orquídea) e
// seguem com tons bem distintos entre si, pra dar pra diferenciar as matérias de relance
// no calendário — inclusive por quem tem dificuldade com cores próximas.
const CORES_MATERIA = [
  "#E365C1", "#E396DF", "#9B5DE5", "#6C63C7", "#3F8EDC",
  "#2AA4A4", "#3FA46A", "#C79A1E", "#E2724B", "#C0455B",
];

const DIAS_CURTOS_SEG = ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"];
const DIAS_CURTOS_DOM = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
const MESES = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];
const MESES_CURTOS = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];

// Faixa de horas mostrada nas grades de semana e dia. Fora dela, os itens são "empurrados"
// pra primeira/última linha em vez de sumirem da tela.
const HORA_INICIO = 5;
const HORA_FIM = 24;

/* ===================== Estado ===================== */

let dados = {
  prefs: { profile: { nome: "" }, intervalos: INTERVALOS_PADRAO, horaPadrao: "19:00", duracaoPadrao: null, inicioSemana: "segunda" },
  materias: [],
  estudos: [],
  revisoes: [],
};

let activeTab = "calendario";
let calView = localStorage.getItem("medagenda_view") || "mes";
let cursor = hojeISO();                 // dia "de referência" da visão atual
let filtroMaterias = new Set();         // vazio = todas as matérias
let ocultarConcluidas = false;

// Índice data (aaaa-mm-dd) -> itens daquele dia. Recalculado sempre que os dados mudam;
// sem ele, cada célula do calendário precisaria varrer a lista inteira de estudos e
// revisões (ano com 12 mini-meses = 366 varreduras por render).
let indicePorDia = new Map();

/* ===================== Datas =====================
   Tudo aqui trabalha com string "aaaa-mm-dd" em vez de objetos Date. É de propósito: o
   calendário é sobre DIAS do calendário local, não sobre instantes no tempo — usar Date
   com fuso horário faz um estudo salvo às 21h aparecer no dia seguinte (ou anterior)
   dependendo de onde a pessoa está. Com string, "2026-08-15" é sempre 15 de agosto. */

function pad2(n) { return String(n).padStart(2, "0"); }

function hojeISO() {
  const d = new Date();
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function partes(iso) {
  const [y, m, d] = String(iso).slice(0, 10).split("-").map(Number);
  return { y, m, d };
}

function montarISO(y, m, d) { return `${y}-${pad2(m)}-${pad2(d)}`; }

function addDias(iso, n) {
  const { y, m, d } = partes(iso);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + n);
  return dt.toISOString().slice(0, 10);
}

// Soma meses "grudando" no último dia quando o mês destino é mais curto (31/01 + 1 mês
// vira 28/02, e não 03/03 como o comportamento padrão do Date faria).
function addMeses(iso, n) {
  const { y, m, d } = partes(iso);
  const total = (y * 12) + (m - 1) + n;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  const ultimoDia = diasNoMes(ny, nm);
  return montarISO(ny, nm, Math.min(d, ultimoDia));
}

function diasNoMes(y, m) { return new Date(Date.UTC(y, m, 0)).getUTCDate(); }

// 0 = domingo ... 6 = sábado
function diaDaSemana(iso) {
  const { y, m, d } = partes(iso);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

function domingoBase() { return dados.prefs.inicioSemana === "domingo"; }

function inicioDaSemana(iso) {
  const dow = diaDaSemana(iso);
  const offset = domingoBase() ? dow : (dow + 6) % 7;
  return addDias(iso, -offset);
}

function diasDaSemana(iso) {
  const ini = inicioDaSemana(iso);
  return Array.from({ length: 7 }, (_, i) => addDias(ini, i));
}

function nomesDiasCurtos() { return domingoBase() ? DIAS_CURTOS_DOM : DIAS_CURTOS_SEG; }

function fmtDataBR(iso) {
  const { y, m, d } = partes(iso);
  return `${pad2(d)}/${pad2(m)}/${y}`;
}

function fmtDataLonga(iso) {
  const { y, m, d } = partes(iso);
  const dow = ["domingo", "segunda-feira", "terça-feira", "quarta-feira", "quinta-feira", "sexta-feira", "sábado"][diaDaSemana(iso)];
  return `${dow}, ${d} de ${MESES[m - 1].toLowerCase()} de ${y}`;
}

function diffDias(a, b) {
  return Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
}

function horaEmMinutos(hora) {
  if (!hora) return null;
  const [h, m] = hora.split(":").map(Number);
  return h * 60 + m;
}

/* ===================== Banco (Vercel Functions + Neon) ===================== */

// Nome com prefixo "cal" de propósito: o auth.js também define uma função apiPost (com
// outra assinatura) e, como os dois arquivos rodam no escopo global, a última declaração
// venceria — o calendário acabaria chamando a função errada.
async function calGet(action) {
  const res = await fetch(`/api/calendario/${action}`);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

async function calPost(action, body) {
  const res = await fetch(`/api/calendario/${action}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body || {}),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data.message || data.error || `HTTP ${res.status}`;
    throw new Error(msg);
  }
  return data;
}

/* ===================== Índice e consultas ===================== */

function materiaPorId(id) { return dados.materias.find(m => m.id === id) || null; }
function estudoPorId(id) { return dados.estudos.find(e => e.id === id) || null; }
function revisaoPorId(id) { return dados.revisoes.find(r => r.id === id) || null; }

function corDoEstudo(estudo) {
  const m = estudo && estudo.materia_id ? materiaPorId(estudo.materia_id) : null;
  return (m && m.cor) || "#93839C";
}

function nomeMateria(estudo) {
  const m = estudo && estudo.materia_id ? materiaPorId(estudo.materia_id) : null;
  return m ? m.nome : "Sem matéria";
}

function passaFiltro(estudo) {
  if (filtroMaterias.size === 0) return true;
  return filtroMaterias.has(estudo.materia_id || "sem-materia");
}

// Monta o índice dia -> itens. Cada item já vem "pronto pra desenhar" (cor, título,
// horário, se está atrasado), pra que a renderização não precise cruzar tabelas.
function reindexar() {
  indicePorDia = new Map();
  const hoje = hojeISO();

  function push(iso, item) {
    if (!indicePorDia.has(iso)) indicePorDia.set(iso, []);
    indicePorDia.get(iso).push(item);
  }

  dados.estudos.forEach(e => {
    push(e.data_estudo, {
      tipo: "estudo",
      id: e.id,
      estudoId: e.id,
      data: e.data_estudo,
      hora: e.hora,
      titulo: e.titulo,
      materia: nomeMateria(e),
      cor: corDoEstudo(e),
      duracao: e.duracao_min,
      concluida: true,
      atrasada: false,
    });
  });

  dados.revisoes.forEach(r => {
    const e = estudoPorId(r.estudo_id);
    if (!e) return;
    push(r.data_prevista, {
      tipo: "revisao",
      id: r.id,
      estudoId: e.id,
      data: r.data_prevista,
      hora: r.hora,
      titulo: e.titulo,
      materia: nomeMateria(e),
      cor: corDoEstudo(e),
      numero: r.numero,
      intervalo: r.intervalo_dias,
      concluida: r.concluida,
      movida: r.movida,
      atrasada: !r.concluida && r.data_prevista < hoje,
    });
  });

  indicePorDia.forEach(lista => lista.sort(ordenarItens));
}

function ordenarItens(a, b) {
  const ha = horaEmMinutos(a.hora);
  const hb = horaEmMinutos(b.hora);
  if (ha === null && hb === null) return a.tipo === b.tipo ? 0 : (a.tipo === "estudo" ? -1 : 1);
  if (ha === null) return 1;   // itens sem horário vão pro fim do dia
  if (hb === null) return -1;
  return ha - hb;
}

function itensDoDia(iso) {
  const lista = indicePorDia.get(iso) || [];
  return lista.filter(it => {
    const e = estudoPorId(it.estudoId);
    if (!e || !passaFiltro(e)) return false;
    if (ocultarConcluidas && it.tipo === "revisao" && it.concluida) return false;
    return true;
  });
}

function revisoesPendentes() {
  const hoje = hojeISO();
  return dados.revisoes
    .filter(r => !r.concluida)
    .map(r => ({ r, e: estudoPorId(r.estudo_id) }))
    .filter(x => x.e && passaFiltro(x.e))
    .map(x => ({ ...x, atrasada: x.r.data_prevista < hoje }))
    .sort((a, b) => (a.r.data_prevista === b.r.data_prevista
      ? (horaEmMinutos(a.r.hora) ?? 1e9) - (horaEmMinutos(b.r.hora) ?? 1e9)
      : a.r.data_prevista.localeCompare(b.r.data_prevista)));
}

// Intervalos que valem pra um estudo: os dele > os da matéria > os padrão da conta.
// (mesma ordem usada no servidor, em /api/calendario — aqui é só pro preview do formulário)
function intervalosEfetivos(intervalosEstudo, materiaId) {
  if (intervalosEstudo && intervalosEstudo.length) return intervalosEstudo;
  const m = materiaId ? materiaPorId(materiaId) : null;
  if (m && m.intervalos && m.intervalos.length) return m.intervalos;
  return dados.prefs.intervalos || INTERVALOS_PADRAO;
}

/* ===================== Navegação (menu lateral) ===================== */

function renderNav() {
  const nav = document.getElementById("nav");
  const items = [];
  const locked = !window.isAdmin && window.hasAccess === false;

  items.push(navGroupLabel("Estudos"));
  items.push(navItem("calendario", "Calendário", "▦", null, locked));
  items.push(navItem("revisoes", "Revisões", "↻", null, locked));
  items.push(navItem("materias", "Matérias", "◆", null, locked));
  items.push(navItem("estatisticas", "Progresso", "▲", null, locked));

  items.push(navGroupLabel("Conta"));
  items.push(navItem("config", "Configurações", "⚙", null, locked));
  items.push(navItem("perfil", "Perfil", "◉"));

  if (window.isAdmin) {
    items.push(navGroupLabel("Administração"));
    items.push(navItem("aprovacoes", "Aprovações", "✓"));
    items.push(navItem("usuarios", "Usuários", "◈"));
    items.push(navItem("tickets", "Tickets", "✉"));
  }

  nav.innerHTML = items.join("");

  nav.querySelectorAll(".nav-item").forEach(btn => {
    btn.addEventListener("click", () => {
      activeTab = btn.dataset.tab;
      closeMobileNav();
      renderNav();
      renderContent();
    });
  });
}

function navGroupLabel(text) {
  return `<div class="nav-group-label">${text}</div>`;
}

function navItem(key, label, icon, color, locked) {
  const active = key === activeTab ? "active" : "";
  const marker = color
    ? `<span class="nav-dot" style="background:${color}"></span>`
    : `<span style="width:16px;text-align:center;color:#A796B0;">${icon}</span>`;
  const badge = locked ? `<span class="premium-badge">Premium</span>` : "";
  return `<button class="nav-item ${active}${locked ? " locked" : ""}" data-tab="${key}" title="${label}">${marker}<span class="nav-label">${label}</span>${badge}</button>`;
}

/* ===================== Render: conteúdo principal ===================== */

function renderContent() {
  const content = document.getElementById("content");
  content.innerHTML = "";

  const locked = !window.isAdmin && window.hasAccess === false && activeTab !== "perfil";
  if (locked) {
    content.appendChild(renderPremiumLockPanel());
    return;
  }

  if (activeTab === "calendario") content.appendChild(renderCalendarioPanel());
  else if (activeTab === "revisoes") content.appendChild(renderRevisoesPanel());
  else if (activeTab === "materias") content.appendChild(renderMateriasPanel());
  else if (activeTab === "estatisticas") content.appendChild(renderEstatisticasPanel());
  else if (activeTab === "config") content.appendChild(renderConfigPanel());
  else if (activeTab === "perfil") content.appendChild(renderPerfilPanel());
  else if (activeTab === "aprovacoes") content.appendChild(renderAprovacoesPanel());
  else if (activeTab === "usuarios") content.appendChild(renderUsuariosPanel());
  else if (activeTab === "tickets") content.appendChild(renderTicketsPanel());
  else content.appendChild(renderCalendarioPanel());
}

function renderBrand() {
  const nomeEl = document.querySelector(".brand-store-name");
  const nome = (dados.prefs.profile && dados.prefs.profile.nome) || "";
  if (nomeEl) {
    nomeEl.textContent = nome;
    nomeEl.style.display = nome ? "" : "none";
  }
  document.title = nome ? `${nome} — MedAgenda` : "MedAgenda — Calendário de Revisões";
}

/* ===================== Painel: Calendário ===================== */

const HORA_PX = 44; // altura de 1 hora nas grades de semana e dia

function tituloDaVisao() {
  const { y, m } = partes(cursor);
  if (calView === "ano") return String(y);
  if (calView === "mes") return `${MESES[m - 1]} ${y}`;
  if (calView === "dia") return fmtDataLonga(cursor);
  const dias = diasDaSemana(cursor);
  const a = partes(dias[0]);
  const b = partes(dias[6]);
  if (a.y !== b.y) return `${a.d} ${MESES_CURTOS[a.m - 1]} ${a.y} – ${b.d} ${MESES_CURTOS[b.m - 1]} ${b.y}`;
  if (a.m !== b.m) return `${a.d} de ${MESES[a.m - 1].toLowerCase()} – ${b.d} de ${MESES[b.m - 1].toLowerCase()} de ${a.y}`;
  return `${a.d} – ${b.d} de ${MESES[a.m - 1].toLowerCase()} de ${a.y}`;
}

function moverCursor(passo) {
  if (calView === "ano") cursor = addMeses(cursor, 12 * passo);
  else if (calView === "mes") cursor = addMeses(cursor, passo);
  else if (calView === "semana") cursor = addDias(cursor, 7 * passo);
  else cursor = addDias(cursor, passo);
}

function renderCalendarioPanel() {
  const panel = document.createElement("section");
  panel.className = "panel";

  const pend = revisoesPendentes();
  const hoje = hojeISO();
  const atrasadas = pend.filter(x => x.atrasada).length;
  const paraHoje = pend.filter(x => x.r.data_prevista === hoje).length;

  panel.innerHTML = `
    <header class="panel-header">
      <div>
        <h1 class="page-title">Calendário</h1>
        <p class="panel-sub">
          ${paraHoje} ${paraHoje === 1 ? "revisão" : "revisões"} para hoje
          ${atrasadas ? ` · <span class="txt-bad">${atrasadas} atrasada${atrasadas === 1 ? "" : "s"}</span>` : ""}
        </p>
      </div>
      <div class="panel-actions">
        <div class="segmented cal-views">
          <button class="segmented-btn ${calView === "ano" ? "active" : ""}" data-view="ano">Ano</button>
          <button class="segmented-btn ${calView === "mes" ? "active" : ""}" data-view="mes">Mês</button>
          <button class="segmented-btn ${calView === "semana" ? "active" : ""}" data-view="semana">Semana</button>
          <button class="segmented-btn ${calView === "dia" ? "active" : ""}" data-view="dia">Dia</button>
        </div>
        <button class="primary-btn" id="btn-novo-estudo">+ Registrar estudo</button>
      </div>
    </header>

    <div class="cal-toolbar">
      <div class="cal-nav">
        <button class="ghost-btn small" id="cal-prev" title="Anterior">‹</button>
        <button class="ghost-btn small" id="cal-hoje">Hoje</button>
        <button class="ghost-btn small" id="cal-next" title="Próximo">›</button>
        <strong class="cal-titulo">${escapeHtml(tituloDaVisao())}</strong>
      </div>
      <div class="cal-filtros" id="cal-filtros"></div>
    </div>

    <div id="cal-body"></div>
  `;

  panel.querySelector("#btn-novo-estudo").addEventListener("click", () => abrirFormEstudo({ data: cursor }));
  panel.querySelector("#cal-prev").addEventListener("click", () => { moverCursor(-1); renderContent(); });
  panel.querySelector("#cal-next").addEventListener("click", () => { moverCursor(1); renderContent(); });
  panel.querySelector("#cal-hoje").addEventListener("click", () => { cursor = hojeISO(); renderContent(); });

  panel.querySelectorAll(".cal-views .segmented-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      calView = btn.dataset.view;
      localStorage.setItem("medagenda_view", calView);
      renderContent();
    });
  });

  renderFiltros(panel.querySelector("#cal-filtros"));

  const body = panel.querySelector("#cal-body");
  if (calView === "ano") body.appendChild(viewAno());
  else if (calView === "mes") body.appendChild(viewMes());
  else if (calView === "semana") body.appendChild(viewSemana());
  else body.appendChild(viewDia());

  ligarCliquesDoCalendario(body);
  return panel;
}

function renderFiltros(box) {
  if (!dados.materias.length) {
    box.innerHTML = `<span class="param-note" style="margin:0">Cadastre matérias para colorir e filtrar o calendário.</span>`;
    return;
  }

  const chips = dados.materias.filter(m => !m.arquivada).map(m => `
    <button class="filtro-chip ${filtroMaterias.has(m.id) ? "on" : ""}" data-materia="${m.id}" style="--chip:${m.cor}">
      <span class="chip-dot"></span>${escapeHtml(m.nome)}
    </button>
  `).join("");

  box.innerHTML = `
    ${chips}
    ${filtroMaterias.size ? `<button class="filtro-chip clear" id="filtro-limpar">limpar filtro</button>` : ""}
    <label class="filtro-check"><input type="checkbox" id="filtro-concluidas" ${ocultarConcluidas ? "checked" : ""}> ocultar concluídas</label>
  `;

  box.querySelectorAll("[data-materia]").forEach(btn => {
    btn.addEventListener("click", () => {
      const id = btn.dataset.materia;
      if (filtroMaterias.has(id)) filtroMaterias.delete(id); else filtroMaterias.add(id);
      renderContent();
    });
  });

  const limpar = box.querySelector("#filtro-limpar");
  if (limpar) limpar.addEventListener("click", () => { filtroMaterias.clear(); renderContent(); });

  box.querySelector("#filtro-concluidas").addEventListener("change", e => {
    ocultarConcluidas = e.target.checked;
    renderContent();
  });
}

/* ---------- Cliques (delegação num container só) ---------- */

function ligarCliquesDoCalendario(body) {
  body.addEventListener("click", e => {
    const chip = e.target.closest("[data-item]");
    if (chip) {
      const [tipo, id] = chip.dataset.item.split(":");
      if (tipo === "estudo") abrirDetalheEstudo(id);
      else abrirDetalheRevisao(id);
      return;
    }

    const maisBtn = e.target.closest("[data-mais]");
    if (maisBtn) {
      cursor = maisBtn.dataset.mais;
      calView = "dia";
      localStorage.setItem("medagenda_view", calView);
      renderContent();
      return;
    }

    const num = e.target.closest("[data-ir-dia]");
    if (num) {
      cursor = num.dataset.irDia;
      calView = "dia";
      localStorage.setItem("medagenda_view", calView);
      renderContent();
      return;
    }

    const mes = e.target.closest("[data-ir-mes]");
    if (mes) {
      cursor = mes.dataset.irMes;
      calView = "mes";
      localStorage.setItem("medagenda_view", calView);
      renderContent();
      return;
    }

    const cel = e.target.closest("[data-novo-em]");
    if (cel) abrirFormEstudo({ data: cel.dataset.novoEm, hora: cel.dataset.novoHora || "" });
  });
}

/* ---------- Chip de um item ---------- */

function chipHtml(item, opts) {
  opts = opts || {};
  const classes = ["cal-chip", item.tipo];
  if (item.tipo === "revisao") {
    if (item.concluida) classes.push("feita");
    else if (item.atrasada) classes.push("atrasada");
  }
  const marca = item.tipo === "estudo" ? "✎" : (item.concluida ? "✔" : `R${item.numero}`);
  const hora = item.hora ? `<span class="chip-hora">${item.hora}</span>` : "";
  const titulo = opts.comMateria
    ? `${escapeHtml(item.titulo)} <span class="chip-materia">· ${escapeHtml(item.materia)}</span>`
    : escapeHtml(item.titulo);
  const tip = `${item.tipo === "estudo" ? "Estudo" : `Revisão ${item.numero} (${item.intervalo} dias depois)`} — ${item.titulo} · ${item.materia}${item.hora ? " · " + item.hora : ""}`;
  return `<button class="${classes.join(" ")}" data-item="${item.tipo}:${item.id}" style="--chip:${item.cor}" title="${escapeAttr(tip)}">
      <span class="chip-marca">${marca}</span>${hora}<span class="chip-txt">${titulo}</span>
    </button>`;
}

/* ---------- Visão: Mês ---------- */

function viewMes() {
  const { y, m } = partes(cursor);
  const primeiro = montarISO(y, m, 1);
  const inicio = inicioDaSemana(primeiro);
  const hoje = hojeISO();

  const wrap = document.createElement("div");
  wrap.className = "cal-month";

  const head = nomesDiasCurtos().map(d => `<div class="cal-weekday">${d}</div>`).join("");

  let celulas = "";
  for (let i = 0; i < 42; i++) {
    const iso = addDias(inicio, i);
    const p = partes(iso);
    const fora = p.m !== m;
    // Quando a 6ª linha inteira já é do mês seguinte, nem desenha (mês curto que começa
    // no primeiro dia da semana) — evita uma faixa vazia embaixo do calendário.
    if (i === 35 && partes(addDias(inicio, 35)).m !== m && partes(addDias(inicio, 41)).m !== m) break;

    const itens = itensDoDia(iso);
    const visiveis = itens.slice(0, 3);
    const resto = itens.length - visiveis.length;
    const pendentes = itens.filter(it => it.tipo === "revisao" && !it.concluida).length;

    celulas += `
      <div class="cal-cell ${fora ? "outside" : ""} ${iso === hoje ? "today" : ""}" data-novo-em="${iso}">
        <div class="cal-cell-head">
          <button class="cal-daynum" data-ir-dia="${iso}" title="Ver o dia ${fmtDataBR(iso)}">${p.d}</button>
          ${pendentes ? `<span class="cal-badge" title="${pendentes} revisão(ões) pendente(s)">${pendentes}</span>` : ""}
        </div>
        <div class="cal-chips">
          ${visiveis.map(it => chipHtml(it)).join("")}
          ${resto > 0 ? `<button class="cal-mais" data-mais="${iso}">+${resto} mais</button>` : ""}
        </div>
      </div>`;
  }

  wrap.innerHTML = `
    <div class="cal-weekhead">${head}</div>
    <div class="cal-grid">${celulas}</div>
  `;
  return wrap;
}

/* ---------- Visão: Semana e Dia (grade por horário) ---------- */

// Distribui os itens que se sobrepõem em "faixas" lado a lado, pra dois estudos marcados
// no mesmo horário não ficarem um em cima do outro.
function calcularFaixas(itens) {
  const comHora = itens.filter(it => it.hora !== null && it.hora !== undefined);
  const layout = [];
  const ativos = [];

  comHora.forEach(it => {
    const ini = horaEmMinutos(it.hora);
    const fim = ini + Math.max(it.duracao || 30, 30);
    for (let i = ativos.length - 1; i >= 0; i--) if (ativos[i].fim <= ini) ativos.splice(i, 1);
    const usadas = new Set(ativos.map(a => a.faixa));
    let faixa = 0;
    while (usadas.has(faixa)) faixa++;
    ativos.push({ fim, faixa });
    const total = Math.max(faixa + 1, ativos.length);
    layout.push({ item: it, ini, fim, faixa, total });
  });

  // Segunda passada: quem divide espaço com alguém precisa saber o total final do grupo,
  // senão o primeiro item do grupo ficaria com largura cheia por cima dos outros.
  layout.forEach(a => {
    const grupo = layout.filter(b => b.ini < a.fim && a.ini < b.fim);
    const total = Math.max(...grupo.map(b => b.faixa + 1));
    a.total = total;
  });

  return layout;
}

function colunaDoDia(iso, opts) {
  opts = opts || {};
  const itens = itensDoDia(iso);
  const semHora = itens.filter(it => !it.hora);
  const layout = calcularFaixas(itens);
  const alturaTotal = (HORA_FIM - HORA_INICIO) * HORA_PX;

  const blocos = layout.map(l => {
    const topo = Math.max(0, Math.min(alturaTotal - 30, ((l.ini - HORA_INICIO * 60) / 60) * HORA_PX));
    const altura = Math.max(30, Math.min(alturaTotal - topo, ((l.fim - l.ini) / 60) * HORA_PX));
    const largura = 100 / l.total;
    const it = l.item;
    const classes = ["cal-bloco", it.tipo];
    if (it.tipo === "revisao") {
      if (it.concluida) classes.push("feita");
      else if (it.atrasada) classes.push("atrasada");
    }
    const marca = it.tipo === "estudo" ? "✎ Estudo" : (it.concluida ? "✔ Revisão " + it.numero : "↻ Revisão " + it.numero);
    return `
      <button class="${classes.join(" ")}" data-item="${it.tipo}:${it.id}" style="--chip:${it.cor}; top:${topo}px; height:${altura}px; left:${l.faixa * largura}%; width:calc(${largura}% - 3px)">
        <span class="bloco-linha"><span class="bloco-hora">${it.hora}</span><span class="bloco-titulo">${escapeHtml(it.titulo)}</span></span>
        <span class="bloco-sub">${marca} · ${escapeHtml(it.materia)}</span>
      </button>`;
  }).join("");

  const linhas = Array.from({ length: HORA_FIM - HORA_INICIO }, (_, i) =>
    `<div class="cal-linha" style="top:${i * HORA_PX}px" data-novo-em="${iso}" data-novo-hora="${pad2(HORA_INICIO + i)}:00"></div>`
  ).join("");

  return {
    semHora,
    html: `<div class="cal-col ${opts.hoje ? "today" : ""}" style="height:${alturaTotal}px">${linhas}${blocos}</div>`,
  };
}

function gradeHoras() {
  return Array.from({ length: HORA_FIM - HORA_INICIO }, (_, i) =>
    `<div class="cal-hora" style="height:${HORA_PX}px"><span>${pad2(HORA_INICIO + i)}:00</span></div>`
  ).join("");
}

function viewSemana() {
  const dias = diasDaSemana(cursor);
  const hoje = hojeISO();
  const nomes = nomesDiasCurtos();

  const colunas = dias.map((iso, i) => colunaDoDia(iso, { hoje: iso === hoje }));

  const cabecalho = dias.map((iso, i) => {
    const p = partes(iso);
    const pend = itensDoDia(iso).filter(it => it.tipo === "revisao" && !it.concluida).length;
    return `<div class="cal-dayhead ${iso === hoje ? "today" : ""}">
        <span class="dh-nome">${nomes[i]}</span>
        <button class="dh-num" data-ir-dia="${iso}">${p.d}</button>
        ${pend ? `<span class="cal-badge">${pend}</span>` : ""}
      </div>`;
  }).join("");

  const semHoraLinha = colunas.map((c, i) => `
    <div class="cal-allday-col" data-novo-em="${dias[i]}">
      ${c.semHora.map(it => chipHtml(it)).join("")}
    </div>`).join("");

  const temSemHora = colunas.some(c => c.semHora.length);

  const wrap = document.createElement("div");
  wrap.className = "cal-week";
  wrap.innerHTML = `
    <div class="cal-week-head"><div class="cal-gutter"></div>${cabecalho}</div>
    ${temSemHora ? `<div class="cal-allday"><div class="cal-gutter"><span>sem horário</span></div>${semHoraLinha}</div>` : ""}
    <div class="cal-timegrid">
      <div class="cal-gutter cal-hours">${gradeHoras()}</div>
      <div class="cal-cols">${colunas.map(c => c.html).join("")}</div>
    </div>
  `;

  // Começa a rolagem já no horário mais provável de estudo, em vez das 5h da manhã.
  setTimeout(() => {
    const grid = wrap.querySelector(".cal-timegrid");
    if (grid) grid.scrollTop = Math.max(0, (12 - HORA_INICIO) * HORA_PX - 40);
  }, 0);

  return wrap;
}

function viewDia() {
  const iso = cursor;
  const hoje = hojeISO();
  const col = colunaDoDia(iso, { hoje: iso === hoje });
  const itens = itensDoDia(iso);
  const pend = itens.filter(it => it.tipo === "revisao" && !it.concluida).length;

  const wrap = document.createElement("div");
  wrap.className = "cal-day";
  wrap.innerHTML = `
    <div class="cal-day-top">
      <div>
        <strong>${escapeHtml(fmtDataLonga(iso))}</strong>
        <span class="param-note" style="margin:0">
          ${itens.length} ${itens.length === 1 ? "registro" : "registros"}${pend ? ` · ${pend} ${pend === 1 ? "revisão pendente" : "revisões pendentes"}` : ""}
        </span>
      </div>
      <button class="ghost-btn small" data-novo-em="${iso}">+ Adicionar nesse dia</button>
    </div>
    ${col.semHora.length ? `
      <div class="cal-allday solo">
        <div class="cal-gutter"><span>sem horário</span></div>
        <div class="cal-allday-col">${col.semHora.map(it => chipHtml(it, { comMateria: true })).join("")}</div>
      </div>` : ""}
    <div class="cal-timegrid">
      <div class="cal-gutter cal-hours">${gradeHoras()}</div>
      <div class="cal-cols solo">${col.html}</div>
    </div>
  `;

  setTimeout(() => {
    const grid = wrap.querySelector(".cal-timegrid");
    if (grid) grid.scrollTop = Math.max(0, (12 - HORA_INICIO) * HORA_PX - 40);
  }, 0);

  return wrap;
}

/* ---------- Visão: Ano ---------- */

function viewAno() {
  const { y } = partes(cursor);
  const hoje = hojeISO();
  const nomes = nomesDiasCurtos();

  const meses = Array.from({ length: 12 }, (_, mi) => {
    const m = mi + 1;
    const primeiro = montarISO(y, m, 1);
    const inicio = inicioDaSemana(primeiro);
    const total = diasNoMes(y, m);

    let cells = "";
    for (let i = 0; i < 42; i++) {
      const iso = addDias(inicio, i);
      const p = partes(iso);
      if (i >= 35 && p.m !== m) break;
      if (p.m !== m) { cells += `<span class="mini-cell empty"></span>`; continue; }

      const itens = itensDoDia(iso);
      const pend = itens.filter(it => it.tipo === "revisao" && !it.concluida);
      const cores = [...new Set(itens.map(it => it.cor))].slice(0, 3);
      cells += `
        <button class="mini-cell ${iso === hoje ? "today" : ""} ${pend.length ? "tem-pendente" : ""}" data-ir-dia="${iso}"
          title="${fmtDataBR(iso)} — ${itens.length} registro(s)">
          <span class="mini-num">${p.d}</span>
          <span class="mini-dots">${cores.map(c => `<i style="background:${c}"></i>`).join("")}</span>
        </button>`;
    }

    const totalMes = Array.from({ length: total }, (_, i) => itensDoDia(montarISO(y, m, i + 1)).length).reduce((a, b) => a + b, 0);

    return `
      <div class="cal-mini">
        <div class="mini-head">
          <button class="mini-title" data-ir-mes="${montarISO(y, m, 1)}">${MESES[mi]}</button>
          <span class="mini-total">${totalMes || ""}</span>
        </div>
        <div class="mini-weekdays">${nomes.map(d => `<span>${d[0]}</span>`).join("")}</div>
        <div class="mini-grid">${cells}</div>
      </div>`;
  }).join("");

  const wrap = document.createElement("div");
  wrap.className = "cal-year";
  wrap.innerHTML = meses;
  return wrap;
}

/* ===================== Modal (reaproveita o estilo dos modais de ticket) ===================== */

function abrirModal(titulo, opts) {
  opts = opts || {};
  document.querySelectorAll(".ticket-modal-backdrop.cal-modal").forEach(el => el.remove());

  const backdrop = document.createElement("div");
  backdrop.className = "ticket-modal-backdrop cal-modal";
  backdrop.innerHTML = `
    <div class="ticket-modal ${opts.wide ? "wide" : ""}">
      <div class="modal-head">
        <h3>${escapeHtml(titulo)}</h3>
        <button class="icon-btn" data-fechar title="Fechar">×</button>
      </div>
      <div class="modal-body"></div>
    </div>
  `;
  document.body.appendChild(backdrop);

  function fechar() { backdrop.remove(); document.removeEventListener("keydown", onEsc); }
  function onEsc(e) { if (e.key === "Escape") fechar(); }

  backdrop.addEventListener("click", e => { if (e.target === backdrop) fechar(); });
  backdrop.querySelector("[data-fechar]").addEventListener("click", fechar);
  document.addEventListener("keydown", onEsc);

  return { backdrop, body: backdrop.querySelector(".modal-body"), fechar };
}

/* ===================== Formulário: registrar / editar estudo ===================== */

function parseIntervalosTexto(txt) {
  const list = [...new Set(String(txt).split(/[^\d]+/).map(Number).filter(n => Number.isInteger(n) && n > 0 && n <= 3650))]
    .sort((a, b) => a - b)
    .slice(0, 12);
  return list;
}

function abrirFormEstudo(opts) {
  opts = opts || {};
  const estudo = opts.estudo || null;
  const modal = abrirModal(estudo ? "Editar estudo" : "Registrar estudo", { wide: true });

  const data = estudo ? estudo.data_estudo : (opts.data || hojeISO());
  const hora = estudo ? (estudo.hora || "") : (opts.hora || dados.prefs.horaPadrao || "");
  const duracao = estudo ? (estudo.duracao_min || "") : (dados.prefs.duracaoPadrao || "");
  const materiaId = estudo ? (estudo.materia_id || "") : (opts.materiaId || "");
  const personalizado = !!(estudo && estudo.intervalos && estudo.intervalos.length);

  const materiasOpts = dados.materias
    .filter(m => !m.arquivada || m.id === materiaId)
    .map(m => `<option value="${m.id}" ${m.id === materiaId ? "selected" : ""}>${escapeHtml(m.nome)}</option>`)
    .join("");

  modal.body.innerHTML = `
    <form class="form-grid" id="form-estudo">
      <label class="campo campo-2">Matéria
        <div class="campo-inline">
          <select id="f-materia">
            <option value="">— sem matéria —</option>
            ${materiasOpts}
          </select>
          <button type="button" class="ghost-btn small" id="f-nova-materia">+ nova</button>
        </div>
      </label>

      <label class="campo campo-2">Título / assunto estudado
        <input type="text" id="f-titulo" maxlength="200" required placeholder="Ex: Cardiologia — insuficiência cardíaca"
          value="${estudo ? escapeAttr(estudo.titulo) : ""}">
      </label>

      <label class="campo">Data do estudo
        <input type="date" id="f-data" required value="${data}">
      </label>

      <label class="campo">Horário
        <input type="time" id="f-hora" value="${hora}">
      </label>

      <label class="campo">Duração (min)
        <input type="number" id="f-duracao" min="0" max="1440" step="5" placeholder="opcional" value="${duracao}">
      </label>

      <label class="campo">Intervalos de revisão
        <div class="campo-inline">
          <input type="text" id="f-intervalos" placeholder="1, 7, 15, 30, 60" ${personalizado ? "" : "disabled"}
            value="${personalizado ? estudo.intervalos.join(", ") : ""}">
          <label class="filtro-check" style="white-space:nowrap">
            <input type="checkbox" id="f-personalizar" ${personalizado ? "checked" : ""}> personalizar
          </label>
        </div>
      </label>

      <label class="campo campo-2">Anotações
        <textarea id="f-descricao" rows="3" maxlength="2000" placeholder="Tópicos, página, fonte, o que ficou difícil…">${estudo ? escapeHtml(estudo.descricao || "") : ""}</textarea>
      </label>

      <div class="campo campo-2">
        <span class="campo-label">Revisões que serão agendadas</span>
        <div class="preview-revisoes" id="f-preview"></div>
      </div>

      <div class="modal-actions campo-2">
        <button type="button" class="ghost-btn" data-cancelar>Cancelar</button>
        <button type="submit" class="primary-btn" id="f-salvar">${estudo ? "Salvar alterações" : "Registrar e agendar revisões"}</button>
      </div>
    </form>
  `;

  const $ = sel => modal.body.querySelector(sel);

  function atualizarPreview() {
    const base = $("#f-data").value || hojeISO();
    const usados = $("#f-personalizar").checked
      ? parseIntervalosTexto($("#f-intervalos").value)
      : intervalosEfetivos(null, $("#f-materia").value || null);

    if (!usados.length) {
      $("#f-preview").innerHTML = `<span class="param-note" style="margin:0">Nenhum intervalo válido — nenhuma revisão será criada.</span>`;
      return;
    }

    $("#f-preview").innerHTML = usados.map((d, i) => {
      const iso = addDias(base, d);
      return `<span class="preview-chip"><strong>R${i + 1}</strong> ${fmtDataBR(iso)} <em>+${d}d</em></span>`;
    }).join("");
  }

  $("#f-personalizar").addEventListener("change", e => {
    const campo = $("#f-intervalos");
    campo.disabled = !e.target.checked;
    if (e.target.checked && !campo.value) {
      campo.value = intervalosEfetivos(null, $("#f-materia").value || null).join(", ");
    }
    atualizarPreview();
  });

  ["#f-data", "#f-intervalos", "#f-materia"].forEach(sel => {
    $(sel).addEventListener("input", atualizarPreview);
    $(sel).addEventListener("change", atualizarPreview);
  });

  $("#f-nova-materia").addEventListener("click", () => {
    abrirFormMateria({
      aoSalvar: materia => {
        const sel = $("#f-materia");
        sel.insertAdjacentHTML("beforeend", `<option value="${materia.id}">${escapeHtml(materia.nome)}</option>`);
        sel.value = materia.id;
        atualizarPreview();
      },
    });
  });

  modal.body.querySelector("[data-cancelar]").addEventListener("click", modal.fechar);

  $("#form-estudo").addEventListener("submit", async e => {
    e.preventDefault();
    const btn = $("#f-salvar");
    btn.disabled = true;
    btn.textContent = "Salvando...";

    const payload = {
      id: estudo ? estudo.id : undefined,
      materiaId: $("#f-materia").value || null,
      titulo: $("#f-titulo").value.trim(),
      descricao: $("#f-descricao").value.trim(),
      dataEstudo: $("#f-data").value,
      hora: $("#f-hora").value || "",
      duracaoMin: $("#f-duracao").value || null,
      intervalos: $("#f-personalizar").checked ? parseIntervalosTexto($("#f-intervalos").value) : null,
    };

    try {
      const res = await calPost("estudo-save", payload);
      aplicarEstudoSalvo(res.estudo, res.revisoes);
      modal.fechar();
      showToast(estudo ? "Estudo atualizado." : "Estudo registrado — revisões agendadas.");
      renderContent();
    } catch (err) {
      console.error(err);
      showToast("⚠ " + err.message);
      btn.disabled = false;
      btn.textContent = estudo ? "Salvar alterações" : "Registrar e agendar revisões";
    }
  });

  atualizarPreview();
  setTimeout(() => $("#f-titulo").focus(), 50);
}

// Substitui o estudo e TODAS as revisões dele pelo que voltou do servidor — o servidor é
// quem manda nas datas, então nunca "adivinhamos" aqui o que ele fez.
function aplicarEstudoSalvo(estudo, revisoes) {
  const i = dados.estudos.findIndex(e => e.id === estudo.id);
  if (i >= 0) dados.estudos[i] = estudo; else dados.estudos.push(estudo);
  dados.revisoes = dados.revisoes.filter(r => r.estudo_id !== estudo.id).concat(revisoes || []);
  reindexar();
}

/* ===================== Detalhe: estudo ===================== */

function abrirDetalheEstudo(id) {
  const estudo = estudoPorId(id);
  if (!estudo) return;
  const modal = abrirModal(estudo.titulo, { wide: true });
  const cor = corDoEstudo(estudo);
  const revs = dados.revisoes.filter(r => r.estudo_id === estudo.id).sort((a, b) => a.numero - b.numero);
  const feitas = revs.filter(r => r.concluida).length;

  modal.body.innerHTML = `
    <div class="detalhe-topo" style="--chip:${cor}">
      <span class="detalhe-materia"><span class="chip-dot"></span>${escapeHtml(nomeMateria(estudo))}</span>
      <span class="detalhe-data">Estudado em ${fmtDataBR(estudo.data_estudo)}${estudo.hora ? ` às ${estudo.hora}` : ""}${estudo.duracao_min ? ` · ${estudo.duracao_min} min` : ""}</span>
    </div>

    ${estudo.descricao ? `<p class="detalhe-desc">${escapeHtml(estudo.descricao)}</p>` : ""}

    <div class="detalhe-progresso">
      <div class="barra"><div class="barra-fill" style="width:${revs.length ? (feitas / revs.length) * 100 : 0}%; background:${cor}"></div></div>
      <span>${feitas} de ${revs.length} revisões concluídas</span>
    </div>

    <div class="table-wrap">
      <table class="data-table">
        <thead><tr><th>#</th><th>Data prevista</th><th>Hora</th><th>Status</th><th></th></tr></thead>
        <tbody>
          ${revs.map(r => linhaRevisaoHtml(r)).join("") || `<tr><td colspan="5" class="empty-cell">Nenhuma revisão agendada.</td></tr>`}
        </tbody>
      </table>
    </div>

    <div class="modal-actions">
      <button class="ghost-btn small" id="det-add-rev">+ Revisão extra</button>
      <button class="ghost-btn small" id="det-excluir">Excluir estudo</button>
      <button class="primary-btn small" id="det-editar">Editar estudo</button>
    </div>
  `;

  modal.body.querySelectorAll("[data-toggle-rev]").forEach(cb => {
    cb.addEventListener("change", async () => {
      cb.disabled = true;
      try {
        await marcarRevisao(cb.dataset.toggleRev, cb.checked);
        modal.fechar();
        abrirDetalheEstudo(estudo.id);
        renderContent();
      } catch (err) {
        showToast("⚠ " + err.message);
        cb.checked = !cb.checked;
        cb.disabled = false;
      }
    });
  });

  modal.body.querySelectorAll("[data-ver-rev]").forEach(btn => {
    btn.addEventListener("click", () => { modal.fechar(); abrirDetalheRevisao(btn.dataset.verRev); });
  });

  modal.body.querySelector("#det-editar").addEventListener("click", () => {
    modal.fechar();
    abrirFormEstudo({ estudo });
  });

  modal.body.querySelector("#det-add-rev").addEventListener("click", () => {
    modal.fechar();
    abrirFormRevisaoExtra(estudo);
  });

  modal.body.querySelector("#det-excluir").addEventListener("click", e => {
    confirmPopover(e.currentTarget, "Excluir esse estudo e todas as revisões dele?", async () => {
      try {
        await calPost("estudo-delete", { id: estudo.id });
        dados.estudos = dados.estudos.filter(x => x.id !== estudo.id);
        dados.revisoes = dados.revisoes.filter(r => r.estudo_id !== estudo.id);
        reindexar();
        modal.fechar();
        showToast("Estudo excluído.");
        renderContent();
      } catch (err) {
        showToast("⚠ " + err.message);
      }
    });
  });
}

function linhaRevisaoHtml(r) {
  const hoje = hojeISO();
  const atrasada = !r.concluida && r.data_prevista < hoje;
  const status = r.concluida
    ? `<span class="tag good">✔ feita${r.concluida_em ? " em " + new Date(r.concluida_em).toLocaleDateString("pt-BR") : ""}</span>`
    : atrasada
      ? `<span class="tag bad">atrasada ${diffDias(r.data_prevista, hoje)}d</span>`
      : r.data_prevista === hoje
        ? `<span class="tag warn">é hoje</span>`
        : `<span class="tag">em ${diffDias(hoje, r.data_prevista)}d</span>`;

  return `
    <tr>
      <td><label class="rev-check" title="Marcar como revisada"><input type="checkbox" data-toggle-rev="${r.id}" ${r.concluida ? "checked" : ""}> R${r.numero}</label></td>
      <td>${fmtDataBR(r.data_prevista)} ${r.movida ? `<span class="tag mini" title="Data ajustada na mão">movida</span>` : ""}</td>
      <td>${r.hora || "—"}</td>
      <td>${status}</td>
      <td class="row-actions"><button class="ghost-btn small" data-ver-rev="${r.id}">Abrir</button></td>
    </tr>`;
}

/* ===================== Detalhe: revisão ===================== */

async function marcarRevisao(id, concluida) {
  const res = await calPost("revisao-toggle", { id, concluida });
  const i = dados.revisoes.findIndex(r => r.id === id);
  if (i >= 0) dados.revisoes[i] = res.revisao;
  reindexar();
  return res.revisao;
}

function abrirDetalheRevisao(id) {
  const r = revisaoPorId(id);
  if (!r) return;
  const estudo = estudoPorId(r.estudo_id);
  if (!estudo) return;

  const modal = abrirModal(`Revisão ${r.numero} — ${estudo.titulo}`, {});
  const cor = corDoEstudo(estudo);
  const hoje = hojeISO();
  const atrasada = !r.concluida && r.data_prevista < hoje;

  modal.body.innerHTML = `
    <div class="detalhe-topo" style="--chip:${cor}">
      <span class="detalhe-materia"><span class="chip-dot"></span>${escapeHtml(nomeMateria(estudo))}</span>
      <span class="detalhe-data">${r.intervalo_dias} dias depois do estudo de ${fmtDataBR(estudo.data_estudo)}</span>
    </div>

    ${atrasada ? `<div class="auth-notice bad" style="margin:12px 0">Atrasada há ${diffDias(r.data_prevista, hoje)} dia(s).</div>` : ""}
    ${r.concluida ? `<div class="auth-notice good" style="margin:12px 0">Concluída${r.concluida_em ? " em " + new Date(r.concluida_em).toLocaleString("pt-BR") : ""}.</div>` : ""}

    <div class="form-grid">
      <label class="campo">Data prevista<input type="date" id="r-data" value="${r.data_prevista}"></label>
      <label class="campo">Horário<input type="time" id="r-hora" value="${r.hora || ""}"></label>
      <label class="campo campo-2">Observação<input type="text" id="r-obs" maxlength="500" placeholder="opcional" value="${escapeAttr(r.observacao || "")}"></label>
    </div>
    <p class="param-note">Mudar a data aqui afeta só essa revisão — as outras continuam contadas a partir da data do estudo.</p>

    <div class="modal-actions">
      <button class="ghost-btn small" id="r-excluir">Excluir</button>
      <button class="ghost-btn small" id="r-ver-estudo">Ver estudo</button>
      <button class="ghost-btn small" id="r-mover">Salvar data</button>
      <button class="primary-btn small" id="r-toggle">${r.concluida ? "Desfazer conclusão" : "Marcar como revisada"}</button>
    </div>
  `;

  modal.body.querySelector("#r-toggle").addEventListener("click", async ev => {
    ev.currentTarget.disabled = true;
    try {
      await marcarRevisao(r.id, !r.concluida);
      modal.fechar();
      showToast(!r.concluida ? "Revisão concluída ✔" : "Conclusão desfeita.");
      renderContent();
    } catch (err) {
      showToast("⚠ " + err.message);
      ev.currentTarget.disabled = false;
    }
  });

  modal.body.querySelector("#r-mover").addEventListener("click", async () => {
    try {
      const res = await calPost("revisao-move", {
        id: r.id,
        dataPrevista: modal.body.querySelector("#r-data").value,
        hora: modal.body.querySelector("#r-hora").value || null,
        observacao: modal.body.querySelector("#r-obs").value.trim(),
      });
      const i = dados.revisoes.findIndex(x => x.id === r.id);
      if (i >= 0) dados.revisoes[i] = res.revisao;
      reindexar();
      modal.fechar();
      showToast("Revisão remarcada.");
      renderContent();
    } catch (err) {
      showToast("⚠ " + err.message);
    }
  });

  modal.body.querySelector("#r-ver-estudo").addEventListener("click", () => {
    modal.fechar();
    abrirDetalheEstudo(estudo.id);
  });

  modal.body.querySelector("#r-excluir").addEventListener("click", ev => {
    confirmPopover(ev.currentTarget, "Excluir só essa revisão?", async () => {
      try {
        await calPost("revisao-delete", { id: r.id });
        dados.revisoes = dados.revisoes.filter(x => x.id !== r.id);
        reindexar();
        modal.fechar();
        showToast("Revisão excluída.");
        renderContent();
      } catch (err) {
        showToast("⚠ " + err.message);
      }
    });
  });
}

function abrirFormRevisaoExtra(estudo) {
  const modal = abrirModal("Revisão extra", {});
  modal.body.innerHTML = `
    <p class="param-note" style="margin-top:0">Uma revisão fora do ciclo automático — útil pra reforçar um assunto antes de uma prova.</p>
    <div class="form-grid">
      <label class="campo">Data<input type="date" id="x-data" value="${addDias(hojeISO(), 1)}"></label>
      <label class="campo">Horário<input type="time" id="x-hora" value="${dados.prefs.horaPadrao || ""}"></label>
      <label class="campo campo-2">Observação<input type="text" id="x-obs" maxlength="500" placeholder="opcional"></label>
    </div>
    <div class="modal-actions">
      <button class="ghost-btn" data-cancelar>Cancelar</button>
      <button class="primary-btn" id="x-salvar">Agendar revisão</button>
    </div>
  `;
  modal.body.querySelector("[data-cancelar]").addEventListener("click", modal.fechar);
  modal.body.querySelector("#x-salvar").addEventListener("click", async ev => {
    ev.currentTarget.disabled = true;
    try {
      const res = await calPost("revisao-add", {
        estudoId: estudo.id,
        dataPrevista: modal.body.querySelector("#x-data").value,
        hora: modal.body.querySelector("#x-hora").value || null,
        observacao: modal.body.querySelector("#x-obs").value.trim(),
      });
      dados.revisoes.push(res.revisao);
      reindexar();
      modal.fechar();
      showToast("Revisão extra agendada.");
      renderContent();
    } catch (err) {
      showToast("⚠ " + err.message);
      ev.currentTarget.disabled = false;
    }
  });
}

/* ===================== Painel: Revisões (lista de pendências) ===================== */

function renderRevisoesPanel() {
  const panel = document.createElement("section");
  panel.className = "panel";
  const hoje = hojeISO();
  const pend = revisoesPendentes();

  const grupos = [
    { titulo: "Atrasadas", classe: "bad", itens: pend.filter(x => x.r.data_prevista < hoje) },
    { titulo: "Hoje", classe: "warn", itens: pend.filter(x => x.r.data_prevista === hoje) },
    { titulo: "Próximos 7 dias", classe: "", itens: pend.filter(x => x.r.data_prevista > hoje && x.r.data_prevista <= addDias(hoje, 7)) },
    { titulo: "Depois", classe: "", itens: pend.filter(x => x.r.data_prevista > addDias(hoje, 7)) },
  ];

  panel.innerHTML = `
    <header class="panel-header">
      <div>
        <h1 class="page-title">Revisões</h1>
        <p class="panel-sub">Tudo que está agendado, agrupado por urgência. Marque a caixinha quando revisar.</p>
      </div>
      <div class="panel-actions">
        <button class="primary-btn" id="btn-novo-estudo-rev">+ Registrar estudo</button>
      </div>
    </header>
    <div class="cal-filtros" id="rev-filtros"></div>
    <div id="rev-body">
      ${grupos.map(g => grupoRevisoesHtml(g)).join("")}
      ${pend.length === 0 ? `<div class="empty-state">Nenhuma revisão pendente. Registre um estudo para o sistema agendar as revisões.</div>` : ""}
    </div>
  `;

  panel.querySelector("#btn-novo-estudo-rev").addEventListener("click", () => abrirFormEstudo({ data: hojeISO() }));
  renderFiltros(panel.querySelector("#rev-filtros"));

  panel.querySelectorAll("[data-toggle-rev]").forEach(cb => {
    cb.addEventListener("change", async () => {
      cb.disabled = true;
      try {
        await marcarRevisao(cb.dataset.toggleRev, cb.checked);
        showToast("Revisão concluída ✔");
        renderContent();
      } catch (err) {
        showToast("⚠ " + err.message);
        cb.checked = !cb.checked;
        cb.disabled = false;
      }
    });
  });

  panel.querySelectorAll("[data-abrir-rev]").forEach(btn => {
    btn.addEventListener("click", () => abrirDetalheRevisao(btn.dataset.abrirRev));
  });

  return panel;
}

function grupoRevisoesHtml(g) {
  if (!g.itens.length) return "";
  const hoje = hojeISO();
  return `
    <div class="rev-grupo">
      <h3 class="rev-grupo-titulo ${g.classe}">${g.titulo} <span class="rev-grupo-count">${g.itens.length}</span></h3>
      <div class="rev-lista">
        ${g.itens.map(({ r, e }) => {
          const cor = corDoEstudo(e);
          const dias = diffDias(hoje, r.data_prevista);
          const quando = dias === 0 ? "hoje" : dias > 0 ? `em ${dias} dia${dias === 1 ? "" : "s"}` : `há ${-dias} dia${dias === -1 ? "" : "s"}`;
          return `
            <div class="rev-item" style="--chip:${cor}">
              <input type="checkbox" data-toggle-rev="${r.id}" title="Marcar como revisada">
              <button class="rev-item-main" data-abrir-rev="${r.id}">
                <span class="rev-item-titulo">${escapeHtml(e.titulo)}</span>
                <span class="rev-item-sub">${escapeHtml(nomeMateria(e))} · R${r.numero} (+${r.intervalo_dias}d) · estudado em ${fmtDataBR(e.data_estudo)}</span>
              </button>
              <span class="rev-item-data">
                <strong>${fmtDataBR(r.data_prevista)}</strong>
                <em>${r.hora ? r.hora + " · " : ""}${quando}</em>
              </span>
            </div>`;
        }).join("")}
      </div>
    </div>`;
}

/* ===================== Painel: Matérias ===================== */

function renderMateriasPanel() {
  const panel = document.createElement("section");
  panel.className = "panel";

  const linhas = dados.materias.map(m => {
    const qtd = dados.estudos.filter(e => e.materia_id === m.id).length;
    return `
      <tr class="${m.arquivada ? "linha-arquivada" : ""}">
        <td><span class="cor-bolinha" style="background:${m.cor}"></span> ${escapeHtml(m.nome)}</td>
        <td>${m.intervalos && m.intervalos.length ? m.intervalos.join(", ") + " dias" : `<span class="txt-faint">padrão da conta</span>`}</td>
        <td>${qtd}</td>
        <td>${m.arquivada ? "Arquivada" : "Ativa"}</td>
        <td class="row-actions">
          <button class="ghost-btn small" data-editar-materia="${m.id}">Editar</button>
          <button class="ghost-btn small" data-excluir-materia="${m.id}">Excluir</button>
        </td>
      </tr>`;
  }).join("");

  panel.innerHTML = `
    <header class="panel-header">
      <div>
        <h1 class="page-title">Matérias</h1>
        <p class="panel-sub">A cor da matéria é o que colore o calendário. Se quiser, dê intervalos próprios para uma matéria — eles valem no lugar dos intervalos padrão da conta.</p>
      </div>
      <div class="panel-actions"><button class="primary-btn" id="btn-nova-materia">+ Nova matéria</button></div>
    </header>
    <div class="table-wrap">
      <table class="data-table">
        <thead><tr><th>Matéria</th><th>Intervalos</th><th>Estudos</th><th>Status</th><th></th></tr></thead>
        <tbody>${linhas || `<tr><td colspan="5" class="empty-cell">Nenhuma matéria cadastrada ainda.</td></tr>`}</tbody>
      </table>
    </div>
  `;

  panel.querySelector("#btn-nova-materia").addEventListener("click", () => abrirFormMateria({ aoSalvar: () => renderContent() }));

  panel.querySelectorAll("[data-editar-materia]").forEach(btn => {
    btn.addEventListener("click", () => {
      abrirFormMateria({ materia: materiaPorId(btn.dataset.editarMateria), aoSalvar: () => renderContent() });
    });
  });

  panel.querySelectorAll("[data-excluir-materia]").forEach(btn => {
    btn.addEventListener("click", e => {
      confirmPopover(e.currentTarget, "Excluir a matéria? Os estudos continuam, mas ficam sem matéria.", async () => {
        try {
          await calPost("materia-delete", { id: btn.dataset.excluirMateria });
          dados.materias = dados.materias.filter(m => m.id !== btn.dataset.excluirMateria);
          dados.estudos.forEach(es => { if (es.materia_id === btn.dataset.excluirMateria) es.materia_id = null; });
          filtroMaterias.delete(btn.dataset.excluirMateria);
          reindexar();
          showToast("Matéria excluída.");
          renderContent();
        } catch (err) {
          showToast("⚠ " + err.message);
        }
      });
    });
  });

  return panel;
}

function abrirFormMateria(opts) {
  opts = opts || {};
  const materia = opts.materia || null;
  const modal = abrirModal(materia ? "Editar matéria" : "Nova matéria", {});
  const corAtual = materia ? materia.cor : CORES_MATERIA[dados.materias.length % CORES_MATERIA.length];
  const temIntervalos = !!(materia && materia.intervalos && materia.intervalos.length);

  modal.body.innerHTML = `
    <form class="form-grid" id="form-materia">
      <label class="campo campo-2">Nome
        <input type="text" id="m-nome" maxlength="80" required placeholder="Ex: Clínica Médica" value="${materia ? escapeAttr(materia.nome) : ""}">
      </label>

      <div class="campo campo-2">
        <span class="campo-label">Cor</span>
        <div class="cor-picker" id="m-cores">
          ${CORES_MATERIA.map(c => `<button type="button" class="cor-opt ${c === corAtual ? "on" : ""}" data-cor="${c}" style="background:${c}" title="${c}"></button>`).join("")}
          <input type="color" id="m-cor-custom" value="${corAtual}" title="Outra cor">
        </div>
      </div>

      <label class="campo campo-2">Intervalos próprios (dias)
        <div class="campo-inline">
          <input type="text" id="m-intervalos" placeholder="${(dados.prefs.intervalos || INTERVALOS_PADRAO).join(", ")}" ${temIntervalos ? "" : "disabled"}
            value="${temIntervalos ? materia.intervalos.join(", ") : ""}">
          <label class="filtro-check" style="white-space:nowrap">
            <input type="checkbox" id="m-usar-proprios" ${temIntervalos ? "checked" : ""}> usar próprios
          </label>
        </div>
      </label>

      <label class="filtro-check campo-2"><input type="checkbox" id="m-arquivada" ${materia && materia.arquivada ? "checked" : ""}> arquivar (some dos filtros e do formulário de estudo)</label>

      <div class="modal-actions campo-2">
        <button type="button" class="ghost-btn" data-cancelar>Cancelar</button>
        <button type="submit" class="primary-btn" id="m-salvar">Salvar</button>
      </div>
    </form>
  `;

  let corEscolhida = corAtual;
  modal.body.querySelectorAll("[data-cor]").forEach(b => {
    b.addEventListener("click", () => {
      corEscolhida = b.dataset.cor;
      modal.body.querySelectorAll("[data-cor]").forEach(x => x.classList.toggle("on", x === b));
      modal.body.querySelector("#m-cor-custom").value = corEscolhida;
    });
  });
  modal.body.querySelector("#m-cor-custom").addEventListener("input", e => {
    corEscolhida = e.target.value;
    modal.body.querySelectorAll("[data-cor]").forEach(x => x.classList.remove("on"));
  });

  modal.body.querySelector("#m-usar-proprios").addEventListener("change", e => {
    modal.body.querySelector("#m-intervalos").disabled = !e.target.checked;
  });

  modal.body.querySelector("[data-cancelar]").addEventListener("click", modal.fechar);

  modal.body.querySelector("#form-materia").addEventListener("submit", async e => {
    e.preventDefault();
    const btn = modal.body.querySelector("#m-salvar");
    btn.disabled = true;
    btn.textContent = "Salvando...";
    try {
      const res = await calPost("materia-save", {
        id: materia ? materia.id : undefined,
        nome: modal.body.querySelector("#m-nome").value.trim(),
        cor: corEscolhida,
        intervalos: modal.body.querySelector("#m-usar-proprios").checked
          ? parseIntervalosTexto(modal.body.querySelector("#m-intervalos").value)
          : null,
        arquivada: modal.body.querySelector("#m-arquivada").checked,
      });
      const i = dados.materias.findIndex(m => m.id === res.materia.id);
      if (i >= 0) dados.materias[i] = res.materia; else dados.materias.push(res.materia);
      dados.materias.sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
      reindexar();
      modal.fechar();
      showToast("Matéria salva.");
      if (opts.aoSalvar) opts.aoSalvar(res.materia);
    } catch (err) {
      showToast("⚠ " + err.message);
      btn.disabled = false;
      btn.textContent = "Salvar";
    }
  });

  setTimeout(() => modal.body.querySelector("#m-nome").focus(), 50);
}

/* ===================== Painel: Progresso ===================== */

function renderEstatisticasPanel() {
  const panel = document.createElement("section");
  panel.className = "panel";
  const hoje = hojeISO();

  const totalEstudos = dados.estudos.length;
  const totalRev = dados.revisoes.length;
  const feitas = dados.revisoes.filter(r => r.concluida).length;
  const atrasadas = dados.revisoes.filter(r => !r.concluida && r.data_prevista < hoje).length;
  const aderencia = totalRev ? Math.round((feitas / totalRev) * 100) : 0;
  const minutos = dados.estudos.reduce((s, e) => s + (e.duracao_min || 0), 0);

  // Últimos 12 meses de estudos por mês — barras simples, sem biblioteca de gráfico.
  const meses = [];
  for (let i = 11; i >= 0; i--) {
    const ref = addMeses(montarISO(partes(hoje).y, partes(hoje).m, 1), -i);
    const { y, m } = partes(ref);
    const prefixo = `${y}-${pad2(m)}`;
    meses.push({
      label: `${MESES_CURTOS[m - 1]}/${String(y).slice(2)}`,
      estudos: dados.estudos.filter(e => e.data_estudo.startsWith(prefixo)).length,
      revisoes: dados.revisoes.filter(r => r.concluida && r.data_prevista.startsWith(prefixo)).length,
    });
  }
  const maxBarra = Math.max(1, ...meses.map(m => Math.max(m.estudos, m.revisoes)));

  const porMateria = dados.materias.map(m => {
    const es = dados.estudos.filter(e => e.materia_id === m.id);
    const ids = new Set(es.map(e => e.id));
    const revs = dados.revisoes.filter(r => ids.has(r.estudo_id));
    return { m, estudos: es.length, revs: revs.length, feitas: revs.filter(r => r.concluida).length };
  }).filter(x => x.estudos > 0).sort((a, b) => b.estudos - a.estudos);

  panel.innerHTML = `
    <header class="panel-header">
      <div>
        <h1 class="page-title">Progresso</h1>
        <p class="panel-sub">Como o seu ciclo de revisões está andando.</p>
      </div>
    </header>

    <div class="summary-grid">
      ${cardResumo("Estudos registrados", totalEstudos, minutos ? `${Math.round(minutos / 60)} h de estudo somadas` : "")}
      ${cardResumo("Revisões concluídas", `${feitas}/${totalRev}`, `${aderencia}% de aderência`)}
      ${cardResumo("Atrasadas", atrasadas, atrasadas ? "coloque em dia quando puder" : "nada atrasado 🎉")}
      ${cardResumo("Matérias ativas", dados.materias.filter(m => !m.arquivada).length, "")}
    </div>

    <h3 class="sub-titulo">Últimos 12 meses</h3>
    <div class="barras">
      ${meses.map(m => `
        <div class="barra-col" title="${m.label}: ${m.estudos} estudo(s), ${m.revisoes} revisão(ões) concluída(s)">
          <div class="barra-dupla">
            <span class="b1" style="height:${(m.estudos / maxBarra) * 100}%"></span>
            <span class="b2" style="height:${(m.revisoes / maxBarra) * 100}%"></span>
          </div>
          <span class="barra-label">${m.label}</span>
        </div>`).join("")}
    </div>
    <p class="param-note"><span class="legenda b1"></span> estudos registrados &nbsp; <span class="legenda b2"></span> revisões concluídas</p>

    <h3 class="sub-titulo">Por matéria</h3>
    <div class="table-wrap">
      <table class="data-table">
        <thead><tr><th>Matéria</th><th>Estudos</th><th>Revisões</th><th>Concluídas</th><th>Aderência</th></tr></thead>
        <tbody>
          ${porMateria.map(x => `
            <tr>
              <td><span class="cor-bolinha" style="background:${x.m.cor}"></span> ${escapeHtml(x.m.nome)}</td>
              <td>${x.estudos}</td>
              <td>${x.revs}</td>
              <td>${x.feitas}</td>
              <td>${x.revs ? Math.round((x.feitas / x.revs) * 100) : 0}%</td>
            </tr>`).join("") || `<tr><td colspan="5" class="empty-cell">Nenhum estudo registrado ainda.</td></tr>`}
        </tbody>
      </table>
    </div>
  `;

  return panel;
}

function cardResumo(label, valor, sub) {
  return `<div class="summary-card"><span class="label">${label}</span><span class="value">${valor}</span>${sub ? `<span class="sub">${sub}</span>` : ""}</div>`;
}

/* ===================== Painel: Configurações ===================== */

function renderConfigPanel() {
  const panel = document.createElement("section");
  panel.className = "panel";
  const p = dados.prefs;

  panel.innerHTML = `
    <header class="panel-header">
      <div>
        <h1 class="page-title">Configurações</h1>
        <p class="panel-sub">Valem para todo estudo novo que não tiver intervalos próprios (nem pela matéria, nem pelo próprio registro).</p>
      </div>
    </header>

    <div class="param-grid">
      <div class="param-card">
        <label>Intervalos padrão de revisão (dias)</label>
        <input type="text" class="text-field" id="cfg-intervalos" value="${(p.intervalos || INTERVALOS_PADRAO).join(", ")}">
        <div class="preview-revisoes" id="cfg-preview" style="margin-top:10px"></div>
        <p class="param-note">Separe por vírgula. Ex: <code>1, 7, 15, 30, 60</code> agenda cinco revisões — 1 dia, 1 semana, 15 dias, 1 mês e 2 meses depois do estudo.</p>
      </div>

      <div class="param-card">
        <label>Horário padrão das revisões</label>
        <input type="time" class="text-field" id="cfg-hora" value="${p.horaPadrao || "19:00"}">
        <p class="param-note">Usado quando você registra um estudo sem informar horário.</p>
      </div>

      <div class="param-card">
        <label>Duração padrão do estudo (min)</label>
        <input type="number" class="text-field" id="cfg-duracao" min="0" max="1440" step="5" value="${p.duracaoPadrao || ""}" placeholder="opcional">
        <p class="param-note">Só preenche o formulário por conveniência — dá pra mudar em cada registro.</p>
      </div>

      <div class="param-card">
        <label>A semana começa em</label>
        <select class="text-field" id="cfg-semana">
          <option value="segunda" ${p.inicioSemana !== "domingo" ? "selected" : ""}>Segunda-feira</option>
          <option value="domingo" ${p.inicioSemana === "domingo" ? "selected" : ""}>Domingo</option>
        </select>
        <p class="param-note">Afeta as visões de mês, semana e ano.</p>
      </div>
    </div>

    <div class="modal-actions" style="justify-content:flex-start">
      <button class="primary-btn" id="cfg-salvar">Salvar configurações</button>
    </div>

    <p class="param-note">
      Mudar os intervalos aqui <strong>não</strong> reagenda os estudos que já existem — pra aplicar num estudo antigo,
      abra ele e salve de novo. Revisões já concluídas ou movidas na mão nunca são alteradas.
    </p>
  `;

  function preview() {
    const list = parseIntervalosTexto(panel.querySelector("#cfg-intervalos").value);
    const base = hojeISO();
    panel.querySelector("#cfg-preview").innerHTML = list.length
      ? list.map((d, i) => `<span class="preview-chip"><strong>R${i + 1}</strong> ${fmtDataBR(addDias(base, d))} <em>+${d}d</em></span>`).join("")
      : `<span class="param-note" style="margin:0">Informe pelo menos um número.</span>`;
  }
  panel.querySelector("#cfg-intervalos").addEventListener("input", preview);
  preview();

  panel.querySelector("#cfg-salvar").addEventListener("click", async ev => {
    const btn = ev.currentTarget;
    btn.disabled = true;
    btn.textContent = "Salvando...";
    try {
      const res = await calPost("prefs-save", {
        profile: dados.prefs.profile,
        intervalos: parseIntervalosTexto(panel.querySelector("#cfg-intervalos").value),
        horaPadrao: panel.querySelector("#cfg-hora").value,
        duracaoPadrao: panel.querySelector("#cfg-duracao").value || null,
        inicioSemana: panel.querySelector("#cfg-semana").value,
      });
      dados.prefs = res.prefs;
      showToast("Configurações salvas.");
      renderContent();
    } catch (err) {
      showToast("⚠ " + err.message);
      btn.disabled = false;
      btn.textContent = "Salvar configurações";
    }
  });

  return panel;
}

/* ===================== Painel: Perfil ===================== */

function renderPerfilPanel() {
  const panel = document.createElement("section");
  panel.className = "panel";

  panel.innerHTML = `
    <header class="panel-header">
      <div>
        <h1 class="page-title">Perfil</h1>
        <p class="panel-sub">Seu nome aparece no menu lateral e no título da página.</p>
      </div>
    </header>

    <div class="param-grid">
      <div class="param-card">
        <label>Seu nome</label>
        <input type="text" class="text-field" id="perfil-nome" maxlength="80" value="${escapeAttr((dados.prefs.profile && dados.prefs.profile.nome) || "")}" placeholder="Ex: Guilherme">
        <p class="param-note">Deixe em branco pra não mostrar essa linha no menu.</p>
      </div>

      <div class="param-card">
        <label>Conta</label>
        <p class="param-note" style="margin-top:0">${escapeHtml(window.userEmail || "")}${window.isAdmin ? " · administrador" : ""}</p>
        <button class="ghost-btn small" id="perfil-backup">⭳ Exportar backup (JSON)</button>
        <p class="param-note">Baixa todos os seus estudos, revisões e matérias num arquivo — bom guardar de vez em quando.</p>
      </div>
    </div>

    <div class="modal-actions" style="justify-content:flex-start">
      <button class="primary-btn" id="perfil-salvar">Salvar</button>
    </div>
  `;

  panel.querySelector("#perfil-backup").addEventListener("click", exportarBackup);

  panel.querySelector("#perfil-salvar").addEventListener("click", async ev => {
    const btn = ev.currentTarget;
    btn.disabled = true;
    try {
      const res = await calPost("prefs-save", {
        ...dados.prefs,
        profile: { nome: panel.querySelector("#perfil-nome").value.trim() },
      });
      dados.prefs = res.prefs;
      renderBrand();
      showToast("Perfil salvo.");
    } catch (err) {
      showToast("⚠ " + err.message);
    }
    btn.disabled = false;
  });

  return panel;
}

function exportarBackup() {
  const conteudo = JSON.stringify({
    exportadoEm: new Date().toISOString(),
    prefs: dados.prefs,
    materias: dados.materias,
    estudos: dados.estudos,
    revisoes: dados.revisoes,
  }, null, 2);

  const blob = new Blob([conteudo], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `medagenda-backup-${hojeISO()}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  showToast("Backup exportado.");
}

/* ===================== Sidebar recolher/expandir ===================== */

const SIDEBAR_COLLAPSE_KEY = "medagenda_sidebarCollapsed";
let sidebarCollapsed = localStorage.getItem(SIDEBAR_COLLAPSE_KEY) === "1";

function applySidebarState() {
  const sidebar = document.getElementById("sidebar");
  const btn = document.getElementById("btn-toggle-sidebar");
  sidebar.classList.toggle("collapsed", sidebarCollapsed);
  if (btn) {
    btn.textContent = sidebarCollapsed ? "›" : "‹";
    btn.title = sidebarCollapsed ? "Expandir menu" : "Recolher menu";
  }
}

document.getElementById("btn-toggle-sidebar").addEventListener("click", () => {
  sidebarCollapsed = !sidebarCollapsed;
  localStorage.setItem(SIDEBAR_COLLAPSE_KEY, sidebarCollapsed ? "1" : "0");
  applySidebarState();
});

/* ===================== Menu mobile (hambúrguer) =====================
   Em telas estreitas o menu lateral vira um "acordeão" fechado por padrão embaixo da
   marca — abre/fecha com o botão ☰ e fecha sozinho ao escolher uma aba. */

let mobileNavOpen = false;

function applyMobileNavState() {
  const sidebar = document.getElementById("sidebar");
  const btn = document.getElementById("btn-mobile-nav-toggle");
  sidebar.classList.toggle("mobile-nav-open", mobileNavOpen);
  if (btn) {
    btn.textContent = mobileNavOpen ? "✕" : "☰";
    btn.setAttribute("aria-label", mobileNavOpen ? "Fechar menu" : "Abrir menu");
  }
}

function closeMobileNav() {
  if (!mobileNavOpen) return;
  mobileNavOpen = false;
  applyMobileNavState();
}

const btnMobileNavToggle = document.getElementById("btn-mobile-nav-toggle");
if (btnMobileNavToggle) {
  btnMobileNavToggle.addEventListener("click", () => {
    mobileNavOpen = !mobileNavOpen;
    applyMobileNavState();
  });
}

/* ===================== Tema claro/escuro ===================== */

const THEME_KEY = "medagenda_theme";
let theme = localStorage.getItem(THEME_KEY) || "light";

function applyTheme() {
  document.documentElement.setAttribute("data-theme", theme);
  const btn = document.getElementById("btn-theme-toggle");
  if (btn) {
    const isDark = theme === "dark";
    btn.querySelector(".btn-icon").textContent = isDark ? "☀" : "☾";
    btn.querySelector(".btn-label").textContent = isDark ? "Modo claro" : "Modo escuro";
    btn.title = isDark ? "Mudar para modo claro" : "Mudar para modo escuro";
  }
}

document.getElementById("btn-theme-toggle").addEventListener("click", () => {
  theme = theme === "dark" ? "light" : "dark";
  localStorage.setItem(THEME_KEY, theme);
  applyTheme();
});

applyTheme();

const btnExport = document.getElementById("btn-export");
if (btnExport) btnExport.addEventListener("click", exportarBackup);

/* ===================== Init =====================
   O app não inicia sozinho: quem chama startApp() é o auth.js, depois de confirmar que
   existe uma sessão válida (usuário logado e aprovado). */

async function startApp() {
  try {
    const res = await calGet("dados");
    dados = {
      prefs: res.prefs || dados.prefs,
      materias: res.materias || [],
      estudos: res.estudos || [],
      revisoes: res.revisoes || [],
    };
  } catch (e) {
    console.error("Falha ao carregar os dados do calendário.", e);
    showToast("⚠ Não foi possível carregar seus dados agora. Tente recarregar a página.");
  }

  reindexar();
  cursor = hojeISO();
  renderNav();
  renderContent();
  renderBrand();
  renderAccountBadge();
  applySidebarState();
  applyMobileNavState();
  if (!window.isAdmin) renderFloatingTicketButton();
  startTicketNotifications({
    onNewMessages: () => { if (activeTab === "tickets") renderContent(); },
  });
}

window.startApp = startApp;

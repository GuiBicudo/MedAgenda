// Todas as rotas do calendário num arquivo só (o plano gratuito da Vercel permite até 12
// Serverless Functions por projeto, então cada área do app vira UMA function com um pedaço
// dinâmico na URL escolhendo a ação): /api/calendario/dados, /api/calendario/estudo-save,
// /api/calendario/revisao-toggle, e assim por diante.
const { sql } = require("../_db");
const { getSessionFromEvent, isOwnerEmail, json } = require("../_auth");
const { toVercelHandler } = require("../_vercelAdapter");

const INTERVALOS_PADRAO = [1, 7, 15, 30, 60];
const MAX_REVISOES = 12; // teto de segurança: ninguém precisa de 500 revisões por estudo

/* ===================== Helpers ===================== */

// Soma dias a uma data no formato "aaaa-mm-dd" sem passar por fuso horário nenhum: usa
// Date.UTC, então "2026-03-01" + 1 é sempre "2026-03-02", independente de horário de verão
// ou de onde o servidor da Vercel estiver rodando.
function addDays(isoDate, days) {
  const [y, m, d] = String(isoDate).slice(0, 10).split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

function isValidDate(v) {
  return typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !isNaN(Date.parse(v));
}

// Aceita "19:00" ou "19:00:00"; devolve null pra qualquer coisa fora disso (o horário é
// opcional em estudos e revisões).
function normalizeTime(v) {
  if (!v) return null;
  const m = String(v).match(/^(\d{1,2}):(\d{2})(:\d{2})?$/);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return `${String(h).padStart(2, "0")}:${m[2]}`;
}

// Limpa uma lista de intervalos vinda do front: só inteiros positivos, sem repetição, em
// ordem crescente. Devolve null quando não veio nada (= "herda o padrão").
function normalizeIntervalos(v) {
  if (!Array.isArray(v)) return null;
  const list = [...new Set(v.map(Number).filter(x => Number.isInteger(x) && x > 0 && x <= 3650))]
    .sort((a, b) => a - b)
    .slice(0, MAX_REVISOES);
  return list.length ? list : null;
}

// Converte [1,7,15] no literal de array do Postgres ("{1,7,15}") para mandar como um
// parâmetro de texto com cast explícito (::integer[]). É mais previsível do que confiar em
// como cada driver serializa um array JavaScript dentro de uma query parametrizada.
function toPgIntArray(list) {
  return list && list.length ? `{${list.join(",")}}` : null;
}

// Caminho inverso: o driver normalmente já devolve integer[] como array JS, mas se vier a
// string crua ("{1,7,15}") isso aqui evita que o front receba algo que ele não sabe ler.
function fromPgIntArray(v) {
  if (Array.isArray(v)) return v;
  if (typeof v === "string") {
    const nums = v.replace(/[{}]/g, "").split(",").map(Number).filter(n => Number.isInteger(n));
    return nums.length ? nums : null;
  }
  return null;
}

function normalizarMateria(m) {
  return { ...m, intervalos: fromPgIntArray(m.intervalos) };
}

function normalizarEstudo(e) {
  return { ...e, intervalos: fromPgIntArray(e.intervalos) };
}

function trim(v, max) {
  return v === undefined || v === null ? null : String(v).trim().slice(0, max) || null;
}

async function readBody(event) {
  try {
    return JSON.parse(event.body || "{}");
  } catch (e) {
    return null;
  }
}

// Guarda de escrita: conta bloqueada ou trial vencido não salva nada, mesmo que o
// front-end deixe (sessões de até 30 dias não sabem sozinhas que a situação mudou).
async function assertCanWrite(session) {
  if (isOwnerEmail(session.email)) return null;
  const [user] = await sql`select trial_ends_at, blocked_at from users where id = ${session.id}`;
  if (user && user.blocked_at) return json(403, { error: "blocked", message: "Seu acesso foi bloqueado." });
  if (user && user.trial_ends_at && new Date(user.trial_ends_at) < new Date()) {
    return json(403, { error: "trial_expired", message: "Seu período de teste expirou." });
  }
  return null;
}

async function getPrefs(userId) {
  const rows = await sql`select data from user_prefs where user_id = ${userId}`;
  const data = (rows[0] && rows[0].data) || {};
  return {
    profile: data.profile || { nome: "" },
    intervalos: normalizeIntervalos(data.intervalos) || INTERVALOS_PADRAO,
    horaPadrao: normalizeTime(data.horaPadrao) || "19:00",
    duracaoPadrao: Number(data.duracaoPadrao) || null,
    inicioSemana: data.inicioSemana === "domingo" ? "domingo" : "segunda",
  };
}

/* ===================== Regeneração das revisões =====================
   Regra do sistema (escolhida na hora de montar o app): as datas de revisão são SEMPRE
   contadas a partir da data do estudo — data_estudo + intervalo. Concluir uma revisão
   atrasada não empurra as seguintes, e pular uma não bagunça o resto do ciclo.

   Ao salvar um estudo, as revisões dele são recalculadas, mas com duas exceções que nunca
   são sobrescritas: revisões já CONCLUÍDAS (histórico é histórico) e revisões que você
   moveu na mão (movida = true). O resto é atualizado/criado/removido pra bater com os
   intervalos vigentes. */
async function regenerarRevisoes(userId, estudo, intervalos) {
  const existentes = await sql`
    select id, numero, concluida, movida from revisoes
    where estudo_id = ${estudo.id} and user_id = ${userId}
    order by numero
  `;
  const porNumero = new Map(existentes.map(r => [r.numero, r]));

  for (let i = 0; i < intervalos.length; i++) {
    const numero = i + 1;
    const dias = intervalos[i];
    const dataPrevista = addDays(estudo.data_estudo, dias);
    const atual = porNumero.get(numero);

    if (!atual) {
      await sql`
        insert into revisoes (user_id, estudo_id, numero, intervalo_dias, data_prevista, hora)
        values (${userId}, ${estudo.id}, ${numero}, ${dias}, ${dataPrevista}, ${estudo.hora})
      `;
    } else if (!atual.concluida && !atual.movida) {
      await sql`
        update revisoes
        set intervalo_dias = ${dias}, data_prevista = ${dataPrevista}, hora = ${estudo.hora}
        where id = ${atual.id}
      `;
    }
    porNumero.delete(numero);
  }

  // Sobrou revisão com número maior do que a lista de intervalos atual (você reduziu os
  // intervalos): apaga as que ainda não foram feitas e preserva as concluídas.
  const sobrando = [...porNumero.values()].filter(r => !r.concluida);
  for (const r of sobrando) {
    await sql`delete from revisoes where id = ${r.id} and user_id = ${userId}`;
  }
}

// Descobre quais intervalos valem pra um estudo: os dele, senão os da matéria, senão os
// padrão da conta.
async function resolverIntervalos(userId, intervalosEstudo, materiaId) {
  if (intervalosEstudo) return intervalosEstudo;
  if (materiaId) {
    const [m] = await sql`select intervalos from materias where id = ${materiaId} and user_id = ${userId}`;
    const daMateria = m && normalizeIntervalos(fromPgIntArray(m.intervalos));
    if (daMateria) return daMateria;
  }
  const prefs = await getPrefs(userId);
  return prefs.intervalos;
}

/* ===================== Ações ===================== */

// Carrega tudo de uma vez (matérias + estudos + revisões + preferências). É um app pessoal,
// então o volume é pequeno; carregar tudo deixa a navegação entre mês/semana/dia/ano
// instantânea, sem uma ida ao servidor a cada clique de seta.
async function handleDados(session) {
  const [prefs, materias, estudos, revisoes] = await Promise.all([
    getPrefs(session.id),
    sql`select id, nome, cor, intervalos, arquivada from materias where user_id = ${session.id} order by nome`,
    sql`select id, materia_id, titulo, descricao, to_char(data_estudo, 'YYYY-MM-DD') as data_estudo,
               to_char(hora, 'HH24:MI') as hora, duracao_min, intervalos
        from estudos where user_id = ${session.id} order by data_estudo, hora nulls last`,
    sql`select id, estudo_id, numero, intervalo_dias, to_char(data_prevista, 'YYYY-MM-DD') as data_prevista,
               to_char(hora, 'HH24:MI') as hora, concluida, concluida_em, movida, observacao
        from revisoes where user_id = ${session.id} order by data_prevista, hora nulls last`,
  ]);

  return json(200, {
    prefs,
    materias: materias.map(normalizarMateria),
    estudos: estudos.map(normalizarEstudo),
    revisoes,
  });
}

async function handlePrefsSave(session, body) {
  const atual = await getPrefs(session.id);
  const data = {
    profile: { nome: trim((body.profile && body.profile.nome) ?? atual.profile.nome, 80) || "" },
    intervalos: normalizeIntervalos(body.intervalos) || atual.intervalos,
    horaPadrao: normalizeTime(body.horaPadrao) || atual.horaPadrao,
    duracaoPadrao: Number(body.duracaoPadrao) > 0 ? Math.min(Number(body.duracaoPadrao), 1440) : null,
    inicioSemana: body.inicioSemana === "domingo" ? "domingo" : "segunda",
  };

  await sql`
    insert into user_prefs (user_id, data, updated_at)
    values (${session.id}, ${JSON.stringify(data)}::jsonb, now())
    on conflict (user_id) do update set data = excluded.data, updated_at = now()
  `;

  return json(200, { prefs: data });
}

async function handleMateriaSave(session, body) {
  const nome = trim(body.nome, 80);
  if (!nome) return json(400, { error: "O nome da matéria é obrigatório." });
  const cor = /^#[0-9a-fA-F]{6}$/.test(body.cor || "") ? body.cor : "#FF6A1A";
  const intervalos = normalizeIntervalos(body.intervalos);
  const arquivada = !!body.arquivada;

  let materia;
  if (body.id) {
    const rows = await sql`
      update materias set nome = ${nome}, cor = ${cor}, intervalos = ${toPgIntArray(intervalos)}::integer[], arquivada = ${arquivada}
      where id = ${body.id} and user_id = ${session.id}
      returning id, nome, cor, intervalos, arquivada
    `;
    if (!rows[0]) return json(404, { error: "Matéria não encontrada." });
    materia = normalizarMateria(rows[0]);
  } else {
    const rows = await sql`
      insert into materias (user_id, nome, cor, intervalos, arquivada)
      values (${session.id}, ${nome}, ${cor}, ${toPgIntArray(intervalos)}::integer[], ${arquivada})
      returning id, nome, cor, intervalos, arquivada
    `;
    materia = normalizarMateria(rows[0]);
  }

  return json(200, { materia });
}

async function handleMateriaDelete(session, body) {
  if (!body.id) return json(400, { error: "id é obrigatório." });
  // Os estudos continuam existindo (materia_id vira null pela FK "on delete set null") —
  // apagar uma matéria não pode apagar meses de histórico junto sem avisar.
  await sql`delete from materias where id = ${body.id} and user_id = ${session.id}`;
  return json(200, { ok: true });
}

async function handleEstudoSave(session, body) {
  const titulo = trim(body.titulo, 200);
  if (!titulo) return json(400, { error: "O título do estudo é obrigatório." });
  if (!isValidDate(body.dataEstudo)) return json(400, { error: "Data do estudo inválida." });

  const prefs = await getPrefs(session.id);
  const materiaId = body.materiaId || null;
  const descricao = trim(body.descricao, 2000);
  const hora = normalizeTime(body.hora) || (body.hora === "" ? null : prefs.horaPadrao);
  const duracao = Number(body.duracaoMin) > 0 ? Math.min(Math.round(Number(body.duracaoMin)), 1440) : null;
  const intervalosEstudo = normalizeIntervalos(body.intervalos);

  if (materiaId) {
    const [m] = await sql`select id from materias where id = ${materiaId} and user_id = ${session.id}`;
    if (!m) return json(400, { error: "Matéria inválida." });
  }

  let estudo;
  if (body.id) {
    const rows = await sql`
      update estudos
      set materia_id = ${materiaId}, titulo = ${titulo}, descricao = ${descricao},
          data_estudo = ${body.dataEstudo}, hora = ${hora}, duracao_min = ${duracao},
          intervalos = ${toPgIntArray(intervalosEstudo)}::integer[], updated_at = now()
      where id = ${body.id} and user_id = ${session.id}
      returning id, materia_id, titulo, descricao, to_char(data_estudo, 'YYYY-MM-DD') as data_estudo,
                to_char(hora, 'HH24:MI') as hora, duracao_min, intervalos
    `;
    if (!rows[0]) return json(404, { error: "Estudo não encontrado." });
    estudo = normalizarEstudo(rows[0]);
  } else {
    const rows = await sql`
      insert into estudos (user_id, materia_id, titulo, descricao, data_estudo, hora, duracao_min, intervalos)
      values (${session.id}, ${materiaId}, ${titulo}, ${descricao}, ${body.dataEstudo}, ${hora}, ${duracao}, ${toPgIntArray(intervalosEstudo)}::integer[])
      returning id, materia_id, titulo, descricao, to_char(data_estudo, 'YYYY-MM-DD') as data_estudo,
                to_char(hora, 'HH24:MI') as hora, duracao_min, intervalos
    `;
    estudo = normalizarEstudo(rows[0]);
  }

  const intervalos = await resolverIntervalos(session.id, intervalosEstudo, materiaId);
  await regenerarRevisoes(session.id, estudo, intervalos);

  const revisoes = await sql`
    select id, estudo_id, numero, intervalo_dias, to_char(data_prevista, 'YYYY-MM-DD') as data_prevista,
           to_char(hora, 'HH24:MI') as hora, concluida, concluida_em, movida, observacao
    from revisoes where estudo_id = ${estudo.id} and user_id = ${session.id} order by numero
  `;

  return json(200, { estudo, revisoes });
}

async function handleEstudoDelete(session, body) {
  if (!body.id) return json(400, { error: "id é obrigatório." });
  // As revisões somem junto (FK "on delete cascade") — elas não fazem sentido sem o estudo.
  await sql`delete from estudos where id = ${body.id} and user_id = ${session.id}`;
  return json(200, { ok: true });
}

async function handleRevisaoToggle(session, body) {
  if (!body.id) return json(400, { error: "id é obrigatório." });
  const concluida = !!body.concluida;
  const rows = await sql`
    update revisoes
    set concluida = ${concluida}, concluida_em = ${concluida ? new Date().toISOString() : null}
    where id = ${body.id} and user_id = ${session.id}
    returning id, estudo_id, numero, intervalo_dias, to_char(data_prevista, 'YYYY-MM-DD') as data_prevista,
              to_char(hora, 'HH24:MI') as hora, concluida, concluida_em, movida, observacao
  `;
  if (!rows[0]) return json(404, { error: "Revisão não encontrada." });
  return json(200, { revisao: rows[0] });
}

// Move uma revisão pra outra data/horário. Marca movida = true pra que salvar o estudo de
// novo (ou mudar os intervalos) não jogue essa revisão de volta pra data calculada.
async function handleRevisaoMove(session, body) {
  if (!body.id) return json(400, { error: "id é obrigatório." });
  if (!isValidDate(body.dataPrevista)) return json(400, { error: "Data inválida." });
  const hora = normalizeTime(body.hora);
  const rows = await sql`
    update revisoes
    set data_prevista = ${body.dataPrevista}, hora = ${hora}, movida = true,
        observacao = ${trim(body.observacao, 500)}
    where id = ${body.id} and user_id = ${session.id}
    returning id, estudo_id, numero, intervalo_dias, to_char(data_prevista, 'YYYY-MM-DD') as data_prevista,
              to_char(hora, 'HH24:MI') as hora, concluida, concluida_em, movida, observacao
  `;
  if (!rows[0]) return json(404, { error: "Revisão não encontrada." });
  return json(200, { revisao: rows[0] });
}

// Revisão extra, fora do ciclo automático (ex: "vou revisar isso de novo antes da prova").
async function handleRevisaoAdd(session, body) {
  if (!body.estudoId) return json(400, { error: "estudoId é obrigatório." });
  if (!isValidDate(body.dataPrevista)) return json(400, { error: "Data inválida." });

  const [estudo] = await sql`
    select id, to_char(data_estudo, 'YYYY-MM-DD') as data_estudo
    from estudos where id = ${body.estudoId} and user_id = ${session.id}
  `;
  if (!estudo) return json(404, { error: "Estudo não encontrado." });

  const [{ max }] = await sql`select coalesce(max(numero), 0) as max from revisoes where estudo_id = ${estudo.id}`;
  const dias = Math.round((Date.parse(body.dataPrevista) - Date.parse(estudo.data_estudo)) / 86400000);

  const rows = await sql`
    insert into revisoes (user_id, estudo_id, numero, intervalo_dias, data_prevista, hora, movida, observacao)
    values (${session.id}, ${estudo.id}, ${Number(max) + 1}, ${dias}, ${body.dataPrevista},
            ${normalizeTime(body.hora)}, true, ${trim(body.observacao, 500)})
    returning id, estudo_id, numero, intervalo_dias, to_char(data_prevista, 'YYYY-MM-DD') as data_prevista,
              to_char(hora, 'HH24:MI') as hora, concluida, concluida_em, movida, observacao
  `;
  return json(200, { revisao: rows[0] });
}

async function handleRevisaoDelete(session, body) {
  if (!body.id) return json(400, { error: "id é obrigatório." });
  await sql`delete from revisoes where id = ${body.id} and user_id = ${session.id}`;
  return json(200, { ok: true });
}

/* ===================== Roteador ===================== */

async function handler(event) {
  const session = await getSessionFromEvent(event);
  if (!session) return json(401, { error: "not_authenticated" });

  const action = event.queryStringParameters && event.queryStringParameters.action;

  if (action === "dados") {
    if (event.httpMethod !== "GET") return json(405, { error: "method_not_allowed" });
    return handleDados(session);
  }

  if (event.httpMethod !== "POST") return json(405, { error: "method_not_allowed" });

  const blocked = await assertCanWrite(session);
  if (blocked) return blocked;

  const body = await readBody(event);
  if (!body) return json(400, { error: "invalid_json" });

  switch (action) {
    case "prefs-save": return handlePrefsSave(session, body);
    case "materia-save": return handleMateriaSave(session, body);
    case "materia-delete": return handleMateriaDelete(session, body);
    case "estudo-save": return handleEstudoSave(session, body);
    case "estudo-delete": return handleEstudoDelete(session, body);
    case "revisao-toggle": return handleRevisaoToggle(session, body);
    case "revisao-move": return handleRevisaoMove(session, body);
    case "revisao-add": return handleRevisaoAdd(session, body);
    case "revisao-delete": return handleRevisaoDelete(session, body);
    default: return json(404, { error: "not_found" });
  }
}

module.exports = toVercelHandler(handler);

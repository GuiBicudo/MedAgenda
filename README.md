# MedAgenda — calendário de revisões

Você registra o que estudou num dia (com horário, se quiser) e o sistema agenda sozinho as revisões daquele assunto no calendário.

Site estático + Serverless Functions na **Vercel**, banco **Postgres na Neon**, e-mails pelo **Resend**. O login, o menu lateral retrátil e o modo claro/escuro são os mesmos do ShopStock (gestão de lojas) — o código dessas partes foi reaproveitado.

## Como o agendamento funciona

Ao salvar um estudo, o sistema cria uma revisão para cada intervalo configurado:

```
estudo em 15/08  →  R1 16/08 (+1d)   R2 22/08 (+7d)   R3 30/08 (+15d)
                    R4 14/09 (+30d)  R5 14/10 (+60d)
```

**As datas são sempre contadas a partir da data do estudo.** Concluir uma revisão atrasada não empurra as seguintes, e pular uma não desmonta o ciclo — é o comportamento mais previsível para quem estuda em ritmo irregular.

Os intervalos vêm, nessa ordem de prioridade:

1. os do próprio registro de estudo (marcando "personalizar" no formulário);
2. os da matéria (ex: Cirurgia com `2, 10, 30`);
3. os padrão da conta (Configurações — vêm como `1, 7, 15, 30, 60`).

Editar um estudo recalcula as revisões dele, **exceto** as que já foram concluídas e as que você moveu na mão — essas ficam como estão. Mudar os intervalos padrão não mexe em estudos antigos; pra aplicar num deles, é só abrir e salvar de novo.

## As telas

| Aba | O que faz |
|---|---|
| **Calendário** | Visões **Ano**, **Mês**, **Semana** e **Dia**. Semana e dia têm grade por horário. Clicar num dia vazio já abre o formulário com aquela data; clicar no número do dia vai pra visão Dia. |
| **Revisões** | Lista de pendências agrupada em Atrasadas / Hoje / Próximos 7 dias / Depois, com caixinha pra marcar como feita. |
| **Matérias** | Nome, cor (é ela que colore o calendário) e intervalos próprios. |
| **Progresso** | Total de estudos, aderência às revisões, barras dos últimos 12 meses e desempenho por matéria. |
| **Configurações** | Intervalos padrão, horário padrão, duração padrão e início da semana (segunda ou domingo). |
| **Perfil** | Seu nome e o botão de exportar backup (JSON). |
| **Administração** | Aprovações, Usuários e Tickets — só aparece pro admin (`OWNER_EMAIL`). |

## Arquivos

```
index.html          estrutura da página (menu lateral + área de conteúdo)
logo.png            logo MedAgenda (tela de login)
logo-escuro.png     mesma logo com o texto claro, usada no modo escuro
icone.png           só o símbolo — menu lateral e favicons
logo_med_agenda     arquivo original da logo (fonte, não é usado pelo site)
styles.css          estilos, incluindo o modo claro/escuro (variáveis CSS)
app.js              o calendário: estado, visões, formulários e chamadas à API
conta.js            reaproveitado do ShopStock: aprovações, usuários, tickets, toasts
auth.js             telas de login/cadastro/recuperação de senha
db/schema.sql       tabelas do Postgres (rodar uma vez na Neon)
api/
  _db.js            cliente Neon compartilhado
  _auth.js          sessão (JWT em cookie httpOnly) e checagem de admin
  _email.js         envio via Resend
  _rateLimit.js     limite de tentativas de login/cadastro
  _vercelAdapter.js adapta as functions (formato Netlify) para a Vercel
  auth/[action].js       login, cadastro, logout, sessão, recuperar senha
  admin/[action].js      aprovações, usuários, tickets do admin
  tickets/[action].js    tickets do usuário
  calendario/[action].js  estudos, revisões, matérias e preferências
  reset-password.js       página/rota de redefinição de senha
```

Arquivos que começam com `_` são módulos compartilhados e não contam no limite de 12 Serverless Functions do plano gratuito da Vercel. Este projeto usa 5 functions.

## Rodar/publicar

Veja o passo a passo em [`DEPLOY.md`](DEPLOY.md).

## Identidade visual

| Cor | Hex | Onde aparece |
|---|---|---|
| Midnight Violet | `#22162B` | menu lateral, textos, fundo do modo escuro, texto sobre o rosa |
| Snow | `#F6EFEE` | fundo das telas no modo claro |
| Pink Orchid | `#E2B6CF` | tons de apoio da logo e do símbolo |
| Plum | `#E396DF` | segunda série dos gráficos, detalhes da logo |
| Bubblegum Fizz | `#E365C1` | cor de destaque: botões, dia de hoje, links |

Tudo é definido em variáveis CSS no topo do `styles.css` (`:root` para o modo claro, `html[data-theme="dark"]` para o escuro) — mudar a paleta inteira é mexer nesse bloco, não em regra espalhada pelo arquivo.

Dois detalhes de contraste que valem manter: o texto **sobre** o rosa é o Midnight Violet (`--accent-contrast`), porque branco sobre `#E365C1` fica em 3:1 e não passa nos critérios de acessibilidade; e links/textos em rosa sobre fundo claro usam uma versão escurecida (`--accent-strong`), pelo mesmo motivo.

## Datas e fuso horário

Tudo que é "dia de calendário" (data do estudo, data prevista da revisão) é tratado como texto `aaaa-mm-dd`, no front e no back, e o horário fica numa coluna `time` separada. É de propósito: guardar como instante UTC faria um estudo salvo às 21h aparecer no dia seguinte dependendo do fuso — com data e hora separadas, 15/08 é sempre 15/08.

# Guia de deploy — Vercel + Neon + Resend

Passo a passo para colocar o **MedAgenda** (calendário de revisões) no ar. A estrutura é a mesma do ShopStock/gestão de lojas: site estático + Serverless Functions na Vercel + Postgres na Neon + e-mails pelo Resend.

> **Importante:** use um **projeto Neon novo** (ou pelo menos um banco/schema novo), não o mesmo do ShopStock. Os dois sistemas têm uma tabela `users` com o mesmo nome, e apontar os dois pro mesmo banco misturaria as contas.

## 1. Criar o banco no Neon

1. Em neon.tech, crie um projeto novo (região US East costuma ter boa latência do Brasil).
2. Copie a **connection string** (`postgresql://usuario:senha@host/banco?sslmode=require`). Essa é a sua `DATABASE_URL`.
3. Abra o **SQL Editor** do Neon, cole todo o conteúdo de `db/schema.sql` e rode. Ele cria:
   - contas e suporte: `users`, `password_reset_tokens`, `tickets`, `ticket_messages`, `auth_attempts`
   - calendário: `user_prefs`, `materias`, `estudos`, `revisoes`

## 2. Criar a chave do Resend (e-mails)

1. Em resend.com, crie a conta e gere uma **API Key** (`RESEND_API_KEY`).
2. Pra começar rápido dá pra usar o remetente de teste (`onboarding@resend.dev`) — só que ele só entrega no e-mail dono da chave. Pra enviar pra qualquer endereço, verifique um domínio em **Domains** e use algo como `MedAgenda <contato@seudominio.com>` na variável `EMAIL_FROM`.

Sem o Resend o app funciona, mas você não recebe: aviso de cadastro novo, e-mail de aprovação e link de "esqueci minha senha".

## 3. Subir o código para o GitHub

Crie um repositório novo (ex: `medagenda`) e suba **todos** os arquivos desta pasta, incluindo `api/`, `db/`, `package.json` e `vercel.json`.

## 4. Criar o projeto na Vercel

1. Em vercel.com: **Add New → Project**, escolha o repositório.
2. Framework preset: **Other**. Não precisa de build command nem output directory — a Vercel reconhece sozinha o site estático e as functions em `/api`.
3. Antes do Deploy, em **Environment Variables**:

| Variável | Valor |
|---|---|
| `DATABASE_URL` | connection string do Neon (passo 1) |
| `JWT_SECRET` | string aleatória longa — gere com `openssl rand -base64 48` |
| `RESEND_API_KEY` | chave do Resend (passo 2) |
| `EMAIL_FROM` | opcional — ex: `MedAgenda <contato@seudominio.com>` |
| `OWNER_EMAIL` | `guilhermejbicudo@outlook.com` |
| `SITE_URL` | opcional — ex: `https://medagenda.vercel.app`, usado no link de recuperação de senha |

Use um `JWT_SECRET` **diferente** do ShopStock — assim um token de um sistema nunca vale no outro.

4. **Deploy**.

**Sobre o limite de functions:** o plano gratuito (Hobby) permite 12 Serverless Functions por deploy. Este projeto usa 5: `api/auth/[action].js`, `api/admin/[action].js`, `api/tickets/[action].js`, `api/reset-password.js` e `api/calendario/[action].js`. Arquivos que começam com `_` (como `_db.js` e `_auth.js`) são módulos compartilhados, não contam como function.

## 5. Testar

1. Abra o site — deve aparecer a tela de login/cadastro.
2. Cadastre-se com `guilhermejbicudo@outlook.com`: esse e-mail (o `OWNER_EMAIL`) entra **aprovado automaticamente** e já é admin.
3. Vá em **Matérias** e crie uma ou duas (a cor delas é o que colore o calendário).
4. **Calendário → + Registrar estudo**: escolha a matéria, o título, a data e o horário. Ao salvar, as revisões aparecem sozinhas no calendário (1, 7, 15, 30 e 60 dias depois, por padrão).
5. Confira as visões **Ano / Mês / Semana / Dia** e a aba **Revisões**; marque uma revisão como feita.
6. Teste "Esqueci minha senha" e, se quiser, um cadastro de outro e-mail pra ver a fila de **Aprovações**.

## Se algo der errado

- Erros de banco aparecem nos **Function Logs** da Vercel: aba *Deployments* → escolha o deploy → *Functions*.
- Erros de tela aparecem no console do navegador (F12).
- O erro mais comum no primeiro deploy é esquecer de rodar o `db/schema.sql` ou errar a `DATABASE_URL`.

## Observação sobre testes

O front-end foi testado de ponta a ponta aqui (as quatro visões do calendário, formulários, modo claro/escuro e layout de celular, com a API simulada). As functions foram validadas com `node --check` e revisadas linha a linha, mas **não** foi possível rodá-las contra um Postgres de verdade neste ambiente — o teste real acontece no primeiro deploy. Se aparecer algum erro, me mande a mensagem que eu ajusto.

-- Calendário de Revisões — schema Neon/Postgres
-- Rode esse script uma vez no seu banco Neon (SQL editor do console da Neon, ou qualquer
-- cliente Postgres apontando para o DATABASE_URL do projeto).

create extension if not exists pgcrypto;

/* ===================== Contas (mesma base do ShopStock) ===================== */

create table if not exists users (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  password_hash text not null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  created_at timestamptz not null default now(),
  approved_at timestamptz,
  trial_ends_at timestamptz,
  blocked_at timestamptz,
  -- Contador usado pra "revogar" sessões: incrementado no logout (e na troca de senha), o
  -- token JWT guarda o valor de quando foi emitido — se não bater mais com o do banco, a
  -- sessão é rejeitada mesmo que o token em si ainda não tenha expirado (30 dias).
  token_version integer not null default 0,
  -- Atualizado toda vez que a pessoa abre o app (checagem de sessão em /api/auth/me).
  last_seen_at timestamptz
);

create table if not exists password_reset_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  token_hash text not null,
  expires_at timestamptz not null,
  used boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists tickets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  subject text,
  message text not null,
  status text not null default 'open' check (status in ('open', 'closed')),
  created_at timestamptz not null default now(),
  closed_at timestamptz
);

create table if not exists ticket_messages (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references tickets(id) on delete cascade,
  sender text not null check (sender in ('user', 'admin')),
  message text not null,
  created_at timestamptz not null default now()
);

create table if not exists auth_attempts (
  id uuid primary key default gen_random_uuid(),
  scope text not null check (scope in ('login', 'signup', 'forgot_password')),
  ip text not null,
  email text,
  created_at timestamptz not null default now()
);

create index if not exists idx_users_status on users(status);
create index if not exists idx_reset_tokens_hash on password_reset_tokens(token_hash);
create index if not exists idx_tickets_status on tickets(status);
create index if not exists idx_ticket_messages_ticket on ticket_messages(ticket_id);
create index if not exists idx_auth_attempts_scope_ip on auth_attempts(scope, ip, created_at);
create index if not exists idx_auth_attempts_scope_email on auth_attempts(scope, email, created_at);

/* ===================== Calendário de revisões ===================== */

-- Preferências da conta: intervalos padrão de revisão, horário padrão, nome do estudante.
-- Fica num jsonb só porque são poucos campos e eles mudam junto (é sempre a tela de
-- Configurações inteira que salva).
create table if not exists user_prefs (
  user_id uuid primary key references users(id) on delete cascade,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create table if not exists materias (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  nome text not null,
  cor text not null default '#FF6A1A',
  -- Intervalos próprios dessa matéria (em dias). Null = usa os intervalos padrão da conta.
  intervalos integer[],
  arquivada boolean not null default false,
  created_at timestamptz not null default now()
);

-- Um "estudo" é um registro do que você estudou num dia (com horário opcional). É ele que
-- dispara as revisões — por isso data_estudo é date + hora é time separados: o calendário
-- agrupa por dia e ordena por hora, e assim não existe confusão de fuso horário (tudo é
-- data/hora local do estudante, não instante UTC).
create table if not exists estudos (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  materia_id uuid references materias(id) on delete set null,
  titulo text not null,
  descricao text,
  data_estudo date not null,
  hora time,
  duracao_min integer,
  -- Intervalos usados por ESTE estudo (em dias). Null = herda da matéria ou da conta.
  intervalos integer[],
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Cada revisão sugerida de um estudo. numero = 1ª, 2ª, 3ª... revisão.
-- data_prevista é sempre calculada a partir da data do estudo (data_estudo + intervalo_dias),
-- então atrasar ou adiantar uma revisão não desloca as seguintes. Se você arrastar/editar
-- uma revisão específica, o campo movida marca isso pra que uma regeneração futura não
-- sobrescreva a data que você escolheu na mão.
create table if not exists revisoes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  estudo_id uuid not null references estudos(id) on delete cascade,
  numero integer not null,
  intervalo_dias integer not null,
  data_prevista date not null,
  hora time,
  concluida boolean not null default false,
  concluida_em timestamptz,
  movida boolean not null default false,
  observacao text,
  created_at timestamptz not null default now()
);

create index if not exists idx_materias_user on materias(user_id);
create index if not exists idx_estudos_user_data on estudos(user_id, data_estudo);
create index if not exists idx_estudos_materia on estudos(materia_id);
create index if not exists idx_revisoes_user_data on revisoes(user_id, data_prevista);
create index if not exists idx_revisoes_estudo on revisoes(estudo_id);
create index if not exists idx_revisoes_pendentes on revisoes(user_id, concluida, data_prevista);

-- Se o banco já existia antes de alguma coluna nova, rode as linhas abaixo (o
-- "create table if not exists" acima só cobre bancos novos):
-- alter table materias add column if not exists intervalos integer[];
-- alter table materias add column if not exists arquivada boolean not null default false;
-- alter table estudos add column if not exists intervalos integer[];
-- alter table estudos add column if not exists duracao_min integer;
-- alter table revisoes add column if not exists movida boolean not null default false;
-- alter table revisoes add column if not exists observacao text;

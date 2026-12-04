-- Memoria evolutiva do NEURYX.IA: uma linha por analise.
create table if not exists public.neuryx_analyses (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  asset text,
  timeframe text,
  market_context jsonb not null default '{}'::jsonb,
  decision text not null,
  final_decision text not null,
  confidence numeric(5,2),
  summary text,
  reasons jsonb not null default '[]'::jsonb,
  risks jsonb not null default '[]'::jsonb,
  indicators jsonb,
  gate_reasons jsonb not null default '[]'::jsonb,
  provider text,
  model text,
  took_ms integer,
  captured_at timestamptz,
  analyzed_at timestamptz not null default now(),
  freshness_ms integer,
  simulated boolean not null default false,
  feedback text check (feedback in ('gain', 'loss', 'skip')),
  feedback_note text,
  feedback_at timestamptz
);

create index if not exists neuryx_analyses_analyzed_at_idx
  on public.neuryx_analyses (analyzed_at desc);

create index if not exists neuryx_analyses_feedback_idx
  on public.neuryx_analyses (feedback)
  where feedback is not null;

-- Acesso somente via service role (server-side). RLS bloqueia acesso anonimo.
alter table public.neuryx_analyses enable row level security;

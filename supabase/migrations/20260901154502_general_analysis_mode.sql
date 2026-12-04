-- Modo geral: analises fora de contexto de mercado.
alter table public.neuryx_analyses
  add column if not exists mode text not null default 'market'
  check (mode in ('market', 'general'));

alter table public.neuryx_analyses
  add column if not exists findings jsonb;

create index if not exists neuryx_analyses_mode_idx
  on public.neuryx_analyses (mode);

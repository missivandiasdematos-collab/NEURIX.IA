-- Contexto de mercado passa a ser opcional (modo geral nao tem ativo).
alter table public.neuryx_analyses
  alter column market_context drop not null;

alter table public.neuryx_analyses
  alter column market_context drop default;

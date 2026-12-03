-- B.R.U · Café verde: ofertas, CRM, muestras, prospectos y links de clientes
-- Tabla privada: sin políticas públicas. Solo /api/verde (con la service_role) la lee y la escribe,
-- así los precios y los datos de clientes nunca se exponen en el navegador.
create table if not exists public.bru_verde (
  id text primary key,
  kind text not null,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
create index if not exists bru_verde_kind_idx on public.bru_verde (kind);
alter table public.bru_verde enable row level security;
revoke all on public.bru_verde from anon, authenticated;

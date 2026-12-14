-- Historique de population par commune (INSEE, depuis 1936), rempli par scripts/sync_cities.py
-- Format : {"1936": 570000, "1968": 527800, …, "2023": 522000}
alter table public.cities add column if not exists pop_historique jsonb;
comment on column public.cities.pop_historique is 'Historique INSEE {annee: population} depuis 1936 (ETL sync_cities.py)';

-- Links a tokenization request to the constancia (HC-YYYY-NNNNNN) the administrator issued from it, so the
-- account sees "Constancia HC-… · Verificar" in its own requests. Private queue: RLS and grants unchanged.
alter table hashcod_shared.tokenization_requests
  add column if not exists constancia_number text check (constancia_number is null or constancia_number ~ '^HC-[0-9]{4}-[0-9]{6}$');

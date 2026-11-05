-- Optional AI provenance declared with a tokenization request (model or tool, human contribution, SHA-512 of the
-- prompt; the prompt itself never reaches the platform). Private like the rest of the queue: RLS stays enabled and
-- no grants change. The edge function saves requests without it until this migration is applied.
alter table hashcod_shared.tokenization_requests
  add column if not exists ai_provenance jsonb
  check (ai_provenance is null or (jsonb_typeof(ai_provenance) = 'object' and octet_length(ai_provenance::text) <= 2048));

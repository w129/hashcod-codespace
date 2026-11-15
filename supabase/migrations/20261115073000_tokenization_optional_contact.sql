alter table hashcod_shared.tokenization_requests
  alter column phone drop not null,
  alter column email drop not null;

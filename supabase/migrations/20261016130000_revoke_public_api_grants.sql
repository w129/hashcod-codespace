-- Defence in depth for the tables in the `public` schema (the one the Supabase REST API exposes): they already have row level security with no way in for
-- anon/authenticated, but Supabase's default privileges still grant those roles access to new public tables. Take the grants away too, so a mistake in
-- one of the two layers (a policy added later, RLS switched off by hand) cannot expose a table. Only the service role (the server) keeps access.
do $$
declare t text;
begin
  foreach t in array array[
    'hashcod_toolbox_links', 'hashcod_shared_links', 'hashcod_shared_images', 'hashcod_sync_events', 'l8_chat_messages',
    'l8_repos', 'l8_files', 'l8_command_history', 'l8_activity_log', 'l8_account_sessions', 'l8_sessions', 'l8_documents', 'l8_documents_history',
    'l8_gateway_transfers', 'l8_opencrypt_ledger', 'l8_auth_accounts', 'l8_auth_identities', 'l8_token_accounts', 'l8_token_ledger', 'l8_hashcod_keys',
    'l8_app_states', 'l8_durable_objects', 'l8_durable_object_events'
  ] loop
    if to_regclass(format('public.%I', t)) is not null then
      execute format('alter table public.%I enable row level security', t);
      execute format('revoke all on table public.%I from anon, authenticated', t);
    end if;
  end loop;
end $$;

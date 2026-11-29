begin;

create schema if not exists saj_interno;
revoke all on schema saj_interno from public, anon;
grant usage on schema saj_interno to authenticated;

-- A leitura direta de storage.objects pela política de INSERT reentra
-- na política de SELECT do Storage, que consulta os metadados da fotografia.
-- Esta função de escopo interno confirma somente uploads do usuário atual.
create function saj_interno.foto_direta_enviada(p_caminho text)
returns boolean language sql stable security definer set search_path = ''
as $$
  select auth.uid() is not null
    and p_caminho ~ ('^autuacoes-diretas/' || auth.uid()::text || '/[0-9a-f-]{36}[.]webp$')
    and exists (
      select 1 from storage.objects o where o.bucket_id = 'fotos-fiscalizacao'
      and o.name = p_caminho and o.owner_id = auth.uid()::text
    )
$$;
revoke all on function saj_interno.foto_direta_enviada(text) from public, anon;
grant execute on function saj_interno.foto_direta_enviada(text) to authenticated;

alter policy fotografia_direta_cadastro on public.fotografias_autuacao_direta with check (
  exists (select 1 from public.autuacoes_diretas a where a.id = autuacao_id
    and public.saj_pode_cadastrar_autuacao_direta(a.equipe_id))
  and (auto_infracao_id is null or exists (
    select 1 from public.autos_infracao_diretos ai
    where ai.id = auto_infracao_id and ai.autuacao_id = fotografias_autuacao_direta.autuacao_id
  ))
  and (auto_embargo_id is null or exists (
    select 1 from public.autos_embargo_diretos ae
    where ae.id = auto_embargo_id and ae.autuacao_id = fotografias_autuacao_direta.autuacao_id
  ))
  and saj_interno.foto_direta_enviada(caminho_storage)
);

commit;

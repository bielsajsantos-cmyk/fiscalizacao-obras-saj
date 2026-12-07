begin;

-- A edição dos autos existentes passa pela função da autuação. Preserve
-- também a equipe responsável pela vistoria à qual o documento pertence.
create function saj_interno.proteger_documento_retorno_direto()
returns trigger language plpgsql set search_path = ''
as $$
declare
  vistoria uuid;
begin
  if tg_table_name = 'itens_multa_direta' then
    select a.retorno_id into vistoria from public.autos_infracao_diretos a where a.id = old.auto_infracao_id;
  else
    vistoria := old.retorno_id;
    if new.retorno_id is distinct from vistoria then
      raise insufficient_privilege using message = 'O vínculo do documento com a vistoria é permanente.';
    end if;
  end if;

  if auth.uid() is not null and vistoria is not null and not exists (
    select 1 from public.retornos_autuacoes_diretas r where r.id = vistoria
      and public.saj_pode_cadastrar_autuacao_direta(r.equipe_id)
  ) then
    raise insufficient_privilege using message = 'Apenas o administrador ou a equipe da vistoria pode editar o documento.';
  end if;
  return new;
end;
$$;
revoke all on function saj_interno.proteger_documento_retorno_direto() from public, anon, authenticated;

create trigger proteger_infracao_retorno_direto before update on public.autos_infracao_diretos
  for each row execute function saj_interno.proteger_documento_retorno_direto();
create trigger proteger_multa_retorno_direto before update on public.itens_multa_direta
  for each row execute function saj_interno.proteger_documento_retorno_direto();
create trigger proteger_embargo_retorno_direto before update on public.autos_embargo_diretos
  for each row execute function saj_interno.proteger_documento_retorno_direto();
create trigger proteger_foto_retorno_direto before update on public.fotografias_autuacao_direta
  for each row execute function saj_interno.proteger_documento_retorno_direto();

commit;

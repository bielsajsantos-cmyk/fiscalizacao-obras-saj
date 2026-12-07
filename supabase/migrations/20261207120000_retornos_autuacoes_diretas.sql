begin;

create table public.retornos_autuacoes_diretas (
  id uuid primary key,
  autuacao_id uuid not null references public.autuacoes_diretas(id) on delete restrict,
  equipe_id bigint not null references public.equipes(id),
  data_retorno date not null,
  hora_retorno time not null,
  situacao_encontrada text,
  situacao_obra text check (situacao_obra in ('Parada', 'Em andamento')),
  observacoes text,
  providencias text,
  numero_interdicao text check (btrim(numero_interdicao) <> ''),
  numero_intimacao text check (btrim(numero_intimacao) <> ''),
  obra_liberada boolean not null default false,
  registrado_por uuid not null default auth.uid() references auth.users(id),
  criado_em timestamptz not null default now(),
  versao uuid not null,
  unique (autuacao_id, id)
);
create index retornos_diretos_data_idx on public.retornos_autuacoes_diretas
  (autuacao_id, data_retorno desc, hora_retorno desc, criado_em desc, id);

alter table public.autos_infracao_diretos add column retorno_id uuid,
  add foreign key (autuacao_id, retorno_id) references public.retornos_autuacoes_diretas(autuacao_id, id);
alter table public.autos_embargo_diretos add column retorno_id uuid,
  add foreign key (autuacao_id, retorno_id) references public.retornos_autuacoes_diretas(autuacao_id, id);
alter table public.fotografias_autuacao_direta add column retorno_id uuid,
  add foreign key (autuacao_id, retorno_id) references public.retornos_autuacoes_diretas(autuacao_id, id);

create index infracoes_retorno_direto_idx on public.autos_infracao_diretos(autuacao_id, retorno_id) where retorno_id is not null;
create index embargos_retorno_direto_idx on public.autos_embargo_diretos(autuacao_id, retorno_id) where retorno_id is not null;
create index fotos_retorno_direto_idx on public.fotografias_autuacao_direta(autuacao_id, retorno_id) where retorno_id is not null;

alter table public.retornos_autuacoes_diretas enable row level security;
revoke all on public.retornos_autuacoes_diretas from public, anon, authenticated;
grant select on public.retornos_autuacoes_diretas to authenticated;

create policy retornos_diretos_leitura on public.retornos_autuacoes_diretas
  for select to authenticated using (
    exists (select 1 from public.autuacoes_diretas a where a.id = autuacao_id)
  );
-- Os vínculos com uma vistoria são gravados somente pela operação atômica.
create policy infracao_vinculo_retorno_direto on public.autos_infracao_diretos
  as restrictive for insert to authenticated with check (retorno_id is null);
create policy embargo_vinculo_retorno_direto on public.autos_embargo_diretos
  as restrictive for insert to authenticated with check (retorno_id is null);
create policy foto_vinculo_retorno_direto on public.fotografias_autuacao_direta
  as restrictive for insert to authenticated with check (retorno_id is null);

create function public.saj_salvar_retorno_direto(
  p_autuacao uuid, p_retorno uuid, p_versao uuid, p_operacao uuid, p_dados jsonb
) returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  anterior public.retornos_autuacoes_diretas%rowtype;
  equipe_obra bigint;
  equipe_visita bigint := (p_dados->>'equipe_id')::bigint;
  dia date := (p_dados->>'data_retorno')::date;
  hora time := (p_dados->>'hora_retorno')::time;
  liberada boolean := coalesce((p_dados->>'obra_liberada')::boolean, false);
  auto jsonb;
  multa jsonb;
  foto jsonb;
  auto_id uuid;
  infra_id uuid;
  embargo_id uuid;
  primeira_infracao timestamp;
  valor numeric;
begin
  if auth.uid() is null or p_autuacao is null or p_retorno is null or p_operacao is null or equipe_visita is null then
    raise invalid_parameter_value using message = 'Identificação da vistoria inválida.';
  end if;
  select equipe_id into equipe_obra from public.autuacoes_diretas where id = p_autuacao for update;
  if not found or not public.saj_pode_cadastrar_autuacao_direta(equipe_obra)
    or not public.saj_pode_cadastrar_autuacao_direta(equipe_visita) then
    raise insufficient_privilege using message = 'Apenas o administrador ou a equipe responsável pode salvar o retorno.';
  end if;

  select * into anterior from public.retornos_autuacoes_diretas where id = p_retorno for update;
  if found then
    if anterior.autuacao_id <> p_autuacao or not public.saj_pode_cadastrar_autuacao_direta(anterior.equipe_id) then
      raise insufficient_privilege using message = 'Retorno indisponível para edição.';
    end if;
    if anterior.versao = p_operacao then return p_retorno; end if;
    if anterior.versao is distinct from p_versao then
      raise serialization_failure using message = 'O retorno já foi alterado. Reabra o histórico antes de editar.';
    end if;
  elsif p_versao is not null then
    raise no_data_found using message = 'Retorno não encontrado.';
  end if;

  if liberada and not (
    exists (select 1 from public.autos_embargo_diretos e where e.autuacao_id = p_autuacao
      and e.retorno_id is distinct from p_retorno and e.data_auto + e.hora_auto <= dia + hora)
    or exists (select 1 from public.retornos_autuacoes_diretas r where r.autuacao_id = p_autuacao
      and r.id <> p_retorno and r.numero_interdicao is not null and r.data_retorno + r.hora_retorno <= dia + hora)
  ) then
    raise check_violation using message = 'A liberação exige embargo ou interdição anterior.';
  end if;
  if liberada and (nullif(btrim(p_dados->>'numero_interdicao'), '') is not null
    or coalesce(jsonb_array_length(p_dados->'embargos'), 0) > 0
    or exists (select 1 from public.autos_embargo_diretos e where e.autuacao_id = p_autuacao and e.retorno_id = p_retorno)) then
    raise check_violation using message = 'Registre a liberação e o novo embargo ou interdição em vistorias distintas.';
  end if;

  insert into public.retornos_autuacoes_diretas
    (id, autuacao_id, equipe_id, data_retorno, hora_retorno, situacao_encontrada, situacao_obra,
     observacoes, providencias, numero_interdicao, numero_intimacao, obra_liberada, versao)
  values
    (p_retorno, p_autuacao, equipe_visita, dia, hora, nullif(btrim(p_dados->>'situacao_encontrada'), ''),
     nullif(p_dados->>'situacao_obra', ''), nullif(btrim(p_dados->>'observacoes'), ''),
     nullif(btrim(p_dados->>'providencias'), ''), nullif(btrim(p_dados->>'numero_interdicao'), ''),
     nullif(btrim(p_dados->>'numero_intimacao'), ''), liberada, p_operacao)
  on conflict (id) do update set equipe_id = excluded.equipe_id, data_retorno = excluded.data_retorno,
    hora_retorno = excluded.hora_retorno, situacao_encontrada = excluded.situacao_encontrada,
    situacao_obra = excluded.situacao_obra, observacoes = excluded.observacoes, providencias = excluded.providencias,
    numero_interdicao = excluded.numero_interdicao, numero_intimacao = excluded.numero_intimacao,
    obra_liberada = excluded.obra_liberada, versao = excluded.versao
  where retornos_autuacoes_diretas.autuacao_id = p_autuacao
    and retornos_autuacoes_diretas.versao = p_versao;
  if not found then
    raise serialization_failure using message = 'O retorno já foi alterado.';
  end if;

  for auto in select value from jsonb_array_elements(p_dados->'infracoes') loop
    if coalesce(jsonb_array_length(auto->'multas'), 0) = 0 or nullif(btrim(auto->>'numero_auto'), '') is null then
      raise check_violation using message = 'Informe o número do auto de infração e pelo menos uma multa.';
    end if;
    insert into public.autos_infracao_diretos (autuacao_id, retorno_id, numero_auto, data_auto, hora_auto)
    values (p_autuacao, p_retorno, upper(btrim(auto->>'numero_auto')), (auto->>'data_auto')::date, (auto->>'hora_auto')::time)
    returning id into auto_id;

    for multa in select value from jsonb_array_elements(auto->'multas') loop
      valor := (multa->>'valor_multa')::numeric;
      if nullif(btrim(multa->>'natureza_infracao'), '') is null or nullif(btrim(multa->>'codigo_infracao'), '') is null
        or nullif(btrim(multa->>'artigo'), '') is null or nullif(btrim(multa->>'tipo_multa'), '') is null
        or not coalesce(valor > 0 and valor <= 9999999999.99 and round(valor, 2) = valor, false) then
        raise check_violation using message = 'Preencha todos os campos da multa e informe um valor positivo com até duas casas decimais.';
      end if;
      insert into public.itens_multa_direta (auto_infracao_id, natureza_infracao, codigo_infracao, artigo, tipo_multa, valor_multa)
      values (auto_id, btrim(multa->>'natureza_infracao'), btrim(multa->>'codigo_infracao'), btrim(multa->>'artigo'),
        btrim(multa->>'tipo_multa'), valor);
    end loop;
  end loop;

  select min(data_auto + hora_auto) into primeira_infracao from public.autos_infracao_diretos where autuacao_id = p_autuacao;
  for auto in select value from jsonb_array_elements(p_dados->'embargos') loop
    if not coalesce((auto->>'data_auto')::date + (auto->>'hora_auto')::time >= primeira_infracao, false) then
      raise check_violation using message = 'O embargo deve ocorrer a partir do primeiro auto de infração.';
    end if;
    insert into public.autos_embargo_diretos (autuacao_id, retorno_id, numero_auto, data_auto, hora_auto, tipo_embargo, motivo)
    values (p_autuacao, p_retorno, upper(btrim(auto->>'numero_auto')), (auto->>'data_auto')::date,
      (auto->>'hora_auto')::time, auto->>'tipo_embargo', btrim(auto->>'motivo'));
  end loop;

  for foto in select value from jsonb_array_elements(p_dados->'fotos') loop
    if not coalesce(saj_interno.foto_direta_enviada(foto->>'caminho_storage'), false) then
      raise insufficient_privilege using message = 'O arquivo da fotografia não foi confirmado.';
    end if;
    infra_id := null;
    embargo_id := null;
    case foto->>'tipo'
      when 'infracao' then
        select id into strict infra_id from public.autos_infracao_diretos
        where retorno_id = p_retorno and numero_auto = upper(btrim(foto->>'numero_auto'));
      when 'embargo' then
        select id into strict embargo_id from public.autos_embargo_diretos
        where retorno_id = p_retorno and numero_auto = upper(btrim(foto->>'numero_auto'));
      when 'vistoria' then null;
      else raise invalid_parameter_value using message = 'Tipo de fotografia inválido.';
    end case;
    insert into public.fotografias_autuacao_direta
      (autuacao_id, retorno_id, auto_infracao_id, auto_embargo_id, caminho_storage, descricao)
    values (p_autuacao, p_retorno, infra_id, embargo_id, foto->>'caminho_storage', nullif(btrim(foto->>'descricao'), ''));
  end loop;
  return p_retorno;
end
$$;
revoke all on function public.saj_salvar_retorno_direto(uuid, uuid, uuid, uuid, jsonb) from public, anon;
grant execute on function public.saj_salvar_retorno_direto(uuid, uuid, uuid, uuid, jsonb) to authenticated;

commit;

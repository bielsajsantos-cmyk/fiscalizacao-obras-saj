begin;

alter table public.autuacoes_diretas
  add column natureza_obra text,
  add column situacao_obra text,
  add column versao_edicao uuid;

create or replace function public.saj_cadastrar_autuacao_direta(p_id uuid, p_dados jsonb)
returns uuid language plpgsql security invoker set search_path = ''
as $$
declare
  equipe bigint := (p_dados->>'equipe_id')::bigint;
  assinatura text := encode(sha256(convert_to(p_dados::text, 'UTF8')), 'hex');
  anterior public.autuacoes_diretas%rowtype;
  auto jsonb;
  multa jsonb;
  foto jsonb;
  infra_id uuid;
  embargo_id uuid;
  primeira_infracao timestamp;
  dia date;
  hora time;
  valor numeric;
begin
  if not public.saj_pode_cadastrar_autuacao_direta(equipe) then
    raise insufficient_privilege using message = 'Apenas o administrador ou a equipe responsável pode cadastrar a autuação.';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_id::text, 0));
  select * into anterior from public.autuacoes_diretas where id = p_id;
  if found then
    if anterior.criado_por = auth.uid() and anterior.assinatura_cadastro = assinatura then return p_id; end if;
    raise unique_violation using message = 'Este identificador já pertence a outro cadastro.';
  end if;
  if coalesce(jsonb_array_length(p_dados->'infracoes'), 0) = 0 or coalesce(jsonb_array_length(p_dados->'embargos'), 0) = 0 then
    raise check_violation using message = 'Informe pelo menos um auto de infração e um auto de embargo.';
  end if;
  insert into public.autuacoes_diretas (
    id, equipe_id, nome_autuado, cpf_cnpj, rg, endereco_obra, bairro,
    ponto_referencia, fiscal_responsavel, detalhes_tecnicos, observacoes, natureza_obra, situacao_obra, assinatura_cadastro
  ) values (
    p_id, equipe, btrim(p_dados->>'nome_autuado'), nullif(btrim(p_dados->>'cpf_cnpj'), ''),
    nullif(btrim(p_dados->>'rg'), ''), btrim(p_dados->>'endereco_obra'), nullif(btrim(p_dados->>'bairro'), ''),
    nullif(btrim(p_dados->>'ponto_referencia'), ''), nullif(btrim(p_dados->>'fiscal_responsavel'), ''),
    nullif(btrim(p_dados->>'detalhes_tecnicos'), ''), nullif(btrim(p_dados->>'observacoes'), ''),
    nullif(btrim(p_dados->>'natureza_obra'), ''), nullif(btrim(p_dados->>'situacao_obra'), ''), assinatura
  );
  for auto in select value from jsonb_array_elements(p_dados->'infracoes') loop
    dia := (auto->>'data_auto')::date;
    hora := (auto->>'hora_auto')::time;
    primeira_infracao := least(primeira_infracao, dia + hora);
    if coalesce(jsonb_array_length(auto->'multas'), 0) = 0 then
      raise check_violation using message = 'Cada auto de infração precisa de pelo menos uma multa.';
    end if;
    insert into public.autos_infracao_diretos (autuacao_id, numero_auto, data_auto, hora_auto)
      values (p_id, upper(btrim(auto->>'numero_auto')), dia, hora) returning id into infra_id;
    for multa in select value from jsonb_array_elements(auto->'multas') loop
      valor := (multa->>'valor_multa')::numeric;
      if nullif(btrim(multa->>'natureza_infracao'), '') is null
        or nullif(btrim(multa->>'codigo_infracao'), '') is null
        or nullif(btrim(multa->>'artigo'), '') is null
        or nullif(btrim(multa->>'tipo_multa'), '') is null
        or not coalesce(valor > 0 and valor <= 9999999999.99 and round(valor, 2) = valor, false) then
        raise check_violation using message = 'Preencha todos os campos da multa e informe um valor positivo com até duas casas decimais.';
      end if;
      insert into public.itens_multa_direta (auto_infracao_id, natureza_infracao, codigo_infracao, artigo, tipo_multa, valor_multa)
        values (infra_id, btrim(multa->>'natureza_infracao'), btrim(multa->>'codigo_infracao'), btrim(multa->>'artigo'),
          btrim(multa->>'tipo_multa'), valor);
    end loop;
  end loop;
  for auto in select value from jsonb_array_elements(p_dados->'embargos') loop
    dia := (auto->>'data_auto')::date;
    hora := (auto->>'hora_auto')::time;
    if dia + hora < primeira_infracao then
      raise check_violation using message = 'O embargo deve ocorrer a partir do primeiro auto de infração.';
    end if;
    insert into public.autos_embargo_diretos (autuacao_id, numero_auto, data_auto, hora_auto, tipo_embargo, motivo)
      values (p_id, upper(btrim(auto->>'numero_auto')), dia, hora, auto->>'tipo_embargo', btrim(auto->>'motivo'));
  end loop;
  for foto in select value from jsonb_array_elements(coalesce(p_dados->'fotos', '[]'::jsonb)) loop
    infra_id := null;
    embargo_id := null;
    case foto->>'tipo'
      when 'infracao' then
        select id into strict infra_id from public.autos_infracao_diretos where autuacao_id = p_id and numero_auto = upper(btrim(foto->>'numero_auto'));
      when 'embargo' then
        select id into strict embargo_id from public.autos_embargo_diretos where autuacao_id = p_id and numero_auto = upper(btrim(foto->>'numero_auto'));
      when 'local' then null;
      else raise check_violation using message = 'Tipo de fotografia inválido.';
    end case;
    insert into public.fotografias_autuacao_direta (autuacao_id, auto_infracao_id, auto_embargo_id, caminho_storage, descricao)
      values (p_id, infra_id, embargo_id, foto->>'caminho_storage', nullif(btrim(foto->>'descricao'), ''));
  end loop;
  return p_id;
end
$$;
-- As alterações passam por uma única transação. A função privilegiada fica
-- no esquema interno e confere o perfil e a equipe antes de qualquer gravação.
create function saj_interno.editar_autuacao_direta(
  p_id uuid, p_versao uuid, p_operacao uuid, p_dados jsonb
) returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  anterior public.autuacoes_diretas%rowtype;
  equipe bigint := (p_dados->>'equipe_id')::bigint;
  auto jsonb;
  multa jsonb;
  foto jsonb;
  auto_id uuid;
  foto_id uuid;
  infracao_id uuid;
  embargo_id uuid;
  primeira_infracao timestamp;
  valor numeric;
begin
  select * into anterior from public.autuacoes_diretas where id = p_id for update;
  if not found or auth.uid() is null or not public.saj_pode_cadastrar_autuacao_direta(anterior.equipe_id)
    or not public.saj_pode_cadastrar_autuacao_direta(equipe) then
    raise insufficient_privilege using message = 'Apenas o administrador ou a equipe responsável pode editar a autuação.';
  end if;
  if p_operacao is null then
    raise invalid_parameter_value using message = 'Identificador da edição inválido.';
  end if;
  if anterior.versao_edicao = p_operacao then return p_id; end if;
  if anterior.versao_edicao is distinct from p_versao then
    raise serialization_failure using message = 'Esta autuação foi alterada. Abra a edição novamente para ver os dados atualizados.';
  end if;

  update public.autuacoes_diretas set
    equipe_id = equipe, versao_edicao = p_operacao,
    nome_autuado = btrim(p_dados->>'nome_autuado'),
    endereco_obra = btrim(p_dados->>'endereco_obra'),
    cpf_cnpj = nullif(btrim(p_dados->>'cpf_cnpj'), ''),
    rg = nullif(btrim(p_dados->>'rg'), ''),
    bairro = nullif(btrim(p_dados->>'bairro'), ''),
    ponto_referencia = nullif(btrim(p_dados->>'ponto_referencia'), ''),
    fiscal_responsavel = nullif(btrim(p_dados->>'fiscal_responsavel'), ''),
    detalhes_tecnicos = nullif(btrim(p_dados->>'detalhes_tecnicos'), ''),
    observacoes = nullif(btrim(p_dados->>'observacoes'), ''),
    natureza_obra = nullif(btrim(p_dados->>'natureza_obra'), ''),
    situacao_obra = nullif(btrim(p_dados->>'situacao_obra'), '')
  where id = p_id;

  for auto in select value from jsonb_array_elements(p_dados->'infracoes') loop
    update public.autos_infracao_diretos set
      numero_auto = btrim(auto->>'numero_auto'), data_auto = (auto->>'data_auto')::date,
      hora_auto = (auto->>'hora_auto')::time
    where id = (auto->>'id')::uuid and autuacao_id = p_id
    returning id into strict auto_id;
    for multa in select value from jsonb_array_elements(auto->'multas') loop
      valor := (multa->>'valor_multa')::numeric;
      if not coalesce(valor > 0 and valor <= 9999999999.99 and round(valor, 2) = valor, false) then
        raise check_violation using message = 'Informe um valor de multa positivo com até duas casas decimais.';
      end if;
      update public.itens_multa_direta set
        natureza_infracao = btrim(multa->>'natureza_infracao'),
        codigo_infracao = btrim(multa->>'codigo_infracao'),
        artigo = btrim(multa->>'artigo'), tipo_multa = btrim(multa->>'tipo_multa'), valor_multa = valor
      where id = (multa->>'id')::uuid and auto_infracao_id = auto_id;
      if not found then raise no_data_found using message = 'Multa inválida para este auto.'; end if;
    end loop;
  end loop;

  for auto in select value from jsonb_array_elements(p_dados->'embargos') loop
    update public.autos_embargo_diretos set
      numero_auto = btrim(auto->>'numero_auto'), data_auto = (auto->>'data_auto')::date,
      hora_auto = (auto->>'hora_auto')::time, tipo_embargo = auto->>'tipo_embargo', motivo = btrim(auto->>'motivo')
    where id = (auto->>'id')::uuid and autuacao_id = p_id;
    if not found then raise no_data_found using message = 'Auto de embargo inválido para esta autuação.'; end if;
  end loop;

  select min(data_auto + hora_auto) into primeira_infracao from public.autos_infracao_diretos where autuacao_id = p_id;
  if exists (select 1 from public.autos_embargo_diretos where autuacao_id = p_id and data_auto + hora_auto < primeira_infracao) then
    raise check_violation using message = 'O embargo deve ocorrer a partir do primeiro auto de infração.';
  end if;

  for foto in select value from jsonb_array_elements(p_dados->'fotos') loop
    foto_id := (foto->>'id')::uuid;
    infracao_id := (foto->>'auto_infracao_id')::uuid;
    embargo_id := (foto->>'auto_embargo_id')::uuid;
    if not coalesce(saj_interno.foto_direta_enviada(foto->>'caminho_storage'), false) then
      raise insufficient_privilege using message = 'O arquivo da fotografia não foi confirmado.';
    end if;
    if foto_id is not null then
      update public.fotografias_autuacao_direta set caminho_storage = foto->>'caminho_storage'
      where id = foto_id and autuacao_id = p_id;
      if not found then raise no_data_found using message = 'Fotografia inválida para esta autuação.'; end if;
    else
      if (infracao_id is not null and not exists (
        select 1 from public.autos_infracao_diretos where id = infracao_id and autuacao_id = p_id
      )) or (embargo_id is not null and not exists (
        select 1 from public.autos_embargo_diretos where id = embargo_id and autuacao_id = p_id
      )) then raise no_data_found using message = 'Auto inválido para a fotografia.'; end if;
      insert into public.fotografias_autuacao_direta (autuacao_id, auto_infracao_id, auto_embargo_id, caminho_storage, descricao)
      values (p_id, infracao_id, embargo_id, foto->>'caminho_storage', nullif(btrim(foto->>'descricao'), ''));
    end if;
  end loop;
  return p_id;
end
$$;

create function public.saj_editar_autuacao_direta(p_id uuid, p_versao uuid, p_operacao uuid, p_dados jsonb)
returns uuid language sql security invoker set search_path = ''
as $$
  select saj_interno.editar_autuacao_direta(p_id, p_versao, p_operacao, p_dados)
$$;
revoke all on function saj_interno.editar_autuacao_direta(uuid, uuid, uuid, jsonb) from public, anon;
revoke all on function public.saj_editar_autuacao_direta(uuid, uuid, uuid, jsonb) from public, anon;
grant execute on function saj_interno.editar_autuacao_direta(uuid, uuid, uuid, jsonb) to authenticated;
grant execute on function public.saj_editar_autuacao_direta(uuid, uuid, uuid, jsonb) to authenticated;

notify pgrst, 'reload schema';
commit;

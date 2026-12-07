CREATE OR REPLACE FUNCTION public.cadastrar_embargo_imediato(dados_notificacao jsonb, dados_autos jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_user uuid := (select auth.uid());
  v_equipe bigint;
  v_notificacao_id uuid;
  v_infracao_id uuid;
  v_data_inf date;
  v_data_emb date;
  v_hora_inf time;
  v_hora_emb time;
  v_valor numeric;
  v_notificacao public.notificacoes%rowtype;
begin
  if v_user is null then raise exception 'É necessário estar autenticado'; end if;
  if jsonb_typeof(dados_notificacao) is distinct from 'object'
    or jsonb_typeof(dados_autos) is distinct from 'object' then
    raise exception 'Dados do embargo imediato inválidos';
  end if;
  if dados_notificacao->>'tipo_procedimento' is distinct from 'Embargo Imediato' then
    raise exception 'Tipo de procedimento inválido';
  end if;
  v_equipe := nullif(dados_notificacao->>'equipe_id','')::bigint;
  if v_equipe is null or not exists (
    select 1 from public.perfis p
    where p.id=v_user and p.ativo=true
      and (p.perfil='administrador' or (p.perfil='fiscal' and p.equipe_id=v_equipe))
  ) then raise exception 'Usuário sem permissão para cadastrar embargo nesta equipe'; end if;
  if nullif(btrim(dados_notificacao->>'numero_notificacao'),'') is null
    or nullif(btrim(dados_notificacao->>'nome_autuado'),'') is null
    or nullif(btrim(dados_notificacao->>'endereco_obra'),'') is null
    or nullif(dados_notificacao->>'data_notificacao','') is null
    or nullif(dados_notificacao->>'hora_notificacao','') is null then
    raise exception 'Preencha os campos obrigatórios da notificação';
  end if;
  if nullif(btrim(dados_autos->>'numero_auto_infracao'),'') is null
    or nullif(btrim(dados_autos->>'numero_auto_embargo'),'') is null
    or nullif(dados_autos->>'data_auto_infracao','') is null
    or nullif(dados_autos->>'data_auto_embargo','') is null
    or nullif(dados_autos->>'hora_auto_infracao','') is null
    or nullif(dados_autos->>'hora_auto_embargo','') is null then
    raise exception 'Preencha os números, datas e horários dos dois autos';
  end if;
  v_valor := nullif(dados_autos->>'valor_multa','')::numeric;
  if v_valor is null or v_valor <= 0 then raise exception 'Valor da multa inválido'; end if;
  v_data_inf := (dados_autos->>'data_auto_infracao')::date;
  v_data_emb := (dados_autos->>'data_auto_embargo')::date;
  v_hora_inf := (dados_autos->>'hora_auto_infracao')::time;
  v_hora_emb := (dados_autos->>'hora_auto_embargo')::time;
  if (v_data_emb + v_hora_emb) < (v_data_inf + v_hora_inf) then
    raise exception 'O embargo não pode anteceder a infração';
  end if;
  -- Aceitar somente campos da notificação já utilizados pelo formulário, nunca IDs ou campos de auditoria do cliente.
  select * into v_notificacao from jsonb_populate_record(
    null::public.notificacoes,
    (select coalesce(jsonb_object_agg(k,v),'{}'::jsonb)
       from jsonb_each(dados_notificacao) as e(k,v)
      where k = any(array['numero_notificacao','data_notificacao','hora_notificacao',
        'nome_autuado','cpf_cnpj','rg','endereco_obra','bairro','fiscal_responsavel',
        'numero_processo','numero_alvara','descricao_ocorrencia','observacoes']))
  );
  insert into public.notificacoes (
    equipe_id,criado_por,numero_notificacao,data_notificacao,hora_notificacao,
    nome_autuado,cpf_cnpj,rg,endereco_obra,bairro,fiscal_responsavel,
    numero_processo,numero_alvara,descricao_ocorrencia,observacoes,
    situacao,tipo_procedimento
  ) values (
    v_equipe,v_user,v_notificacao.numero_notificacao,v_notificacao.data_notificacao,
    v_notificacao.hora_notificacao,v_notificacao.nome_autuado,v_notificacao.cpf_cnpj,
    v_notificacao.rg,v_notificacao.endereco_obra,v_notificacao.bairro,
    v_notificacao.fiscal_responsavel,v_notificacao.numero_processo,
    v_notificacao.numero_alvara,v_notificacao.descricao_ocorrencia,
    v_notificacao.observacoes,'Embargada','Embargo Imediato'
  ) returning id into v_notificacao_id;
  insert into public.autos_infracao (
    notificacao_id,registrado_por,numero_auto,data_auto,hora_auto,valor_multa,natureza_infracao
  ) values (
    v_notificacao_id,v_user,btrim(dados_autos->>'numero_auto_infracao'),
    v_data_inf,v_hora_inf,v_valor,nullif(btrim(dados_autos->>'natureza_infracao'),'')
  ) returning id into v_infracao_id;
  insert into public.autos_embargo (
    notificacao_id,auto_infracao_id,registrado_por,numero_auto,data_auto,hora_auto,motivo_embargo
  ) values (
    v_notificacao_id,v_infracao_id,v_user,btrim(dados_autos->>'numero_auto_embargo'),
    v_data_emb,v_hora_emb,nullif(btrim(dados_autos->>'motivo_embargo'),'')
  );
  return v_notificacao_id;
end;
$function$;

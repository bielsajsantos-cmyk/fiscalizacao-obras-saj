begin;

alter table public.autuacoes_diretas add column assinatura_cadastro text;

create table public.autos_embargo_diretos (
  id uuid primary key default gen_random_uuid(),
  autuacao_id uuid not null references public.autuacoes_diretas(id) on delete restrict,
  numero_auto text not null unique check (btrim(numero_auto) <> ''),
  data_auto date not null,
  hora_auto time not null,
  tipo_embargo text not null check (tipo_embargo in ('Normal', 'Imediato')),
  motivo text not null check (btrim(motivo) <> ''),
  registrado_por uuid not null default auth.uid() references auth.users(id),
  criado_em timestamptz not null default now()
);

create table public.fotografias_autuacao_direta (
  id uuid primary key default gen_random_uuid(),
  autuacao_id uuid not null references public.autuacoes_diretas(id) on delete restrict,
  auto_infracao_id uuid references public.autos_infracao_diretos(id) on delete restrict,
  auto_embargo_id uuid references public.autos_embargo_diretos(id) on delete restrict,
  caminho_storage text not null unique,
  descricao text,
  criado_em timestamptz not null default now(),
  check (num_nonnulls(auto_infracao_id, auto_embargo_id) <= 1)
);
create index autos_embargo_diretos_autuacao_idx on public.autos_embargo_diretos(autuacao_id);
create index fotos_autuacao_direta_idx on public.fotografias_autuacao_direta(autuacao_id);
create index fotos_autuacao_direta_infracao_idx on public.fotografias_autuacao_direta(auto_infracao_id) where auto_infracao_id is not null;
create index fotos_autuacao_direta_embargo_idx on public.fotografias_autuacao_direta(auto_embargo_id) where auto_embargo_id is not null;

create function public.saj_pode_cadastrar_autuacao_direta(p_equipe_id bigint)
returns boolean language sql stable security invoker set search_path = ''
as $$
  select exists (
    select 1 from public.perfis p where p.id = (select auth.uid()) and p.ativo
    and (p.perfil = 'administrador' or (p.perfil = 'fiscal' and p.equipe_id = p_equipe_id))
  )
$$;
revoke all on function public.saj_pode_cadastrar_autuacao_direta(bigint) from public, anon;
grant execute on function public.saj_pode_cadastrar_autuacao_direta(bigint) to authenticated;

alter table public.autos_embargo_diretos enable row level security;
alter table public.fotografias_autuacao_direta enable row level security;
revoke all on public.autos_embargo_diretos, public.fotografias_autuacao_direta from anon, authenticated;
grant select, insert on public.autos_embargo_diretos, public.fotografias_autuacao_direta to authenticated;
create policy embargo_direto_leitura on public.autos_embargo_diretos
  for select to authenticated using (exists (select 1 from public.autuacoes_diretas a where a.id = autuacao_id));
create policy embargo_direto_cadastro on public.autos_embargo_diretos
  for insert to authenticated with check (
    registrado_por = (select auth.uid()) and exists (
      select 1 from public.autuacoes_diretas a where a.id = autuacao_id
      and public.saj_pode_cadastrar_autuacao_direta(a.equipe_id)
    )
  );
create policy fotografia_direta_leitura on public.fotografias_autuacao_direta
  for select to authenticated using (exists (select 1 from public.autuacoes_diretas a where a.id = autuacao_id));
create policy fotografia_direta_cadastro on public.fotografias_autuacao_direta
  for insert to authenticated with check (
    exists (select 1 from public.autuacoes_diretas a where a.id = autuacao_id
      and public.saj_pode_cadastrar_autuacao_direta(a.equipe_id))
    and (auto_infracao_id is null or exists (
      select 1 from public.autos_infracao_diretos ai where ai.id = auto_infracao_id and ai.autuacao_id = fotografias_autuacao_direta.autuacao_id
    ))
    and (auto_embargo_id is null or exists (
      select 1 from public.autos_embargo_diretos ae where ae.id = auto_embargo_id and ae.autuacao_id = fotografias_autuacao_direta.autuacao_id
    ))
    and exists (select 1 from storage.objects o where o.bucket_id = 'fotos-fiscalizacao'
      and o.name = caminho_storage and o.owner_id = (select auth.uid())::text
      and split_part(o.name, '/', 1) = 'autuacoes-diretas')
  );

create policy fotos_diretas_enviar on storage.objects
  for insert to authenticated with check (
    bucket_id = 'fotos-fiscalizacao'
    and name ~ ('^autuacoes-diretas/' || (select auth.uid())::text || '/[0-9a-f-]{36}[.]webp$')
    and owner_id = (select auth.uid())::text
    and exists (select 1 from public.perfis p where p.id = (select auth.uid()) and p.ativo and p.perfil in ('administrador','fiscal'))
  );
create policy fotos_diretas_consultar on storage.objects
  for select to authenticated using (
    bucket_id = 'fotos-fiscalizacao' and split_part(name, '/', 1) = 'autuacoes-diretas'
    and (
      (owner_id = (select auth.uid())::text and exists (
        select 1 from public.perfis p where p.id = (select auth.uid()) and p.ativo and p.perfil in ('administrador','fiscal')
      ))
      or exists (select 1 from public.fotografias_autuacao_direta f where f.caminho_storage = name)
    )
  );
create policy fotos_diretas_limpar_pendentes on storage.objects
  for delete to authenticated using (
    bucket_id = 'fotos-fiscalizacao' and split_part(name, '/', 1) = 'autuacoes-diretas'
    and owner_id = (select auth.uid())::text
    and exists (select 1 from public.perfis p where p.id = (select auth.uid()) and p.ativo and p.perfil in ('administrador','fiscal'))
    and not exists (select 1 from public.fotografias_autuacao_direta f where f.caminho_storage = name)
  );

alter table public.acompanhamentos_embargo_saj
  alter column notificacao_id drop not null,
  add column autuacao_direta_id uuid references public.autuacoes_diretas(id) on delete restrict,
  add constraint acompanhamento_origem_unica check (num_nonnulls(notificacao_id, autuacao_direta_id) = 1);
create index acompanhamento_autuacao_direta_idx on public.acompanhamentos_embargo_saj(autuacao_direta_id, data_visita desc) where autuacao_direta_id is not null;
create policy acompanhamento_embargo_direto_cadastro on public.acompanhamentos_embargo_saj
  for insert to authenticated with check (
    registrado_por = (select auth.uid()) and notificacao_id is null
    and public.saj_pode_cadastrar_autuacao_direta(equipe_id)
    and exists (
      select 1 from public.autuacoes_diretas a join public.autos_embargo_diretos e on e.autuacao_id = a.id
      where a.id = autuacao_direta_id and a.equipe_id = acompanhamentos_embargo_saj.equipe_id
    )
  );

create function public.saj_cadastrar_autuacao_direta(p_id uuid, p_dados jsonb)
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
    ponto_referencia, fiscal_responsavel, detalhes_tecnicos, observacoes, assinatura_cadastro
  ) values (
    p_id, equipe, btrim(p_dados->>'nome_autuado'), nullif(btrim(p_dados->>'cpf_cnpj'), ''),
    nullif(btrim(p_dados->>'rg'), ''), btrim(p_dados->>'endereco_obra'), nullif(btrim(p_dados->>'bairro'), ''),
    nullif(btrim(p_dados->>'ponto_referencia'), ''), nullif(btrim(p_dados->>'fiscal_responsavel'), ''),
    nullif(btrim(p_dados->>'detalhes_tecnicos'), ''), nullif(btrim(p_dados->>'observacoes'), ''), assinatura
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
revoke all on function public.saj_cadastrar_autuacao_direta(uuid, jsonb) from public, anon;
grant execute on function public.saj_cadastrar_autuacao_direta(uuid, jsonb) to authenticated;

notify pgrst, 'reload schema';
commit;

-- Repere : a coller UNE fois dans Supabase (projet Index, le meme que les autres applis)
-- > SQL Editor > New query > colle ce script > Run. Le relancer ne casse rien.
--
-- - Une table « repere_plans » : un plan colorie par ligne, reconnu par l'empreinte du PDF (cle).
--   On y garde les taches, statuts, zones coloriees, pages verifiees, position de la legende. JAMAIS le PDF.
-- - Une table « repere_reglages » : la liste des statuts, commune a l'equipe.
-- - Lecture et ecriture reservees aux comptes Index valides, uniquement par les fonctions ci-dessous
--   (controle par public._check_acces(), deja cree pour Strate / Format).

create table if not exists public.repere_plans (
  cle text primary key,
  nom text not null default '',
  data jsonb not null,
  maj timestamptz not null default now(),
  par uuid,
  par_nom text
);
alter table public.repere_plans enable row level security; -- aucune politique : acces seulement par les fonctions
revoke all on public.repere_plans from anon, authenticated;
grant all on public.repere_plans to service_role;

create table if not exists public.repere_reglages (
  id text primary key,
  data jsonb not null,
  maj timestamptz not null default now()
);
alter table public.repere_reglages enable row level security;
revoke all on public.repere_reglages from anon, authenticated;
grant all on public.repere_reglages to service_role;

-- Nom affiche de l'auteur (prenom nom du compte, sinon son e-mail)
create or replace function public._repere_nom() returns text
language sql stable security definer set search_path = public, auth as $$
  select coalesce(nullif(trim(concat_ws(' ', u.raw_user_meta_data->>'first_name', u.raw_user_meta_data->>'last_name')), ''),
                  nullif(trim(u.raw_user_meta_data->>'display_name'), ''), u.email)
  from auth.users u where u.id = auth.uid()
$$;
revoke all on function public._repere_nom() from public, anon, authenticated;

-- Lire un plan (null s'il n'existe pas encore)
create or replace function public.repere_lire(p_cle text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare e text; r public.repere_plans;
begin
  e := public._check_acces();
  if e is not null then return jsonb_build_object('ok', false, 'error', e); end if;
  select * into r from public.repere_plans where cle = p_cle;
  if not found then return jsonb_build_object('ok', true, 'plan', null); end if;
  return jsonb_build_object('ok', true, 'plan', jsonb_build_object(
    'data', r.data, 'maj', floor(extract(epoch from r.maj) * 1000), 'par', r.par_nom));
end $$;

-- Enregistrer un plan. p_base = date (ms) de la version sur laquelle on a travaille :
-- si un collegue a enregistre depuis, on refuse (conflit) et on renvoie sa version.
create or replace function public.repere_enregistrer(p_cle text, p_nom text, p_data jsonb, p_base bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare e text; r public.repere_plans; m timestamptz;
begin
  e := public._check_acces();
  if e is not null then return jsonb_build_object('ok', false, 'error', e); end if;
  if coalesce(p_cle, '') = '' or length(p_cle) > 200 then return jsonb_build_object('ok', false, 'error', 'Plan invalide.'); end if;
  if octet_length(p_data::text) > 3000000 then return jsonb_build_object('ok', false, 'error', 'Plan trop volumineux.'); end if;
  select * into r from public.repere_plans where cle = p_cle for update;
  if found and p_base is not null and floor(extract(epoch from r.maj) * 1000) > p_base then
    return jsonb_build_object('ok', false, 'conflit', true, 'plan', jsonb_build_object(
      'data', r.data, 'maj', floor(extract(epoch from r.maj) * 1000), 'par', r.par_nom));
  end if;
  m := clock_timestamp();
  insert into public.repere_plans (cle, nom, data, maj, par, par_nom)
  values (p_cle, left(coalesce(p_nom, ''), 300), p_data, m, auth.uid(), public._repere_nom())
  on conflict (cle) do update set nom = excluded.nom, data = excluded.data, maj = m, par = excluded.par, par_nom = excluded.par_nom;
  return jsonb_build_object('ok', true, 'maj', floor(extract(epoch from m) * 1000));
end $$;

-- Liste des plans de l'equipe (pour « Nouvel indice ? »), sans les zones
create or replace function public.repere_liste() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare e text;
begin
  e := public._check_acces();
  if e is not null then return jsonb_build_object('ok', false, 'error', e); end if;
  return jsonb_build_object('ok', true, 'plans', coalesce((
    select jsonb_agg(jsonb_build_object('cle', cle, 'nom', nom, 'maj', floor(extract(epoch from maj) * 1000), 'par', par_nom,
                                        'n', coalesce(jsonb_array_length(data->'pieces'), 0)) order by maj desc)
    from public.repere_plans), '[]'::jsonb));
end $$;

-- Reglages communs (liste des statuts, statuts actives ou non)
create or replace function public.repere_reglages_lire() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare e text; d jsonb;
begin
  e := public._check_acces();
  if e is not null then return jsonb_build_object('ok', false, 'error', e); end if;
  select data into d from public.repere_reglages where id = 'equipe';
  return jsonb_build_object('ok', true, 'reglages', d);
end $$;

create or replace function public.repere_reglages_enregistrer(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare e text;
begin
  e := public._check_acces();
  if e is not null then return jsonb_build_object('ok', false, 'error', e); end if;
  if octet_length(p::text) > 20000 then return jsonb_build_object('ok', false, 'error', 'Réglages trop volumineux.'); end if;
  insert into public.repere_reglages (id, data, maj) values ('equipe', p, now())
  on conflict (id) do update set data = excluded.data, maj = now();
  return jsonb_build_object('ok', true);
end $$;

revoke all on function public.repere_lire(text), public.repere_enregistrer(text, text, jsonb, bigint), public.repere_liste(),
  public.repere_reglages_lire(), public.repere_reglages_enregistrer(jsonb) from public, anon;
grant execute on function public.repere_lire(text), public.repere_enregistrer(text, text, jsonb, bigint), public.repere_liste(),
  public.repere_reglages_lire(), public.repere_reglages_enregistrer(jsonb) to authenticated;

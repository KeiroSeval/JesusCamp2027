create table if not exists public.jc_cartas_plantillas (
    categoria text primary key check (categoria in ('mayores', 'menores')),
    url text,
    habilitada boolean not null default false,
    updated_at timestamptz not null default now(),
    updated_by text
);

insert into public.jc_cartas_plantillas (categoria)
values ('mayores'), ('menores')
on conflict (categoria) do nothing;

create table if not exists public.jc_cartas_recibidas (
    id uuid primary key default gen_random_uuid(),
    inscrito_id text not null,
    carta_url text not null,
    estado text not null default 'En Revisión'
        check (estado in ('En Revisión', 'Aprobada', 'Rechazada')),
    recibida_en timestamptz not null default now(),
    revisada_en timestamptz,
    revisada_por text,
    unique (inscrito_id, carta_url)
);

create index if not exists jc_cartas_recibidas_inscrito_fecha_idx
    on public.jc_cartas_recibidas (inscrito_id, recibida_en desc);

insert into public.jc_cartas_recibidas (inscrito_id, carta_url, estado, recibida_en)
select
    i.id::text,
    i.carta_compromiso_url,
    case
        when i.estado_carta in ('Aprobada', 'Rechazada', 'En Revisión') then i.estado_carta
        else 'En Revisión'
    end,
    now()
from public.inscritos i
where nullif(btrim(i.carta_compromiso_url), '') is not null
on conflict (inscrito_id, carta_url) do nothing;

create or replace function public.jc_archivar_carta_compromiso()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
    if nullif(btrim(new.carta_compromiso_url), '') is not null then
        insert into public.jc_cartas_recibidas (inscrito_id, carta_url, estado, recibida_en)
        values (
            new.id::text,
            new.carta_compromiso_url,
            case
                when new.estado_carta in ('Aprobada', 'Rechazada', 'En Revisión') then new.estado_carta
                else 'En Revisión'
            end,
            now()
        )
        on conflict (inscrito_id, carta_url)
        do update set estado = excluded.estado;
    end if;
    return new;
end;
$$;

drop trigger if exists jc_inscritos_archivar_carta on public.inscritos;
create trigger jc_inscritos_archivar_carta
after update of carta_compromiso_url, estado_carta on public.inscritos
for each row execute function public.jc_archivar_carta_compromiso();

drop trigger if exists jc_inscritos_archivar_carta_insert on public.inscritos;
create trigger jc_inscritos_archivar_carta_insert
after insert on public.inscritos
for each row execute function public.jc_archivar_carta_compromiso();

create table if not exists public.jc_equipos_logos (
    equipo text primary key,
    logo_url text not null,
    updated_at timestamptz not null default now(),
    updated_by text
);

alter table public.jc_cartas_plantillas enable row level security;
alter table public.jc_cartas_recibidas enable row level security;
alter table public.jc_equipos_logos enable row level security;

revoke all on public.jc_cartas_plantillas, public.jc_cartas_recibidas, public.jc_equipos_logos
    from public, anon, authenticated;

create or replace function public.jc_cartas_plantillas_publicas()
returns jsonb
language sql
security definer
set search_path = public, pg_temp
as $$
    select coalesce(
        jsonb_object_agg(
            categoria,
            jsonb_build_object(
                'habilitada', habilitada and url is not null,
                'url', case when habilitada then url else null end
            )
        ),
        '{}'::jsonb
    )
    from public.jc_cartas_plantillas;
$$;

create or replace function public.jc_admin_listar_plantillas_cartas(
    p_admin_id text,
    p_password_hash text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
    if not public.jc_admin_autorizado(p_admin_id, p_password_hash, 'solicitudes') then
        raise exception 'No tienes permiso para gestionar cartas de compromiso.';
    end if;

    return coalesce((
        select jsonb_agg(
            jsonb_build_object(
                'categoria', categoria,
                'url', url,
                'habilitada', habilitada
            ) order by categoria
        )
        from public.jc_cartas_plantillas
    ), '[]'::jsonb);
end;
$$;

create or replace function public.jc_admin_guardar_plantilla_carta(
    p_admin_id text,
    p_password_hash text,
    p_categoria text,
    p_url text,
    p_habilitada boolean
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
    if not public.jc_admin_autorizado(p_admin_id, p_password_hash, 'solicitudes') then
        raise exception 'No tienes permiso para gestionar cartas de compromiso.';
    end if;
    if p_categoria not in ('mayores', 'menores') then
        raise exception 'La categoría de la plantilla no es válida.';
    end if;
    if p_habilitada and nullif(btrim(p_url), '') is null then
        raise exception 'Sube una plantilla antes de habilitar su descarga.';
    end if;
    if p_url is not null and (
        p_url !~ ('^https://bpwsdgkafjnsgfilbfgg\.supabase\.co/storage/v1/object/public/cartas/plantillas/' ||
            p_categoria || '/[^[:space:]]+\.pdf$')
    ) then
        raise exception 'La URL de la plantilla no pertenece al almacenamiento esperado.';
    end if;

    insert into public.jc_cartas_plantillas (categoria, url, habilitada, updated_at, updated_by)
    values (p_categoria, nullif(btrim(p_url), ''), coalesce(p_habilitada, false), now(), p_admin_id)
    on conflict (categoria) do update
    set url = excluded.url,
        habilitada = excluded.habilitada,
        updated_at = excluded.updated_at,
        updated_by = excluded.updated_by;
    return true;
end;
$$;

create or replace function public.jc_admin_listar_cartas_recibidas(
    p_admin_id text,
    p_password_hash text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
    if not public.jc_admin_autorizado(p_admin_id, p_password_hash, 'solicitudes') then
        raise exception 'No tienes permiso para consultar las cartas recibidas.';
    end if;

    return coalesce((
        select jsonb_agg(
            jsonb_build_object(
                'id', c.id,
                'inscrito_id', c.inscrito_id,
                'carta_url', c.carta_url,
                'estado', c.estado,
                'recibida_en', c.recibida_en,
                'revisada_en', c.revisada_en,
                'nombre_completo', i.nombre_completo,
                'ci', i.ci
            ) order by c.recibida_en desc
        )
        from public.jc_cartas_recibidas c
        left join public.inscritos i on i.id::text = c.inscrito_id
    ), '[]'::jsonb);
end;
$$;

create or replace function public.jc_admin_revisar_carta_recibida(
    p_admin_id text,
    p_password_hash text,
    p_carta_id uuid,
    p_estado text
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_carta public.jc_cartas_recibidas%rowtype;
begin
    if not public.jc_admin_autorizado(p_admin_id, p_password_hash, 'solicitudes') then
        raise exception 'No tienes permiso para revisar cartas de compromiso.';
    end if;
    if p_estado not in ('Aprobada', 'Rechazada') then
        raise exception 'El estado de revisión no es válido.';
    end if;

    select * into v_carta
    from public.jc_cartas_recibidas
    where id = p_carta_id
    for update;
    if not found then
        raise exception 'No se encontró la carta recibida.';
    end if;
    if v_carta.estado <> 'En Revisión' then
        return false;
    end if;

    update public.jc_cartas_recibidas
    set estado = p_estado,
        revisada_en = now(),
        revisada_por = p_admin_id
    where id = p_carta_id;

    update public.inscritos
    set estado_carta = p_estado
    where id::text = v_carta.inscrito_id
      and carta_compromiso_url = v_carta.carta_url;
    return true;
end;
$$;

create or replace function public.jc_admin_listar_logos_equipos(
    p_admin_id text,
    p_password_hash text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
    if not public.jc_admin_autorizado(p_admin_id, p_password_hash, 'capitanes') then
        raise exception 'No tienes permiso para administrar equipos.';
    end if;
    return coalesce((
        select jsonb_agg(jsonb_build_object('equipo', equipo, 'logo_url', logo_url) order by equipo)
        from public.jc_equipos_logos
    ), '[]'::jsonb);
end;
$$;

create or replace function public.jc_admin_guardar_logo_equipo(
    p_admin_id text,
    p_password_hash text,
    p_equipo text,
    p_logo_url text
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_equipo text := btrim(coalesce(p_equipo, ''));
begin
    if not public.jc_admin_autorizado(p_admin_id, p_password_hash, 'capitanes') then
        raise exception 'No tienes permiso para administrar equipos.';
    end if;
    if v_equipo = '' or length(v_equipo) > 80 then
        raise exception 'El nombre del equipo debe tener entre 1 y 80 caracteres.';
    end if;
    if p_logo_url !~ '^https://bpwsdgkafjnsgfilbfgg\.supabase\.co/storage/v1/object/public/jc-profile-photos/' then
        raise exception 'La URL del logo no pertenece al almacenamiento esperado.';
    end if;

    insert into public.jc_equipos_logos (equipo, logo_url, updated_at, updated_by)
    values (v_equipo, p_logo_url, now(), p_admin_id)
    on conflict (equipo) do update
    set logo_url = excluded.logo_url,
        updated_at = excluded.updated_at,
        updated_by = excluded.updated_by;
    return true;
end;
$$;

create or replace function public.jc_equipos_logos_publicos()
returns jsonb
language sql
security definer
set search_path = public, pg_temp
as $$
    select coalesce(
        jsonb_agg(jsonb_build_object('equipo', equipo, 'logo_url', logo_url) order by equipo),
        '[]'::jsonb
    )
    from public.jc_equipos_logos;
$$;

create or replace function public.jc_capitan_equipo(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_equipo text;
    v_campos_configurados text[];
    v_campos text[];
    v_resultado jsonb;
begin
    select s.equipo into v_equipo from public.jc_capitan_guardar_sesion(p_token) s;
    select campos_visibles into v_campos_configurados
    from public.jc_capitan_config
    where id = 'global';

    select coalesce(
        array_agg(campo.campo order by coalesce(columnas.ordinal_position, 2147483647), campo.campo),
        array[]::text[]
    )
    into v_campos
    from unnest(coalesce(v_campos_configurados, array[]::text[])) as campo(campo)
    left join information_schema.columns columnas
      on columnas.table_schema = 'public'
     and columnas.table_name = 'inscritos'
     and columnas.column_name = campo.campo
    where (campo.campo = 'edad' or columnas.column_name is not null)
      and campo.campo not in ('id', 'es_staff')
      and campo.campo !~* '(password|token|secret|hash|credential|session|auth|clave|otp|verification)';

    select coalesce(jsonb_agg(
        jsonb_strip_nulls(
            jsonb_build_object('id', i.id, 'nombre_completo', i.nombre_completo) ||
            coalesce((
                select jsonb_object_agg(
                    seleccionado.campo,
                    case
                        when seleccionado.campo = 'edad' then
                            case when i.fecha_nacimiento is null then 'null'::jsonb
                                else to_jsonb(extract(year from age(current_date, i.fecha_nacimiento))::integer)
                            end
                        else to_jsonb(i) -> seleccionado.campo
                    end
                )
                from unnest(v_campos) as seleccionado(campo)
            ), '{}'::jsonb)
        ) order by i.nombre_completo
    ), '[]'::jsonb)
    into v_resultado
    from public.inscritos i
    where i.equipo = v_equipo
      and coalesce(i.es_staff, false) = false;

    return jsonb_build_object('equipo', v_equipo, 'miembros', v_resultado);
end;
$$;

create or replace function public.jc_admin_guardar_campos_capitan(
    p_admin_id text,
    p_password_hash text,
    p_campos text[]
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
    if not public.jc_admin_autorizado(p_admin_id, p_password_hash, 'capitanesConfig') then
        raise exception 'No tienes permiso para configurar los datos visibles.';
    end if;
    if exists (
        select 1
        from unnest(coalesce(p_campos, array[]::text[])) as campo(nombre)
        where campo.nombre in ('id', 'es_staff')
           or campo.nombre ~* '(password|token|secret|hash|credential|session|auth|clave|otp|verification)'
           or (
               campo.nombre <> 'edad'
               and not exists (
                   select 1
                   from information_schema.columns columna
                   where columna.table_schema = 'public'
                     and columna.table_name = 'inscritos'
                     and columna.column_name = campo.nombre
               )
           )
    ) then
        raise exception 'La configuración incluye un campo no disponible.';
    end if;

    update public.jc_capitan_config
    set campos_visibles = coalesce(p_campos, array[]::text[]), updated_at = now()
    where id = 'global';
    return true;
end;
$$;

create or replace function public.jc_admin_config_capitan(p_admin_id text, p_password_hash text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_configuracion jsonb;
    v_campos_disponibles jsonb;
begin
    if not public.jc_admin_autorizado(p_admin_id, p_password_hash, 'capitanesConfig') then
        raise exception 'No tienes permiso para consultar esta configuración.';
    end if;

    select coalesce(jsonb_agg(campo.nombre order by campo.posicion), '[]'::jsonb)
    into v_campos_disponibles
    from (
        select columna.column_name as nombre, columna.ordinal_position as posicion
        from information_schema.columns columna
        where columna.table_schema = 'public'
          and columna.table_name = 'inscritos'
          and columna.column_name <> 'edad'
          and columna.column_name not in ('id', 'es_staff')
          and columna.column_name !~* '(password|token|secret|hash|credential|session|auth|clave|otp|verification)'
        union all
        select 'edad', (select coalesce(max(ordinal_position), 0) + 1
            from information_schema.columns
            where table_schema = 'public' and table_name = 'inscritos')
    ) campo;

    select to_jsonb(c) into v_configuracion
    from public.jc_capitan_config c
    where c.id = 'global';

    return coalesce(v_configuracion, '{}'::jsonb) ||
        jsonb_build_object('campos_disponibles', v_campos_disponibles);
end;
$$;

revoke all on function public.jc_archivar_carta_compromiso() from public, anon, authenticated;
revoke all on function public.jc_cartas_plantillas_publicas() from public;
revoke all on function public.jc_admin_listar_plantillas_cartas(text, text) from public, anon, authenticated;
revoke all on function public.jc_admin_guardar_plantilla_carta(text, text, text, text, boolean) from public, anon, authenticated;
revoke all on function public.jc_admin_listar_cartas_recibidas(text, text) from public, anon, authenticated;
revoke all on function public.jc_admin_revisar_carta_recibida(text, text, uuid, text) from public, anon, authenticated;
revoke all on function public.jc_admin_listar_logos_equipos(text, text) from public, anon, authenticated;
revoke all on function public.jc_admin_guardar_logo_equipo(text, text, text, text) from public, anon, authenticated;
revoke all on function public.jc_equipos_logos_publicos() from public;

grant execute on function public.jc_cartas_plantillas_publicas() to anon, authenticated;
grant execute on function public.jc_admin_listar_plantillas_cartas(text, text) to anon, authenticated;
grant execute on function public.jc_admin_guardar_plantilla_carta(text, text, text, text, boolean) to anon, authenticated;
grant execute on function public.jc_admin_listar_cartas_recibidas(text, text) to anon, authenticated;
grant execute on function public.jc_admin_revisar_carta_recibida(text, text, uuid, text) to anon, authenticated;
grant execute on function public.jc_admin_listar_logos_equipos(text, text) to anon, authenticated;
grant execute on function public.jc_admin_guardar_logo_equipo(text, text, text, text) to anon, authenticated;
grant execute on function public.jc_equipos_logos_publicos() to anon, authenticated;
grant execute on function public.jc_admin_guardar_campos_capitan(text, text, text[]) to anon, authenticated;
grant execute on function public.jc_admin_config_capitan(text, text) to anon, authenticated;

notify pgrst, 'reload schema';

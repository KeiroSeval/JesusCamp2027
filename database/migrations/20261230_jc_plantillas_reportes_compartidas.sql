begin;

create table if not exists public.jc_reportes_plantillas (
    id uuid primary key default gen_random_uuid(),
    nombre text not null,
    configuracion jsonb not null,
    creado_por text not null,
    actualizado_por text not null,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    constraint jc_reportes_plantillas_nombre_no_vacio check (length(trim(nombre)) between 1 and 80),
    constraint jc_reportes_plantillas_configuracion_objeto check (jsonb_typeof(configuracion) = 'object')
);

create unique index if not exists jc_reportes_plantillas_nombre_unico
    on public.jc_reportes_plantillas (lower(nombre));

alter table public.jc_reportes_plantillas enable row level security;
revoke all on table public.jc_reportes_plantillas from public, anon, authenticated;

comment on table public.jc_reportes_plantillas is
    'Plantillas de reportes JC2027 compartidas entre administradores con permisos de reportes.';

create or replace function public.jc_admin_reportes_plantillas_listar(
    p_admin_id text,
    p_password_hash text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
    if not public.jc_admin_autorizado(p_admin_id, p_password_hash, 'reportesVer') then
        raise exception 'No tienes permiso para consultar plantillas de reportes.';
    end if;

    return coalesce((
        select jsonb_agg(
            jsonb_build_object(
                'id', plantilla.id,
                'nombre', plantilla.nombre,
                'configuracion', plantilla.configuracion
            )
            order by lower(plantilla.nombre), plantilla.nombre
        )
        from public.jc_reportes_plantillas plantilla
    ), '[]'::jsonb);
end;
$$;

create or replace function public.jc_admin_reportes_plantilla_guardar(
    p_admin_id text,
    p_password_hash text,
    p_nombre text,
    p_configuracion jsonb
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_nombre text := trim(coalesce(p_nombre, ''));
    v_configuracion jsonb;
    v_id uuid;
begin
    if not public.jc_admin_autorizado(p_admin_id, p_password_hash, 'reportesVer')
       or not public.jc_admin_autorizado(p_admin_id, p_password_hash, 'reportesCrear') then
        raise exception 'No tienes permiso para guardar plantillas de reportes.';
    end if;
    if length(v_nombre) not between 1 and 80 then
        raise exception 'El nombre debe tener entre 1 y 80 caracteres.';
    end if;
    if jsonb_typeof(p_configuracion) is distinct from 'object'
       or coalesce(jsonb_typeof(p_configuracion -> 'fila'), '') <> 'string'
       or coalesce(jsonb_typeof(p_configuracion -> 'subfila'), '') <> 'string'
       or coalesce(jsonb_typeof(p_configuracion -> 'columna'), '') <> 'string'
       or coalesce(jsonb_typeof(p_configuracion -> 'valor'), '') <> 'string'
       or coalesce(jsonb_typeof(p_configuracion -> 'grafico'), '') <> 'string'
       or coalesce(jsonb_typeof(p_configuracion -> 'soloDeudores'), '') <> 'boolean'
       or coalesce(jsonb_typeof(p_configuracion -> 'fechaDesde'), '') <> 'string'
       or coalesce(jsonb_typeof(p_configuracion -> 'fechaHasta'), '') <> 'string' then
        raise exception 'La configuración de la plantilla no tiene un formato válido.';
    end if;
    if p_configuracion ->> 'grafico' not in ('bar', 'line', 'pie', 'doughnut')
       or (p_configuracion ->> 'fechaDesde' <> ''
           and p_configuracion ->> 'fechaDesde' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$')
       or (p_configuracion ->> 'fechaHasta' <> ''
           and p_configuracion ->> 'fechaHasta' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$') then
        raise exception 'La plantilla incluye un tipo de gráfico o fecha no válida.';
    end if;

    v_configuracion := jsonb_build_object(
        'fila', p_configuracion ->> 'fila',
        'subfila', p_configuracion ->> 'subfila',
        'columna', p_configuracion ->> 'columna',
        'valor', p_configuracion ->> 'valor',
        'grafico', p_configuracion ->> 'grafico',
        'soloDeudores', (p_configuracion ->> 'soloDeudores')::boolean,
        'fechaDesde', p_configuracion ->> 'fechaDesde',
        'fechaHasta', p_configuracion ->> 'fechaHasta'
    );

    insert into public.jc_reportes_plantillas (
        nombre, configuracion, creado_por, actualizado_por
    )
    values (v_nombre, v_configuracion, p_admin_id, p_admin_id)
    on conflict ((lower(nombre))) do update
    set nombre = excluded.nombre,
        configuracion = excluded.configuracion,
        actualizado_por = excluded.actualizado_por,
        updated_at = now()
    returning id into v_id;

    return v_id;
end;
$$;

create or replace function public.jc_admin_reportes_plantilla_eliminar(
    p_admin_id text,
    p_password_hash text,
    p_plantilla_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_eliminadas integer;
begin
    if not public.jc_admin_autorizado(p_admin_id, p_password_hash, 'reportesVer')
       or not public.jc_admin_autorizado(p_admin_id, p_password_hash, 'reportesCrear') then
        raise exception 'No tienes permiso para eliminar plantillas de reportes.';
    end if;

    delete from public.jc_reportes_plantillas
    where id = p_plantilla_id;
    get diagnostics v_eliminadas = row_count;
    if v_eliminadas = 0 then
        raise exception 'La plantilla ya no existe o fue eliminada por otra persona.';
    end if;

    return true;
end;
$$;

revoke all on function public.jc_admin_reportes_plantillas_listar(text, text) from public, anon, authenticated;
grant execute on function public.jc_admin_reportes_plantillas_listar(text, text) to anon, authenticated;
revoke all on function public.jc_admin_reportes_plantilla_guardar(text, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.jc_admin_reportes_plantilla_guardar(text, text, text, jsonb) to anon, authenticated;
revoke all on function public.jc_admin_reportes_plantilla_eliminar(text, text, uuid) from public, anon, authenticated;
grant execute on function public.jc_admin_reportes_plantilla_eliminar(text, text, uuid) to anon, authenticated;

notify pgrst, 'reload schema';

commit;

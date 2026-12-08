create table if not exists public.jc_sugerencias (
    id uuid primary key default gen_random_uuid(),
    inscrito_id text,
    administrador_id text,
    reportante_tipo text not null default 'campamentista',
    categoria text not null,
    titulo text not null,
    descripcion text not null,
    estado text not null default 'pendiente',
    respuesta text,
    resuelto_por text,
    resuelto_at timestamptz,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    constraint jc_sugerencias_categoria_check
        check (categoria in ('Error', 'Sugerencia', 'Contenido', 'Otro')),
    constraint jc_sugerencias_estado_check
        check (estado in ('pendiente', 'en_revision', 'resuelto', 'rechazado')),
    constraint jc_sugerencias_reportante_check
        check (
            (reportante_tipo = 'campamentista' and inscrito_id is not null and administrador_id is null)
            or (reportante_tipo = 'administrador' and administrador_id is not null and inscrito_id is null)
        ),
    constraint jc_sugerencias_titulo_check
        check (char_length(btrim(titulo)) between 3 and 120),
    constraint jc_sugerencias_descripcion_check
        check (char_length(btrim(descripcion)) between 10 and 2000)
);

alter table public.jc_sugerencias
    add column if not exists inscrito_id text,
    add column if not exists administrador_id text,
    add column if not exists reportante_tipo text not null default 'campamentista',
    add column if not exists categoria text,
    add column if not exists titulo text,
    add column if not exists descripcion text,
    add column if not exists estado text not null default 'pendiente',
    add column if not exists respuesta text,
    add column if not exists resuelto_por text,
    add column if not exists resuelto_at timestamptz,
    add column if not exists created_at timestamptz not null default now(),
    add column if not exists updated_at timestamptz not null default now();

alter table public.jc_sugerencias alter column inscrito_id drop not null;
drop index if exists public.jc_sugerencias_un_solo_activo;

do $$
begin
    if not exists (select 1 from pg_constraint where conname = 'jc_sugerencias_reportante_check') then
        alter table public.jc_sugerencias add constraint jc_sugerencias_reportante_check
            check (
                (reportante_tipo = 'campamentista' and inscrito_id is not null and administrador_id is null)
                or (reportante_tipo = 'administrador' and administrador_id is not null and inscrito_id is null)
            );
    end if;
end;
$$;

create index if not exists jc_sugerencias_estado_fecha_idx
    on public.jc_sugerencias (estado, created_at desc);
create index if not exists jc_sugerencias_campamentista_abiertas_idx
    on public.jc_sugerencias (inscrito_id, created_at desc)
    where reportante_tipo = 'campamentista' and estado in ('pendiente', 'en_revision');
create index if not exists jc_sugerencias_admin_abiertas_idx
    on public.jc_sugerencias (administrador_id, created_at desc)
    where reportante_tipo = 'administrador' and estado in ('pendiente', 'en_revision');

create table if not exists public.jc_sugerencias_config (
    id text primary key check (id = 'global'),
    max_pendientes integer not null default 3 check (max_pendientes between 1 and 50),
    updated_at timestamptz not null default now()
);

insert into public.jc_sugerencias_config (id, max_pendientes)
values ('global', 3)
on conflict (id) do nothing;

revoke all on table public.jc_sugerencias from public, anon, authenticated;
revoke all on table public.jc_sugerencias_config from public, anon, authenticated;

create or replace function public.jc_sugerencia_estado(p_ci text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_inscrito_id text;
    v_maximo integer;
    v_reportes jsonb;
begin
    if p_ci is null or btrim(p_ci) !~ '^[a-zA-Z0-9.-]{4,24}$' then
        select max_pendientes into v_maximo from public.jc_sugerencias_config where id = 'global';
        return jsonb_build_object('max_pendientes', coalesce(v_maximo, 3), 'reportes', '[]'::jsonb);
    end if;

    select i.id::text into v_inscrito_id
    from public.inscritos i
    where i.ci = btrim(p_ci)
    limit 1;

    select max_pendientes into v_maximo from public.jc_sugerencias_config where id = 'global';
    if v_inscrito_id is null then
        return jsonb_build_object('max_pendientes', coalesce(v_maximo, 3), 'reportes', '[]'::jsonb);
    end if;

    select coalesce(jsonb_agg(jsonb_build_object(
        'id', s.id, 'categoria', s.categoria, 'titulo', s.titulo,
        'descripcion', s.descripcion, 'estado', s.estado, 'respuesta', s.respuesta,
        'created_at', s.created_at
    ) order by s.created_at desc), '[]'::jsonb)
    into v_reportes
    from public.jc_sugerencias s
    where s.inscrito_id = v_inscrito_id
      and s.reportante_tipo = 'campamentista'
      and s.estado in ('pendiente', 'en_revision');

    return jsonb_build_object(
        'max_pendientes', coalesce(v_maximo, 3),
        'reportes', v_reportes
    );
end;
$$;

revoke all on function public.jc_sugerencia_estado(text) from public, anon, authenticated;
grant execute on function public.jc_sugerencia_estado(text) to anon, authenticated;

create or replace function public.jc_sugerencia_crear(
    p_ci text,
    p_categoria text,
    p_titulo text,
    p_descripcion text
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_inscrito_id text;
    v_maximo integer;
    v_pendientes integer;
    v_id uuid;
begin
    if p_ci is null or btrim(p_ci) !~ '^[a-zA-Z0-9.-]{4,24}$' then
        raise exception 'Ingresa un C.I. válido.';
    end if;
    if p_categoria is null or p_categoria not in ('Error', 'Sugerencia', 'Contenido', 'Otro') then
        raise exception 'Selecciona un tipo de reporte válido.';
    end if;
    if char_length(btrim(coalesce(p_titulo, ''))) not between 3 and 120 then
        raise exception 'El resumen debe tener entre 3 y 120 caracteres.';
    end if;
    if char_length(btrim(coalesce(p_descripcion, ''))) not between 10 and 2000 then
        raise exception 'Los detalles deben tener entre 10 y 2000 caracteres.';
    end if;

    select i.id::text into v_inscrito_id
    from public.inscritos i
    where i.ci = btrim(p_ci)
    limit 1;
    if v_inscrito_id is null then
        raise exception 'No existe un campamentista registrado con ese C.I.';
    end if;

    perform pg_advisory_xact_lock(hashtextextended('campamentista:' || v_inscrito_id, 0));
    select max_pendientes into v_maximo from public.jc_sugerencias_config where id = 'global';
    select count(*) into v_pendientes
    from public.jc_sugerencias
    where inscrito_id = v_inscrito_id
      and reportante_tipo = 'campamentista'
      and estado in ('pendiente', 'en_revision');
    if v_pendientes >= coalesce(v_maximo, 3) then
        raise exception 'Ya alcanzaste el máximo de % reportes pendientes.', coalesce(v_maximo, 3);
    end if;

    insert into public.jc_sugerencias (inscrito_id, reportante_tipo, categoria, titulo, descripcion)
    values (v_inscrito_id, 'campamentista', p_categoria, btrim(p_titulo), btrim(p_descripcion))
    returning id into v_id;
    return v_id;
end;
$$;

revoke all on function public.jc_sugerencia_crear(text, text, text, text) from public, anon, authenticated;
grant execute on function public.jc_sugerencia_crear(text, text, text, text) to anon, authenticated;

create or replace function public.jc_admin_sugerencias_propias(p_admin_id text, p_password_hash text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_maximo integer;
    v_reportes jsonb;
begin
    if not public.jc_admin_autorizado_alguno(
        p_admin_id, p_password_hash, array['sugerenciasReportar', 'sugerencias']
    ) then
        raise exception 'No tienes permiso para reportar observaciones.';
    end if;

    select max_pendientes into v_maximo from public.jc_sugerencias_config where id = 'global';
    select coalesce(jsonb_agg(jsonb_build_object(
        'id', s.id, 'categoria', s.categoria, 'titulo', s.titulo,
        'descripcion', s.descripcion, 'estado', s.estado, 'respuesta', s.respuesta,
        'created_at', s.created_at
    ) order by s.created_at desc), '[]'::jsonb)
    into v_reportes
    from public.jc_sugerencias s
    where s.administrador_id = p_admin_id
      and s.reportante_tipo = 'administrador'
      and s.estado in ('pendiente', 'en_revision');

    return jsonb_build_object('max_pendientes', coalesce(v_maximo, 3), 'reportes', v_reportes);
end;
$$;

revoke all on function public.jc_admin_sugerencias_propias(text, text) from public, anon, authenticated;
grant execute on function public.jc_admin_sugerencias_propias(text, text) to anon, authenticated;

create or replace function public.jc_admin_crear_sugerencia(
    p_admin_id text,
    p_password_hash text,
    p_categoria text,
    p_titulo text,
    p_descripcion text
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_maximo integer;
    v_pendientes integer;
    v_id uuid;
begin
    if not public.jc_admin_autorizado_alguno(
        p_admin_id, p_password_hash, array['sugerenciasReportar', 'sugerencias']
    ) then
        raise exception 'No tienes permiso para reportar observaciones.';
    end if;
    if p_categoria is null or p_categoria not in ('Error', 'Sugerencia', 'Contenido', 'Otro') then
        raise exception 'Selecciona un tipo de reporte válido.';
    end if;
    if char_length(btrim(coalesce(p_titulo, ''))) not between 3 and 120 then
        raise exception 'El resumen debe tener entre 3 y 120 caracteres.';
    end if;
    if char_length(btrim(coalesce(p_descripcion, ''))) not between 10 and 2000 then
        raise exception 'Los detalles deben tener entre 10 y 2000 caracteres.';
    end if;

    perform pg_advisory_xact_lock(hashtextextended('administrador:' || p_admin_id, 0));
    select max_pendientes into v_maximo from public.jc_sugerencias_config where id = 'global';
    select count(*) into v_pendientes
    from public.jc_sugerencias
    where administrador_id = p_admin_id
      and reportante_tipo = 'administrador'
      and estado in ('pendiente', 'en_revision');
    if v_pendientes >= coalesce(v_maximo, 3) then
        raise exception 'Ya alcanzaste el máximo de % reportes pendientes.', coalesce(v_maximo, 3);
    end if;

    insert into public.jc_sugerencias (
        administrador_id, reportante_tipo, categoria, titulo, descripcion
    ) values (
        p_admin_id, 'administrador', p_categoria, btrim(p_titulo), btrim(p_descripcion)
    )
    returning id into v_id;
    return v_id;
end;
$$;

revoke all on function public.jc_admin_crear_sugerencia(text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.jc_admin_crear_sugerencia(text, text, text, text, text) to anon, authenticated;

create or replace function public.jc_admin_config_sugerencias(
    p_admin_id text,
    p_password_hash text,
    p_max_pendientes integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_maximo integer;
begin
    if not public.jc_admin_autorizado_alguno(
        p_admin_id, p_password_hash, array['sugerenciasGestionar', 'sugerencias']
    ) then
        raise exception 'No tienes permiso para gestionar el buzón central.';
    end if;
    if p_max_pendientes is not null then
        if p_max_pendientes not between 1 and 50 then
            raise exception 'El máximo permitido debe estar entre 1 y 50.';
        end if;
        update public.jc_sugerencias_config
        set max_pendientes = p_max_pendientes, updated_at = now()
        where id = 'global';
    end if;

    select max_pendientes into v_maximo from public.jc_sugerencias_config where id = 'global';
    return jsonb_build_object('max_pendientes', coalesce(v_maximo, 3));
end;
$$;

revoke all on function public.jc_admin_config_sugerencias(text, text, integer) from public, anon, authenticated;
grant execute on function public.jc_admin_config_sugerencias(text, text, integer) to anon, authenticated;

create or replace function public.jc_admin_listar_sugerencias(p_admin_id text, p_password_hash text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
    if not public.jc_admin_autorizado_alguno(
        p_admin_id, p_password_hash, array['sugerenciasGestionar', 'sugerencias']
    ) then
        raise exception 'No tienes permiso para ver el buzón central.';
    end if;

    return coalesce((
        select jsonb_agg(jsonb_build_object(
            'id', s.id,
            'inscrito_id', s.inscrito_id,
            'administrador_id', s.administrador_id,
            'reportante_tipo', s.reportante_tipo,
            'ci', i.ci,
            'nombre', coalesce(i.nombre_completo, a.nombre),
            'rol', r.nombre,
            'categoria', s.categoria,
            'titulo', s.titulo,
            'descripcion', s.descripcion,
            'estado', s.estado,
            'respuesta', s.respuesta,
            'resuelto_por', s.resuelto_por,
            'resuelto_at', s.resuelto_at,
            'created_at', s.created_at,
            'updated_at', s.updated_at
        ) order by s.created_at desc)
        from public.jc_sugerencias s
        left join public.inscritos i on i.id::text = s.inscrito_id
        left join public.administradores a on a.id::text = s.administrador_id
        left join public.roles r on r.id = a.rol_id
    ), '[]'::jsonb);
end;
$$;

revoke all on function public.jc_admin_listar_sugerencias(text, text) from public, anon, authenticated;
grant execute on function public.jc_admin_listar_sugerencias(text, text) to anon, authenticated;

create or replace function public.jc_admin_actualizar_sugerencia(
    p_admin_id text,
    p_password_hash text,
    p_sugerencia_id uuid,
    p_estado text,
    p_respuesta text default null
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
    if not public.jc_admin_autorizado_alguno(
        p_admin_id, p_password_hash, array['sugerenciasGestionar', 'sugerencias']
    ) then
        raise exception 'No tienes permiso para gestionar el buzón central.';
    end if;
    if p_estado is null or p_estado not in ('pendiente', 'en_revision', 'resuelto', 'rechazado') then
        raise exception 'Estado de reporte no válido.';
    end if;

    update public.jc_sugerencias
    set estado = p_estado,
        respuesta = coalesce(nullif(btrim(coalesce(p_respuesta, '')), ''), respuesta),
        resuelto_por = case when p_estado in ('resuelto', 'rechazado') then p_admin_id else null end,
        resuelto_at = case when p_estado in ('resuelto', 'rechazado') then now() else null end,
        updated_at = now()
    where id = p_sugerencia_id
      and estado in ('pendiente', 'en_revision');
    if not found then
        raise exception 'El reporte ya no existe.';
    end if;
    return true;
end;
$$;

revoke all on function public.jc_admin_actualizar_sugerencia(text, text, uuid, text, text) from public, anon, authenticated;
grant execute on function public.jc_admin_actualizar_sugerencia(text, text, uuid, text, text) to anon, authenticated;

notify pgrst, 'reload schema';

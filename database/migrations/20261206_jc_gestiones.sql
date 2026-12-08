create table if not exists public.jc_gestiones (
    id uuid primary key default gen_random_uuid(),
    nombre text not null unique check (length(trim(nombre)) > 0),
    activa boolean not null default true,
    created_at timestamptz not null default now()
);

create table if not exists public.jc_gestion_config (
    id smallint primary key default 1 check (id = 1),
    gestion_id uuid not null references public.jc_gestiones(id)
);

create table if not exists public.jc_gestion_datos (
    gestion_id uuid not null references public.jc_gestiones(id) on delete cascade,
    tabla text not null,
    filas jsonb not null default '[]'::jsonb,
    updated_at timestamptz not null default now(),
    primary key (gestion_id, tabla),
    check (jsonb_typeof(filas) = 'array')
);

alter table public.jc_gestiones enable row level security;
alter table public.jc_gestion_config enable row level security;
alter table public.jc_gestion_datos enable row level security;
revoke all on public.jc_gestiones, public.jc_gestion_config, public.jc_gestion_datos
    from public, anon, authenticated;

insert into public.jc_gestiones (nombre)
values ('JC2027')
on conflict (nombre) do nothing;

insert into public.jc_gestion_config (id, gestion_id)
select 1, g.id
from public.jc_gestiones g
where g.nombre = 'JC2027'
on conflict (id) do nothing;

create or replace function public.jc_gestion_respaldar(p_gestion_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_tabla text;
    v_filas jsonb;
    v_tablas constant text[] := array[
        'configuracion_sistema', 'tipos_inscripcion', 'inscritos', 'cartas_permiso', 'pagos',
        'solicitudes_edicion', 'egresos', 'auditoria_logs',
        'jc_actividades', 'jc_disciplina_config', 'jc_sanciones', 'jc_premios',
        'jc_puntajes', 'jc_partidos', 'jc_eventos', 'jc_capitanes',
        'jc_capitan_config', 'jc_actividad_participantes', 'jc_sanciones_diarias',
        'jc_cronograma_items', 'jc_cronograma_config', 'jc_cronograma_editores',
        'jc_cartas_plantillas', 'jc_cartas_recibidas', 'jc_equipos_logos',
        'jc_sugerencias', 'jc_sugerencias_config'
    ];
begin
    foreach v_tabla in array v_tablas loop
        if to_regclass(format('public.%I', v_tabla)) is null then
            continue;
        end if;
        execute format(
            'select coalesce(jsonb_agg(to_jsonb(t)), ''[]''::jsonb) from public.%I t',
            v_tabla
        ) into v_filas;
        insert into public.jc_gestion_datos (gestion_id, tabla, filas)
        values (p_gestion_id, v_tabla, v_filas)
        on conflict (gestion_id, tabla) do update
        set filas = excluded.filas, updated_at = now();
    end loop;
end;
$$;

create or replace function public.jc_gestion_restaurar(p_gestion_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_tabla text;
    v_filas jsonb;
    v_truncate text;
    v_secuencia text;
    v_max_id bigint;
    v_tablas constant text[] := array[
        'configuracion_sistema', 'tipos_inscripcion', 'inscritos', 'cartas_permiso', 'pagos',
        'solicitudes_edicion', 'egresos', 'auditoria_logs',
        'jc_actividades', 'jc_disciplina_config', 'jc_sanciones', 'jc_premios',
        'jc_puntajes', 'jc_partidos', 'jc_eventos', 'jc_capitanes',
        'jc_capitan_sesiones', 'jc_capitan_config', 'jc_actividad_participantes',
        'jc_sanciones_diarias', 'jc_cronograma_items', 'jc_cronograma_config',
        'jc_cronograma_editores', 'jc_cartas_plantillas', 'jc_cartas_recibidas',
        'jc_equipos_logos', 'jc_sugerencias', 'jc_sugerencias_config'
    ];
    v_orden constant text[] := array[
        'configuracion_sistema', 'tipos_inscripcion', 'inscritos', 'cartas_permiso',
        'jc_actividades', 'jc_disciplina_config', 'jc_sanciones', 'jc_premios',
        'jc_capitanes', 'jc_capitan_config', 'jc_cronograma_config',
        'jc_cronograma_items', 'jc_cronograma_editores', 'jc_cartas_plantillas',
        'jc_equipos_logos', 'jc_sugerencias_config', 'pagos',
        'solicitudes_edicion', 'egresos', 'auditoria_logs', 'jc_puntajes',
        'jc_partidos', 'jc_eventos', 'jc_actividad_participantes',
        'jc_sanciones_diarias', 'jc_capitan_sesiones', 'jc_cartas_recibidas',
        'jc_sugerencias'
    ];
begin
    select string_agg(format('public.%I', t.tabla), ', ')
    into v_truncate
    from unnest(v_tablas) as t(tabla)
    where to_regclass(format('public.%I', t.tabla)) is not null;
    if v_truncate is not null then
        execute 'truncate table ' || v_truncate || ' restart identity';
    end if;

    foreach v_tabla in array v_orden loop
        if to_regclass(format('public.%I', v_tabla)) is null then
            continue;
        end if;
        select filas into v_filas
        from public.jc_gestion_datos
        where gestion_id = p_gestion_id and tabla = v_tabla;
        if v_filas is null or jsonb_array_length(v_filas) = 0 then
            continue;
        end if;
        execute format(
            'insert into public.%I select * from jsonb_populate_recordset(null::public.%I, $1)',
            v_tabla, v_tabla
        ) using v_filas;

        v_secuencia := pg_get_serial_sequence(format('public.%I', v_tabla), 'id');
        if v_secuencia is not null then
            execute format('select coalesce(max(id)::bigint, 0) from public.%I', v_tabla)
                into v_max_id;
            perform setval(v_secuencia, greatest(v_max_id, 1), v_max_id > 0);
        end if;
    end loop;
end;
$$;

create or replace function public.jc_gestion_listar(p_admin_id text, p_password_hash text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_gestion_id uuid;
begin
    if not public.jc_admin_autorizado(p_admin_id, p_password_hash, 'gestiones') then
        raise exception 'No tienes permiso para gestionar los períodos del campamento.';
    end if;
    select gestion_id into v_gestion_id from public.jc_gestion_config where id = 1;
    return jsonb_build_object(
        'actual', v_gestion_id,
        'gestiones', coalesce((
            select jsonb_agg(jsonb_build_object(
                'id', g.id, 'nombre', g.nombre, 'activa', g.id = v_gestion_id,
                'created_at', g.created_at
            ) order by g.created_at desc)
            from public.jc_gestiones g
        ), '[]'::jsonb)
    );
end;
$$;

create or replace function public.jc_gestion_crear(
    p_admin_id text,
    p_password_hash text,
    p_nombre text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_anterior uuid;
    v_nueva uuid;
begin
    if not public.jc_admin_autorizado(p_admin_id, p_password_hash, 'gestiones') then
        raise exception 'No tienes permiso para crear una gestión.';
    end if;
    if nullif(trim(p_nombre), '') is null then
        raise exception 'Escribe el nombre de la gestión.';
    end if;
    select gestion_id into v_anterior from public.jc_gestion_config where id = 1 for update;
    if v_anterior is null then
        raise exception 'No hay una gestión activa configurada.';
    end if;
    insert into public.jc_gestiones (nombre)
    values (trim(p_nombre))
    returning id into v_nueva;

    perform public.jc_gestion_respaldar(v_anterior);
    perform public.jc_gestion_restaurar(v_nueva);
    update public.jc_gestion_config set gestion_id = v_nueva where id = 1;
    return jsonb_build_object('id', v_nueva);
end;
$$;

create or replace function public.jc_gestion_activar(
    p_admin_id text,
    p_password_hash text,
    p_gestion_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_actual uuid;
begin
    if not public.jc_admin_autorizado(p_admin_id, p_password_hash, 'gestiones') then
        raise exception 'No tienes permiso para cambiar la gestión activa.';
    end if;
    if not exists (select 1 from public.jc_gestiones where id = p_gestion_id) then
        raise exception 'La gestión seleccionada no existe.';
    end if;
    select gestion_id into v_actual from public.jc_gestion_config where id = 1 for update;
    if v_actual = p_gestion_id then
        return jsonb_build_object('id', p_gestion_id);
    end if;
    perform public.jc_gestion_respaldar(v_actual);
    perform public.jc_gestion_restaurar(p_gestion_id);
    update public.jc_gestion_config set gestion_id = p_gestion_id where id = 1;
    return jsonb_build_object('id', p_gestion_id);
end;
$$;

create or replace function public.jc_gestion_buscar_inscritos(
    p_admin_id text,
    p_password_hash text,
    p_busqueda text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_actual uuid;
begin
    if not public.jc_admin_autorizado(p_admin_id, p_password_hash, 'inscritos') then
        raise exception 'No tienes permiso para consultar inscritos.';
    end if;
    select gestion_id into v_actual from public.jc_gestion_config where id = 1;
    return coalesce((
        select jsonb_agg(jsonb_build_object(
            'gestion_id', g.id,
            'gestion_nombre', g.nombre,
            'id', i.fila ->> 'id',
            'ci', i.fila ->> 'ci',
            'nombre_completo', i.fila ->> 'nombre_completo'
        ) order by g.created_at desc, i.fila ->> 'nombre_completo')
        from public.jc_gestion_datos d
        join public.jc_gestiones g on g.id = d.gestion_id
        cross join lateral jsonb_array_elements(d.filas) as i(fila)
        where d.tabla = 'inscritos'
          and d.gestion_id <> v_actual
          and (
              nullif(trim(p_busqueda), '') is null
              or coalesce(i.fila ->> 'ci', '') ilike '%' || trim(p_busqueda) || '%'
              or coalesce(i.fila ->> 'nombre_completo', '') ilike '%' || trim(p_busqueda) || '%'
          )
    ), '[]'::jsonb);
end;
$$;

create or replace function public.jc_gestion_rehabilitar_inscrito(
    p_admin_id text,
    p_password_hash text,
    p_gestion_origen_id uuid,
    p_inscrito_id text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_actual uuid;
    v_fila jsonb;
    v_columnas text;
    v_id text;
begin
    if not public.jc_admin_autorizado(p_admin_id, p_password_hash, 'inscritos') then
        raise exception 'No tienes permiso para rehabilitar inscritos.';
    end if;
    select gestion_id into v_actual from public.jc_gestion_config where id = 1;
    if v_actual = p_gestion_origen_id then
        raise exception 'Selecciona un inscrito de una gestión anterior.';
    end if;
    if exists (select 1 from public.inscritos where id::text = p_inscrito_id) then
        raise exception 'Este inscrito ya existe en la gestión actual.';
    end if;
    select item into v_fila
    from public.jc_gestion_datos d
    cross join lateral jsonb_array_elements(d.filas) as source(item)
    where d.gestion_id = p_gestion_origen_id
      and d.tabla = 'inscritos'
      and item ->> 'id' = p_inscrito_id
    limit 1;
    if v_fila is null then
        raise exception 'No se encontró el inscrito en la gestión seleccionada.';
    end if;
    if exists (
        select 1
        from public.inscritos i
        where trim(i.ci::text) = trim(v_fila ->> 'ci')
    ) then
        raise exception 'Ya existe un campamentista con este C.I. en la gestión actual.';
    end if;

    v_fila := (v_fila - 'id' - 'created_at' - 'updated_at') || jsonb_build_object(
        'equipo', 'Sin equipo',
        'tipo_inscripcion_id', null,
        'precio_personalizado', null,
        'es_staff', false,
        'estado_carta', 'Pendiente',
        'carta_compromiso_url', null
    );
    select string_agg(format('%I', c.column_name), ', ' order by c.ordinal_position)
    into v_columnas
    from information_schema.columns c
    where c.table_schema = 'public'
      and c.table_name = 'inscritos'
      and c.is_generated = 'NEVER'
      and c.is_identity = 'NO'
      and v_fila ? c.column_name;
    if v_columnas is null then
        raise exception 'No se encontraron campos compatibles para recuperar la inscripción.';
    end if;
    execute format(
        'insert into public.inscritos (%1$s) select %1$s from jsonb_populate_record(null::public.inscritos, $1) returning id::text',
        v_columnas
    ) using v_fila into v_id;
    return jsonb_build_object('id', v_id);
end;
$$;

select public.jc_gestion_respaldar(gestion_id)
from public.jc_gestion_config
where id = 1
  and not exists (
      select 1 from public.jc_gestion_datos d
      where d.gestion_id = jc_gestion_config.gestion_id and d.tabla = 'inscritos'
  );

revoke all on function public.jc_gestion_respaldar(uuid) from public, anon, authenticated;
revoke all on function public.jc_gestion_restaurar(uuid) from public, anon, authenticated;
revoke all on function public.jc_gestion_listar(text, text) from public;
revoke all on function public.jc_gestion_crear(text, text, text) from public;
revoke all on function public.jc_gestion_activar(text, text, uuid) from public;
revoke all on function public.jc_gestion_buscar_inscritos(text, text, text) from public;
revoke all on function public.jc_gestion_rehabilitar_inscrito(text, text, uuid, text) from public;
grant execute on function public.jc_gestion_listar(text, text) to anon, authenticated;
grant execute on function public.jc_gestion_crear(text, text, text) to anon, authenticated;
grant execute on function public.jc_gestion_activar(text, text, uuid) to anon, authenticated;
grant execute on function public.jc_gestion_buscar_inscritos(text, text, text) to anon, authenticated;
grant execute on function public.jc_gestion_rehabilitar_inscrito(text, text, uuid, text) to anon, authenticated;

notify pgrst, 'reload schema';

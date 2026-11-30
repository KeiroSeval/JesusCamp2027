create or replace function public.jc_admin_autorizado_alguno(
    p_admin_id text,
    p_password_hash text,
    p_permisos text[]
)
returns boolean
language sql
security definer
set search_path = public, pg_temp
as $$
    select exists (
        select 1
        from unnest(coalesce(p_permisos, array[]::text[])) as permiso(nombre)
        where public.jc_admin_autorizado(p_admin_id, p_password_hash, permiso.nombre)
    );
$$;

revoke all on function public.jc_admin_autorizado_alguno(text, text, text[]) from public, anon, authenticated;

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

    select coalesce(array_agg(campo.campo order by columnas.ordinal_position), array[]::text[])
    into v_campos
    from unnest(coalesce(v_campos_configurados, array[]::text[])) as campo(campo)
    join information_schema.columns columnas
      on columnas.table_schema = 'public'
     and columnas.table_name = 'inscritos'
     and columnas.column_name = campo.campo
    where campo.campo not in ('id', 'es_staff')
      and campo.campo !~* '(password|token|secret|hash|credential|session|auth|clave|otp|verification)';

    select coalesce(jsonb_agg(
        jsonb_strip_nulls(
            jsonb_build_object('id', i.id, 'nombre_completo', i.nombre_completo) ||
            coalesce((
                select jsonb_object_agg(campo, to_jsonb(i) -> campo)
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
           or not exists (
               select 1
               from information_schema.columns columna
               where columna.table_schema = 'public'
                 and columna.table_name = 'inscritos'
                 and columna.column_name = campo.nombre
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

    select coalesce(jsonb_agg(columna.column_name order by columna.ordinal_position), '[]'::jsonb)
    into v_campos_disponibles
    from information_schema.columns columna
    where columna.table_schema = 'public'
      and columna.table_name = 'inscritos'
      and columna.column_name not in ('id', 'es_staff')
      and columna.column_name !~* '(password|token|secret|hash|credential|session|auth|clave|otp|verification)';

    select to_jsonb(c) into v_configuracion
    from public.jc_capitan_config c
    where c.id = 'global';

    return coalesce(v_configuracion, '{}'::jsonb) ||
        jsonb_build_object('campos_disponibles', v_campos_disponibles);
end;
$$;

create or replace function public.jc_admin_listar_participantes(p_admin_id text, p_password_hash text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_resultado jsonb;
begin
    if not public.jc_admin_autorizado_alguno(p_admin_id, p_password_hash, array['participantes', 'competencias']) then
        raise exception 'No tienes permiso para gestionar participantes.';
    end if;
    select coalesce(jsonb_agg(jsonb_build_object(
        'actividad_id', ap.actividad_id,
        'inscrito_id', ap.inscrito_id,
        'equipo', ap.equipo,
        'nombre_completo', i.nombre_completo
    ) order by ap.equipo, i.nombre_completo), '[]'::jsonb)
    into v_resultado
    from public.jc_actividad_participantes ap
    join public.inscritos i on i.id::text = ap.inscrito_id;
    return v_resultado;
end;
$$;

create or replace function public.jc_admin_guardar_participantes(
    p_admin_id text,
    p_password_hash text,
    p_actividad_id text,
    p_equipo text,
    p_inscritos_ids text[]
)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_count integer;
    v_minimo integer;
begin
    if not public.jc_admin_autorizado_alguno(p_admin_id, p_password_hash, array['participantes', 'competencias']) then
        raise exception 'No tienes permiso para gestionar participantes.';
    end if;
    if (select count(distinct ids.value)
        from unnest(coalesce(p_inscritos_ids, array[]::text[])) as ids(value))
       <> cardinality(coalesce(p_inscritos_ids, array[]::text[])) then
        raise exception 'La lista contiene participantes repetidos.';
    end if;
    if exists (
        select 1 from unnest(coalesce(p_inscritos_ids, array[]::text[])) as ids(value)
        left join public.inscritos i on i.id::text = ids.value
        where i.id is null or i.equipo <> p_equipo or coalesce(i.es_staff, false)
    ) then
        raise exception 'Hay participantes que no pertenecen a este equipo.';
    end if;
    select greatest(coalesce(a.min_participantes_por_equipo, 1), 1)
    into v_minimo
    from public.jc_actividades a
    where a.id::text = p_actividad_id
      and a.fecha_realizacion is not null
      and exists (
          select 1 from public.inscritos i
          where i.equipo = p_equipo and coalesce(i.es_staff, false) = false
      );
    if not found then
        raise exception 'La actividad no tiene fecha o el equipo no está registrado.';
    end if;
    if coalesce(cardinality(p_inscritos_ids), 0) < v_minimo then
        raise exception 'Cada equipo debe inscribir al menos % participante(s) en esta actividad.', v_minimo;
    end if;

    delete from public.jc_actividad_participantes
    where actividad_id = p_actividad_id and equipo = p_equipo;
    insert into public.jc_actividad_participantes (actividad_id, inscrito_id, equipo, registrado_por)
    select p_actividad_id, ids.value, p_equipo, p_admin_id
    from unnest(coalesce(p_inscritos_ids, array[]::text[])) as ids(value);
    get diagnostics v_count = row_count;
    perform public.jc_actualizar_participantes_actividad(p_actividad_id);
    return v_count;
end;
$$;

create or replace function public.jc_admin_sanciones_diarias(
    p_admin_id text,
    p_password_hash text,
    p_fecha date default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_resultado jsonb;
begin
    if not public.jc_admin_autorizado_alguno(p_admin_id, p_password_hash, array['participantes', 'competencias']) then
        raise exception 'No tienes permiso para consultar sanciones diarias.';
    end if;
    select coalesce(jsonb_agg(jsonb_build_object(
        'id', s.id,
        'fecha', s.fecha,
        'equipo', s.equipo,
        'inscrito_id', s.inscrito_id,
        'nombre_persona', s.nombre_persona,
        'puntos_negativos', s.puntos_negativos,
        'registrado_por', s.registrado_por
    ) order by s.equipo, s.nombre_persona), '[]'::jsonb)
    into v_resultado
    from public.jc_sanciones_diarias s
    where p_fecha is null or s.fecha = p_fecha;
    return v_resultado;
end;
$$;

create or replace function public.jc_admin_guardar_sanciones_diarias(
    p_admin_id text,
    p_password_hash text,
    p_fecha date,
    p_inscritos_ids text[],
    p_puntos_por_persona numeric
)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_count integer;
begin
    if not public.jc_admin_autorizado_alguno(p_admin_id, p_password_hash, array['participantes', 'competencias']) then
        raise exception 'No tienes permiso para registrar sanciones diarias.';
    end if;
    if p_fecha is null or p_puntos_por_persona is null or p_puntos_por_persona < 0 then
        raise exception 'La fecha y un descuento válido (0 o más) son obligatorios.';
    end if;
    if (select count(distinct ids.value)
        from unnest(coalesce(p_inscritos_ids, array[]::text[])) as ids(value))
       <> cardinality(coalesce(p_inscritos_ids, array[]::text[])) then
        raise exception 'La selección contiene personas repetidas.';
    end if;
    if exists (
        select 1
        from public.jc_actividades a
        cross join (
            select distinct i.equipo
            from public.inscritos i
            where coalesce(i.es_staff, false) = false
              and coalesce(i.equipo, 'Sin Asignar') <> 'Sin Asignar'
        ) as equipos
        where a.fecha_realizacion = p_fecha
          and (
              select count(*)
              from public.jc_actividad_participantes ap
              join public.inscritos i on i.id::text = ap.inscrito_id
              where ap.actividad_id = a.id::text
                and ap.equipo = equipos.equipo
                and i.equipo = equipos.equipo
                and coalesce(i.es_staff, false) = false
          ) < greatest(coalesce(a.min_participantes_por_equipo, 1), 1)
    ) then
        raise exception 'Completa el mínimo de participantes de todos los equipos y actividades de este día antes de registrar sanciones.';
    end if;
    if exists (
        select 1
        from unnest(coalesce(p_inscritos_ids, array[]::text[])) as ids(value)
        left join public.inscritos i on i.id::text = ids.value
        where i.id is null
           or coalesce(i.es_staff, false)
           or coalesce(i.equipo, 'Sin Asignar') = 'Sin Asignar'
           or not exists (
               select 1 from public.jc_actividades a
               where a.fecha_realizacion = p_fecha
           )
           or exists (
               select 1
               from public.jc_actividad_participantes ap
               join public.jc_actividades a on a.id::text = ap.actividad_id
               where a.fecha_realizacion = p_fecha
                 and ap.equipo = i.equipo
                 and ap.inscrito_id = ids.value
           )
    ) then
        raise exception 'Solo puedes sancionar campamentistas del día que no aparecen en ninguna lista de su equipo.';
    end if;

    delete from public.jc_sanciones_diarias where fecha = p_fecha;
    insert into public.jc_sanciones_diarias (
        fecha, equipo, inscrito_id, nombre_persona, puntos_negativos, registrado_por
    )
    select p_fecha, i.equipo, i.id::text, i.nombre_completo, p_puntos_por_persona, p_admin_id
    from unnest(coalesce(p_inscritos_ids, array[]::text[])) as ids(value)
    join public.inscritos i on i.id::text = ids.value
    where coalesce(i.es_staff, false) = false;
    get diagnostics v_count = row_count;
    return v_count;
end;
$$;

create or replace function public.jc_admin_puede_editar_cronograma(
    p_admin_id text,
    p_password_hash text
)
returns boolean
language sql
security definer
set search_path = public, pg_temp
as $$
    select public.jc_admin_autorizado(p_admin_id, p_password_hash, 'cronogramaEditar')
        or exists (
            select 1
            from public.administradores a
            where a.id::text = p_admin_id
              and a.password_hash = p_password_hash
              and exists (
                  select 1 from public.jc_cronograma_editores e
                  where e.admin_id = a.id::text
              )
        );
$$;

create or replace function public.jc_admin_cronograma(p_admin_id text, p_password_hash text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_puede_editar boolean;
    v_puede_configurar boolean;
begin
    v_puede_editar := public.jc_admin_puede_editar_cronograma(p_admin_id, p_password_hash);
    v_puede_configurar := public.jc_admin_autorizado(p_admin_id, p_password_hash, 'cronogramaConfig');
    if not (
        v_puede_editar
        or v_puede_configurar
        or public.jc_admin_autorizado(p_admin_id, p_password_hash, 'cronogramaVer')
    ) then
        raise exception 'No tienes permiso para consultar el cronograma.';
    end if;

    return jsonb_build_object(
        'items', coalesce((select jsonb_agg(to_jsonb(i) order by i.fecha, i.orden, i.hora_inicio)
            from public.jc_cronograma_items i), '[]'::jsonb),
        'visible_portal', (select c.visible_portal from public.jc_cronograma_config c where c.id = 'global'),
        'editores', case when v_puede_configurar
            then coalesce((select jsonb_agg(e.admin_id) from public.jc_cronograma_editores e), '[]'::jsonb)
            else '[]'::jsonb end,
        'puede_editar', v_puede_editar,
        'puede_configurar', v_puede_configurar
    );
end;
$$;

create or replace function public.jc_admin_guardar_cronograma_config(
    p_admin_id text, p_password_hash text, p_visible boolean
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
    if not public.jc_admin_autorizado(p_admin_id, p_password_hash, 'cronogramaConfig') then
        raise exception 'No tienes permiso para cambiar la configuración del cronograma.';
    end if;
    update public.jc_cronograma_config
    set visible_portal = p_visible, updated_at = now()
    where id = 'global';
    return true;
end;
$$;

create or replace function public.jc_admin_guardar_editores_cronograma(
    p_admin_id text, p_password_hash text, p_admins text[]
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
    if not public.jc_admin_autorizado(p_admin_id, p_password_hash, 'cronogramaConfig') then
        raise exception 'No tienes permiso para elegir editores del cronograma.';
    end if;
    delete from public.jc_cronograma_editores;
    insert into public.jc_cronograma_editores (admin_id)
    select distinct a.id::text
    from public.administradores a
    join unnest(coalesce(p_admins, array[]::text[])) as selected(id) on a.id::text = selected.id
    where a.id::text <> p_admin_id;
    return true;
end;
$$;

grant execute on function public.jc_admin_guardar_campos_capitan(text, text, text[]) to anon, authenticated;
grant execute on function public.jc_admin_config_capitan(text, text) to anon, authenticated;
grant execute on function public.jc_admin_listar_participantes(text, text) to anon, authenticated;
grant execute on function public.jc_admin_guardar_participantes(text, text, text, text, text[]) to anon, authenticated;
grant execute on function public.jc_admin_sanciones_diarias(text, text, date) to anon, authenticated;
grant execute on function public.jc_admin_guardar_sanciones_diarias(text, text, date, text[], numeric) to anon, authenticated;
grant execute on function public.jc_admin_cronograma(text, text) to anon, authenticated;
grant execute on function public.jc_admin_guardar_cronograma_config(text, text, boolean) to anon, authenticated;
grant execute on function public.jc_admin_guardar_editores_cronograma(text, text, text[]) to anon, authenticated;

notify pgrst, 'reload schema';

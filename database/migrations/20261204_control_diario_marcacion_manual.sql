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
    ) then
        raise exception 'Solo puedes sancionar campamentistas asignados a un equipo en una fecha con actividades.';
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

grant execute on function public.jc_admin_guardar_sanciones_diarias(text, text, date, text[], numeric) to anon, authenticated;

notify pgrst, 'reload schema';

-- Apply after 20261129_campamento_capitanes_actividades.sql when that
-- migration was already applied before the minimum-participant update.

alter table public.jc_actividades
    add column if not exists min_participantes_por_equipo integer not null default 1;

update public.jc_actividades
set min_participantes_por_equipo = 1
where min_participantes_por_equipo is null
   or min_participantes_por_equipo < 1;

alter table public.jc_actividades
    alter column min_participantes_por_equipo set default 1,
    alter column min_participantes_por_equipo set not null;

do $$
begin
    if not exists (
        select 1
        from pg_constraint
        where conrelid = 'public.jc_actividades'::regclass
          and conname = 'jc_actividades_min_participantes_check'
    ) then
        alter table public.jc_actividades
            add constraint jc_actividades_min_participantes_check
            check (min_participantes_por_equipo >= 1);
    end if;
end;
$$;

insert into public.jc_actividad_participantes (
    actividad_id, inscrito_id, equipo, registrado_por
)
select
    a.id::text,
    i.id::text,
    equipos.equipo,
    'migracion'
from public.jc_actividades a
cross join lateral jsonb_each(
    case
        when jsonb_typeof(to_jsonb(a) -> 'deporte_config' -> 'participantes') = 'object'
            then to_jsonb(a) -> 'deporte_config' -> 'participantes'
        else '{}'::jsonb
    end
) as equipos(equipo, participantes)
cross join lateral jsonb_array_elements_text(
    case
        when jsonb_typeof(equipos.participantes) = 'array' then equipos.participantes
        else '[]'::jsonb
    end
) as ids(inscrito_id)
join public.inscritos i
  on i.id::text = ids.inscrito_id
 and i.equipo = equipos.equipo
 and coalesce(i.es_staff, false) = false
on conflict (actividad_id, inscrito_id) do nothing;

do $$
declare
    v_actividad_id text;
begin
    for v_actividad_id in select id::text from public.jc_actividades loop
        perform public.jc_actualizar_participantes_actividad(v_actividad_id);
    end loop;
end;
$$;

create or replace function public.jc_validar_equipo_actividad(p_actividad_id text, p_equipo text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_minimo integer;
    v_total integer;
begin
    select greatest(coalesce(a.min_participantes_por_equipo, 1), 1)
    into v_minimo
    from public.jc_actividades a
    where a.id::text = p_actividad_id
      and a.fecha_realizacion is not null;
    if not found then
        raise exception 'La actividad no tiene fecha de realización.';
    end if;

    if not exists (
        select 1 from public.inscritos i
        where i.equipo = p_equipo and coalesce(i.es_staff, false) = false
    ) then
        raise exception 'El equipo % no está asignado a campamentistas activos.', p_equipo;
    end if;

    select count(*) into v_total
    from public.jc_actividad_participantes ap
    join public.inscritos i on i.id::text = ap.inscrito_id
    where ap.actividad_id = p_actividad_id
      and ap.equipo = p_equipo
      and i.equipo = p_equipo
      and coalesce(i.es_staff, false) = false;
    if v_total < v_minimo then
        raise exception 'El equipo % requiere al menos % participante(s) en esta actividad; hay %.', p_equipo, v_minimo, v_total;
    end if;
end;
$$;

create or replace function public.jc_capitan_actividades(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_equipo text;
    v_resultado jsonb;
begin
    select s.equipo into v_equipo
    from public.jc_capitan_guardar_sesion(p_token) s;
    select coalesce(jsonb_agg(jsonb_build_object(
        'id', a.id,
        'nombre', a.nombre,
        'tipo', a.tipo,
        'fecha_realizacion', a.fecha_realizacion,
        'min_participantes_por_equipo', greatest(coalesce(a.min_participantes_por_equipo, 1), 1),
        'reglas', a.reglas,
        'participantes', coalesce((
            select jsonb_agg(jsonb_build_object('id', i.id, 'nombre_completo', i.nombre_completo)
                order by i.nombre_completo)
            from public.jc_actividad_participantes ap
            join public.inscritos i on i.id::text = ap.inscrito_id
            where ap.actividad_id = a.id::text and ap.equipo = v_equipo
        ), '[]'::jsonb)
    ) order by a.fecha_realizacion, a.nombre), '[]'::jsonb)
    into v_resultado
    from public.jc_actividades a
    where a.fecha_realizacion is not null
      and exists (
          select 1 from public.inscritos i
          where i.equipo = v_equipo and coalesce(i.es_staff, false) = false
      )
      and coalesce(a.estado, 'activa') <> 'finalizada';
    return v_resultado;
end;
$$;

create or replace function public.jc_capitan_guardar_participantes(
    p_token text,
    p_actividad_id text,
    p_inscritos_ids text[]
)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_inscrito_id text;
    v_equipo text;
    v_count integer;
    v_minimo integer;
begin
    select s.inscrito_id, s.equipo into v_inscrito_id, v_equipo
    from public.jc_capitan_guardar_sesion(p_token) s;

    if (select count(distinct ids.value) from unnest(p_inscritos_ids) as ids(value))
       <> cardinality(p_inscritos_ids) then
        raise exception 'La lista contiene participantes repetidos.';
    end if;
    select greatest(coalesce(a.min_participantes_por_equipo, 1), 1)
    into v_minimo
    from public.jc_actividades a
    where a.id::text = p_actividad_id
      and a.fecha_realizacion is not null
      and coalesce(a.estado, 'activa') <> 'finalizada'
      and exists (
          select 1 from public.inscritos i
          where i.equipo = v_equipo and coalesce(i.es_staff, false) = false
      );
    if not found then
        raise exception 'La actividad no está disponible para tu equipo.';
    end if;
    if coalesce(cardinality(p_inscritos_ids), 0) < v_minimo then
        raise exception 'Selecciona al menos % campamentista(s) para esta actividad.', v_minimo;
    end if;
    if exists (
        select 1
        from unnest(p_inscritos_ids) as ids(value)
        left join public.inscritos i on i.id::text = ids.value
        where i.id is null or i.equipo <> v_equipo or coalesce(i.es_staff, false)
    ) then
        raise exception 'Solo puedes inscribir campamentistas de tu equipo.';
    end if;

    delete from public.jc_actividad_participantes
    where actividad_id = p_actividad_id and equipo = v_equipo;
    insert into public.jc_actividad_participantes (actividad_id, inscrito_id, equipo, registrado_por)
    select p_actividad_id, ids.value, v_equipo, v_inscrito_id
    from unnest(p_inscritos_ids) as ids(value);
    get diagnostics v_count = row_count;
    perform public.jc_actualizar_participantes_actividad(p_actividad_id);
    return v_count;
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
    if not public.jc_admin_autorizado(p_admin_id, p_password_hash, 'competencias') then
        raise exception 'No tienes permiso para gestionar participantes.';
    end if;
    if (select count(distinct ids.value)
        from unnest(coalesce(p_inscritos_ids, array[]::text[])) as ids(value))
       <> cardinality(coalesce(p_inscritos_ids, array[]::text[])) then
        raise exception 'La lista contiene participantes repetidos.';
    end if;
    if exists (
        select 1 from unnest(p_inscritos_ids) as ids(value)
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
    from unnest(p_inscritos_ids) as ids(value);
    get diagnostics v_count = row_count;
    perform public.jc_actualizar_participantes_actividad(p_actividad_id);
    return v_count;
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
    if not public.jc_admin_autorizado(p_admin_id, p_password_hash, 'competencias') then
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

notify pgrst, 'reload schema';

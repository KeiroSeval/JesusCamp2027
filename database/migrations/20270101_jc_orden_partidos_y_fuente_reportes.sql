begin;

alter table public.jc_partidos
    add column if not exists orden integer not null default 0;

with partidos_ordenados as (
    select
        id,
        row_number() over (
            partition by actividad_id, fecha
            order by created_at, id
        ) - 1 as nuevo_orden
    from public.jc_partidos
)
update public.jc_partidos p
set orden = partidos_ordenados.nuevo_orden
from partidos_ordenados
where p.id = partidos_ordenados.id;

create or replace function public.jc_admin_partido_reordenar(
    p_admin_id text,
    p_password_hash text,
    p_partido_id uuid,
    p_direccion text
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_actividad_id text;
    v_fecha date;
    v_partidos uuid[];
    v_indice integer;
    v_vecino integer;
    v_partido uuid;
begin
    if not public.jc_admin_autorizado(p_admin_id, p_password_hash, 'competencias') then
        raise exception 'No tienes permiso para reordenar partidos.';
    end if;
    if p_direccion is null or p_direccion not in ('arriba', 'abajo') then
        raise exception 'La dirección del movimiento no es válida.';
    end if;

    select p.actividad_id::text, p.fecha
    into v_actividad_id, v_fecha
    from public.jc_partidos p
    where p.id = p_partido_id;
    if not found then
        raise exception 'El partido ya no está disponible.';
    end if;
    if not exists (
        select 1
        from public.jc_actividades a
        where a.id::text = v_actividad_id
          and a.estado = 'activa'
    ) then
        raise exception 'Solo se pueden reordenar partidos de una actividad activa.';
    end if;

    select array_agg(p.id order by p.orden, p.created_at, p.id)
    into v_partidos
    from public.jc_partidos p
    where p.actividad_id::text = v_actividad_id
      and p.fecha is not distinct from v_fecha;

    v_indice := array_position(v_partidos, p_partido_id);
    v_vecino := v_indice + case when p_direccion = 'arriba' then -1 else 1 end;
    if v_vecino < 1 or v_vecino > coalesce(array_length(v_partidos, 1), 0) then
        return false;
    end if;

    v_partido := v_partidos[v_indice];
    v_partidos[v_indice] := v_partidos[v_vecino];
    v_partidos[v_vecino] := v_partido;

    update public.jc_partidos p
    set orden = posiciones.posicion - 1
    from unnest(v_partidos) with ordinality as posiciones(id, posicion)
    where p.id = posiciones.id;
    return true;
end;
$$;

revoke all on function public.jc_admin_partido_reordenar(text, text, uuid, text) from public, anon, authenticated;
grant execute on function public.jc_admin_partido_reordenar(text, text, uuid, text) to anon, authenticated;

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
    v_metricas_grafico jsonb;
    v_grupo_grafico text;
    v_serie_grafico text;
    v_fuente text := coalesce(p_configuracion ->> 'fuente', 'inscritos');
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
       or coalesce(jsonb_typeof(p_configuracion -> 'filas'), '') <> 'array'
       or coalesce(jsonb_typeof(p_configuracion -> 'columna'), '') <> 'string'
       or coalesce(jsonb_typeof(p_configuracion -> 'valor'), '') <> 'string'
       or coalesce(jsonb_typeof(p_configuracion -> 'grafico'), '') <> 'string'
       or coalesce(jsonb_typeof(p_configuracion -> 'soloDeudores'), '') <> 'boolean'
       or coalesce(jsonb_typeof(p_configuracion -> 'fechaDesde'), '') <> 'string'
       or coalesce(jsonb_typeof(p_configuracion -> 'fechaHasta'), '') <> 'string'
       or coalesce(jsonb_typeof(p_configuracion -> 'filtros'), '') <> 'array'
       or (p_configuracion ? 'fuente' and jsonb_typeof(p_configuracion -> 'fuente') <> 'string') then
        raise exception 'La configuración de la plantilla no tiene un formato válido.';
    end if;
    if v_fuente not in ('inscritos', 'acciones', 'resultados') then
        raise exception 'La fuente de datos de la plantilla no es válida.';
    end if;
    if v_fuente <> 'inscritos'
       and not public.jc_admin_autorizado(p_admin_id, p_password_hash, 'competencias') then
        raise exception 'No tienes permiso para guardar reportes de competencias.';
    end if;
    if jsonb_array_length(p_configuracion -> 'filas') = 0 then
        raise exception 'La plantilla debe tener al menos un nivel de fila.';
    end if;
    if exists (
        select 1
        from jsonb_array_elements(p_configuracion -> 'filas') as item(valor)
        where jsonb_typeof(item.valor) is distinct from 'string'
           or length(trim(item.valor #>> '{}')) = 0
           or length(item.valor #>> '{}') > 128
    ) or (
        select count(distinct item.valor)
        from jsonb_array_elements_text(p_configuracion -> 'filas') as item(valor)
    ) <> jsonb_array_length(p_configuracion -> 'filas') then
        raise exception 'La jerarquía de filas contiene campos inválidos o repetidos.';
    end if;
    if length(p_configuracion ->> 'columna') > 128
       or (p_configuracion ->> 'columna' <> '' and exists (
            select 1
            from jsonb_array_elements_text(p_configuracion -> 'filas') as item(valor)
            where item.valor = p_configuracion ->> 'columna'
       ))
       or exists (
            select 1
            from jsonb_array_elements(p_configuracion -> 'filtros') as item(valor)
            where jsonb_typeof(item.valor) is distinct from 'object'
               or coalesce(jsonb_typeof(item.valor -> 'campo'), '') <> 'string'
               or length(trim(item.valor ->> 'campo')) = 0
               or length(item.valor ->> 'campo') > 128
               or coalesce(jsonb_typeof(item.valor -> 'operador'), '') <> 'string'
               or item.valor ->> 'operador' not in ('igual', 'contiene', 'distinto')
               or coalesce(jsonb_typeof(item.valor -> 'valor'), '') <> 'string'
               or length(trim(item.valor ->> 'valor')) = 0
               or length(item.valor ->> 'valor') > 200
       ) then
        raise exception 'La plantilla incluye dimensiones o filtros no válidos.';
    end if;

    if p_configuracion ? 'metricasGrafico' then
        if jsonb_typeof(p_configuracion -> 'metricasGrafico') is distinct from 'array' then
            raise exception 'Los indicadores de la gráfica deben ser una lista.';
        end if;
        v_metricas_grafico := p_configuracion -> 'metricasGrafico';
    else
        v_metricas_grafico := case
            when p_configuracion ->> 'valor' = 'nombres_personas' then '["personas"]'::jsonb
            else jsonb_build_array(p_configuracion ->> 'valor')
        end;
    end if;
    if jsonb_array_length(v_metricas_grafico) = 0
       or exists (
            select 1
            from jsonb_array_elements(v_metricas_grafico) as item(valor)
            where jsonb_typeof(item.valor) is distinct from 'string'
               or item.valor #>> '{}' not in (
                    'personas',
                    'personas_con_cama',
                    'monto_pagado',
                    'promedio_pagado',
                    'precio_inscripcion',
                    'promedio_inscripcion',
                    'saldo_pendiente',
                    'acciones',
                    'goles',
                    'puntos',
                    'partidos',
                    'victorias',
                    'empates',
                    'derrotas',
                    'marcador_favor',
                    'marcador_contra'
               )
       ) or (
            select count(distinct (item.valor #>> '{}'))
            from jsonb_array_elements(v_metricas_grafico) as item(valor)
       ) <> jsonb_array_length(v_metricas_grafico) then
        raise exception 'La plantilla contiene indicadores de gráfica no válidos.';
    end if;

    if (p_configuracion ? 'graficoGrupo'
        and jsonb_typeof(p_configuracion -> 'graficoGrupo') is distinct from 'string')
       or (p_configuracion ? 'graficoSerie'
        and jsonb_typeof(p_configuracion -> 'graficoSerie') is distinct from 'string') then
        raise exception 'Las dimensiones de la gráfica deben ser texto.';
    end if;
    v_grupo_grafico := coalesce(
        nullif(p_configuracion ->> 'graficoGrupo', ''),
        p_configuracion -> 'filas' ->> 0,
        nullif(p_configuracion ->> 'columna', ''),
        ''
    );
    v_serie_grafico := coalesce(p_configuracion ->> 'graficoSerie', '');
    if length(trim(v_grupo_grafico)) = 0
       or length(v_grupo_grafico) > 128
       or not ((p_configuracion -> 'filas') ? v_grupo_grafico
           or p_configuracion ->> 'columna' = v_grupo_grafico)
       or length(v_serie_grafico) > 128
       or (v_serie_grafico <> '' and (
            v_serie_grafico = v_grupo_grafico
            or not ((p_configuracion -> 'filas') ? v_serie_grafico
                or p_configuracion ->> 'columna' = v_serie_grafico)
       )) then
        raise exception 'La gráfica debe usar dimensiones disponibles y diferentes.';
    end if;

    if p_configuracion ->> 'grafico' not in ('bar', 'line', 'pie', 'doughnut')
       or (p_configuracion ->> 'fechaDesde' <> ''
           and p_configuracion ->> 'fechaDesde' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$')
       or (p_configuracion ->> 'fechaHasta' <> ''
           and p_configuracion ->> 'fechaHasta' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$') then
        raise exception 'La plantilla incluye un tipo de gráfico o fecha no válida.';
    end if;

    v_configuracion := jsonb_build_object(
        'fuente', v_fuente,
        'filas', p_configuracion -> 'filas',
        'columna', p_configuracion ->> 'columna',
        'valor', p_configuracion ->> 'valor',
        'metricasGrafico', v_metricas_grafico,
        'graficoGrupo', v_grupo_grafico,
        'graficoSerie', v_serie_grafico,
        'grafico', p_configuracion ->> 'grafico',
        'soloDeudores', (p_configuracion ->> 'soloDeudores')::boolean,
        'fechaDesde', p_configuracion ->> 'fechaDesde',
        'fechaHasta', p_configuracion ->> 'fechaHasta',
        'filtros', p_configuracion -> 'filtros'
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

revoke all on function public.jc_admin_reportes_plantilla_guardar(text, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.jc_admin_reportes_plantilla_guardar(text, text, text, jsonb) to anon, authenticated;

notify pgrst, 'reload schema';

commit;

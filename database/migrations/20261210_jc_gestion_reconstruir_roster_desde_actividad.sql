begin;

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
    v_restore_setting text;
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
        'solicitudes_edicion', 'egresos', 'auditoria_logs',
        'jc_actividad_participantes', 'jc_puntajes', 'jc_partidos', 'jc_eventos',
        'jc_sanciones_diarias', 'jc_capitan_sesiones', 'jc_cartas_recibidas',
        'jc_sugerencias'
    ];
begin
    v_restore_setting := current_setting('app.jc_gestion_restaurando', true);
    perform set_config('app.jc_gestion_restaurando', 'on', true);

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

        if v_filas is not null and jsonb_array_length(v_filas) > 0 then
            execute format(
                'insert into public.%I select * from jsonb_populate_recordset(null::public.%I, $1)',
                v_tabla, v_tabla
            ) using v_filas;

            if exists (
                select 1
                from information_schema.columns
                where table_schema = 'public'
                  and table_name = v_tabla
                  and column_name = 'id'
            ) then
                v_secuencia := pg_get_serial_sequence(format('public.%I', v_tabla), 'id');
                if v_secuencia is not null then
                    execute format('select coalesce(max(id)::bigint, 0) from public.%I', v_tabla)
                        into v_max_id;
                    perform setval(v_secuencia, greatest(v_max_id, 1), v_max_id > 0);
                end if;
            end if;
        end if;

        if v_tabla = 'jc_actividad_participantes' then
            insert into public.jc_actividad_participantes (
                actividad_id, inscrito_id, equipo, registrado_por
            )
            select
                a.id::text,
                i.id::text,
                equipos.equipo,
                'restauracion'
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
        end if;
    end loop;

    perform set_config('app.jc_gestion_restaurando', coalesce(v_restore_setting, ''), true);
end;
$$;

commit;

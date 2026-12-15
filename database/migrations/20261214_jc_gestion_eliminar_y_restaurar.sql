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

        if v_filas is not null
           and jsonb_typeof(v_filas) = 'array'
           and jsonb_array_length(v_filas) > 0 then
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

drop trigger if exists im_persona_desde_escuela on public.ed_personas;
drop trigger if exists im_persona_desde_escuela_actualizar on public.ed_personas;
create trigger im_persona_desde_escuela
after insert on public.ed_personas
for each row execute function public.im_sincronizar_persona_desde_escuela();
create trigger im_persona_desde_escuela_actualizar
after update of ci, inscrito_id, persona_global_id, nombre_completo, fecha_nacimiento, telefono on public.ed_personas
for each row execute function public.im_sincronizar_persona_desde_escuela();

create or replace function public.jc_gestion_eliminar(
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
    v_nombre text;
begin
    if not public.jc_admin_autorizado(p_admin_id, p_password_hash, 'gestiones') then
        raise exception 'No tienes permiso para eliminar gestiones.';
    end if;

    select gestion_id into v_actual
    from public.jc_gestion_config
    where id = 1
    for update;
    if v_actual is null then
        raise exception 'No hay una gestión activa configurada.';
    end if;

    select nombre into v_nombre
    from public.jc_gestiones
    where id = p_gestion_id
    for update;
    if not found then
        raise exception 'La gestión seleccionada no existe.';
    end if;
    if v_actual = p_gestion_id then
        raise exception 'No se puede eliminar la gestión activa.';
    end if;

    if to_regclass('public.ed_personas') is not null then
        execute 'update public.ed_personas set inscrito_gestion_id = null where inscrito_gestion_id = $1'
            using p_gestion_id;
    end if;

    delete from public.jc_gestiones where id = p_gestion_id;
    return jsonb_build_object('id', p_gestion_id, 'nombre', v_nombre);
end;
$$;

revoke all on function public.jc_gestion_restaurar(uuid) from public, anon, authenticated;
revoke all on function public.jc_gestion_eliminar(text, text, uuid) from public, anon, authenticated;
grant execute on function public.jc_gestion_eliminar(text, text, uuid) to anon, authenticated;

notify pgrst, 'reload schema';

commit;

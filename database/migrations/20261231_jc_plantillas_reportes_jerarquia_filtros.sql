begin;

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
       or coalesce(jsonb_typeof(p_configuracion -> 'filas'), '') <> 'array'
       or coalesce(jsonb_typeof(p_configuracion -> 'columna'), '') <> 'string'
       or coalesce(jsonb_typeof(p_configuracion -> 'valor'), '') <> 'string'
       or coalesce(jsonb_typeof(p_configuracion -> 'grafico'), '') <> 'string'
       or coalesce(jsonb_typeof(p_configuracion -> 'soloDeudores'), '') <> 'boolean'
       or coalesce(jsonb_typeof(p_configuracion -> 'fechaDesde'), '') <> 'string'
       or coalesce(jsonb_typeof(p_configuracion -> 'fechaHasta'), '') <> 'string'
       or coalesce(jsonb_typeof(p_configuracion -> 'filtros'), '') <> 'array' then
        raise exception 'La configuración de la plantilla no tiene un formato válido.';
    end if;
    if jsonb_array_length(p_configuracion -> 'filas') = 0 then
        raise exception 'La plantilla debe tener al menos un nivel de fila.';
    end if;
    if exists (
        select 1
        from jsonb_array_elements(p_configuracion -> 'filas') as item(valor)
        where jsonb_typeof(item.valor) <> 'string'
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
            where jsonb_typeof(item.valor) <> 'object'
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
    if p_configuracion ->> 'grafico' not in ('bar', 'line', 'pie', 'doughnut')
       or (p_configuracion ->> 'fechaDesde' <> ''
           and p_configuracion ->> 'fechaDesde' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$')
       or (p_configuracion ->> 'fechaHasta' <> ''
           and p_configuracion ->> 'fechaHasta' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$') then
        raise exception 'La plantilla incluye un tipo de gráfico o fecha no válida.';
    end if;

    v_configuracion := jsonb_build_object(
        'filas', p_configuracion -> 'filas',
        'columna', p_configuracion ->> 'columna',
        'valor', p_configuracion ->> 'valor',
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

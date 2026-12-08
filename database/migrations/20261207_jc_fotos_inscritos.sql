begin;

create or replace function public.jc_cama_inscribir_preinscripcion(p_preinscripcion_id uuid)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_pre public.jc_cama_preinscripciones%rowtype;
    v_inscrito public.inscritos%rowtype;
    v_inscrito_id public.inscritos.id%type;
    v_setting text;
    v_precio_actual numeric;
begin
    select * into v_pre
    from public.jc_cama_preinscripciones
    where id = p_preinscripcion_id
    for update;
    if not found then
        raise exception 'La preinscripción no existe.';
    end if;
    if not exists (
        select 1 from public.tipos_inscripcion t
        where t.id::text = v_pre.categoria_id
          and t.incluye_cama
    ) then
        raise exception 'La categoría original ya no existe o dejó de incluir cama.';
    end if;
    select case
        when t.es_manual then nullif(v_pre.datos ->> 'precio_personalizado', '')::numeric
        else t.precio
    end
    into v_precio_actual
    from public.tipos_inscripcion t
    where t.id::text = v_pre.categoria_id
      and t.incluye_cama;
    if coalesce(v_precio_actual, 0) <= 0 or v_pre.monto_pagado < v_precio_actual then
        raise exception 'El precio actual de la categoría ya no está cubierto por el comprobante. Revisa el pago antes de continuar.';
    end if;

    v_inscrito := jsonb_populate_record(null::public.inscritos, v_pre.datos);
    v_inscrito.genero := v_pre.genero;
    v_inscrito.estado_carta := 'Pendiente';
    v_setting := current_setting('app.jc_cama_preins_aprobada', true);
    perform set_config('app.jc_cama_preins_aprobada', 'on', true);

    insert into public.inscritos (
        ci, nombre_completo, genero, fecha_nacimiento, es_menor, telefono,
        celula, equipo, talla_polera, tipo_inscripcion_id, precio_personalizado,
        es_staff, actividad_favorita, habilidad_especial, sabe_nadar,
        tutor_nombre, tutor_telefono, contacto_emergencia, alergias_medicina,
        estado_carta, foto_perfil_url
    )
    values (
        v_inscrito.ci, v_inscrito.nombre_completo, v_inscrito.genero,
        v_inscrito.fecha_nacimiento, v_inscrito.es_menor, v_inscrito.telefono,
        v_inscrito.celula, v_inscrito.equipo, v_inscrito.talla_polera,
        v_inscrito.tipo_inscripcion_id, v_inscrito.precio_personalizado,
        v_inscrito.es_staff, v_inscrito.actividad_favorita,
        v_inscrito.habilidad_especial, v_inscrito.sabe_nadar,
        v_inscrito.tutor_nombre, v_inscrito.tutor_telefono,
        v_inscrito.contacto_emergencia, v_inscrito.alergias_medicina,
        v_inscrito.estado_carta, v_inscrito.foto_perfil_url
    )
    returning id into v_inscrito_id;

    perform set_config('app.jc_cama_preins_aprobada', coalesce(v_setting, ''), true);

    insert into public.pagos (
        inscrito_id, monto, estado, comprobante_url, observaciones
    )
    values (
        v_inscrito_id, v_pre.monto_pagado, 'Aprobado',
        v_pre.comprobante_url,
        coalesce(v_pre.observaciones, 'Pago completo aprobado antes de confirmar la inscripción con cama.')
    );

    update public.jc_cama_preinscripciones
    set estado = 'inscrito',
        pago_estado = 'Aprobado',
        inscrito_id = v_inscrito_id::text,
        updated_at = now()
    where id = p_preinscripcion_id;

    return v_inscrito_id::text;
end;
$$;

create or replace function public.jc_gestion_sugerir_inscrito(
    p_admin_id text,
    p_password_hash text,
    p_ci text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_gestion_actual uuid;
    v_gestion_id uuid;
    v_gestion_nombre text;
    v_fila jsonb;
begin
    if not public.jc_admin_autorizado(p_admin_id, p_password_hash, 'inscritosCrear') then
        raise exception 'No tienes permiso para crear campamentistas.';
    end if;
    if nullif(trim(p_ci), '') is null then
        raise exception 'Ingresa un C.I. para buscar registros anteriores.';
    end if;

    select gestion_id into v_gestion_actual
    from public.jc_gestion_config
    where id = 1;
    if v_gestion_actual is null then
        raise exception 'No hay una gestión activa configurada.';
    end if;

    select g.id, g.nombre, source.fila
    into v_gestion_id, v_gestion_nombre, v_fila
    from public.jc_gestion_datos d
    join public.jc_gestiones g on g.id = d.gestion_id
    cross join lateral jsonb_array_elements(d.filas) as source(fila)
    where d.tabla = 'inscritos'
      and d.gestion_id <> v_gestion_actual
      and upper(trim(coalesce(source.fila ->> 'ci', ''))) = upper(trim(p_ci))
    order by g.created_at desc
    limit 1;

    if v_fila is null then
        return null;
    end if;
    return jsonb_build_object(
        'gestion_id', v_gestion_id,
        'gestion_nombre', v_gestion_nombre,
        'datos', jsonb_build_object(
            'nombre_completo', v_fila -> 'nombre_completo',
            'foto_perfil_url', v_fila -> 'foto_perfil_url',
            'genero', v_fila -> 'genero',
            'fecha_nacimiento', v_fila -> 'fecha_nacimiento',
            'es_menor', v_fila -> 'es_menor',
            'telefono', v_fila -> 'telefono',
            'celula', v_fila -> 'celula',
            'talla_polera', v_fila -> 'talla_polera',
            'actividad_favorita', v_fila -> 'actividad_favorita',
            'habilidad_especial', v_fila -> 'habilidad_especial',
            'sabe_nadar', v_fila -> 'sabe_nadar',
            'tutor_nombre', v_fila -> 'tutor_nombre',
            'tutor_telefono', v_fila -> 'tutor_telefono',
            'contacto_emergencia', v_fila -> 'contacto_emergencia',
            'alergias_medicina', v_fila -> 'alergias_medicina'
        )
    );
end;
$$;

notify pgrst, 'reload schema';
commit;

begin;

alter table public.tipos_inscripcion
    add column if not exists incluye_cama boolean not null default false;

create table if not exists public.jc_camas_config (
    gestion_id uuid primary key references public.jc_gestiones(id) on delete cascade,
    camas_varones integer not null check (camas_varones >= 0),
    camas_mujeres integer not null check (camas_mujeres >= 0),
    pago_completo_obligatorio boolean not null default false,
    updated_at timestamptz not null default now()
);

create table if not exists public.jc_cama_preinscripciones (
    id uuid primary key default gen_random_uuid(),
    gestion_id uuid not null references public.jc_gestiones(id) on delete cascade,
    datos jsonb not null check (jsonb_typeof(datos) = 'object'),
    categoria_id text not null,
    categoria_nombre text not null,
    genero text not null check (genero in ('varon', 'mujer')),
    monto_total numeric(12, 2) not null check (monto_total >= 0),
    monto_pagado numeric(12, 2) not null check (monto_pagado > 0),
    comprobante_url text not null,
    observaciones text,
    estado text not null default 'pendiente'
        check (estado in ('pendiente', 'en_espera', 'inscrito', 'rechazada')),
    pago_estado text not null default 'Pendiente'
        check (pago_estado in ('Pendiente', 'Aprobado', 'Rechazado')),
    inscrito_id text,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

update public.jc_gestion_datos d
set filas = coalesce((
    select jsonb_agg(
        case
            when item ? 'incluye_cama' and item -> 'incluye_cama' <> 'null'::jsonb
                then item
            else item || jsonb_build_object('incluye_cama', false)
        end
        order by posicion
    )
    from jsonb_array_elements(d.filas) with ordinality as filas(item, posicion)
), '[]'::jsonb)
where d.tabla = 'tipos_inscripcion';

create unique index if not exists jc_cama_preinscripciones_ci_activa_idx
    on public.jc_cama_preinscripciones (gestion_id, upper(trim(datos ->> 'ci')))
    where estado in ('pendiente', 'en_espera');

alter table public.jc_camas_config enable row level security;
alter table public.jc_cama_preinscripciones enable row level security;
revoke all on public.jc_camas_config, public.jc_cama_preinscripciones
    from public, anon, authenticated;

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
        'solicitudes_edicion', 'egresos', 'auditoria_logs', 'jc_puntajes',
        'jc_partidos', 'jc_eventos', 'jc_actividad_participantes',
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

    perform set_config('app.jc_gestion_restaurando', coalesce(v_restore_setting, ''), true);
end;
$$;

create or replace function public.jc_camas_estado_publico(p_genero text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_gestion_id uuid;
    v_capacidad integer;
    v_ocupadas integer := 0;
    v_configurada boolean := false;
    v_pago_completo boolean := false;
begin
    if p_genero is null or p_genero not in ('varon', 'mujer') then
        raise exception 'Selecciona varón o mujer para consultar los cupos.';
    end if;

    select gestion_id into v_gestion_id
    from public.jc_gestion_config
    where id = 1;
    if v_gestion_id is null then
        return jsonb_build_object(
            'configurada', false, 'disponible', true, 'ocupadas', 0,
            'capacidad', null, 'pago_completo_obligatorio', false
        );
    end if;

    select
        case when p_genero = 'varon' then camas_varones else camas_mujeres end,
        pago_completo_obligatorio
    into v_capacidad, v_pago_completo
    from public.jc_camas_config
    where gestion_id = v_gestion_id;
    v_configurada := found;

    select count(*)::integer into v_ocupadas
    from public.inscritos i
    join public.tipos_inscripcion t on t.id = i.tipo_inscripcion_id
    where t.incluye_cama and i.genero = p_genero;

    return jsonb_build_object(
        'configurada', v_configurada,
        'disponible', not v_configurada or v_ocupadas < v_capacidad,
        'ocupadas', v_ocupadas,
        'capacidad', v_capacidad,
        'pago_completo_obligatorio', coalesce(v_pago_completo, false)
    );
end;
$$;

create or replace function public.jc_camas_admin_estado(
    p_admin_id text,
    p_password_hash text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_gestion_id uuid;
    v_nombre text;
    v_config public.jc_camas_config%rowtype;
    v_configurada boolean := false;
    v_ocupadas_varones integer := 0;
    v_ocupadas_mujeres integer := 0;
begin
    if not (
        public.jc_admin_autorizado(p_admin_id, p_password_hash, 'categorias')
        or public.jc_admin_autorizado(p_admin_id, p_password_hash, 'inscritosCrear')
    ) then
        raise exception 'No tienes permiso para consultar la configuración de camas.';
    end if;

    select c.gestion_id, g.nombre
    into v_gestion_id, v_nombre
    from public.jc_gestion_config c
    join public.jc_gestiones g on g.id = c.gestion_id
    where c.id = 1;
    if v_gestion_id is null then
        raise exception 'No hay una gestión activa configurada.';
    end if;

    select * into v_config
    from public.jc_camas_config
    where gestion_id = v_gestion_id;
    v_configurada := found;

    select
        count(*) filter (where i.genero = 'varon')::integer,
        count(*) filter (where i.genero = 'mujer')::integer
    into v_ocupadas_varones, v_ocupadas_mujeres
    from public.inscritos i
    join public.tipos_inscripcion t on t.id = i.tipo_inscripcion_id
    where t.incluye_cama;

    return jsonb_build_object(
        'gestion_id', v_gestion_id,
        'gestion_nombre', v_nombre,
        'configurada', v_configurada,
        'camas_varones', case when v_configurada then v_config.camas_varones else null end,
        'camas_mujeres', case when v_configurada then v_config.camas_mujeres else null end,
        'pago_completo_obligatorio', coalesce(v_config.pago_completo_obligatorio, false),
        'ocupadas_varones', coalesce(v_ocupadas_varones, 0),
        'ocupadas_mujeres', coalesce(v_ocupadas_mujeres, 0)
    );
end;
$$;

create or replace function public.jc_camas_configurar(
    p_admin_id text,
    p_password_hash text,
    p_camas_varones integer,
    p_camas_mujeres integer,
    p_pago_completo_obligatorio boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_gestion_id uuid;
begin
    if not public.jc_admin_autorizado(p_admin_id, p_password_hash, 'categorias') then
        raise exception 'No tienes permiso para configurar las camas.';
    end if;
    if p_camas_varones is null or p_camas_mujeres is null
       or p_camas_varones < 0 or p_camas_mujeres < 0 then
        raise exception 'Indica capacidades de camas válidas para varones y mujeres.';
    end if;

    select gestion_id into v_gestion_id
    from public.jc_gestion_config
    where id = 1
    for update;
    if v_gestion_id is null then
        raise exception 'No hay una gestión activa configurada.';
    end if;

    insert into public.jc_camas_config (
        gestion_id, camas_varones, camas_mujeres, pago_completo_obligatorio, updated_at
    )
    values (
        v_gestion_id, p_camas_varones, p_camas_mujeres,
        coalesce(p_pago_completo_obligatorio, false), now()
    )
    on conflict (gestion_id) do update
    set camas_varones = excluded.camas_varones,
        camas_mujeres = excluded.camas_mujeres,
        pago_completo_obligatorio = excluded.pago_completo_obligatorio,
        updated_at = now();

    return public.jc_camas_admin_estado(p_admin_id, p_password_hash);
end;
$$;

create or replace function public.jc_camas_validar_inscrito()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_gestion_id uuid;
    v_cupo integer;
    v_ocupadas integer := 0;
    v_incluye_cama boolean := false;
    v_pago_completo boolean := false;
    v_precio numeric := 0;
    v_pagado numeric := 0;
begin
    if current_setting('app.jc_gestion_restaurando', true) = 'on' then
        return new;
    end if;

    if tg_op = 'INSERT'
       and (new.genero is null or new.genero not in ('varon', 'mujer')) then
        raise exception 'El género es obligatorio y solo puede ser varón o mujer.';
    end if;

    if tg_op = 'UPDATE'
       and new.genero is distinct from old.genero
       and (new.genero is null or new.genero not in ('varon', 'mujer')) then
        raise exception 'El género solo puede ser varón o mujer.';
    end if;

    if tg_op = 'UPDATE'
       and new.genero is not distinct from old.genero
       and new.tipo_inscripcion_id is not distinct from old.tipo_inscripcion_id then
        return new;
    end if;

    select coalesce(t.incluye_cama, false),
        case when t.es_manual then coalesce(new.precio_personalizado, 0) else coalesce(t.precio, 0) end
    into v_incluye_cama, v_precio
    from public.tipos_inscripcion t
    where t.id = new.tipo_inscripcion_id;

    if not coalesce(v_incluye_cama, false) then
        return new;
    end if;
    if new.genero is null or new.genero not in ('varon', 'mujer') then
        raise exception 'Para una categoría con cama debes seleccionar varón o mujer.';
    end if;

    select gestion_id into v_gestion_id
    from public.jc_gestion_config
    where id = 1
    for update;
    if v_gestion_id is null then
        raise exception 'No hay una gestión activa para validar los cupos de camas.';
    end if;

    select
        case when new.genero = 'varon' then camas_varones else camas_mujeres end,
        pago_completo_obligatorio
    into v_cupo, v_pago_completo
    from public.jc_camas_config
    where gestion_id = v_gestion_id;

    if v_cupo is not null then
        select count(*)::integer into v_ocupadas
        from public.inscritos i
        join public.tipos_inscripcion t on t.id = i.tipo_inscripcion_id
        where t.incluye_cama
          and i.genero = new.genero
          and (tg_op = 'INSERT' or i.id is distinct from new.id);
        if v_ocupadas >= v_cupo then
            raise exception 'No hay camas disponibles para esta categoría y género.';
        end if;
    end if;

    if coalesce(v_pago_completo, false)
       and current_setting('app.jc_cama_preins_aprobada', true) is distinct from 'on' then
        if v_precio <= 0 then
            raise exception 'La categoría con cama debe tener un precio mayor a cero mientras se exige pago completo.';
        end if;
        if tg_op = 'INSERT' then
            raise exception 'Esta categoría requiere el pago completo aprobado antes de inscribir.';
        end if;
        select coalesce(sum(p.monto), 0) into v_pagado
        from public.pagos p
        where p.inscrito_id::text = new.id::text
          and p.estado = 'Aprobado';
        if v_pagado < v_precio then
            raise exception 'Esta categoría requiere que el pago aprobado cubra el precio completo antes de asignar la cama.';
        end if;
    end if;

    return new;
end;
$$;

drop trigger if exists jc_inscritos_validar_cupo_camas on public.inscritos;
create trigger jc_inscritos_validar_cupo_camas
before insert or update of genero, tipo_inscripcion_id
on public.inscritos
for each row execute function public.jc_camas_validar_inscrito();

create or replace function public.jc_cama_preinscripcion_crear(
    p_admin_id text,
    p_password_hash text,
    p_datos jsonb,
    p_monto numeric,
    p_comprobante_url text,
    p_observaciones text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_gestion_id uuid;
    v_cupo integer;
    v_ocupadas integer := 0;
    v_genero text;
    v_ci text;
    v_categoria_id text;
    v_categoria_nombre text;
    v_es_manual boolean;
    v_precio numeric;
    v_total numeric;
    v_preinscripcion_id uuid;
    v_pago_completo boolean := false;
begin
    if not public.jc_admin_autorizado(p_admin_id, p_password_hash, 'inscritosCrear') then
        raise exception 'No tienes permiso para crear inscripciones.';
    end if;
    if jsonb_typeof(p_datos) is distinct from 'object' then
        raise exception 'Los datos de inscripción no tienen un formato válido.';
    end if;

    v_genero := p_datos ->> 'genero';
    v_ci := nullif(trim(p_datos ->> 'ci'), '');
    v_categoria_id := nullif(p_datos ->> 'tipo_inscripcion_id', '');
    if v_genero is null or v_genero not in ('varon', 'mujer') then
        raise exception 'El género es obligatorio y solo puede ser varón o mujer.';
    end if;
    if v_ci is null then
        raise exception 'El C.I. es obligatorio.';
    end if;
    if nullif(trim(p_datos ->> 'nombre_completo'), '') is null then
        raise exception 'El nombre completo es obligatorio.';
    end if;
    if p_monto is null or p_monto <= 0 then
        raise exception 'El pago completo debe ser mayor a cero.';
    end if;
    if nullif(trim(p_comprobante_url), '') is null then
        raise exception 'Adjunta el comprobante del pago completo.';
    end if;

    select gestion_id into v_gestion_id
    from public.jc_gestion_config
    where id = 1
    for update;
    if v_gestion_id is null then
        raise exception 'No hay una gestión activa configurada.';
    end if;

    select t.nombre, t.es_manual, t.precio
    into v_categoria_nombre, v_es_manual, v_precio
    from public.tipos_inscripcion t
    where t.id::text = v_categoria_id
      and t.incluye_cama;
    if not found then
        raise exception 'La categoría seleccionada no está disponible o no incluye cama.';
    end if;
    if v_es_manual then
        v_total := nullif(p_datos ->> 'precio_personalizado', '')::numeric;
    else
        v_total := v_precio;
    end if;
    if coalesce(v_total, 0) <= 0 then
        raise exception 'Configura un precio mayor a cero para exigir el pago completo de esta categoría.';
    end if;
    if p_monto < v_total then
        raise exception 'El comprobante debe cubrir el pago completo de Bs %.', v_total;
    end if;

    if exists (
        select 1 from public.inscritos i
        where upper(trim(i.ci)) = upper(v_ci)
    ) then
        raise exception 'Ya existe una inscripción para este C.I. en la gestión actual.';
    end if;

    select
        case when v_genero = 'varon' then camas_varones else camas_mujeres end,
        pago_completo_obligatorio
    into v_cupo, v_pago_completo
    from public.jc_camas_config
    where gestion_id = v_gestion_id;
    if not coalesce(v_pago_completo, false) then
        raise exception 'La preinscripción con pago completo no está habilitada para esta gestión.';
    end if;
    if v_cupo is not null then
        select count(*)::integer into v_ocupadas
        from public.inscritos i
        join public.tipos_inscripcion t on t.id = i.tipo_inscripcion_id
        where t.incluye_cama and i.genero = v_genero;
        if v_ocupadas >= v_cupo then
            raise exception 'No hay camas disponibles para esta categoría y género.';
        end if;
    end if;

    insert into public.jc_cama_preinscripciones (
        gestion_id, datos, categoria_id, categoria_nombre, genero,
        monto_total, monto_pagado, comprobante_url, observaciones
    )
    values (
        v_gestion_id, p_datos, v_categoria_id, v_categoria_nombre, v_genero,
        v_total, p_monto, p_comprobante_url, nullif(trim(p_observaciones), '')
    )
    returning id into v_preinscripcion_id;
    return jsonb_build_object('id', v_preinscripcion_id, 'estado', 'pendiente');
end;
$$;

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
        estado_carta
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
        v_inscrito.estado_carta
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

create or replace function public.jc_cama_preinscripciones_listar(
    p_admin_id text,
    p_password_hash text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_gestion_id uuid;
begin
    if not public.jc_admin_autorizado(p_admin_id, p_password_hash, 'solicitudes') then
        raise exception 'No tienes permiso para gestionar solicitudes.';
    end if;
    select gestion_id into v_gestion_id
    from public.jc_gestion_config
    where id = 1;
    return coalesce((
        select jsonb_agg(jsonb_build_object(
            'id', p.id,
            'created_at', p.created_at,
            'ci', p.datos ->> 'ci',
            'nombre_completo', p.datos ->> 'nombre_completo',
            'genero', p.genero,
            'categoria_nombre', p.categoria_nombre,
            'monto_total', p.monto_total,
            'monto_pagado', p.monto_pagado,
            'comprobante_url', p.comprobante_url,
            'estado', p.estado,
            'pago_estado', p.pago_estado
        ) order by p.created_at asc)
        from public.jc_cama_preinscripciones p
        where p.gestion_id = v_gestion_id
          and p.estado in ('pendiente', 'en_espera')
    ), '[]'::jsonb);
end;
$$;

create or replace function public.jc_cama_preinscripcion_resolver(
    p_admin_id text,
    p_password_hash text,
    p_preinscripcion_id uuid,
    p_accion text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_pre public.jc_cama_preinscripciones%rowtype;
    v_gestion_id uuid;
    v_cupo integer;
    v_ocupadas integer := 0;
    v_inscrito_id text;
begin
    if not public.jc_admin_autorizado(p_admin_id, p_password_hash, 'solicitudes') then
        raise exception 'No tienes permiso para gestionar solicitudes.';
    end if;
    if p_accion is null or p_accion not in ('aprobar', 'rechazar', 'admitir') then
        raise exception 'La acción solicitada no es válida.';
    end if;
    if p_accion in ('aprobar', 'admitir')
       and not public.jc_admin_autorizado(p_admin_id, p_password_hash, 'inscritosCrear') then
        raise exception 'También necesitas permiso para crear inscripciones para aprobar o admitir.';
    end if;

    select gestion_id into v_gestion_id
    from public.jc_gestion_config
    where id = 1
    for update;
    if v_gestion_id is null then
        raise exception 'No hay una gestión activa configurada.';
    end if;

    select * into v_pre
    from public.jc_cama_preinscripciones
    where id = p_preinscripcion_id
    for update;
    if not found or v_pre.gestion_id <> v_gestion_id then
        raise exception 'La preinscripción no pertenece a la gestión activa.';
    end if;

    if p_accion = 'rechazar' then
        if v_pre.estado <> 'pendiente' then
            raise exception 'Solo se pueden rechazar pagos que aún están pendientes de revisión.';
        end if;
        update public.jc_cama_preinscripciones
        set estado = 'rechazada', pago_estado = 'Rechazado', updated_at = now()
        where id = p_preinscripcion_id;
        return jsonb_build_object('estado', 'rechazada');
    end if;

    if p_accion = 'aprobar' and v_pre.estado <> 'pendiente' then
        raise exception 'La preinscripción ya fue procesada.';
    end if;
    if p_accion = 'admitir' and v_pre.estado <> 'en_espera' then
        raise exception 'La persona no está en la lista de espera.';
    end if;
    if p_accion = 'admitir' and v_pre.pago_estado <> 'Aprobado' then
        raise exception 'Solo se puede admitir a una persona con el pago aprobado.';
    end if;

    select
        case when v_pre.genero = 'varon' then camas_varones else camas_mujeres end
    into v_cupo
    from public.jc_camas_config
    where gestion_id = v_gestion_id;
    if v_cupo is not null then
        select count(*)::integer into v_ocupadas
        from public.inscritos i
        join public.tipos_inscripcion t on t.id = i.tipo_inscripcion_id
        where t.incluye_cama and i.genero = v_pre.genero;
        if v_ocupadas >= v_cupo then
            if p_accion = 'aprobar' then
                update public.jc_cama_preinscripciones
                set estado = 'en_espera', pago_estado = 'Aprobado', updated_at = now()
                where id = p_preinscripcion_id;
                return jsonb_build_object('estado', 'en_espera', 'pago_estado', 'Aprobado');
            end if;
            raise exception 'Aún no hay una cama disponible para este género.';
        end if;
    end if;

    v_inscrito_id := public.jc_cama_inscribir_preinscripcion(p_preinscripcion_id);
    return jsonb_build_object('estado', 'inscrito', 'inscrito_id', v_inscrito_id);
end;
$$;

create or replace function public.jc_camas_ingresos_en_espera(
    p_admin_id text,
    p_password_hash text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_gestion_id uuid;
    v_total numeric;
    v_cantidad integer;
begin
    if not (
        public.jc_admin_autorizado(p_admin_id, p_password_hash, 'ingresosVer')
        or public.jc_admin_autorizado(p_admin_id, p_password_hash, 'ingresosCrear')
        or public.jc_admin_autorizado(p_admin_id, p_password_hash, 'verFinanzas')
    ) then
        raise exception 'No tienes permiso para consultar los ingresos.';
    end if;
    select gestion_id into v_gestion_id
    from public.jc_gestion_config
    where id = 1;

    select coalesce(sum(monto_pagado), 0), count(*)::integer
    into v_total, v_cantidad
    from public.jc_cama_preinscripciones
    where gestion_id = v_gestion_id
      and estado = 'en_espera'
      and pago_estado = 'Aprobado';

    return jsonb_build_object('monto', v_total, 'cantidad', v_cantidad);
end;
$$;

revoke all on function public.jc_camas_estado_publico(text) from public;
grant execute on function public.jc_camas_estado_publico(text) to anon, authenticated;

revoke all on function public.jc_camas_validar_inscrito() from public, anon, authenticated;
revoke all on function public.jc_camas_admin_estado(text, text) from public, anon, authenticated;
revoke all on function public.jc_camas_configurar(text, text, integer, integer, boolean) from public, anon, authenticated;
revoke all on function public.jc_cama_preinscripcion_crear(text, text, jsonb, numeric, text, text) from public, anon, authenticated;
revoke all on function public.jc_cama_inscribir_preinscripcion(uuid) from public, anon, authenticated;
revoke all on function public.jc_cama_preinscripciones_listar(text, text) from public, anon, authenticated;
revoke all on function public.jc_cama_preinscripcion_resolver(text, text, uuid, text) from public, anon, authenticated;
revoke all on function public.jc_camas_ingresos_en_espera(text, text) from public, anon, authenticated;
grant execute on function public.jc_camas_admin_estado(text, text) to anon, authenticated;
grant execute on function public.jc_camas_configurar(text, text, integer, integer, boolean) to anon, authenticated;
grant execute on function public.jc_cama_preinscripcion_crear(text, text, jsonb, numeric, text, text) to anon, authenticated;
grant execute on function public.jc_cama_preinscripciones_listar(text, text) to anon, authenticated;
grant execute on function public.jc_cama_preinscripcion_resolver(text, text, uuid, text) to anon, authenticated;
grant execute on function public.jc_camas_ingresos_en_espera(text, text) to anon, authenticated;

notify pgrst, 'reload schema';
commit;

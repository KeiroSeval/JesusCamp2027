alter table public.ed_grupos
    add column if not exists dias_semana smallint[] not null default array[]::smallint[],
    add column if not exists hora_inicio time;

alter table public.ed_personas
    add column if not exists inscrito_gestion_id uuid references public.jc_gestiones(id);

update public.ed_personas p
set inscrito_gestion_id = c.gestion_id
from public.jc_gestion_config c
where c.id = 1
  and p.inscrito_id is not null
  and p.inscrito_gestion_id is null
  and exists (select 1 from public.inscritos i where i.id::text = p.inscrito_id);

drop index if exists public.ed_personas_inscrito_unique;
create unique index if not exists ed_personas_inscrito_gestion_unique
    on public.ed_personas (inscrito_gestion_id, inscrito_id)
    where inscrito_id is not null and inscrito_gestion_id is not null;

create table if not exists public.ed_feriados (
    id uuid primary key default gen_random_uuid(),
    fecha date not null unique,
    nombre text not null check (length(trim(nombre)) > 0),
    activo boolean not null default true,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create index if not exists ed_feriados_fecha_idx
    on public.ed_feriados (fecha) where activo;

alter table public.ed_feriados enable row level security;
revoke all on public.ed_feriados from public, anon, authenticated;

create or replace function public.ed_verificar_feriado_reunion()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
    if exists (select 1 from public.ed_feriados f where f.fecha = new.fecha and f.activo) then
        raise exception 'La fecha seleccionada está configurada como feriado.';
    end if;
    return new;
end;
$$;

drop trigger if exists ed_reunion_no_feriado on public.ed_reuniones;
create trigger ed_reunion_no_feriado
before insert or update of fecha on public.ed_reuniones
for each row execute function public.ed_verificar_feriado_reunion();

create or replace function public.ed_guardar_feriado(
    p_usuario_id uuid,
    p_password_hash text,
    p_datos jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_id uuid;
begin
    if not public.im_esta_autorizado(p_usuario_id, p_password_hash, 'escuela_discipulado', 'admin') then
        raise exception 'Solo un administrador puede configurar feriados.';
    end if;
    if nullif(trim(p_datos ->> 'nombre'), '') is null
       or nullif(p_datos ->> 'fecha', '') is null then
        raise exception 'Completa el nombre y la fecha del feriado.';
    end if;
    v_id := nullif(p_datos ->> 'id', '')::uuid;
    if v_id is null then
        insert into public.ed_feriados (fecha, nombre, activo)
        values ((p_datos ->> 'fecha')::date, trim(p_datos ->> 'nombre'),
            coalesce((p_datos ->> 'activo')::boolean, true))
        returning id into v_id;
    else
        update public.ed_feriados
        set fecha = (p_datos ->> 'fecha')::date,
            nombre = trim(p_datos ->> 'nombre'),
            activo = coalesce((p_datos ->> 'activo')::boolean, true),
            updated_at = now()
        where id = v_id;
        if not found then raise exception 'El feriado no existe.'; end if;
    end if;
    return jsonb_build_object('id', v_id);
end;
$$;

create or replace function public.ed_guardar_horario_clase(
    p_usuario_id uuid,
    p_password_hash text,
    p_grupo_id uuid,
    p_dias_semana smallint[],
    p_hora_inicio time
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
    if not public.im_esta_autorizado(p_usuario_id, p_password_hash, 'escuela_discipulado', 'admin') then
        raise exception 'Solo un administrador puede configurar el horario de las clases.';
    end if;
    if exists (select 1 from unnest(coalesce(p_dias_semana, array[]::smallint[])) d where d < 0 or d > 6) then
        raise exception 'Los días de clase no son válidos.';
    end if;
    update public.ed_grupos
    set dias_semana = coalesce(p_dias_semana, array[]::smallint[]),
        hora_inicio = p_hora_inicio,
        updated_at = now()
    where id = p_grupo_id;
    if not found then raise exception 'La clase no existe.'; end if;
    return jsonb_build_object('id', p_grupo_id);
end;
$$;

create or replace function public.ed_extension_cargar(
    p_usuario_id uuid,
    p_password_hash text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_actual uuid;
    v_es_admin boolean;
begin
    if not public.im_esta_autorizado(p_usuario_id, p_password_hash, 'escuela_discipulado', 'admin')
       and not public.im_esta_autorizado(p_usuario_id, p_password_hash, 'escuela_discipulado', 'docente')
       and not public.im_esta_autorizado(p_usuario_id, p_password_hash, 'escuela_discipulado', 'coordinador') then
        raise exception 'No tienes permiso para consultar la configuración escolar.';
    end if;
    v_es_admin := public.im_esta_autorizado(p_usuario_id, p_password_hash, 'escuela_discipulado', 'admin');
    select gestion_id into v_actual from public.jc_gestion_config where id = 1;
    return jsonb_build_object(
        'feriados', coalesce((
            select jsonb_agg(to_jsonb(f) order by f.fecha)
            from public.ed_feriados f
        ), '[]'::jsonb),
        'fuentes_jc', case when v_es_admin then coalesce((
            select jsonb_agg(source.persona order by source.persona ->> 'nombre_completo')
            from (
                select jsonb_build_object(
                    'gestion_id', v_actual, 'gestion_nombre', g.nombre,
                    'id', i.id::text, 'ci', i.ci::text, 'nombre_completo', i.nombre_completo,
                    'fecha_nacimiento', i.fecha_nacimiento, 'telefono', i.telefono
                ) as persona
                from public.inscritos i
                join public.jc_gestiones g on g.id = v_actual
                union all
                select jsonb_build_object(
                    'gestion_id', g.id, 'gestion_nombre', g.nombre,
                    'id', r.fila ->> 'id', 'ci', r.fila ->> 'ci',
                    'nombre_completo', r.fila ->> 'nombre_completo',
                    'fecha_nacimiento', r.fila ->> 'fecha_nacimiento',
                    'telefono', r.fila ->> 'telefono'
                ) as persona
                from public.jc_gestion_datos d
                join public.jc_gestiones g on g.id = d.gestion_id
                cross join lateral jsonb_array_elements(d.filas) r(fila)
                where d.tabla = 'inscritos' and d.gestion_id <> v_actual
            ) source
        ), '[]'::jsonb) else '[]'::jsonb end
    );
end;
$$;

create or replace function public.ed_guardar_persona_global(
    p_usuario_id uuid,
    p_password_hash text,
    p_datos jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_id uuid;
    v_global_id uuid;
    v_ci text;
    v_nombre text;
    v_nacimiento date;
    v_telefono text;
    v_inscrito_id text;
    v_gestion_id uuid;
    v_actual uuid;
    v_source jsonb;
    v_grupo_id uuid;
    v_periodo_id uuid;
    v_usuario_id uuid;
    v_nueva_cuenta boolean := false;
begin
    if not public.im_esta_autorizado(p_usuario_id, p_password_hash, 'escuela_discipulado', 'admin') then
        raise exception 'Solo un administrador puede administrar el padrón y las cuentas de alumnos.';
    end if;
    if jsonb_typeof(p_datos) is distinct from 'object' then
        raise exception 'Los datos del alumno no son válidos.';
    end if;

    v_id := nullif(p_datos ->> 'id', '')::uuid;
    v_inscrito_id := nullif(p_datos ->> 'inscrito_id', '');
    v_gestion_id := nullif(p_datos ->> 'inscrito_gestion_id', '')::uuid;
    select gestion_id into v_actual from public.jc_gestion_config where id = 1;
    if v_inscrito_id is not null then
        if v_gestion_id = v_actual then
            select to_jsonb(i) into v_source
            from public.inscritos i where i.id::text = v_inscrito_id;
        else
            select item into v_source
            from public.jc_gestion_datos d
            cross join lateral jsonb_array_elements(d.filas) as rows(item)
            where d.gestion_id = v_gestion_id
              and d.tabla = 'inscritos'
              and item ->> 'id' = v_inscrito_id
            limit 1;
        end if;
        if v_source is null then raise exception 'El inscrito seleccionado ya no existe en esa gestión.'; end if;
    end if;

    v_ci := nullif(trim(coalesce(p_datos ->> 'ci', v_source ->> 'ci')), '');
    v_nombre := nullif(trim(coalesce(p_datos ->> 'nombre_completo', v_source ->> 'nombre_completo')), '');
    v_nacimiento := coalesce(
        nullif(p_datos ->> 'fecha_nacimiento', '')::date,
        nullif(v_source ->> 'fecha_nacimiento', '')::date
    );
    v_telefono := nullif(trim(coalesce(p_datos ->> 'telefono', v_source ->> 'telefono')), '');
    if v_ci is null or length(v_ci) not between 4 and 24 or v_nombre is null then
        raise exception 'El C.I. (4–24 caracteres) y el nombre completo son obligatorios.';
    end if;

    insert into public.im_personas (ci, nombre_completo, fecha_nacimiento, telefono)
    values (v_ci, v_nombre, v_nacimiento, v_telefono)
    on conflict (ci) do update
    set nombre_completo = excluded.nombre_completo,
        fecha_nacimiento = excluded.fecha_nacimiento,
        telefono = excluded.telefono,
        updated_at = now()
    returning id into v_global_id;

    if v_id is null then
        select id into v_id from public.ed_personas
        where persona_global_id = v_global_id or ci = v_ci
        limit 1;
    end if;
    if v_id is null then
        insert into public.ed_personas (
            nombre_completo, fecha_nacimiento, telefono, ci, persona_global_id,
            inscrito_id, inscrito_gestion_id, activo
        ) values (
            v_nombre, v_nacimiento, v_telefono, v_ci, v_global_id,
            v_inscrito_id, v_gestion_id, coalesce((p_datos ->> 'activo')::boolean, true)
        ) returning id into v_id;
    else
        update public.ed_personas
        set nombre_completo = v_nombre,
            fecha_nacimiento = v_nacimiento,
            telefono = v_telefono,
            ci = v_ci,
            persona_global_id = v_global_id,
            inscrito_id = v_inscrito_id,
            inscrito_gestion_id = v_gestion_id,
            activo = coalesce((p_datos ->> 'activo')::boolean, true),
            updated_at = now()
        where id = v_id;
    end if;

    v_grupo_id := nullif(p_datos ->> 'grupo_id', '')::uuid;
    v_periodo_id := nullif(p_datos ->> 'periodo_id', '')::uuid;
    if (v_grupo_id is null) <> (v_periodo_id is null) then
        raise exception 'Selecciona tanto el grupo como el período para matricular.';
    end if;
    if v_grupo_id is not null then
        insert into public.ed_matriculas (persona_id, grupo_id, periodo_id)
        values (v_id, v_grupo_id, v_periodo_id)
        on conflict (persona_id, grupo_id, periodo_id) do nothing;
    end if;

    if coalesce((p_datos ->> 'habilitar_cuenta'), 'false')::boolean then
        select u.id into v_usuario_id
        from public.im_usuarios u
        where u.persona_global_id = v_global_id
        limit 1;
        if v_usuario_id is null then
            select u.id into v_usuario_id
            from public.im_usuarios u
            where u.usuario = v_ci;
        end if;
        if v_usuario_id is null then
            insert into public.im_usuarios (
                nombre, usuario, password_hash, telefono, persona_global_id, debe_cambiar_password
            ) values (
                v_nombre, v_ci, encode(digest(v_ci, 'sha256'), 'hex'),
                v_telefono, v_global_id, true
            ) returning id into v_usuario_id;
            v_nueva_cuenta := true;
        else
            if not exists (
                select 1 from public.im_usuarios u
                where u.id = v_usuario_id
                  and (u.persona_global_id is null or u.persona_global_id = v_global_id)
            ) then
                raise exception 'El usuario % ya pertenece a otra persona.', v_ci;
            end if;
            update public.im_usuarios set persona_global_id = v_global_id where id = v_usuario_id;
        end if;
        insert into public.im_accesos (usuario_id, proyecto_clave, rol_codigo)
        values (v_usuario_id, 'escuela_discipulado', 'alumno')
        on conflict (usuario_id, proyecto_clave) do update
        set rol_codigo = case
            when public.im_accesos.rol_codigo in ('admin', 'docente', 'coordinador')
                then public.im_accesos.rol_codigo
            else 'alumno'
        end;
    end if;
    return jsonb_build_object('id', v_id, 'cuenta_creada', v_nueva_cuenta);
end;
$$;

create or replace function public.ed_guardar_feriado_y_horario(
    p_usuario_id uuid,
    p_password_hash text,
    p_tipo text,
    p_datos jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_dias smallint[];
begin
    if p_tipo = 'feriado' then
        return public.ed_guardar_feriado(p_usuario_id, p_password_hash, p_datos);
    elsif p_tipo = 'horario_clase' then
        if jsonb_typeof(p_datos -> 'dias_semana') is distinct from 'array' then
            raise exception 'Selecciona los días de la clase.';
        end if;
        select coalesce(array_agg(distinct value::smallint), array[]::smallint[])
        into v_dias
        from jsonb_array_elements_text(p_datos -> 'dias_semana') as days(value);
        return public.ed_guardar_horario_clase(
            p_usuario_id, p_password_hash,
            nullif(p_datos ->> 'grupo_id', '')::uuid,
            v_dias, nullif(p_datos ->> 'hora_inicio', '')::time
        );
    else
        raise exception 'Tipo de configuración escolar no reconocido.';
    end if;
end;
$$;

create or replace function public.ed_alumno_cargar(
    p_usuario_id uuid,
    p_password_hash text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_persona_id uuid;
begin
    if not public.im_esta_autorizado(p_usuario_id, p_password_hash, 'escuela_discipulado', 'alumno') then
        raise exception 'No tienes acceso al portal de alumnos.';
    end if;
    select u.persona_global_id into v_persona_id
    from public.im_usuarios u
    where u.id = p_usuario_id and u.password_hash = p_password_hash and u.activo;
    if v_persona_id is null then raise exception 'La cuenta no está vinculada a un perfil de alumno.'; end if;

    return jsonb_build_object(
        'config', (select to_jsonb(c) from public.ed_config c where c.id = 1),
        'persona', (select to_jsonb(ep) from public.ed_personas ep where ep.persona_global_id = v_persona_id),
        'matriculas', coalesce((
            select jsonb_agg(jsonb_build_object(
                'id', m.id, 'grupo', to_jsonb(g), 'periodo', to_jsonb(t)
            ))
            from public.ed_matriculas m
            join public.ed_personas ep on ep.id = m.persona_id
            join public.ed_grupos g on g.id = m.grupo_id
            join public.ed_periodos t on t.id = m.periodo_id
            where ep.persona_global_id = v_persona_id
        ), '[]'::jsonb),
        'asistencias', coalesce((
            select jsonb_agg(jsonb_build_object(
                'estado', a.estado, 'observacion', a.observacion,
                'fecha', r.fecha, 'tema', r.tema, 'grupo', g.nombre
            ) order by r.fecha desc)
            from public.ed_asistencias a
            join public.ed_reuniones r on r.id = a.reunion_id
            join public.ed_grupos g on g.id = r.grupo_id
            join public.ed_personas ep on ep.id = a.persona_id
            where ep.persona_global_id = v_persona_id
        ), '[]'::jsonb),
        'notas', coalesce((
            select jsonb_agg(jsonb_build_object(
                'nota', n.nota, 'observacion', n.observacion,
                'actividad', e.nombre, 'fecha', e.fecha, 'grupo', g.nombre,
                'periodo', t.nombre
            ) order by e.fecha desc)
            from public.ed_notas n
            join public.ed_evaluaciones e on e.id = n.evaluacion_id
            join public.ed_grupos g on g.id = e.grupo_id
            join public.ed_periodos t on t.id = e.periodo_id
            join public.ed_personas ep on ep.id = n.persona_id
            where ep.persona_global_id = v_persona_id
        ), '[]'::jsonb)
    );
end;
$$;

revoke all on function public.ed_verificar_feriado_reunion() from public, anon, authenticated;
revoke all on function public.ed_guardar_feriado(uuid, text, jsonb) from public, anon, authenticated;
revoke all on function public.ed_guardar_horario_clase(uuid, text, uuid, smallint[], time) from public, anon, authenticated;
revoke all on function public.ed_extension_cargar(uuid, text) from public, anon, authenticated;
revoke all on function public.ed_guardar_persona_global(uuid, text, jsonb) from public, anon, authenticated;
revoke all on function public.ed_guardar_feriado_y_horario(uuid, text, text, jsonb) from public, anon, authenticated;
revoke all on function public.ed_alumno_cargar(uuid, text) from public, anon, authenticated;
grant execute on function public.ed_guardar_feriado(uuid, text, jsonb) to anon, authenticated;
grant execute on function public.ed_guardar_horario_clase(uuid, text, uuid, smallint[], time) to anon, authenticated;
grant execute on function public.ed_extension_cargar(uuid, text) to anon, authenticated;
grant execute on function public.ed_guardar_persona_global(uuid, text, jsonb) to anon, authenticated;
grant execute on function public.ed_guardar_feriado_y_horario(uuid, text, text, jsonb) to anon, authenticated;
grant execute on function public.ed_alumno_cargar(uuid, text) to anon, authenticated;

notify pgrst, 'reload schema';

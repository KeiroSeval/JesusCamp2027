create table if not exists public.ed_config (
    id smallint primary key default 1 check (id = 1),
    nombre_escuela text not null default 'Escuela de discipulado',
    nota_minima numeric(7, 2) not null default 0,
    nota_maxima numeric(7, 2) not null default 100,
    updated_at timestamptz not null default now(),
    constraint ed_config_escala_check check (nota_maxima > nota_minima)
);

insert into public.ed_config (id)
values (1)
on conflict (id) do nothing;

create table if not exists public.ed_personas (
    id uuid primary key default gen_random_uuid(),
    nombre_completo text not null check (length(trim(nombre_completo)) > 0),
    fecha_nacimiento date,
    telefono text,
    inscrito_id text,
    activo boolean not null default true,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create unique index if not exists ed_personas_inscrito_unique
    on public.ed_personas (inscrito_id)
    where inscrito_id is not null;

create table if not exists public.ed_grupos (
    id uuid primary key default gen_random_uuid(),
    nombre text not null unique check (length(trim(nombre)) > 0),
    tipo text not null default 'Clase',
    nivel text,
    descripcion text,
    activo boolean not null default true,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create table if not exists public.ed_periodos (
    id uuid primary key default gen_random_uuid(),
    nombre text not null unique check (length(trim(nombre)) > 0),
    fecha_inicio date not null,
    fecha_fin date not null,
    activo boolean not null default true,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    constraint ed_periodos_fechas_check check (fecha_fin >= fecha_inicio)
);

create table if not exists public.ed_matriculas (
    id uuid primary key default gen_random_uuid(),
    persona_id uuid not null references public.ed_personas(id),
    grupo_id uuid not null references public.ed_grupos(id),
    periodo_id uuid not null references public.ed_periodos(id),
    created_at timestamptz not null default now(),
    unique (persona_id, grupo_id, periodo_id)
);

create table if not exists public.ed_reuniones (
    id uuid primary key default gen_random_uuid(),
    grupo_id uuid not null references public.ed_grupos(id),
    periodo_id uuid not null references public.ed_periodos(id),
    fecha date not null,
    tema text,
    registrado_por text,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    unique (grupo_id, periodo_id, fecha)
);

create table if not exists public.ed_asistencias (
    id uuid primary key default gen_random_uuid(),
    reunion_id uuid not null references public.ed_reuniones(id) on delete cascade,
    persona_id uuid not null references public.ed_personas(id),
    estado text not null check (estado in ('presente', 'tardanza', 'justificado', 'ausente')),
    observacion text,
    registrado_por text,
    updated_at timestamptz not null default now(),
    unique (reunion_id, persona_id)
);

create table if not exists public.ed_evaluaciones (
    id uuid primary key default gen_random_uuid(),
    grupo_id uuid not null references public.ed_grupos(id),
    periodo_id uuid not null references public.ed_periodos(id),
    nombre text not null check (length(trim(nombre)) > 0),
    fecha date not null,
    descripcion text,
    activo boolean not null default true,
    registrado_por text,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    unique (grupo_id, periodo_id, nombre)
);

create table if not exists public.ed_notas (
    id uuid primary key default gen_random_uuid(),
    evaluacion_id uuid not null references public.ed_evaluaciones(id) on delete cascade,
    persona_id uuid not null references public.ed_personas(id),
    nota numeric(7, 2) not null,
    observacion text,
    registrado_por text,
    updated_at timestamptz not null default now(),
    unique (evaluacion_id, persona_id)
);

create index if not exists ed_matriculas_grupo_periodo_idx
    on public.ed_matriculas (grupo_id, periodo_id);
create index if not exists ed_reuniones_grupo_fecha_idx
    on public.ed_reuniones (grupo_id, fecha desc);
create index if not exists ed_evaluaciones_grupo_periodo_idx
    on public.ed_evaluaciones (grupo_id, periodo_id, fecha desc);

alter table public.ed_config enable row level security;
alter table public.ed_personas enable row level security;
alter table public.ed_grupos enable row level security;
alter table public.ed_periodos enable row level security;
alter table public.ed_matriculas enable row level security;
alter table public.ed_reuniones enable row level security;
alter table public.ed_asistencias enable row level security;
alter table public.ed_evaluaciones enable row level security;
alter table public.ed_notas enable row level security;

revoke all on public.ed_config, public.ed_personas,
    public.ed_grupos, public.ed_periodos, public.ed_matriculas,
    public.ed_reuniones, public.ed_asistencias,
    public.ed_evaluaciones, public.ed_notas
from public, anon, authenticated;

create or replace function public.ed_cargar(
    p_usuario_id uuid,
    p_password_hash text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
    if not public.im_esta_autorizado(p_usuario_id, p_password_hash, 'escuela_discipulado', 'admin')
       and not public.im_esta_autorizado(p_usuario_id, p_password_hash, 'escuela_discipulado', 'docente')
       and not public.im_esta_autorizado(p_usuario_id, p_password_hash, 'escuela_discipulado', 'coordinador') then
        raise exception 'No tienes permiso para consultar los datos administrativos de Escuela de discipulado.';
    end if;

    return jsonb_build_object(
        'config', (select to_jsonb(c) from public.ed_config c where c.id = 1),
        'personas', coalesce((select jsonb_agg(to_jsonb(p) order by p.nombre_completo)
            from public.ed_personas p), '[]'::jsonb),
        'grupos', coalesce((select jsonb_agg(to_jsonb(g) order by g.nombre)
            from public.ed_grupos g), '[]'::jsonb),
        'periodos', coalesce((select jsonb_agg(to_jsonb(t) order by t.fecha_inicio desc)
            from public.ed_periodos t), '[]'::jsonb),
        'matriculas', coalesce((select jsonb_agg(to_jsonb(m))
            from public.ed_matriculas m), '[]'::jsonb),
        'reuniones', coalesce((select jsonb_agg(to_jsonb(r) order by r.fecha desc)
            from public.ed_reuniones r), '[]'::jsonb),
        'asistencias', coalesce((select jsonb_agg(to_jsonb(a))
            from public.ed_asistencias a), '[]'::jsonb),
        'evaluaciones', coalesce((select jsonb_agg(to_jsonb(e) order by e.fecha desc)
            from public.ed_evaluaciones e), '[]'::jsonb),
        'notas', coalesce((select jsonb_agg(to_jsonb(n))
            from public.ed_notas n), '[]'::jsonb),
        'inscritos', case when public.im_esta_autorizado(
            p_usuario_id, p_password_hash, 'escuela_discipulado', 'admin'
        ) then coalesce((select jsonb_agg(jsonb_build_object(
            'id', i.id::text, 'nombre_completo', i.nombre_completo
        ) order by i.nombre_completo) from public.inscritos i), '[]'::jsonb)
        else '[]'::jsonb end
    );
end;
$$;

create or replace function public.ed_guardar(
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
    v_id uuid;
    v_persona_id uuid;
    v_grupo_id uuid;
    v_periodo_id uuid;
    v_reunion_id uuid;
    v_evaluacion_id uuid;
    v_registro jsonb;
    v_minimo numeric(7, 2);
    v_maximo numeric(7, 2);
    v_nota numeric(7, 2);
begin
    if not public.im_esta_autorizado(p_usuario_id, p_password_hash, 'escuela_discipulado') then
        raise exception 'No tienes acceso a Escuela de discipulado.';
    end if;
    if p_tipo in ('config', 'persona', 'grupo', 'periodo')
       and not public.im_esta_autorizado(p_usuario_id, p_password_hash, 'escuela_discipulado', 'admin') then
        raise exception 'Solo un administrador puede modificar la configuración y el padrón escolar.';
    end if;
    if p_tipo in ('reunion', 'asistencias', 'evaluacion', 'notas')
       and not public.im_esta_autorizado(p_usuario_id, p_password_hash, 'escuela_discipulado', 'admin')
       and not public.im_esta_autorizado(p_usuario_id, p_password_hash, 'escuela_discipulado', 'docente')
       and not public.im_esta_autorizado(p_usuario_id, p_password_hash, 'escuela_discipulado', 'coordinador') then
        raise exception 'No tienes permiso para registrar asistencia o calificaciones.';
    end if;
    if p_datos is null or jsonb_typeof(p_datos) <> 'object' then
        raise exception 'Los datos enviados no son válidos.';
    end if;

    v_id := nullif(p_datos ->> 'id', '')::uuid;

    if p_tipo = 'config' then
        v_minimo := (p_datos ->> 'nota_minima')::numeric;
        v_maximo := (p_datos ->> 'nota_maxima')::numeric;
        if v_minimo is null or v_maximo is null or v_maximo <= v_minimo then
            raise exception 'La nota máxima debe ser mayor que la nota mínima.';
        end if;
        if exists (
            select 1 from public.ed_notas n
            where n.nota < v_minimo or n.nota > v_maximo
        ) then
            raise exception 'El rango nuevo dejaría calificaciones existentes fuera de la escala.';
        end if;
        update public.ed_config
        set nombre_escuela = coalesce(nullif(trim(p_datos ->> 'nombre_escuela'), ''), 'Escuela de discipulado'),
            nota_minima = v_minimo,
            nota_maxima = v_maximo,
            updated_at = now()
        where id = 1;
        return jsonb_build_object('id', 1);
    elsif p_tipo = 'persona' then
        if nullif(trim(p_datos ->> 'nombre_completo'), '') is null then
            raise exception 'El nombre de la persona es obligatorio.';
        end if;
        if nullif(p_datos ->> 'inscrito_id', '') is not null
           and not exists (select 1 from public.inscritos i where i.id::text = p_datos ->> 'inscrito_id') then
            raise exception 'La persona vinculada ya no existe en el padrón de campamento.';
        end if;
        if v_id is null then
            insert into public.ed_personas (
                nombre_completo, fecha_nacimiento, telefono, inscrito_id, activo
            ) values (
                trim(p_datos ->> 'nombre_completo'),
                nullif(p_datos ->> 'fecha_nacimiento', '')::date,
                nullif(trim(p_datos ->> 'telefono'), ''),
                nullif(p_datos ->> 'inscrito_id', ''),
                coalesce((p_datos ->> 'activo')::boolean, true)
            ) returning id into v_id;
        else
            update public.ed_personas
            set nombre_completo = trim(p_datos ->> 'nombre_completo'),
                fecha_nacimiento = nullif(p_datos ->> 'fecha_nacimiento', '')::date,
                telefono = nullif(trim(p_datos ->> 'telefono'), ''),
                inscrito_id = nullif(p_datos ->> 'inscrito_id', ''),
                activo = coalesce((p_datos ->> 'activo')::boolean, true),
                updated_at = now()
            where id = v_id;
            if not found then raise exception 'La persona no existe.'; end if;
        end if;

        v_grupo_id := nullif(p_datos ->> 'grupo_id', '')::uuid;
        v_periodo_id := nullif(p_datos ->> 'periodo_id', '')::uuid;
        if v_grupo_id is not null or v_periodo_id is not null then
            if v_grupo_id is null or v_periodo_id is null then
                raise exception 'Selecciona tanto el grupo como el período para matricular.';
            end if;
            insert into public.ed_matriculas (persona_id, grupo_id, periodo_id)
            values (v_id, v_grupo_id, v_periodo_id)
            on conflict (persona_id, grupo_id, periodo_id) do nothing;
        end if;
        return jsonb_build_object('id', v_id);
    elsif p_tipo = 'grupo' then
        if nullif(trim(p_datos ->> 'nombre'), '') is null then
            raise exception 'El nombre del grupo es obligatorio.';
        end if;
        if v_id is null then
            insert into public.ed_grupos (nombre, tipo, nivel, descripcion, activo)
            values (trim(p_datos ->> 'nombre'), coalesce(nullif(trim(p_datos ->> 'tipo'), ''), 'Clase'),
                nullif(trim(p_datos ->> 'nivel'), ''), nullif(trim(p_datos ->> 'descripcion'), ''),
                coalesce((p_datos ->> 'activo')::boolean, true))
            returning id into v_id;
        else
            update public.ed_grupos
            set nombre = trim(p_datos ->> 'nombre'),
                tipo = coalesce(nullif(trim(p_datos ->> 'tipo'), ''), 'Clase'),
                nivel = nullif(trim(p_datos ->> 'nivel'), ''),
                descripcion = nullif(trim(p_datos ->> 'descripcion'), ''),
                activo = coalesce((p_datos ->> 'activo')::boolean, true),
                updated_at = now()
            where id = v_id;
            if not found then raise exception 'El grupo no existe.'; end if;
        end if;
        return jsonb_build_object('id', v_id);
    elsif p_tipo = 'periodo' then
        if nullif(trim(p_datos ->> 'nombre'), '') is null
           or nullif(p_datos ->> 'fecha_inicio', '') is null
           or nullif(p_datos ->> 'fecha_fin', '') is null then
            raise exception 'Completa el nombre y las fechas del período.';
        end if;
        if v_id is null then
            insert into public.ed_periodos (nombre, fecha_inicio, fecha_fin, activo)
            values (trim(p_datos ->> 'nombre'), (p_datos ->> 'fecha_inicio')::date,
                (p_datos ->> 'fecha_fin')::date, coalesce((p_datos ->> 'activo')::boolean, true))
            returning id into v_id;
        else
            update public.ed_periodos
            set nombre = trim(p_datos ->> 'nombre'),
                fecha_inicio = (p_datos ->> 'fecha_inicio')::date,
                fecha_fin = (p_datos ->> 'fecha_fin')::date,
                activo = coalesce((p_datos ->> 'activo')::boolean, true),
                updated_at = now()
            where id = v_id;
            if not found then raise exception 'El período no existe.'; end if;
        end if;
        return jsonb_build_object('id', v_id);
    elsif p_tipo = 'reunion' then
        v_grupo_id := nullif(p_datos ->> 'grupo_id', '')::uuid;
        v_periodo_id := nullif(p_datos ->> 'periodo_id', '')::uuid;
        if v_grupo_id is null or v_periodo_id is null or nullif(p_datos ->> 'fecha', '') is null then
            raise exception 'Selecciona grupo, período y fecha para la reunión.';
        end if;
        insert into public.ed_reuniones (grupo_id, periodo_id, fecha, tema, registrado_por)
        values (v_grupo_id, v_periodo_id, (p_datos ->> 'fecha')::date,
            nullif(trim(p_datos ->> 'tema'), ''), p_usuario_id::text)
        on conflict (grupo_id, periodo_id, fecha)
        do update set tema = excluded.tema, registrado_por = excluded.registrado_por, updated_at = now()
        returning id into v_id;
        return jsonb_build_object('id', v_id);
    elsif p_tipo = 'asistencias' then
        v_reunion_id := nullif(p_datos ->> 'reunion_id', '')::uuid;
        if v_reunion_id is null or jsonb_typeof(p_datos -> 'registros') is distinct from 'array' then
            raise exception 'La reunión o la lista de asistencia no es válida.';
        end if;
        select grupo_id, periodo_id into v_grupo_id, v_periodo_id
        from public.ed_reuniones where id = v_reunion_id;
        if not found then raise exception 'La reunión ya no existe.'; end if;
        for v_registro in select value from jsonb_array_elements(p_datos -> 'registros')
        loop
            v_persona_id := nullif(v_registro ->> 'persona_id', '')::uuid;
            if not exists (select 1 from public.ed_matriculas m
                where m.persona_id = v_persona_id and m.grupo_id = v_grupo_id and m.periodo_id = v_periodo_id) then
                raise exception 'La persona no está matriculada en el grupo de esta reunión.';
            end if;
            insert into public.ed_asistencias (
                reunion_id, persona_id, estado, observacion, registrado_por, updated_at
            ) values (
                v_reunion_id, v_persona_id, v_registro ->> 'estado',
                nullif(trim(v_registro ->> 'observacion'), ''), p_usuario_id::text, now()
            )
            on conflict (reunion_id, persona_id)
            do update set estado = excluded.estado, observacion = excluded.observacion,
                registrado_por = excluded.registrado_por, updated_at = now();
        end loop;
        return jsonb_build_object('guardados', jsonb_array_length(p_datos -> 'registros'));
    elsif p_tipo = 'evaluacion' then
        v_grupo_id := nullif(p_datos ->> 'grupo_id', '')::uuid;
        v_periodo_id := nullif(p_datos ->> 'periodo_id', '')::uuid;
        if v_grupo_id is null or v_periodo_id is null
           or nullif(trim(p_datos ->> 'nombre'), '') is null
           or nullif(p_datos ->> 'fecha', '') is null then
            raise exception 'Completa el grupo, período, nombre y fecha de la evaluación.';
        end if;
        if v_id is null then
            insert into public.ed_evaluaciones (
                grupo_id, periodo_id, nombre, fecha, descripcion, activo, registrado_por
            ) values (v_grupo_id, v_periodo_id, trim(p_datos ->> 'nombre'),
                (p_datos ->> 'fecha')::date, nullif(trim(p_datos ->> 'descripcion'), ''),
                coalesce((p_datos ->> 'activo')::boolean, true), p_usuario_id::text)
            on conflict (grupo_id, periodo_id, nombre)
            do update set fecha = excluded.fecha, descripcion = excluded.descripcion,
                registrado_por = excluded.registrado_por, updated_at = now()
            returning id into v_id;
        else
            update public.ed_evaluaciones
            set grupo_id = v_grupo_id, periodo_id = v_periodo_id,
                nombre = trim(p_datos ->> 'nombre'), fecha = (p_datos ->> 'fecha')::date,
                descripcion = nullif(trim(p_datos ->> 'descripcion'), ''),
                activo = coalesce((p_datos ->> 'activo')::boolean, true),
                updated_at = now()
            where id = v_id;
            if not found then raise exception 'La evaluación no existe.'; end if;
        end if;
        return jsonb_build_object('id', v_id);
    elsif p_tipo = 'notas' then
        v_evaluacion_id := nullif(p_datos ->> 'evaluacion_id', '')::uuid;
        if v_evaluacion_id is null or jsonb_typeof(p_datos -> 'registros') is distinct from 'array' then
            raise exception 'La evaluación o la lista de calificaciones no es válida.';
        end if;
        select grupo_id, periodo_id into v_grupo_id, v_periodo_id
        from public.ed_evaluaciones where id = v_evaluacion_id;
        if not found then raise exception 'La evaluación ya no existe.'; end if;
        select nota_minima, nota_maxima into v_minimo, v_maximo
        from public.ed_config where id = 1;
        for v_registro in select value from jsonb_array_elements(p_datos -> 'registros')
        loop
            v_persona_id := nullif(v_registro ->> 'persona_id', '')::uuid;
            v_nota := (v_registro ->> 'nota')::numeric;
            if v_nota < v_minimo or v_nota > v_maximo then
                raise exception 'Las calificaciones deben estar entre % y %.', v_minimo, v_maximo;
            end if;
            if not exists (select 1 from public.ed_matriculas m
                where m.persona_id = v_persona_id and m.grupo_id = v_grupo_id and m.periodo_id = v_periodo_id) then
                raise exception 'La persona no está matriculada en el grupo de esta evaluación.';
            end if;
            insert into public.ed_notas (
                evaluacion_id, persona_id, nota, observacion, registrado_por, updated_at
            ) values (
                v_evaluacion_id, v_persona_id, v_nota,
                nullif(trim(v_registro ->> 'observacion'), ''), p_usuario_id::text, now()
            )
            on conflict (evaluacion_id, persona_id)
            do update set nota = excluded.nota, observacion = excluded.observacion,
                registrado_por = excluded.registrado_por, updated_at = now();
        end loop;
        return jsonb_build_object('guardadas', jsonb_array_length(p_datos -> 'registros'));
    else
        raise exception 'Tipo de operación no reconocido.';
    end if;
end;
$$;

revoke all on function public.ed_cargar(uuid, text) from public;
revoke all on function public.ed_guardar(uuid, text, text, jsonb) from public;
grant execute on function public.ed_cargar(uuid, text) to anon, authenticated;
grant execute on function public.ed_guardar(uuid, text, text, jsonb) to anon, authenticated;

notify pgrst, 'reload schema';

create extension if not exists pgcrypto;

alter table public.inscritos
    add column if not exists genero text,
    add column if not exists foto_perfil_url text;

alter table public.administradores
    add column if not exists foto_perfil_url text;

alter table public.jc_actividades
    add column if not exists fecha_realizacion date,
    add column if not exists min_participantes_por_equipo integer not null default 1;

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

update public.jc_actividades
set fecha_realizacion = fecha_inicio
where fecha_realizacion is null
  and fecha_inicio is not null;

create or replace function public.jc_validar_fecha_actividad()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
    if new.fecha_realizacion is null then
        raise exception 'Toda actividad debe tener una fecha de realización.';
    end if;
    return new;
end;
$$;

drop trigger if exists jc_actividad_fecha_requerida on public.jc_actividades;
create trigger jc_actividad_fecha_requerida
before insert or update on public.jc_actividades
for each row execute function public.jc_validar_fecha_actividad();

create table if not exists public.jc_capitanes (
    inscrito_id text primary key,
    equipo text not null,
    genero text not null check (genero in ('varon', 'mujer')),
    password_hash text not null,
    debe_cambiar_password boolean not null default true,
    intentos_fallidos integer not null default 0,
    bloqueado_hasta timestamptz,
    activo boolean not null default true,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create unique index if not exists jc_capitanes_uno_por_genero_equipo
    on public.jc_capitanes (lower(btrim(equipo)), genero)
    where activo;

create or replace function public.jc_actualizar_equipo_capitan()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
    if coalesce(new.es_staff, false) then
        if exists (select 1 from public.jc_capitanes c where c.inscrito_id = new.id::text) then
            raise exception 'Desactiva el rol de capitán antes de convertir este registro en staff.';
        end if;
        return new;
    end if;
    update public.jc_capitanes
    set equipo = new.equipo, genero = new.genero, updated_at = now()
    where inscrito_id = new.id::text;
    return new;
end;
$$;

drop trigger if exists jc_inscrito_actualizar_equipo_capitan on public.inscritos;
create trigger jc_inscrito_actualizar_equipo_capitan
before update of equipo, genero, es_staff on public.inscritos
for each row execute function public.jc_actualizar_equipo_capitan();

create table if not exists public.jc_capitan_sesiones (
    token_hash text primary key,
    inscrito_id text not null references public.jc_capitanes(inscrito_id) on delete cascade,
    expira_en timestamptz not null,
    created_at timestamptz not null default now()
);

create table if not exists public.jc_capitan_config (
    id text primary key default 'global' check (id = 'global'),
    campos_visibles text[] not null default array['nombre_completo', 'foto_perfil_url'],
    updated_at timestamptz not null default now()
);

insert into public.jc_capitan_config (id)
values ('global')
on conflict (id) do nothing;

create table if not exists public.jc_actividad_participantes (
    actividad_id text not null,
    inscrito_id text not null,
    equipo text not null,
    registrado_por text not null,
    updated_at timestamptz not null default now(),
    primary key (actividad_id, inscrito_id)
);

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

create index if not exists jc_actividad_participantes_equipo_idx
    on public.jc_actividad_participantes (actividad_id, lower(btrim(equipo)));

create table if not exists public.jc_sanciones_diarias (
    id uuid primary key default gen_random_uuid(),
    fecha date not null,
    equipo text not null,
    inscrito_id text not null,
    nombre_persona text not null,
    puntos_negativos numeric not null default 5 check (puntos_negativos >= 0),
    registrado_por text not null,
    created_at timestamptz not null default now(),
    unique (fecha, inscrito_id)
);

create index if not exists jc_sanciones_diarias_fecha_equipo_idx
    on public.jc_sanciones_diarias (fecha, equipo);

create table if not exists public.jc_cronograma_items (
    id uuid primary key default gen_random_uuid(),
    titulo text not null,
    fecha date not null,
    hora_inicio time,
    hora_fin time,
    ubicacion text not null default '',
    descripcion text not null default '',
    orden integer not null default 0,
    updated_by text,
    updated_at timestamptz not null default now()
);

create table if not exists public.jc_cronograma_config (
    id text primary key default 'global' check (id = 'global'),
    visible_portal boolean not null default true,
    updated_at timestamptz not null default now()
);

insert into public.jc_cronograma_config (id)
values ('global')
on conflict (id) do nothing;

create table if not exists public.jc_cronograma_editores (
    admin_id text primary key,
    updated_at timestamptz not null default now()
);

create or replace function public.jc_actualizar_participantes_actividad(p_actividad_id text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_participantes jsonb;
begin
    select coalesce(jsonb_object_agg(equipo, ids), '{}'::jsonb)
    into v_participantes
    from (
        select ap.equipo, jsonb_agg(to_jsonb(ap.inscrito_id) order by i.nombre_completo) as ids
        from public.jc_actividad_participantes ap
        join public.inscritos i on i.id::text = ap.inscrito_id
        where ap.actividad_id = p_actividad_id
          and i.equipo = ap.equipo
          and coalesce(i.es_staff, false) = false
        group by ap.equipo
    ) equipos;

    update public.jc_actividades
    set deporte_config = jsonb_set(
        coalesce(deporte_config, '{}'::jsonb),
        '{participantes}',
        v_participantes,
        true
    )
    where id::text = p_actividad_id;
end;
$$;

do $$
declare
    v_actividad_id text;
begin
    for v_actividad_id in select id::text from public.jc_actividades loop
        perform public.jc_actualizar_participantes_actividad(v_actividad_id);
    end loop;
end;
$$;

create or replace function public.jc_limpiar_roster_inscrito()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_actividad_id text;
begin
    if tg_op = 'UPDATE'
       and new.equipo is not distinct from old.equipo
       and not coalesce(new.es_staff, false) then
        return new;
    end if;

    for v_actividad_id in
        delete from public.jc_actividad_participantes
        where inscrito_id = old.id::text
        returning actividad_id
    loop
        perform public.jc_actualizar_participantes_actividad(v_actividad_id);
    end loop;

    if tg_op = 'DELETE' then return old; end if;
    return new;
end;
$$;

drop trigger if exists jc_inscrito_actualizar_roster on public.inscritos;
create trigger jc_inscrito_actualizar_roster
after update of equipo, es_staff on public.inscritos
for each row execute function public.jc_limpiar_roster_inscrito();

drop trigger if exists jc_inscrito_eliminar_roster on public.inscritos;
create trigger jc_inscrito_eliminar_roster
after delete on public.inscritos
for each row execute function public.jc_limpiar_roster_inscrito();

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

create or replace function public.jc_validar_puntaje_roster()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
    perform public.jc_validar_equipo_actividad(new.actividad_id::text, new.equipo);
    return new;
end;
$$;

create or replace function public.jc_validar_partido_roster()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
    perform public.jc_validar_equipo_actividad(new.actividad_id::text, new.equipo_local);
    perform public.jc_validar_equipo_actividad(new.actividad_id::text, new.equipo_visitante);
    return new;
end;
$$;

create or replace function public.jc_validar_evento_roster()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
    if not exists (
        select 1
        from public.jc_partidos p
        join public.jc_actividad_participantes ap
          on ap.actividad_id = p.actividad_id::text
         and ap.equipo = new.equipo
         and ap.inscrito_id = new.inscrito_id::text
        join public.inscritos i
          on i.id::text = ap.inscrito_id
         and i.equipo = ap.equipo
         and coalesce(i.es_staff, false) = false
        where p.id::text = new.partido_id::text
    ) then
        raise exception 'El participante no está habilitado para esta actividad.';
    end if;
    return new;
end;
$$;

drop trigger if exists jc_puntaje_requiere_participantes on public.jc_puntajes;
create trigger jc_puntaje_requiere_participantes
before insert or update on public.jc_puntajes
for each row execute function public.jc_validar_puntaje_roster();

drop trigger if exists jc_partido_requiere_participantes on public.jc_partidos;
create trigger jc_partido_requiere_participantes
before insert or update on public.jc_partidos
for each row execute function public.jc_validar_partido_roster();

drop trigger if exists jc_evento_requiere_participante_habilitado on public.jc_eventos;
create trigger jc_evento_requiere_participante_habilitado
before insert or update on public.jc_eventos
for each row execute function public.jc_validar_evento_roster();

alter table public.jc_capitanes enable row level security;
alter table public.jc_capitan_sesiones enable row level security;
alter table public.jc_capitan_config enable row level security;
alter table public.jc_actividad_participantes enable row level security;
alter table public.jc_sanciones_diarias enable row level security;
alter table public.jc_cronograma_items enable row level security;
alter table public.jc_cronograma_config enable row level security;
alter table public.jc_cronograma_editores enable row level security;

revoke all on public.jc_capitanes, public.jc_capitan_sesiones,
    public.jc_capitan_config, public.jc_actividad_participantes,
    public.jc_sanciones_diarias, public.jc_cronograma_items, public.jc_cronograma_config,
    public.jc_cronograma_editores from public, anon, authenticated;

create or replace function public.jc_admin_autorizado(
    p_admin_id text,
    p_password_hash text,
    p_permiso text default null
)
returns boolean
language sql
security definer
set search_path = public, pg_temp
as $$
    select exists (
        select 1
        from public.administradores a
        left join public.roles r on r.id = a.rol_id
        where a.id::text = p_admin_id
          and a.password_hash = p_password_hash
          and (
              r.nombre = 'SuperAdmin'
              or a.rol_id is null
              or (p_permiso is not null and coalesce(r.permisos ->> p_permiso, 'false') = 'true')
          )
    );
$$;

create or replace function public.jc_admin_puede_editar_cronograma(
    p_admin_id text,
    p_password_hash text
)
returns boolean
language sql
security definer
set search_path = public, pg_temp
as $$
    select exists (
        select 1
        from public.administradores a
        left join public.roles r on r.id = a.rol_id
        where a.id::text = p_admin_id
          and a.password_hash = p_password_hash
          and (
              r.nombre = 'SuperAdmin'
              or a.rol_id is null
              or exists (
                  select 1 from public.jc_cronograma_editores e
                  where e.admin_id = a.id::text
              )
          )
    );
$$;

create or replace function public.jc_capitan_requiere_password(p_ci text)
returns boolean
language sql
security definer
set search_path = public, pg_temp
as $$
    select exists (
        select 1
        from public.jc_capitanes c
        join public.inscritos i on i.id::text = c.inscrito_id
        where lower(btrim(i.ci)) = lower(btrim(p_ci))
          and c.activo
    );
$$;

create or replace function public.jc_capitan_login(p_ci text, p_password text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
    v_capitan public.jc_capitanes%rowtype;
    v_token text;
begin
    select c.* into v_capitan
    from public.jc_capitanes c
    join public.inscritos i on i.id::text = c.inscrito_id
    where lower(btrim(i.ci)) = lower(btrim(p_ci))
      and c.activo
    for update of c;

    if not found or v_capitan.bloqueado_hasta > now() then
        return jsonb_build_object('error', 'Credenciales inválidas o acceso temporalmente bloqueado.');
    end if;

    if crypt(coalesce(p_password, ''), v_capitan.password_hash) <> v_capitan.password_hash then
        update public.jc_capitanes
        set intentos_fallidos = intentos_fallidos + 1,
            bloqueado_hasta = case
                when intentos_fallidos + 1 >= 5 then now() + interval '15 minutes'
                else null
            end,
            updated_at = now()
        where inscrito_id = v_capitan.inscrito_id;
        return jsonb_build_object('error', 'Credenciales inválidas o acceso temporalmente bloqueado.');
    end if;

    update public.jc_capitanes
    set intentos_fallidos = 0, bloqueado_hasta = null, updated_at = now()
    where inscrito_id = v_capitan.inscrito_id;

    v_token := encode(gen_random_bytes(32), 'hex');
    insert into public.jc_capitan_sesiones (token_hash, inscrito_id, expira_en)
    values (encode(digest(v_token, 'sha256'), 'hex'), v_capitan.inscrito_id, now() + interval '12 hours');

    return jsonb_build_object(
        'token', v_token,
        'inscrito_id', v_capitan.inscrito_id,
        'nombre', (select i.nombre_completo from public.inscritos i where i.id::text = v_capitan.inscrito_id),
        'equipo', (select i.equipo from public.inscritos i where i.id::text = v_capitan.inscrito_id),
        'debe_cambiar_password', v_capitan.debe_cambiar_password
    );
end;
$$;

create or replace function public.jc_capitan_cambiar_password(p_token text, p_password_nueva text)
returns boolean
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
    v_inscrito_id text;
begin
    if length(coalesce(p_password_nueva, '')) < 10
       or p_password_nueva !~ '[A-Za-z]'
       or p_password_nueva !~ '[0-9]' then
        raise exception 'La contraseña debe tener al menos 10 caracteres, una letra y un número.';
    end if;

    select s.inscrito_id into v_inscrito_id
    from public.jc_capitan_sesiones s
    where s.token_hash = encode(digest(coalesce(p_token, ''), 'sha256'), 'hex')
      and s.expira_en > now();
    if not found then
        raise exception 'La sesión expiró. Ingresa nuevamente.';
    end if;

    update public.jc_capitanes
    set password_hash = crypt(p_password_nueva, gen_salt('bf')),
        debe_cambiar_password = false,
        intentos_fallidos = 0,
        bloqueado_hasta = null,
        updated_at = now()
    where inscrito_id = v_inscrito_id and activo;
    if not found then
        raise exception 'La cuenta de capitán está deshabilitada.';
    end if;
    return true;
end;
$$;

create or replace function public.jc_capitan_guardar_sesion(p_token text)
returns table (inscrito_id text, equipo text)
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
begin
    return query
    select c.inscrito_id, i.equipo
    from public.jc_capitan_sesiones s
    join public.jc_capitanes c on c.inscrito_id = s.inscrito_id and c.activo
    join public.inscritos i on i.id::text = c.inscrito_id
    where s.token_hash = encode(digest(coalesce(p_token, ''), 'sha256'), 'hex')
      and s.expira_en > now()
      and not c.debe_cambiar_password;
    if not found then
        raise exception 'La sesión expiró o debes cambiar tu contraseña.';
    end if;
end;
$$;

create or replace function public.jc_capitan_cerrar_sesion(p_token text)
returns boolean
language sql
security definer
set search_path = public, extensions, pg_temp
as $$
    delete from public.jc_capitan_sesiones
    where token_hash = encode(digest(coalesce(p_token, ''), 'sha256'), 'hex')
    returning true;
$$;

create or replace function public.jc_capitan_equipo(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_equipo text;
    v_campos text[];
    v_resultado jsonb;
begin
    select s.equipo into v_equipo from public.jc_capitan_guardar_sesion(p_token) s;
    select campos_visibles into v_campos from public.jc_capitan_config where id = 'global';
    select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'id', i.id,
        'nombre_completo', i.nombre_completo,
        'foto_perfil_url', case when 'foto_perfil_url' = any(v_campos) then i.foto_perfil_url end,
        'telefono', case when 'telefono' = any(v_campos) then i.telefono end,
        'celula', case when 'celula' = any(v_campos) then i.celula end,
        'fecha_nacimiento', case when 'fecha_nacimiento' = any(v_campos) then i.fecha_nacimiento end,
        'talla_polera', case when 'talla_polera' = any(v_campos) then i.talla_polera end,
        'actividad_favorita', case when 'actividad_favorita' = any(v_campos) then i.actividad_favorita end,
        'habilidad_especial', case when 'habilidad_especial' = any(v_campos) then i.habilidad_especial end
    )) order by i.nombre_completo), '[]'::jsonb) into v_resultado
    from public.inscritos i
    where i.equipo = v_equipo
      and coalesce(i.es_staff, false) = false;
    return jsonb_build_object('equipo', v_equipo, 'miembros', v_resultado);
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
    select s.equipo into v_equipo from public.jc_capitan_guardar_sesion(p_token) s;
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
    ) order by a.fecha_realizacion, a.nombre), '[]'::jsonb) into v_resultado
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

    if (select count(distinct ids.value) from unnest(p_inscritos_ids) as ids(value)) <> cardinality(p_inscritos_ids) then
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

create or replace function public.jc_capitan_actualizar_foto(p_token text, p_foto_url text)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_inscrito_id text;
begin
    select s.inscrito_id into v_inscrito_id from public.jc_capitan_guardar_sesion(p_token) s;
    if p_foto_url !~ '^https://[^[:space:]]+$' then
        raise exception 'La dirección de la foto no es válida.';
    end if;
    update public.inscritos set foto_perfil_url = p_foto_url where id::text = v_inscrito_id;
    return found;
end;
$$;

create or replace function public.jc_admin_listar_capitanes(p_admin_id text, p_password_hash text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_resultado jsonb;
begin
    if not public.jc_admin_autorizado(p_admin_id, p_password_hash, 'capitanes') then
        raise exception 'No tienes permiso para gestionar capitanes.';
    end if;
    select coalesce(jsonb_agg(jsonb_build_object(
        'id', i.id, 'nombre_completo', i.nombre_completo, 'ci', i.ci,
        'equipo', i.equipo, 'genero', i.genero, 'es_staff', i.es_staff,
        'foto_perfil_url', i.foto_perfil_url, 'es_capitan', c.inscrito_id is not null,
        'capitan_activo', coalesce(c.activo, false),
        'debe_cambiar_password', coalesce(c.debe_cambiar_password, false)
    ) order by i.equipo, i.nombre_completo), '[]'::jsonb) into v_resultado
    from public.inscritos i
    left join public.jc_capitanes c on c.inscrito_id = i.id::text;
    return v_resultado;
end;
$$;

create or replace function public.jc_admin_configurar_capitan(
    p_admin_id text,
    p_password_hash text,
    p_inscrito_id text,
    p_habilitado boolean
)
returns boolean
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
    v_inscrito public.inscritos%rowtype;
begin
    if not public.jc_admin_autorizado(p_admin_id, p_password_hash, 'capitanes') then
        raise exception 'No tienes permiso para gestionar capitanes.';
    end if;
    if not p_habilitado then
        delete from public.jc_capitanes where inscrito_id = p_inscrito_id;
        return true;
    end if;

    select * into v_inscrito from public.inscritos where id::text = p_inscrito_id;
    if not found then raise exception 'No se encontró el campamentista.'; end if;
    if coalesce(v_inscrito.es_staff, false) or coalesce(v_inscrito.equipo, 'Sin Asignar') = 'Sin Asignar' then
        raise exception 'El capitán debe ser campamentista y pertenecer a un equipo.';
    end if;
    if v_inscrito.genero not in ('varon', 'mujer') then
        raise exception 'Registra el género como varón o mujer antes de asignar el capitán.';
    end if;

    insert into public.jc_capitanes (inscrito_id, equipo, genero, password_hash)
    values (v_inscrito.id::text, v_inscrito.equipo, v_inscrito.genero, crypt(btrim(v_inscrito.ci), gen_salt('bf')))
    on conflict (inscrito_id) do update
    set equipo = excluded.equipo,
        genero = excluded.genero,
        activo = true,
        password_hash = case when jc_capitanes.activo then jc_capitanes.password_hash else excluded.password_hash end,
        debe_cambiar_password = case when jc_capitanes.activo then jc_capitanes.debe_cambiar_password else true end,
        updated_at = now();
    return true;
end;
$$;

create or replace function public.jc_admin_restablecer_password_capitan(
    p_admin_id text,
    p_password_hash text,
    p_inscrito_id text
)
returns boolean
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
    v_ci text;
begin
    if not public.jc_admin_autorizado(p_admin_id, p_password_hash, 'capitanes') then
        raise exception 'No tienes permiso para restablecer contraseñas.';
    end if;
    select i.ci into v_ci
    from public.inscritos i join public.jc_capitanes c on c.inscrito_id = i.id::text
    where i.id::text = p_inscrito_id and c.activo;
    if not found then raise exception 'No se encontró un capitán activo.'; end if;
    update public.jc_capitanes
    set password_hash = crypt(btrim(v_ci), gen_salt('bf')),
        debe_cambiar_password = true,
        intentos_fallidos = 0,
        bloqueado_hasta = null,
        updated_at = now()
    where inscrito_id = p_inscrito_id;
    delete from public.jc_capitan_sesiones where inscrito_id = p_inscrito_id;
    return true;
end;
$$;

create or replace function public.jc_admin_guardar_campos_capitan(
    p_admin_id text,
    p_password_hash text,
    p_campos text[]
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_permitidos constant text[] := array[
        'foto_perfil_url', 'telefono', 'celula', 'fecha_nacimiento',
        'talla_polera', 'actividad_favorita', 'habilidad_especial'
    ];
begin
    if not public.jc_admin_autorizado(p_admin_id, p_password_hash, 'capitanes') then
        raise exception 'No tienes permiso para configurar los datos visibles.';
    end if;
    if exists (select 1 from unnest(coalesce(p_campos, array[]::text[])) as campos(campo) where not campo = any(v_permitidos)) then
        raise exception 'La configuración incluye un campo no permitido.';
    end if;
    update public.jc_capitan_config
    set campos_visibles = coalesce(p_campos, array[]::text[]), updated_at = now()
    where id = 'global';
    return true;
end;
$$;

create or replace function public.jc_admin_config_capitan(p_admin_id text, p_password_hash text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
    if not public.jc_admin_autorizado(p_admin_id, p_password_hash, 'capitanes') then
        raise exception 'No tienes permiso para consultar esta configuración.';
    end if;
    return (select to_jsonb(c) from public.jc_capitan_config c where c.id = 'global');
end;
$$;

create or replace function public.jc_admin_listar_participantes(p_admin_id text, p_password_hash text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_resultado jsonb;
begin
    if not public.jc_admin_autorizado(p_admin_id, p_password_hash, 'competencias') then
        raise exception 'No tienes permiso para gestionar participantes.';
    end if;
    select coalesce(jsonb_agg(jsonb_build_object(
        'actividad_id', ap.actividad_id,
        'inscrito_id', ap.inscrito_id,
        'equipo', ap.equipo,
        'nombre_completo', i.nombre_completo
    ) order by ap.equipo, i.nombre_completo), '[]'::jsonb) into v_resultado
    from public.jc_actividad_participantes ap
    join public.inscritos i on i.id::text = ap.inscrito_id;
    return v_resultado;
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
    ) then raise exception 'Hay participantes que no pertenecen a este equipo.'; end if;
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

create or replace function public.jc_admin_sanciones_diarias(
    p_admin_id text,
    p_password_hash text,
    p_fecha date default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_resultado jsonb;
begin
    if not public.jc_admin_autorizado(p_admin_id, p_password_hash, 'competencias') then
        raise exception 'No tienes permiso para consultar sanciones diarias.';
    end if;
    select coalesce(jsonb_agg(jsonb_build_object(
        'id', s.id,
        'fecha', s.fecha,
        'equipo', s.equipo,
        'inscrito_id', s.inscrito_id,
        'nombre_persona', s.nombre_persona,
        'puntos_negativos', s.puntos_negativos,
        'registrado_por', s.registrado_por
    ) order by s.equipo, s.nombre_persona), '[]'::jsonb)
    into v_resultado
    from public.jc_sanciones_diarias s
    where p_fecha is null or s.fecha = p_fecha;
    return v_resultado;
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
    if (select count(distinct ids.value) from unnest(coalesce(p_inscritos_ids, array[]::text[])) as ids(value))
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

create or replace function public.jc_admin_guardar_cronograma_item(
    p_admin_id text,
    p_password_hash text,
    p_id text,
    p_titulo text,
    p_fecha date,
    p_hora_inicio time,
    p_hora_fin time,
    p_ubicacion text,
    p_descripcion text,
    p_orden integer
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_id uuid;
    v_row public.jc_cronograma_items%rowtype;
begin
    if not public.jc_admin_puede_editar_cronograma(p_admin_id, p_password_hash) then
        raise exception 'No tienes permiso para editar el cronograma.';
    end if;
    if nullif(btrim(p_titulo), '') is null or p_fecha is null then
        raise exception 'El título y la fecha son obligatorios.';
    end if;
    if p_hora_inicio is not null and p_hora_fin is not null and p_hora_fin <= p_hora_inicio then
        raise exception 'La hora final debe ser posterior a la hora de inicio.';
    end if;
    if p_id is null or p_id = '' then
        insert into public.jc_cronograma_items
            (titulo, fecha, hora_inicio, hora_fin, ubicacion, descripcion, orden, updated_by)
        values (btrim(p_titulo), p_fecha, p_hora_inicio, p_hora_fin,
            coalesce(p_ubicacion, ''), coalesce(p_descripcion, ''), coalesce(p_orden, 0), p_admin_id)
        returning * into v_row;
    else
        update public.jc_cronograma_items
        set titulo = btrim(p_titulo), fecha = p_fecha, hora_inicio = p_hora_inicio,
            hora_fin = p_hora_fin, ubicacion = coalesce(p_ubicacion, ''),
            descripcion = coalesce(p_descripcion, ''), orden = coalesce(p_orden, 0),
            updated_by = p_admin_id, updated_at = now()
        where id = p_id::uuid returning * into v_row;
        if not found then raise exception 'No se encontró el elemento del cronograma.'; end if;
    end if;
    return to_jsonb(v_row);
end;
$$;

create or replace function public.jc_admin_eliminar_cronograma_item(
    p_admin_id text, p_password_hash text, p_id text
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
    if not public.jc_admin_puede_editar_cronograma(p_admin_id, p_password_hash) then
        raise exception 'No tienes permiso para editar el cronograma.';
    end if;
    delete from public.jc_cronograma_items where id = p_id::uuid;
    return found;
end;
$$;

create or replace function public.jc_admin_cronograma(p_admin_id text, p_password_hash text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
    if not public.jc_admin_puede_editar_cronograma(p_admin_id, p_password_hash) then
        raise exception 'No tienes permiso para administrar el cronograma.';
    end if;
    return jsonb_build_object(
        'items', coalesce((select jsonb_agg(to_jsonb(i) order by i.fecha, i.orden, i.hora_inicio)
            from public.jc_cronograma_items i), '[]'::jsonb),
        'visible_portal', (select c.visible_portal from public.jc_cronograma_config c where c.id = 'global'),
        'editores', coalesce((select jsonb_agg(e.admin_id) from public.jc_cronograma_editores e), '[]'::jsonb)
    );
end;
$$;

create or replace function public.jc_admin_guardar_cronograma_config(
    p_admin_id text, p_password_hash text, p_visible boolean
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
    if not public.jc_admin_autorizado(p_admin_id, p_password_hash, null) then
        raise exception 'Solo SuperAdmin puede cambiar la visibilidad del cronograma.';
    end if;
    update public.jc_cronograma_config
    set visible_portal = p_visible, updated_at = now()
    where id = 'global';
    return true;
end;
$$;

create or replace function public.jc_admin_guardar_editores_cronograma(
    p_admin_id text, p_password_hash text, p_admins text[]
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
    if not public.jc_admin_autorizado(p_admin_id, p_password_hash, null) then
        raise exception 'Solo SuperAdmin puede elegir editores del cronograma.';
    end if;
    delete from public.jc_cronograma_editores;
    insert into public.jc_cronograma_editores (admin_id)
    select distinct a.id::text
    from public.administradores a
    join unnest(coalesce(p_admins, array[]::text[])) as selected(id) on a.id::text = selected.id
    where a.id::text <> p_admin_id;
    return true;
end;
$$;

create or replace function public.jc_cronograma_publico()
returns jsonb
language sql
security definer
set search_path = public, pg_temp
as $$
    select case when c.visible_portal then coalesce((
        select jsonb_agg(jsonb_build_object(
            'id', i.id, 'titulo', i.titulo, 'fecha', i.fecha, 'hora_inicio', i.hora_inicio,
            'hora_fin', i.hora_fin, 'ubicacion', i.ubicacion, 'descripcion', i.descripcion
        ) order by i.fecha, i.orden, i.hora_inicio)
        from public.jc_cronograma_items i
    ), '[]'::jsonb) else '[]'::jsonb end
    from public.jc_cronograma_config c
    where c.id = 'global';
$$;

revoke all on function public.jc_admin_autorizado(text, text, text) from public, anon, authenticated;
revoke all on function public.jc_admin_puede_editar_cronograma(text, text) from public, anon, authenticated;
revoke all on function public.jc_capitan_guardar_sesion(text) from public, anon, authenticated;
revoke all on function public.jc_validar_equipo_actividad(text, text) from public, anon, authenticated;
revoke all on function public.jc_actualizar_participantes_actividad(text) from public, anon, authenticated;

grant execute on function public.jc_capitan_requiere_password(text) to anon, authenticated;
grant execute on function public.jc_capitan_login(text, text) to anon, authenticated;
grant execute on function public.jc_capitan_cambiar_password(text, text) to anon, authenticated;
grant execute on function public.jc_capitan_cerrar_sesion(text) to anon, authenticated;
grant execute on function public.jc_capitan_equipo(text) to anon, authenticated;
grant execute on function public.jc_capitan_actividades(text) to anon, authenticated;
grant execute on function public.jc_capitan_guardar_participantes(text, text, text[]) to anon, authenticated;
grant execute on function public.jc_capitan_actualizar_foto(text, text) to anon, authenticated;
grant execute on function public.jc_admin_listar_capitanes(text, text) to anon, authenticated;
grant execute on function public.jc_admin_configurar_capitan(text, text, text, boolean) to anon, authenticated;
grant execute on function public.jc_admin_restablecer_password_capitan(text, text, text) to anon, authenticated;
grant execute on function public.jc_admin_guardar_campos_capitan(text, text, text[]) to anon, authenticated;
grant execute on function public.jc_admin_config_capitan(text, text) to anon, authenticated;
grant execute on function public.jc_admin_listar_participantes(text, text) to anon, authenticated;
grant execute on function public.jc_admin_guardar_participantes(text, text, text, text, text[]) to anon, authenticated;
grant execute on function public.jc_admin_sanciones_diarias(text, text, date) to anon, authenticated;
grant execute on function public.jc_admin_guardar_sanciones_diarias(text, text, date, text[], numeric) to anon, authenticated;
grant execute on function public.jc_admin_guardar_cronograma_item(text, text, text, text, date, time, time, text, text, integer) to anon, authenticated;
grant execute on function public.jc_admin_eliminar_cronograma_item(text, text, text) to anon, authenticated;
grant execute on function public.jc_admin_cronograma(text, text) to anon, authenticated;
grant execute on function public.jc_admin_guardar_cronograma_config(text, text, boolean) to anon, authenticated;
grant execute on function public.jc_admin_guardar_editores_cronograma(text, text, text[]) to anon, authenticated;
grant execute on function public.jc_cronograma_publico() to anon, authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('jc-profile-photos', 'jc-profile-photos', true, 3145728, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists jc_profile_photos_upload on storage.objects;
create policy jc_profile_photos_upload
on storage.objects for insert to anon, authenticated
with check (bucket_id = 'jc-profile-photos');

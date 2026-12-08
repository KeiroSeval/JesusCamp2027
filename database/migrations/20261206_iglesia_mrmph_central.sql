create extension if not exists pgcrypto;

create table if not exists public.im_usuarios (
    id uuid primary key default gen_random_uuid(),
    nombre text not null check (length(trim(nombre)) > 0),
    usuario text not null unique check (length(trim(usuario)) > 0),
    password_hash text not null,
    telefono text,
    activo boolean not null default true,
    es_admin_central boolean not null default false,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create table if not exists public.im_proyectos (
    clave text primary key check (clave ~ '^[a-z0-9][a-z0-9_-]*$'),
    nombre text not null check (length(trim(nombre)) > 0),
    ruta_url text not null,
    descripcion text,
    activo boolean not null default true,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

insert into public.im_proyectos (clave, nombre, ruta_url, descripcion)
values
    ('jc2027', 'JC2027', '../admin.html', 'Primer proyecto de la iglesia: organización del campamento.'),
    ('escuela_discipulado', 'Escuela de discipulado', '../escuela-discipulado/index.html',
        'Clases, asistencia y calificaciones de formación cristiana.')
on conflict (clave) do update
set nombre = excluded.nombre, ruta_url = excluded.ruta_url, descripcion = excluded.descripcion,
    updated_at = now();

do $$
begin
    if exists (
        select 1
        from public.administradores a
        join public.im_usuarios u on u.usuario = a.usuario
        where u.password_hash <> a.password_hash
    ) then
        raise exception 'Hay usuarios repetidos entre proyectos con contraseñas distintas. Resuélvelos antes de centralizar las cuentas.';
    end if;
end;
$$;

create table if not exists public.im_accesos (
    id uuid primary key default gen_random_uuid(),
    usuario_id uuid not null references public.im_usuarios(id) on delete cascade,
    proyecto_clave text not null references public.im_proyectos(clave) on delete cascade,
    rol_codigo text not null default 'admin',
    rol_local_id text,
    created_at timestamptz not null default now(),
    unique (usuario_id, proyecto_clave)
);

create index if not exists im_accesos_proyecto_usuario_idx
    on public.im_accesos (proyecto_clave, usuario_id);

alter table public.administradores
    add column if not exists im_usuario_id uuid references public.im_usuarios(id) on delete set null;

create unique index if not exists administradores_im_usuario_id_unique
    on public.administradores (im_usuario_id)
    where im_usuario_id is not null;

insert into public.im_usuarios (nombre, usuario, password_hash, telefono, es_admin_central)
select a.nombre, a.usuario, a.password_hash, a.telefono,
       (a.rol_id is null or r.nombre = 'SuperAdmin')
from public.administradores a
left join public.roles r on r.id = a.rol_id
on conflict (usuario) do update
set nombre = excluded.nombre,
    password_hash = excluded.password_hash,
    telefono = excluded.telefono,
    es_admin_central = public.im_usuarios.es_admin_central or excluded.es_admin_central,
    updated_at = now();

update public.administradores a
set im_usuario_id = u.id
from public.im_usuarios u
where u.usuario = a.usuario
  and a.im_usuario_id is distinct from u.id;

update public.im_usuarios
set es_admin_central = true
where id = (
    select u.id from public.im_usuarios u
    order by u.created_at, u.id
    limit 1
)
and not exists (select 1 from public.im_usuarios where activo and es_admin_central);

insert into public.im_accesos (usuario_id, proyecto_clave, rol_codigo, rol_local_id)
select a.im_usuario_id, 'jc2027',
       case when a.rol_id is null or r.nombre = 'SuperAdmin' then 'superadmin' else 'admin' end,
       a.rol_id::text
from public.administradores a
left join public.roles r on r.id = a.rol_id
where a.im_usuario_id is not null
on conflict (usuario_id, proyecto_clave) do update
set rol_codigo = excluded.rol_codigo,
    rol_local_id = excluded.rol_local_id;

create or replace function public.im_sincronizar_administrador_jc()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
    if tg_op = 'DELETE' then
        delete from public.im_accesos
        where proyecto_clave = 'jc2027'
          and usuario_id = coalesce(
              old.im_usuario_id,
              (select u.id from public.im_usuarios u where u.usuario = old.usuario)
          );
        return old;
    end if;

    if new.im_usuario_id is not null then
        update public.im_usuarios
        set nombre = new.nombre,
            usuario = new.usuario,
            password_hash = new.password_hash,
            telefono = new.telefono,
            activo = true,
            updated_at = now()
        where id = new.im_usuario_id
        returning id into new.im_usuario_id;
    end if;

    if new.im_usuario_id is null then
        insert into public.im_usuarios (nombre, usuario, password_hash, telefono)
        values (new.nombre, new.usuario, new.password_hash, new.telefono)
        on conflict (usuario) do update
        set nombre = excluded.nombre,
            password_hash = excluded.password_hash,
            telefono = excluded.telefono,
            activo = true,
            updated_at = now()
        where public.im_usuarios.password_hash = excluded.password_hash
        returning id into new.im_usuario_id;
        if new.im_usuario_id is null then
            raise exception 'Ya existe una cuenta central con ese usuario y otra contraseña.';
        end if;
    end if;

    insert into public.im_accesos (usuario_id, proyecto_clave, rol_codigo, rol_local_id)
    values (
        new.im_usuario_id,
        'jc2027',
        case when new.rol_id is null then 'superadmin' else 'admin' end,
        new.rol_id::text
    )
    on conflict (usuario_id, proyecto_clave) do update
    set rol_codigo = excluded.rol_codigo,
        rol_local_id = excluded.rol_local_id;

    return new;
end;
$$;

drop trigger if exists im_sincronizar_administrador_jc on public.administradores;
create trigger im_sincronizar_administrador_jc
before insert or update or delete on public.administradores
for each row execute function public.im_sincronizar_administrador_jc();

alter table public.im_usuarios enable row level security;
alter table public.im_proyectos enable row level security;
alter table public.im_accesos enable row level security;
revoke all on public.im_usuarios, public.im_proyectos, public.im_accesos from public, anon, authenticated;

create or replace function public.im_login(p_usuario text, p_password_hash text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_usuario public.im_usuarios%rowtype;
begin
    select * into v_usuario
    from public.im_usuarios u
    where u.usuario = trim(p_usuario)
      and u.password_hash = p_password_hash
      and u.activo;
    if not found then raise exception 'Usuario o contraseña incorrectos.'; end if;

    return jsonb_build_object(
        'id', v_usuario.id,
        'nombre', v_usuario.nombre,
        'usuario', v_usuario.usuario,
        'telefono', v_usuario.telefono,
        'central_admin', v_usuario.es_admin_central,
        'accesos', coalesce((
            select jsonb_agg(jsonb_build_object(
                'proyecto_clave', a.proyecto_clave,
                'proyecto_nombre', p.nombre,
                'ruta_url', p.ruta_url,
                'rol_codigo', a.rol_codigo,
                'rol_local_id', a.rol_local_id
            ) order by p.nombre)
            from public.im_accesos a
            join public.im_proyectos p on p.clave = a.proyecto_clave
            where a.usuario_id = v_usuario.id and p.activo
        ), '[]'::jsonb)
    );
end;
$$;

create or replace function public.im_esta_autorizado(
    p_usuario_id uuid,
    p_password_hash text,
    p_proyecto_clave text,
    p_rol_codigo text default null
)
returns boolean
language sql
security definer
set search_path = public, pg_temp
as $$
    select exists (
        select 1
        from public.im_usuarios u
        join public.im_accesos a on a.usuario_id = u.id
        join public.im_proyectos p on p.clave = a.proyecto_clave
        where u.id = p_usuario_id
          and u.password_hash = p_password_hash
          and u.activo
          and p.activo
          and a.proyecto_clave = p_proyecto_clave
          and (
              p_rol_codigo is null
              or a.rol_codigo = p_rol_codigo
              or u.es_admin_central
          )
    );
$$;

create or replace function public.im_cargar_central(p_usuario_id uuid, p_password_hash text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
    if not exists (
        select 1 from public.im_usuarios
        where id = p_usuario_id and password_hash = p_password_hash
          and activo and es_admin_central
    ) then
        raise exception 'No tienes permiso para administrar Iglesia MRMPH.';
    end if;

    return jsonb_build_object(
        'proyectos', coalesce((
            select jsonb_agg(to_jsonb(p) order by p.nombre)
            from public.im_proyectos p
        ), '[]'::jsonb),
        'usuarios', coalesce((
            select jsonb_agg(jsonb_build_object(
                'id', u.id,
                'nombre', u.nombre,
                'usuario', u.usuario,
                'telefono', u.telefono,
                'activo', u.activo,
                'central_admin', u.es_admin_central,
                'accesos', coalesce((
                    select jsonb_agg(jsonb_build_object(
                        'proyecto_clave', a.proyecto_clave,
                        'rol_codigo', a.rol_codigo,
                        'rol_local_id', a.rol_local_id
                    ) order by a.proyecto_clave)
                    from public.im_accesos a where a.usuario_id = u.id
                ), '[]'::jsonb)
            ) order by u.nombre)
            from public.im_usuarios u
        ), '[]'::jsonb),
        'roles_jc', coalesce((
            select jsonb_agg(jsonb_build_object('id', r.id::text, 'nombre', r.nombre) order by r.nombre)
            from public.roles r
            where r.nombre <> 'SuperAdmin'
        ), '[]'::jsonb)
    );
end;
$$;

create or replace function public.im_guardar_proyecto(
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
    v_clave text;
begin
    if not exists (
        select 1 from public.im_usuarios
        where id = p_usuario_id and password_hash = p_password_hash
          and activo and es_admin_central
    ) then
        raise exception 'No tienes permiso para registrar proyectos.';
    end if;
    v_clave := lower(trim(p_datos ->> 'clave'));
    if v_clave is null or v_clave !~ '^[a-z0-9][a-z0-9_-]*$'
       or nullif(trim(p_datos ->> 'nombre'), '') is null
       or nullif(trim(p_datos ->> 'ruta_url'), '') is null
       or trim(p_datos ->> 'ruta_url') !~ '^(https://|/|\./|\.\./)' then
        raise exception 'Completa una clave válida, el nombre y la URL del proyecto.';
    end if;
    insert into public.im_proyectos (clave, nombre, ruta_url, descripcion, activo)
    values (v_clave, trim(p_datos ->> 'nombre'), trim(p_datos ->> 'ruta_url'),
        nullif(trim(p_datos ->> 'descripcion'), ''), true);
    return jsonb_build_object('clave', v_clave);
end;
$$;

create or replace function public.im_guardar_usuario_central(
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
    v_access jsonb;
    v_project text;
    v_role text;
    v_local_role text;
    v_role_id public.administradores.rol_id%type;
    v_password text;
    v_jc_access boolean := false;
begin
    if not exists (
        select 1 from public.im_usuarios
        where id = p_usuario_id and password_hash = p_password_hash
          and activo and es_admin_central
    ) then
        raise exception 'No tienes permiso para administrar estas cuentas.';
    end if;
    if jsonb_typeof(p_datos) is distinct from 'object'
       or jsonb_typeof(p_datos -> 'accesos') is distinct from 'array' then
        raise exception 'Los datos del administrador no son válidos.';
    end if;

    v_id := nullif(p_datos ->> 'id', '')::uuid;
    v_password := nullif(p_datos ->> 'password_hash', '');
    if nullif(trim(p_datos ->> 'nombre'), '') is null
       or nullif(trim(p_datos ->> 'usuario'), '') is null then
        raise exception 'El nombre y el usuario son obligatorios.';
    end if;
    if v_password is not null and v_password !~ '^[a-f0-9]{64}$' then
        raise exception 'La contraseña nueva no tiene un formato válido.';
    end if;

    if v_id is null then
        if v_password is null or v_password !~ '^[a-f0-9]{64}$' then
            raise exception 'Define una contraseña válida para la cuenta nueva.';
        end if;
        insert into public.im_usuarios (nombre, usuario, password_hash, telefono, activo, es_admin_central)
        values (trim(p_datos ->> 'nombre'), trim(p_datos ->> 'usuario'), v_password,
            nullif(trim(p_datos ->> 'telefono'), ''),
            coalesce((p_datos ->> 'activo')::boolean, true),
            coalesce((p_datos ->> 'central_admin')::boolean, false))
        returning id into v_id;
    else
        update public.im_usuarios
        set nombre = trim(p_datos ->> 'nombre'),
            usuario = trim(p_datos ->> 'usuario'),
            password_hash = coalesce(v_password, password_hash),
            telefono = nullif(trim(p_datos ->> 'telefono'), ''),
            activo = coalesce((p_datos ->> 'activo')::boolean, true),
            es_admin_central = coalesce((p_datos ->> 'central_admin')::boolean, false),
            updated_at = now()
        where id = v_id;
        if not found then raise exception 'La cuenta no existe.'; end if;
    end if;

    delete from public.im_accesos where usuario_id = v_id;
    for v_access in select value from jsonb_array_elements(p_datos -> 'accesos')
    loop
        v_project := v_access ->> 'proyecto_clave';
        v_role := coalesce(nullif(v_access ->> 'rol_codigo', ''), 'admin');
        v_local_role := nullif(v_access ->> 'rol_local_id', '');
        if not exists (select 1 from public.im_proyectos p where p.clave = v_project and p.activo) then
            raise exception 'El proyecto solicitado no existe o está inactivo.';
        end if;
        if v_project = 'jc2027' then
            v_jc_access := true;
            if v_local_role is not null then
                select r.id into v_role_id from public.roles r where r.id::text = v_local_role;
                if not found then raise exception 'El rol seleccionado de JC2027 no existe.'; end if;
            else
                v_role_id := null;
                v_role := 'superadmin';
            end if;
        else
            insert into public.im_accesos (usuario_id, proyecto_clave, rol_codigo)
            values (v_id, v_project, v_role);
        end if;
    end loop;

    if v_jc_access and nullif(trim(p_datos ->> 'telefono'), '') is null then
        raise exception 'El teléfono es obligatorio para dar acceso a JC2027.';
    end if;

    if coalesce((p_datos ->> 'activo')::boolean, true) and v_jc_access then
        if exists (select 1 from public.administradores a where a.im_usuario_id = v_id) then
            update public.administradores
            set nombre = trim(p_datos ->> 'nombre'),
                usuario = trim(p_datos ->> 'usuario'),
                password_hash = coalesce(v_password, password_hash),
                telefono = nullif(trim(p_datos ->> 'telefono'), ''),
                rol_id = v_role_id
            where im_usuario_id = v_id;
        else
            insert into public.administradores (
                nombre, usuario, password_hash, telefono, rol_id, im_usuario_id
            ) values (
                trim(p_datos ->> 'nombre'), trim(p_datos ->> 'usuario'),
                (select u.password_hash from public.im_usuarios u where u.id = v_id),
                nullif(trim(p_datos ->> 'telefono'), ''), v_role_id, v_id
            );
        end if;
    else
        delete from public.administradores where im_usuario_id = v_id;
    end if;

    if not exists (select 1 from public.im_usuarios where activo and es_admin_central) then
        raise exception 'Debe permanecer al menos un administrador central activo.';
    end if;
    return jsonb_build_object('id', v_id);
end;
$$;

create or replace function public.im_crear_usuario_desde_proyecto(
    p_usuario_id uuid,
    p_password_hash text,
    p_proyecto_clave text,
    p_datos jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_new_id uuid;
    v_role text;
begin
    if p_proyecto_clave = 'jc2027' then
        raise exception 'Para crear una cuenta de JC2027, usa la gestión administrativa de JC2027.';
    end if;
    if not public.im_esta_autorizado(p_usuario_id, p_password_hash, p_proyecto_clave, 'admin')
       and not exists (
           select 1 from public.im_usuarios u
           where u.id = p_usuario_id and u.password_hash = p_password_hash
             and u.activo and u.es_admin_central
       ) then
        raise exception 'Solo un administrador del proyecto puede crear cuentas.';
    end if;
    if not exists (select 1 from public.im_proyectos p where p.clave = p_proyecto_clave and p.activo) then
        raise exception 'El proyecto no está disponible.';
    end if;
    if nullif(trim(p_datos ->> 'nombre'), '') is null
       or nullif(trim(p_datos ->> 'usuario'), '') is null
       or coalesce(p_datos ->> 'password_hash', '') !~ '^[a-f0-9]{64}$' then
        raise exception 'Completa nombre, usuario y contraseña.';
    end if;
    v_role := coalesce(nullif(p_datos ->> 'rol_codigo', ''), 'docente');
    insert into public.im_usuarios (nombre, usuario, password_hash, telefono)
    values (trim(p_datos ->> 'nombre'), trim(p_datos ->> 'usuario'),
        p_datos ->> 'password_hash', nullif(trim(p_datos ->> 'telefono'), ''))
    returning id into v_new_id;
    insert into public.im_accesos (usuario_id, proyecto_clave, rol_codigo)
    values (v_new_id, p_proyecto_clave, v_role);
    return jsonb_build_object('id', v_new_id);
end;
$$;

revoke all on function public.im_sincronizar_administrador_jc() from public;
revoke all on function public.im_login(text, text) from public;
revoke all on function public.im_esta_autorizado(uuid, text, text, text) from public;
revoke all on function public.im_cargar_central(uuid, text) from public;
revoke all on function public.im_guardar_proyecto(uuid, text, jsonb) from public;
revoke all on function public.im_guardar_usuario_central(uuid, text, jsonb) from public;
revoke all on function public.im_crear_usuario_desde_proyecto(uuid, text, text, jsonb) from public;
grant execute on function public.im_login(text, text) to anon, authenticated;
grant execute on function public.im_esta_autorizado(uuid, text, text, text) to anon, authenticated;
grant execute on function public.im_cargar_central(uuid, text) to anon, authenticated;
grant execute on function public.im_guardar_proyecto(uuid, text, jsonb) to anon, authenticated;
grant execute on function public.im_guardar_usuario_central(uuid, text, jsonb) to anon, authenticated;
grant execute on function public.im_crear_usuario_desde_proyecto(uuid, text, text, jsonb) to anon, authenticated;

notify pgrst, 'reload schema';

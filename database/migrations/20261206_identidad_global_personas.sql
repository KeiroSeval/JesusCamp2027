create table if not exists public.im_personas (
    id uuid primary key default gen_random_uuid(),
    ci text not null unique check (length(trim(ci)) between 4 and 24),
    nombre_completo text not null check (length(trim(nombre_completo)) > 0),
    fecha_nacimiento date,
    telefono text,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

alter table public.im_usuarios
    add column if not exists persona_global_id uuid references public.im_personas(id),
    add column if not exists debe_cambiar_password boolean not null default true;

alter table public.ed_personas
    add column if not exists ci text,
    add column if not exists persona_global_id uuid references public.im_personas(id);

create unique index if not exists ed_personas_ci_unique
    on public.ed_personas (ci)
    where ci is not null;

create unique index if not exists im_usuarios_persona_global_unique
    on public.im_usuarios (persona_global_id)
    where persona_global_id is not null;

create index if not exists ed_personas_persona_global_idx
    on public.ed_personas (persona_global_id)
    where persona_global_id is not null;

insert into public.im_personas (ci, nombre_completo, fecha_nacimiento, telefono)
select distinct on (trim(i.ci::text))
    trim(i.ci::text), trim(i.nombre_completo), i.fecha_nacimiento, nullif(trim(i.telefono), '')
from public.inscritos i
where nullif(trim(i.ci::text), '') is not null
  and length(trim(i.ci::text)) between 4 and 24
  and nullif(trim(i.nombre_completo), '') is not null
order by trim(i.ci::text), i.id::text
on conflict (ci) do nothing;

update public.ed_personas p
set ci = nullif(trim(i.ci::text), ''),
    persona_global_id = g.id
from public.inscritos i
join public.im_personas g on g.ci = trim(i.ci::text)
where p.inscrito_id = i.id::text
  and (p.ci is distinct from trim(i.ci::text) or p.persona_global_id is distinct from g.id);

insert into public.im_personas (ci, nombre_completo, fecha_nacimiento, telefono)
select trim(p.ci), trim(p.nombre_completo), p.fecha_nacimiento, nullif(trim(p.telefono), '')
from public.ed_personas p
where nullif(trim(p.ci), '') is not null
  and length(trim(p.ci)) between 4 and 24
  and nullif(trim(p.nombre_completo), '') is not null
on conflict (ci) do nothing;

update public.ed_personas p
set persona_global_id = g.id
from public.im_personas g
where g.ci = p.ci
  and p.persona_global_id is distinct from g.id;

do $$
declare
    v_persona record;
    v_usuario_id uuid;
begin
    for v_persona in
        select distinct p.id, p.ci, p.nombre_completo, p.telefono
        from public.im_personas p
        join public.inscritos i on trim(i.ci::text) = p.ci
    loop
        select id into v_usuario_id
        from public.im_usuarios
        where persona_global_id = v_persona.id
        limit 1;
        if v_usuario_id is null then
            select id into v_usuario_id
            from public.im_usuarios
            where usuario = v_persona.ci;
        end if;
        if v_usuario_id is null then
            insert into public.im_usuarios (
                nombre, usuario, password_hash, telefono, persona_global_id, debe_cambiar_password
            ) values (
                v_persona.nombre_completo, v_persona.ci,
                encode(digest(v_persona.ci, 'sha256'), 'hex'),
                v_persona.telefono, v_persona.id, true
            ) returning id into v_usuario_id;
        elsif not exists (
            select 1 from public.im_usuarios u
            where u.id = v_usuario_id
              and (u.persona_global_id is null or u.persona_global_id = v_persona.id)
        ) or exists (
            select 1 from public.im_accesos a
            where a.usuario_id = v_usuario_id and a.proyecto_clave = 'jc2027'
              and a.rol_codigo not in ('campamentista', 'alumno')
        ) then
            continue;
        else
            update public.im_usuarios
            set persona_global_id = v_persona.id
            where id = v_usuario_id and persona_global_id is null;
        end if;
        insert into public.im_accesos (usuario_id, proyecto_clave, rol_codigo)
        values (v_usuario_id, 'jc2027', 'campamentista')
        on conflict (usuario_id, proyecto_clave) do update
        set rol_codigo = case
            when public.im_accesos.rol_codigo in ('admin', 'superadmin')
                then public.im_accesos.rol_codigo
            else 'campamentista'
        end;
    end loop;
end;
$$;

alter table public.im_personas enable row level security;
revoke all on public.im_personas from public, anon, authenticated;

create or replace function public.im_sincronizar_cambio_contrasena()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
    if new.password_hash is distinct from old.password_hash then
        new.debe_cambiar_password := true;
    end if;
    return new;
end;
$$;

drop trigger if exists im_sincronizar_cambio_contrasena on public.im_usuarios;
create trigger im_sincronizar_cambio_contrasena
before update of password_hash on public.im_usuarios
for each row execute function public.im_sincronizar_cambio_contrasena();

create or replace function public.im_sincronizar_persona_desde_inscrito()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_ci text;
    v_persona_id uuid;
    v_usuario_id uuid;
begin
    if pg_trigger_depth() > 1 then return new; end if;
    v_ci := nullif(trim(new.ci::text), '');
    if v_ci is null or length(v_ci) not between 4 and 24
       or nullif(trim(new.nombre_completo), '') is null then return new; end if;

    insert into public.im_personas (ci, nombre_completo, fecha_nacimiento, telefono)
    values (v_ci, trim(new.nombre_completo), new.fecha_nacimiento, nullif(trim(new.telefono), ''))
    on conflict (ci) do update
    set nombre_completo = excluded.nombre_completo,
        fecha_nacimiento = excluded.fecha_nacimiento,
        telefono = excluded.telefono,
        updated_at = now()
    returning id into v_persona_id;

    update public.ed_personas
    set ci = v_ci,
        persona_global_id = v_persona_id,
        nombre_completo = trim(new.nombre_completo),
        fecha_nacimiento = new.fecha_nacimiento,
        telefono = nullif(trim(new.telefono), ''),
        updated_at = now()
    where ci = v_ci or inscrito_id = new.id::text;

    select id into v_usuario_id
    from public.im_usuarios
    where usuario = v_ci;
    if v_usuario_id is null then
        insert into public.im_usuarios (
            nombre, usuario, password_hash, telefono, persona_global_id, debe_cambiar_password
        ) values (
            trim(new.nombre_completo), v_ci, encode(digest(v_ci, 'sha256'), 'hex'),
            nullif(trim(new.telefono), ''), v_persona_id, true
        ) returning id into v_usuario_id;
    elsif exists (
        select 1 from public.im_usuarios u
        where u.id = v_usuario_id and u.persona_global_id is null
    ) and not exists (
        select 1 from public.im_accesos a
        where a.usuario_id = v_usuario_id and a.proyecto_clave = 'jc2027'
          and a.rol_codigo not in ('campamentista', 'alumno')
    ) then
        update public.im_usuarios
        set persona_global_id = v_persona_id
        where id = v_usuario_id;
    elsif not exists (
        select 1 from public.im_usuarios u
        where u.id = v_usuario_id and u.persona_global_id = v_persona_id
    ) then
        v_usuario_id := null;
    end if;
    if v_usuario_id is not null then
        insert into public.im_accesos (usuario_id, proyecto_clave, rol_codigo)
        values (v_usuario_id, 'jc2027', 'campamentista')
        on conflict (usuario_id, proyecto_clave) do update
        set rol_codigo = case
            when public.im_accesos.rol_codigo in ('admin', 'superadmin')
                then public.im_accesos.rol_codigo
            else 'campamentista'
        end;
    end if;
    return new;
end;
$$;

drop trigger if exists im_persona_desde_inscrito on public.inscritos;
create trigger im_persona_desde_inscrito
after insert or update on public.inscritos
for each row execute function public.im_sincronizar_persona_desde_inscrito();

create or replace function public.im_sincronizar_persona_desde_escuela()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_ci text;
    v_persona_id uuid;
begin
    if pg_trigger_depth() > 1 then return new; end if;
    v_ci := nullif(trim(new.ci), '');
    if v_ci is null and new.inscrito_id is not null then
        select nullif(trim(i.ci::text), '')
        into v_ci
        from public.inscritos i
        where i.id::text = new.inscrito_id;
    end if;
    if v_ci is null or length(v_ci) not between 4 and 24
       or nullif(trim(new.nombre_completo), '') is null then return new; end if;

    insert into public.im_personas (ci, nombre_completo, fecha_nacimiento, telefono)
    values (v_ci, trim(new.nombre_completo), new.fecha_nacimiento, nullif(trim(new.telefono), ''))
    on conflict (ci) do update
    set nombre_completo = excluded.nombre_completo,
        fecha_nacimiento = excluded.fecha_nacimiento,
        telefono = excluded.telefono,
        updated_at = now()
    returning id into v_persona_id;

    update public.ed_personas
    set ci = v_ci, persona_global_id = v_persona_id
    where id = new.id and (ci is distinct from v_ci or persona_global_id is distinct from v_persona_id);

    update public.inscritos
    set nombre_completo = trim(new.nombre_completo),
        fecha_nacimiento = new.fecha_nacimiento,
        telefono = nullif(trim(new.telefono), '')
    where trim(ci::text) = v_ci
      and (
          nombre_completo is distinct from trim(new.nombre_completo)
          or fecha_nacimiento is distinct from new.fecha_nacimiento
          or telefono is distinct from nullif(trim(new.telefono), '')
      );
    return new;
end;
$$;

drop trigger if exists im_persona_desde_escuela on public.ed_personas;
create trigger im_persona_desde_escuela
after insert or update on public.ed_personas
for each row execute function public.im_sincronizar_persona_desde_escuela();

create or replace function public.im_sincronizar_persona_global()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
    if pg_trigger_depth() > 1 then return new; end if;
    update public.inscritos
    set nombre_completo = new.nombre_completo,
        fecha_nacimiento = new.fecha_nacimiento,
        telefono = new.telefono
    where trim(ci::text) = new.ci
      and (
          nombre_completo is distinct from new.nombre_completo
          or fecha_nacimiento is distinct from new.fecha_nacimiento
          or telefono is distinct from new.telefono
      );
    update public.ed_personas
    set nombre_completo = new.nombre_completo,
        fecha_nacimiento = new.fecha_nacimiento,
        telefono = new.telefono
    where persona_global_id = new.id
      and (
          nombre_completo is distinct from new.nombre_completo
          or fecha_nacimiento is distinct from new.fecha_nacimiento
          or telefono is distinct from new.telefono
      );
    return new;
end;
$$;

drop trigger if exists im_persona_global_sincronizar on public.im_personas;
create trigger im_persona_global_sincronizar
after update on public.im_personas
for each row execute function public.im_sincronizar_persona_global();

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
        'persona_global_id', v_usuario.persona_global_id,
        'debe_cambiar_password', v_usuario.debe_cambiar_password,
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
          and not u.debe_cambiar_password
          and p.activo
          and a.proyecto_clave = p_proyecto_clave
          and (p_rol_codigo is not null or a.rol_codigo <> 'alumno' or u.es_admin_central)
          and (p_rol_codigo is null or a.rol_codigo = p_rol_codigo or u.es_admin_central)
    );
$$;

create or replace function public.im_cambiar_password(
    p_usuario_id uuid,
    p_password_hash_actual text,
    p_password_hash_nueva text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
    if p_password_hash_nueva !~ '^[a-f0-9]{64}$'
       or p_password_hash_nueva = p_password_hash_actual then
        raise exception 'La contraseña nueva debe ser válida y diferente a la actual.';
    end if;
    update public.im_usuarios
    set password_hash = p_password_hash_nueva,
        updated_at = now()
    where id = p_usuario_id
      and password_hash = p_password_hash_actual
      and activo;
    if not found then
        raise exception 'La sesión ya no es válida; vuelve a iniciar sesión.';
    end if;
    update public.im_usuarios
    set debe_cambiar_password = false
    where id = p_usuario_id;
    update public.administradores
    set password_hash = p_password_hash_nueva
    where im_usuario_id = p_usuario_id
      and password_hash is distinct from p_password_hash_nueva;
    return jsonb_build_object('actualizada', true);
end;
$$;

revoke all on function public.im_sincronizar_cambio_contrasena() from public, anon, authenticated;
revoke all on function public.im_sincronizar_persona_desde_inscrito() from public, anon, authenticated;
revoke all on function public.im_sincronizar_persona_desde_escuela() from public, anon, authenticated;
revoke all on function public.im_sincronizar_persona_global() from public, anon, authenticated;
revoke all on function public.im_login(text, text) from public;
revoke all on function public.im_esta_autorizado(uuid, text, text, text) from public;
revoke all on function public.im_cambiar_password(uuid, text, text) from public;
grant execute on function public.im_login(text, text) to anon, authenticated;
grant execute on function public.im_esta_autorizado(uuid, text, text, text) to anon, authenticated;
grant execute on function public.im_cambiar_password(uuid, text, text) to anon, authenticated;

notify pgrst, 'reload schema';

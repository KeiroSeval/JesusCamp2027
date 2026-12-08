create or replace function public.im_login(p_usuario text, p_password_hash text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_usuario public.im_usuarios%rowtype;
begin
    select u.* into v_usuario
    from public.im_usuarios u
    where u.password_hash = p_password_hash
      and u.activo
      and (
          u.usuario = trim(p_usuario)
          or (
              not exists (
                  select 1 from public.im_usuarios exact_user
                  where exact_user.usuario = trim(p_usuario)
              )
              and exists (
                  select 1 from public.im_personas p
                  where p.id = u.persona_global_id and p.ci = trim(p_usuario)
              )
          )
      )
    order by (u.usuario = trim(p_usuario)) desc
    limit 1;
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

insert into public.ed_personas (
    nombre_completo, fecha_nacimiento, telefono, ci, persona_global_id, activo
)
select p.nombre_completo, p.fecha_nacimiento, p.telefono, p.ci, p.id, true
from public.im_usuarios u
join public.im_accesos a on a.usuario_id = u.id
join public.im_personas p on p.id = u.persona_global_id
where u.activo
  and a.proyecto_clave = 'escuela_discipulado'
  and a.rol_codigo = 'alumno'
on conflict (ci) where ci is not null do update
set nombre_completo = excluded.nombre_completo,
    fecha_nacimiento = excluded.fecha_nacimiento,
    telefono = excluded.telefono,
    persona_global_id = excluded.persona_global_id,
    updated_at = now();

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
          and activo and es_admin_central and not debe_cambiar_password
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
                'debe_cambiar_password', u.debe_cambiar_password,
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
          and activo and es_admin_central and not debe_cambiar_password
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
    v_persona_id uuid;
    v_jc_admin boolean := false;
    v_jc_campamentista boolean := false;
    v_jc_role text;
    v_access_is_student boolean := false;
    v_access_has_nonstudent boolean := false;
    v_requires_persona boolean := false;
    v_accesses jsonb;
    v_active boolean;
    v_central_admin boolean;
begin
    if not exists (
        select 1 from public.im_usuarios
        where id = p_usuario_id and password_hash = p_password_hash
          and activo and es_admin_central and not debe_cambiar_password
    ) then
        raise exception 'No tienes permiso para administrar estas cuentas.';
    end if;
    if jsonb_typeof(p_datos) is distinct from 'object'
       or jsonb_typeof(p_datos -> 'accesos') is distinct from 'array' then
        raise exception 'Los datos de la cuenta no son válidos.';
    end if;
    if nullif(trim(p_datos ->> 'nombre'), '') is null
       or nullif(trim(p_datos ->> 'usuario'), '') is null then
        raise exception 'El nombre y el usuario son obligatorios.';
    end if;

    v_id := nullif(p_datos ->> 'id', '')::uuid;
    v_password := nullif(p_datos ->> 'password_hash', '');
    v_accesses := p_datos -> 'accesos';
    v_active := coalesce((p_datos ->> 'activo')::boolean, true);
    v_central_admin := coalesce((p_datos ->> 'central_admin')::boolean, false);
    if v_password is not null and v_password !~ '^[a-f0-9]{64}$' then
        raise exception 'La contraseña nueva no tiene un formato válido.';
    end if;

    for v_access in select value from jsonb_array_elements(v_accesses)
    loop
        v_project := v_access ->> 'proyecto_clave';
        v_role := coalesce(nullif(v_access ->> 'rol_codigo', ''), 'admin');
        if v_project = 'jc2027' and v_role = 'campamentista' then
            v_access_is_student := true;
            v_requires_persona := true;
        elsif v_project = 'escuela_discipulado' and v_role = 'alumno' then
            v_access_is_student := true;
            v_requires_persona := true;
        else
            v_access_has_nonstudent := true;
        end if;
    end loop;

    if v_id is null then
        if v_password is null then
            if not v_access_is_student or v_access_has_nonstudent or v_central_admin
               or length(trim(p_datos ->> 'usuario')) not between 4 and 24 then
                raise exception 'Define una contraseña de al menos 12 caracteres para esta cuenta.';
            end if;
            select id into v_persona_id
            from public.im_personas
            where ci = trim(p_datos ->> 'usuario');
            if v_persona_id is null then
                raise exception 'Para crear una cuenta de alumno, el usuario debe ser un C.I. vinculado a una persona registrada.';
            end if;
            v_password := encode(digest(trim(p_datos ->> 'usuario'), 'sha256'), 'hex');
        end if;
        if v_password !~ '^[a-f0-9]{64}$' then
            raise exception 'La contraseña inicial no tiene un formato válido.';
        end if;
        if v_persona_id is null then
            select id into v_persona_id
            from public.im_personas
            where ci = trim(p_datos ->> 'usuario');
        end if;
        insert into public.im_usuarios (
            nombre, usuario, password_hash, telefono, persona_global_id,
            activo, es_admin_central, debe_cambiar_password
        ) values (
            trim(p_datos ->> 'nombre'), trim(p_datos ->> 'usuario'), v_password,
            nullif(trim(p_datos ->> 'telefono'), ''), v_persona_id,
            v_active, v_central_admin, true
        ) returning id into v_id;
    else
        select persona_global_id into v_persona_id
        from public.im_usuarios
        where id = v_id;
        if not found then raise exception 'La cuenta no existe.'; end if;
        if v_persona_id is null then
            select id into v_persona_id
            from public.im_personas
            where ci = trim(p_datos ->> 'usuario');
        end if;
        update public.im_usuarios
        set nombre = trim(p_datos ->> 'nombre'),
            usuario = trim(p_datos ->> 'usuario'),
            password_hash = coalesce(v_password, password_hash),
            telefono = nullif(trim(p_datos ->> 'telefono'), ''),
            persona_global_id = coalesce(persona_global_id, v_persona_id),
            activo = v_active,
            es_admin_central = v_central_admin,
            updated_at = now()
        where id = v_id;
    end if;
    if v_requires_persona and v_persona_id is null then
        raise exception 'El acceso de alumno o campamentista requiere vincular primero una persona con C.I.';
    end if;

    for v_access in select value from jsonb_array_elements(v_accesses)
    loop
        v_project := v_access ->> 'proyecto_clave';
        v_role := coalesce(nullif(v_access ->> 'rol_codigo', ''), 'admin');
        v_local_role := nullif(v_access ->> 'rol_local_id', '');
        if not exists (select 1 from public.im_proyectos p where p.clave = v_project and p.activo) then
            raise exception 'El proyecto solicitado no existe o está inactivo.';
        end if;
        if v_project = 'jc2027' then
            if v_role = 'campamentista' and v_local_role is null then
                if v_jc_admin then
                    raise exception 'La misma cuenta no puede ser administrador y campamentista de JC2027.';
                end if;
                v_jc_campamentista := true;
                v_jc_role := 'campamentista';
            elsif v_role = 'superadmin' and v_local_role is null then
                if v_jc_campamentista then
                    raise exception 'La misma cuenta no puede ser administrador y campamentista de JC2027.';
                end if;
                v_jc_admin := true;
                v_jc_role := 'superadmin';
                v_role_id := null;
            elsif v_role = 'admin' and v_local_role is not null then
                if v_jc_campamentista then
                    raise exception 'La misma cuenta no puede ser administrador y campamentista de JC2027.';
                end if;
                select r.id into v_role_id from public.roles r where r.id::text = v_local_role;
                if not found then raise exception 'El rol seleccionado de JC2027 no existe.'; end if;
                v_jc_admin := true;
                v_jc_role := 'admin';
            else
                raise exception 'El rol de JC2027 no es válido.';
            end if;
        else
            if v_project = 'escuela_discipulado'
               and v_role not in ('alumno', 'admin', 'docente', 'coordinador') then
                raise exception 'El rol seleccionado para Escuela de discipulado no es válido.';
            end if;
        end if;
    end loop;

    if v_jc_admin and v_active then
        if nullif(trim(p_datos ->> 'telefono'), '') is null then
            raise exception 'El teléfono es obligatorio para los administradores de JC2027.';
        end if;
        if exists (select 1 from public.administradores a where a.im_usuario_id = v_id) then
            update public.administradores
            set nombre = trim(p_datos ->> 'nombre'),
                usuario = trim(p_datos ->> 'usuario'),
                password_hash = (select u.password_hash from public.im_usuarios u where u.id = v_id),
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

    delete from public.im_accesos where usuario_id = v_id;
    for v_access in select value from jsonb_array_elements(v_accesses)
    loop
        v_project := v_access ->> 'proyecto_clave';
        v_role := coalesce(nullif(v_access ->> 'rol_codigo', ''), 'admin');
        if v_project = 'jc2027' then
            if v_active then
                insert into public.im_accesos (usuario_id, proyecto_clave, rol_codigo, rol_local_id)
                values (v_id, v_project, v_jc_role, case when v_jc_role = 'admin' then v_role_id::text else null end);
            end if;
        elsif v_active then
            if v_project = 'escuela_discipulado' and v_role = 'alumno' then
                insert into public.ed_personas (
                    nombre_completo, fecha_nacimiento, telefono, ci, persona_global_id, activo
                )
                select p.nombre_completo, p.fecha_nacimiento, p.telefono, p.ci, p.id, true
                from public.im_personas p
                where p.id = v_persona_id
                on conflict (ci) where ci is not null do update
                set nombre_completo = excluded.nombre_completo,
                    fecha_nacimiento = excluded.fecha_nacimiento,
                    telefono = excluded.telefono,
                    persona_global_id = excluded.persona_global_id,
                    activo = true,
                    updated_at = now();
            end if;
            insert into public.im_accesos (usuario_id, proyecto_clave, rol_codigo)
            values (v_id, v_project, v_role);
        end if;
    end loop;

    if not exists (select 1 from public.im_usuarios where activo and es_admin_central) then
        raise exception 'Debe permanecer al menos un administrador central activo.';
    end if;
    return jsonb_build_object(
        'id', v_id,
        'debe_cambiar_password', (select u.debe_cambiar_password from public.im_usuarios u where u.id = v_id)
    );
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
             and u.activo and not u.debe_cambiar_password and u.es_admin_central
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
    insert into public.im_usuarios (nombre, usuario, password_hash, telefono, debe_cambiar_password)
    values (trim(p_datos ->> 'nombre'), trim(p_datos ->> 'usuario'),
        p_datos ->> 'password_hash', nullif(trim(p_datos ->> 'telefono'), ''), true)
    returning id into v_new_id;
    insert into public.im_accesos (usuario_id, proyecto_clave, rol_codigo)
    values (v_new_id, p_proyecto_clave, v_role);
    return jsonb_build_object('id', v_new_id);
end;
$$;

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
    where persona_global_id = v_persona_id
    limit 1;
    if v_usuario_id is null then
        select id into v_usuario_id
        from public.im_usuarios
        where usuario = v_ci;
    end if;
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
        join public.im_usuarios u on u.id = a.im_usuario_id
        left join public.roles r on r.id = a.rol_id
        where a.id::text = p_admin_id
          and a.password_hash = p_password_hash
          and u.activo
          and not u.debe_cambiar_password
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
    select public.jc_admin_autorizado(p_admin_id, p_password_hash, 'cronogramaEditar');
$$;

revoke all on function public.im_sincronizar_persona_desde_inscrito() from public, anon, authenticated;
revoke all on function public.jc_admin_autorizado(text, text, text) from public, anon, authenticated;
revoke all on function public.jc_admin_puede_editar_cronograma(text, text) from public, anon, authenticated;
grant execute on function public.im_cargar_central(uuid, text) to anon, authenticated;
grant execute on function public.im_guardar_proyecto(uuid, text, jsonb) to anon, authenticated;
grant execute on function public.im_guardar_usuario_central(uuid, text, jsonb) to anon, authenticated;
grant execute on function public.im_crear_usuario_desde_proyecto(uuid, text, text, jsonb) to anon, authenticated;
grant execute on function public.jc_admin_autorizado(text, text, text) to anon, authenticated;
grant execute on function public.jc_admin_puede_editar_cronograma(text, text) to anon, authenticated;

notify pgrst, 'reload schema';

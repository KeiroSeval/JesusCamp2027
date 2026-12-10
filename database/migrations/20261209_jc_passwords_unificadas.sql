update public.jc_capitanes
set debe_cambiar_password = false,
    intentos_fallidos = 0,
    bloqueado_hasta = null,
    updated_at = now();

drop function if exists public.jc_capitan_login(text, text);

create function public.jc_capitan_login(p_ci text, p_password_hash text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
    v_capitan public.jc_capitanes%rowtype;
    v_token text;
    v_debe_cambiar_password boolean;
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

    select u.debe_cambiar_password into v_debe_cambiar_password
    from public.im_personas p
    join public.im_usuarios u on u.persona_global_id = p.id and u.activo
    join public.im_accesos a on a.usuario_id = u.id
        and a.proyecto_clave = 'jc2027'
        and a.rol_codigo = 'campamentista'
    where lower(btrim(p.ci)) = lower(btrim(p_ci))
      and u.password_hash = p_password_hash
    limit 1;

    if not found then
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

    if v_debe_cambiar_password then
        return jsonb_build_object('error', 'Cambia la contraseña de tu cuenta antes de ingresar como capitán.');
    end if;

    update public.jc_capitanes
    set intentos_fallidos = 0,
        bloqueado_hasta = null,
        debe_cambiar_password = false,
        updated_at = now()
    where inscrito_id = v_capitan.inscrito_id;

    v_token := encode(gen_random_bytes(32), 'hex');
    insert into public.jc_capitan_sesiones (token_hash, inscrito_id, expira_en)
    values (encode(digest(v_token, 'sha256'), 'hex'), v_capitan.inscrito_id, now() + interval '12 hours');

    return jsonb_build_object(
        'token', v_token,
        'inscrito_id', v_capitan.inscrito_id,
        'nombre', (select i.nombre_completo from public.inscritos i where i.id::text = v_capitan.inscrito_id),
        'equipo', (select i.equipo from public.inscritos i where i.id::text = v_capitan.inscrito_id),
        'debe_cambiar_password', false
    );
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
    join public.im_personas p on lower(btrim(p.ci)) = lower(btrim(i.ci))
    join public.im_usuarios u on u.persona_global_id = p.id
        and u.activo and not u.debe_cambiar_password
    join public.im_accesos a on a.usuario_id = u.id
        and a.proyecto_clave = 'jc2027'
        and a.rol_codigo = 'campamentista'
    where s.token_hash = encode(digest(coalesce(p_token, ''), 'sha256'), 'hex')
      and s.expira_en > now();
    if not found then
        raise exception 'La sesión expiró o debes cambiar la contraseña de tu cuenta.';
    end if;
end;
$$;

revoke all on function public.jc_capitan_cambiar_password(text, text) from public, anon, authenticated;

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
        'debe_cambiar_password', coalesce(u.debe_cambiar_password, false)
    ) order by i.equipo, i.nombre_completo), '[]'::jsonb) into v_resultado
    from public.inscritos i
    left join public.jc_capitanes c on c.inscrito_id = i.id::text
    left join public.im_personas p on lower(btrim(p.ci)) = lower(btrim(i.ci))
    left join public.im_usuarios u on u.persona_global_id = p.id and u.activo;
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

    insert into public.jc_capitanes (
        inscrito_id, equipo, genero, password_hash, debe_cambiar_password
    )
    values (
        v_inscrito.id::text, v_inscrito.equipo, v_inscrito.genero,
        crypt(btrim(v_inscrito.ci), gen_salt('bf')), false
    )
    on conflict (inscrito_id) do update
    set equipo = excluded.equipo,
        genero = excluded.genero,
        activo = true,
        debe_cambiar_password = false,
        intentos_fallidos = 0,
        bloqueado_hasta = null,
        updated_at = now();
    return true;
end;
$$;

create or replace function public.jc_admin_restablecer_password_inscrito(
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
    v_inscrito public.inscritos%rowtype;
    v_es_capitan boolean;
    v_puede_editar boolean;
    v_puede_gestionar_capitanes boolean;
    v_persona_id uuid;
    v_usuario_id uuid;
begin
    v_puede_editar := public.jc_admin_autorizado(
        p_admin_id, p_password_hash, 'inscritosEditar'
    );
    v_puede_gestionar_capitanes := public.jc_admin_autorizado(
        p_admin_id, p_password_hash, 'capitanes'
    );
    if not v_puede_editar and not v_puede_gestionar_capitanes then
        raise exception 'No tienes permiso para restablecer contraseñas.';
    end if;

    if not v_puede_editar and not exists (
        select 1 from public.jc_capitanes c
        where c.inscrito_id = p_inscrito_id and c.activo
    ) then
        raise exception 'No tienes permiso para restablecer esta contraseña.';
    end if;

    select * into v_inscrito
    from public.inscritos
    where id::text = p_inscrito_id;
    if not found then raise exception 'No se encontró el campamentista.'; end if;

    select exists (
        select 1 from public.jc_capitanes c
        where c.inscrito_id = p_inscrito_id and c.activo
    ) into v_es_capitan;

    if nullif(trim(v_inscrito.ci), '') is null
       or trim(v_inscrito.ci) !~ '^[A-Za-z0-9.-]{4,24}$' then
        raise exception 'El C.I. del campamentista no es válido para restablecer su contraseña.';
    end if;

    select p.id into v_persona_id
    from public.im_personas p
    where lower(btrim(p.ci)) = lower(btrim(v_inscrito.ci));
    if not found then
        raise exception 'No existe una identidad global asociada al C.I. del campamentista.';
    end if;

    select u.id into v_usuario_id
    from public.im_usuarios u
    join public.im_accesos a on a.usuario_id = u.id
        and a.proyecto_clave = 'jc2027'
        and a.rol_codigo = 'campamentista'
    where u.persona_global_id = v_persona_id
      and u.activo
    limit 1;
    if not found then
        raise exception 'No existe una cuenta global activa de campamentista para este C.I.';
    end if;

    update public.im_usuarios
    set password_hash = encode(digest(trim(v_inscrito.ci), 'sha256'), 'hex'),
        debe_cambiar_password = true,
        updated_at = now()
    where id = v_usuario_id;

    if v_es_capitan then
        update public.jc_capitanes
        set password_hash = crypt(trim(v_inscrito.ci), gen_salt('bf')),
            debe_cambiar_password = false,
            intentos_fallidos = 0,
            bloqueado_hasta = null,
            updated_at = now()
        where inscrito_id = p_inscrito_id and activo;
        delete from public.jc_capitan_sesiones where inscrito_id = p_inscrito_id;
    end if;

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
set search_path = public, pg_temp
as $$
begin
    return public.jc_admin_restablecer_password_inscrito(
        p_admin_id, p_password_hash, p_inscrito_id
    );
end;
$$;

revoke all on function public.jc_capitan_login(text, text) from public, anon, authenticated;
revoke all on function public.jc_capitan_guardar_sesion(text) from public, anon, authenticated;
revoke all on function public.jc_admin_listar_capitanes(text, text) from public, anon, authenticated;
revoke all on function public.jc_admin_configurar_capitan(text, text, text, boolean) from public, anon, authenticated;
revoke all on function public.jc_admin_restablecer_password_inscrito(text, text, text) from public, anon, authenticated;
revoke all on function public.jc_admin_restablecer_password_capitan(text, text, text) from public, anon, authenticated;

grant execute on function public.jc_capitan_login(text, text) to anon, authenticated;
grant execute on function public.jc_admin_listar_capitanes(text, text) to anon, authenticated;
grant execute on function public.jc_admin_configurar_capitan(text, text, text, boolean) to anon, authenticated;
grant execute on function public.jc_admin_restablecer_password_inscrito(text, text, text) to anon, authenticated;
grant execute on function public.jc_admin_restablecer_password_capitan(text, text, text) to anon, authenticated;

notify pgrst, 'reload schema';

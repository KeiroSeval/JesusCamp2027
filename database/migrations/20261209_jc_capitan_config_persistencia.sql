insert into public.jc_capitan_config (id)
values ('global')
on conflict (id) do nothing;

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
begin
    if not public.jc_admin_autorizado(p_admin_id, p_password_hash, 'capitanesConfig') then
        raise exception 'No tienes permiso para configurar los datos visibles.';
    end if;
    if exists (
        select 1
        from unnest(coalesce(p_campos, array[]::text[])) as campo(nombre)
        where campo.nombre in ('id', 'es_staff')
           or campo.nombre ~* '(password|token|secret|hash|credential|session|auth|clave|otp|verification)'
           or (
               campo.nombre <> 'edad'
               and not exists (
                   select 1
                   from information_schema.columns columna
                   where columna.table_schema = 'public'
                     and columna.table_name = 'inscritos'
                     and columna.column_name = campo.nombre
               )
           )
    ) then
        raise exception 'La configuración incluye un campo no disponible.';
    end if;

    insert into public.jc_capitan_config (id, campos_visibles, updated_at)
    values ('global', coalesce(p_campos, array[]::text[]), now())
    on conflict (id) do update
    set campos_visibles = excluded.campos_visibles,
        updated_at = excluded.updated_at;
    return true;
end;
$$;

create or replace function public.jc_admin_config_capitan(p_admin_id text, p_password_hash text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_configuracion jsonb;
    v_campos_disponibles jsonb;
begin
    if not public.jc_admin_autorizado(p_admin_id, p_password_hash, 'capitanesConfig') then
        raise exception 'No tienes permiso para consultar esta configuración.';
    end if;

    insert into public.jc_capitan_config (id)
    values ('global')
    on conflict (id) do nothing;

    select coalesce(jsonb_agg(campo.nombre order by campo.posicion), '[]'::jsonb)
    into v_campos_disponibles
    from (
        select columna.column_name as nombre, columna.ordinal_position as posicion
        from information_schema.columns columna
        where columna.table_schema = 'public'
          and columna.table_name = 'inscritos'
          and columna.column_name <> 'edad'
          and columna.column_name not in ('id', 'es_staff')
          and columna.column_name !~* '(password|token|secret|hash|credential|session|auth|clave|otp|verification)'
        union all
        select 'edad', (select coalesce(max(ordinal_position), 0) + 1
            from information_schema.columns
            where table_schema = 'public' and table_name = 'inscritos')
    ) campo;

    select to_jsonb(c) into v_configuracion
    from public.jc_capitan_config c
    where c.id = 'global';

    return coalesce(v_configuracion, '{}'::jsonb) ||
        jsonb_build_object('campos_disponibles', v_campos_disponibles);
end;
$$;

revoke all on function public.jc_admin_guardar_campos_capitan(text, text, text[])
    from public, anon, authenticated;
grant execute on function public.jc_admin_guardar_campos_capitan(text, text, text[])
    to anon, authenticated;
revoke all on function public.jc_admin_config_capitan(text, text)
    from public, anon, authenticated;
grant execute on function public.jc_admin_config_capitan(text, text)
    to anon, authenticated;

notify pgrst, 'reload schema';

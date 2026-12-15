begin;

create or replace function public.jc_gestion_renombrar(
    p_admin_id text,
    p_password_hash text,
    p_gestion_id uuid,
    p_nombre text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_nombre text := nullif(trim(p_nombre), '');
    v_nombre_actual text;
begin
    if not public.jc_admin_autorizado(p_admin_id, p_password_hash, 'gestiones') then
        raise exception 'No tienes permiso para cambiar el nombre de gestiones.';
    end if;
    if v_nombre is null then
        raise exception 'Escribe un nombre para la gestión.';
    end if;
    if length(v_nombre) > 100 then
        raise exception 'El nombre no puede superar los 100 caracteres.';
    end if;

    select nombre into v_nombre_actual
    from public.jc_gestiones
    where id = p_gestion_id
    for update;
    if not found then
        raise exception 'La gestión seleccionada no existe.';
    end if;
    if v_nombre = v_nombre_actual then
        return jsonb_build_object('id', p_gestion_id, 'nombre', v_nombre_actual);
    end if;
    if exists (
        select 1
        from public.jc_gestiones
        where nombre = v_nombre and id <> p_gestion_id
    ) then
        raise exception 'Ya existe una gestión con ese nombre.';
    end if;

    begin
        update public.jc_gestiones
        set nombre = v_nombre
        where id = p_gestion_id;
    exception
        when unique_violation then
            raise exception 'Ya existe una gestión con ese nombre.';
    end;

    return jsonb_build_object('id', p_gestion_id, 'nombre', v_nombre);
end;
$$;

revoke all on function public.jc_gestion_renombrar(text, text, uuid, text) from public, anon, authenticated;
grant execute on function public.jc_gestion_renombrar(text, text, uuid, text) to anon, authenticated;

notify pgrst, 'reload schema';

commit;

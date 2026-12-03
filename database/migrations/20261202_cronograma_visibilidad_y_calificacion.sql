alter table public.jc_cronograma_items
    add column if not exists visible_campamentistas boolean not null default true;

alter table public.jc_puntajes
    add column if not exists resultado_bruto numeric,
    add column if not exists resultado_segundos integer;

create or replace function public.jc_cronograma_publico()
returns jsonb
language sql
security definer
set search_path = public, pg_temp
as $$
    select case when coalesce(c.visible_portal, false) then coalesce((
        select jsonb_agg(jsonb_build_object(
            'id', i.id,
            'titulo', i.titulo,
            'fecha', i.fecha,
            'hora_inicio', i.hora_inicio,
            'hora_fin', i.hora_fin,
            'ubicacion', i.ubicacion,
            'descripcion', i.descripcion
        ) order by i.fecha, i.orden, i.hora_inicio)
        from public.jc_cronograma_items i
        where i.visible_campamentistas
    ), '[]'::jsonb) else '[]'::jsonb end
    from public.jc_cronograma_config c
    where c.id = 'global';
$$;

create or replace function public.jc_admin_guardar_visibilidad_cronograma_item(
    p_admin_id text,
    p_password_hash text,
    p_id text,
    p_visible boolean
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
    update public.jc_cronograma_items
    set visible_campamentistas = p_visible, updated_by = p_admin_id, updated_at = now()
    where id = p_id::uuid;
    if not found then
        raise exception 'No se encontró el elemento del cronograma.';
    end if;
    return true;
end;
$$;

revoke all on function public.jc_admin_guardar_visibilidad_cronograma_item(text, text, text, boolean)
    from public;
grant execute on function public.jc_admin_guardar_visibilidad_cronograma_item(text, text, text, boolean)
    to anon, authenticated;
grant execute on function public.jc_cronograma_publico() to anon, authenticated;

notify pgrst, 'reload schema';

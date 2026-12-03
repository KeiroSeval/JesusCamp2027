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

create or replace function public.jc_admin_cronograma(p_admin_id text, p_password_hash text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_puede_editar boolean;
    v_puede_configurar boolean;
begin
    v_puede_editar := public.jc_admin_puede_editar_cronograma(p_admin_id, p_password_hash);
    v_puede_configurar := public.jc_admin_autorizado(p_admin_id, p_password_hash, 'cronogramaConfig');
    if not (
        v_puede_editar
        or v_puede_configurar
        or public.jc_admin_autorizado(p_admin_id, p_password_hash, 'cronogramaVer')
    ) then
        raise exception 'No tienes permiso para consultar el cronograma.';
    end if;

    return jsonb_build_object(
        'items', coalesce((select jsonb_agg(to_jsonb(i) order by i.fecha, i.orden, i.hora_inicio)
            from public.jc_cronograma_items i), '[]'::jsonb),
        'visible_portal', (select c.visible_portal from public.jc_cronograma_config c where c.id = 'global'),
        'puede_editar', v_puede_editar,
        'puede_configurar', v_puede_configurar
    );
end;
$$;

revoke all on function public.jc_admin_guardar_editores_cronograma(text, text, text[])
    from public, anon, authenticated;

notify pgrst, 'reload schema';

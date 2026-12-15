begin;

comment on column public.inscritos.responsable_staff_id is
    'ID de public.administradores responsable de la inscripción y de su seguimiento en la gestión actual.';

create or replace function public.jc_inscritos_responsables_admin_listar(
    p_admin_id text,
    p_password_hash text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
    if not (
        public.jc_admin_autorizado(p_admin_id, p_password_hash, 'inscritosVer')
        or public.jc_admin_autorizado(p_admin_id, p_password_hash, 'inscritosCrear')
        or public.jc_admin_autorizado(p_admin_id, p_password_hash, 'inscritosEditar')
    ) then
        raise exception 'No tienes permiso para consultar responsables administrativos.';
    end if;

    return coalesce((
        select jsonb_agg(
            jsonb_build_object('id', a.id::text, 'nombre', a.nombre)
            order by a.nombre, a.id
        )
        from public.administradores a
        join public.im_usuarios u on u.id = a.im_usuario_id
        join public.im_accesos acceso
          on acceso.usuario_id = u.id
         and acceso.proyecto_clave = 'jc2027'
         and acceso.rol_codigo in ('admin', 'superadmin')
        where u.activo
          and not u.debe_cambiar_password
    ), '[]'::jsonb);
end;
$$;

revoke all on function public.jc_inscritos_responsables_admin_listar(text, text) from public, anon, authenticated;
grant execute on function public.jc_inscritos_responsables_admin_listar(text, text) to anon, authenticated;

notify pgrst, 'reload schema';

commit;

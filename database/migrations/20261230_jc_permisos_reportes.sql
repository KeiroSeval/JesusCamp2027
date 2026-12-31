begin;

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
        or public.jc_admin_autorizado(p_admin_id, p_password_hash, 'reportesResponsables')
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

create or replace function public.jc_admin_reportes_inscritos(
    p_admin_id text,
    p_password_hash text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_puede_ver_inscritos boolean := public.jc_admin_autorizado(p_admin_id, p_password_hash, 'inscritosVer');
    v_puede_ver_camas boolean := public.jc_admin_autorizado(p_admin_id, p_password_hash, 'reportesCamas');
    v_puede_ver_responsables boolean := public.jc_admin_autorizado(p_admin_id, p_password_hash, 'reportesResponsables');
    v_puede_ver_finanzas boolean := public.jc_admin_autorizado(p_admin_id, p_password_hash, 'verFinanzas');
    v_inscritos jsonb;
begin
    if not public.jc_admin_autorizado(p_admin_id, p_password_hash, 'reportesVer') then
        raise exception 'No tienes permiso para consultar reportes.';
    end if;

    select coalesce(jsonb_agg(
        (
            case when v_puede_ver_inscritos then
                to_jsonb(i) - array_remove(array[
                    case when not v_puede_ver_responsables then 'responsable_staff_id' end,
                    case when not v_puede_ver_finanzas then 'precio_personalizado' end
                ], null)
            else
                jsonb_build_object(
                    'id', i.id,
                    'created_at', i.created_at,
                    'equipo', i.equipo,
                    'celula', i.celula,
                    'tipo_inscripcion_id', i.tipo_inscripcion_id,
                    'es_staff', i.es_staff,
                    'estado_carta', i.estado_carta
                )
            end
        )
        || jsonb_build_object(
            'tipos_inscripcion',
            case when t.id is null then null else jsonb_strip_nulls(jsonb_build_object(
                'id', t.id,
                'nombre', t.nombre,
                'incluye_cama', case when v_puede_ver_camas then t.incluye_cama end,
                'es_manual', case when v_puede_ver_finanzas then t.es_manual end,
                'precio', case when v_puede_ver_finanzas then t.precio end
            )) end
        )
        || case when v_puede_ver_responsables
            then jsonb_build_object('responsable_staff_id', i.responsable_staff_id)
            else '{}'::jsonb
        end
        || case when v_puede_ver_finanzas and not v_puede_ver_inscritos
            then jsonb_build_object('precio_personalizado', i.precio_personalizado)
            else '{}'::jsonb
        end
    ), '[]'::jsonb)
    into v_inscritos
    from public.inscritos i
    left join public.tipos_inscripcion t on t.id = i.tipo_inscripcion_id;

    return v_inscritos;
end;
$$;

create or replace function public.jc_admin_reportes_pagos_aprobados(
    p_admin_id text,
    p_password_hash text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
    if not public.jc_admin_autorizado(p_admin_id, p_password_hash, 'reportesVer')
       or not public.jc_admin_autorizado(p_admin_id, p_password_hash, 'verFinanzas') then
        raise exception 'No tienes permiso para consultar métricas financieras.';
    end if;

    return coalesce((
        select jsonb_agg(jsonb_build_object('inscrito_id', p.inscrito_id, 'monto', p.monto))
        from public.pagos p
        where p.estado = 'Aprobado'
    ), '[]'::jsonb);
end;
$$;

revoke all on function public.jc_inscritos_responsables_admin_listar(text, text) from public, anon, authenticated;
grant execute on function public.jc_inscritos_responsables_admin_listar(text, text) to anon, authenticated;
revoke all on function public.jc_admin_reportes_inscritos(text, text) from public, anon, authenticated;
grant execute on function public.jc_admin_reportes_inscritos(text, text) to anon, authenticated;
revoke all on function public.jc_admin_reportes_pagos_aprobados(text, text) from public, anon, authenticated;
grant execute on function public.jc_admin_reportes_pagos_aprobados(text, text) to anon, authenticated;

notify pgrst, 'reload schema';

commit;

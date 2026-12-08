begin;

create or replace function public.jc_gestion_sugerir_inscrito(
    p_admin_id text,
    p_password_hash text,
    p_ci text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_gestion_actual uuid;
    v_gestion_id uuid;
    v_gestion_nombre text;
    v_fila jsonb;
begin
    if not public.jc_admin_autorizado(p_admin_id, p_password_hash, 'inscritosCrear') then
        raise exception 'No tienes permiso para crear campamentistas.';
    end if;
    if nullif(trim(p_ci), '') is null then
        raise exception 'Ingresa un C.I. para buscar registros anteriores.';
    end if;

    select gestion_id into v_gestion_actual
    from public.jc_gestion_config
    where id = 1;
    if v_gestion_actual is null then
        raise exception 'No hay una gestión activa configurada.';
    end if;

    select g.id, g.nombre, source.fila
    into v_gestion_id, v_gestion_nombre, v_fila
    from public.jc_gestion_datos d
    join public.jc_gestiones g on g.id = d.gestion_id
    cross join lateral jsonb_array_elements(d.filas) as source(fila)
    where d.tabla = 'inscritos'
      and d.gestion_id <> v_gestion_actual
      and upper(trim(coalesce(source.fila ->> 'ci', ''))) = upper(trim(p_ci))
    order by g.created_at desc
    limit 1;

    if v_fila is null then
        return null;
    end if;
    return jsonb_build_object(
        'gestion_id', v_gestion_id,
        'gestion_nombre', v_gestion_nombre,
        'datos', jsonb_build_object(
            'nombre_completo', v_fila -> 'nombre_completo',
            'genero', v_fila -> 'genero',
            'fecha_nacimiento', v_fila -> 'fecha_nacimiento',
            'es_menor', v_fila -> 'es_menor',
            'telefono', v_fila -> 'telefono',
            'celula', v_fila -> 'celula',
            'talla_polera', v_fila -> 'talla_polera',
            'actividad_favorita', v_fila -> 'actividad_favorita',
            'habilidad_especial', v_fila -> 'habilidad_especial',
            'sabe_nadar', v_fila -> 'sabe_nadar',
            'tutor_nombre', v_fila -> 'tutor_nombre',
            'tutor_telefono', v_fila -> 'tutor_telefono',
            'contacto_emergencia', v_fila -> 'contacto_emergencia',
            'alergias_medicina', v_fila -> 'alergias_medicina'
        )
    );
end;
$$;

revoke all on function public.jc_gestion_sugerir_inscrito(text, text, text)
    from public, anon, authenticated;
grant execute on function public.jc_gestion_sugerir_inscrito(text, text, text)
    to anon, authenticated;

notify pgrst, 'reload schema';

commit;

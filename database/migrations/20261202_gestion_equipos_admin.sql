create or replace function public.jc_admin_asignar_equipo(
    p_admin_id text,
    p_password_hash text,
    p_inscritos_ids text[],
    p_equipo text
)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_inscritos_ids text[];
    v_equipo_destino text;
    v_personas_validas integer;
    v_personas_actualizadas integer;
begin
    if not public.jc_admin_autorizado(p_admin_id, p_password_hash, 'capitanes') then
        raise exception 'No tienes permiso para administrar equipos.';
    end if;

    if p_inscritos_ids is null then
        raise exception 'Selecciona al menos un campamentista.';
    end if;

    select array_agg(distinct btrim(inscrito_id))
    into v_inscritos_ids
    from unnest(p_inscritos_ids) as seleccion(inscrito_id)
    where nullif(btrim(inscrito_id), '') is not null;

    if coalesce(cardinality(v_inscritos_ids), 0) = 0 then
        raise exception 'Selecciona al menos un campamentista.';
    end if;

    v_equipo_destino := btrim(coalesce(p_equipo, ''));
    if v_equipo_destino = '' or length(v_equipo_destino) > 80 then
        raise exception 'El equipo debe tener entre 1 y 80 caracteres.';
    end if;

    select count(*) into v_personas_validas
    from public.inscritos i
    where i.id::text = any(v_inscritos_ids)
      and not coalesce(i.es_staff, false);

    if v_personas_validas <> cardinality(v_inscritos_ids) then
        raise exception 'La selección contiene registros inexistentes o que pertenecen al staff.';
    end if;

    if lower(v_equipo_destino) = 'sin asignar'
       and exists (
           select 1
           from public.jc_capitanes c
           where c.inscrito_id = any(v_inscritos_ids)
       ) then
        raise exception 'Desactiva el rol de capitán antes de quitar a esa persona de su equipo.';
    end if;

    update public.inscritos i
    set equipo = v_equipo_destino
    where i.id::text = any(v_inscritos_ids)
      and not coalesce(i.es_staff, false)
      and i.equipo is distinct from v_equipo_destino;

    get diagnostics v_personas_actualizadas = row_count;
    return v_personas_actualizadas;
end;
$$;

revoke all on function public.jc_admin_asignar_equipo(text, text, text[], text)
    from public, anon, authenticated;
grant execute on function public.jc_admin_asignar_equipo(text, text, text[], text)
    to anon, authenticated;

notify pgrst, 'reload schema';

create or replace function public.jc_actualizar_equipo_capitan()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
    if coalesce(new.es_staff, false) then
        if exists (select 1 from public.jc_capitanes c where c.inscrito_id = new.id::text) then
            raise exception 'Desactiva el rol de capitán antes de convertir este registro en staff.';
        end if;
        return new;
    end if;
    update public.jc_capitanes
    set equipo = new.equipo, genero = new.genero, updated_at = now()
    where inscrito_id = new.id::text;
    return new;
end;
$$;

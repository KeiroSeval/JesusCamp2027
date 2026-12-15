begin;

create or replace function public.jc_archivar_carta_compromiso()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
    if current_setting('app.jc_gestion_restaurando', true) = 'on' then
        return new;
    end if;

    if nullif(btrim(new.carta_compromiso_url), '') is not null then
        insert into public.jc_cartas_recibidas (inscrito_id, carta_url, estado, recibida_en)
        values (
            new.id::text,
            new.carta_compromiso_url,
            case
                when new.estado_carta in ('Aprobada', 'Rechazada', 'En Revisión') then new.estado_carta
                else 'En Revisión'
            end,
            now()
        )
        on conflict (inscrito_id, carta_url)
        do update set estado = excluded.estado;
    end if;
    return new;
end;
$$;

commit;

alter table public.jc_cronograma_config
    add column if not exists solo_cronograma boolean not null default false;

alter table public.jc_sugerencias
    add column if not exists adjuntos text[] not null default array[]::text[];

do $$
begin
    if not exists (select 1 from pg_constraint where conname = 'jc_sugerencias_adjuntos_maximo_check') then
        alter table public.jc_sugerencias
            add constraint jc_sugerencias_adjuntos_maximo_check
            check (cardinality(adjuntos) <= 3);
    end if;
end;
$$;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
    'jc-sugerencias-adjuntos',
    'jc-sugerencias-adjuntos',
    true,
    3145728,
    array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

create or replace function public.jc_sugerencia_admite_adjunto(p_nombre text)
returns boolean
language plpgsql
security definer
set search_path = public, storage, pg_temp
as $$
declare
    v_reporte_id uuid;
    v_cantidad integer;
begin
    if p_nombre !~ '^[0-9a-fA-F-]{36}/[0-9a-fA-F-]{36}\.(jpg|png|webp)$' then
        return false;
    end if;
    v_reporte_id := split_part(p_nombre, '/', 1)::uuid;

    perform pg_advisory_xact_lock(hashtextextended('sugerencia:' || v_reporte_id::text, 0));

    select count(*) into v_cantidad
    from storage.objects o
    where o.bucket_id = 'jc-sugerencias-adjuntos'
      and split_part(o.name, '/', 1) = v_reporte_id::text;

    return v_cantidad < 3 and exists (
        select 1
        from public.jc_sugerencias s
        where s.id = v_reporte_id
          and s.estado in ('pendiente', 'en_revision')
          and s.created_at > now() - interval '1 hour'
    );
exception
    when invalid_text_representation then return false;
end;
$$;

revoke all on function public.jc_sugerencia_admite_adjunto(text) from public;
grant execute on function public.jc_sugerencia_admite_adjunto(text) to anon, authenticated;

drop policy if exists jc_sugerencias_adjuntos_upload on storage.objects;
create policy jc_sugerencias_adjuntos_upload
on storage.objects for insert to anon, authenticated
with check (
    bucket_id = 'jc-sugerencias-adjuntos'
    and public.jc_sugerencia_admite_adjunto(name)
);

create or replace function public.jc_sugerencia_adjuntar_campamentista(
    p_ci text,
    p_sugerencia_id uuid,
    p_rutas text[]
)
returns integer
language plpgsql
security definer
set search_path = public, storage, pg_temp
as $$
declare
    v_inscrito_id text;
    v_total integer;
    v_nuevos integer;
begin
    select i.id::text into v_inscrito_id
    from public.inscritos i
    where i.ci = btrim(coalesce(p_ci, ''))
    limit 1;
    if v_inscrito_id is null or coalesce(cardinality(p_rutas), 0) not between 1 and 3 then
        raise exception 'No se pudieron validar las imágenes del reporte.';
    end if;
    if (select count(distinct ruta) from unnest(p_rutas) as ruta(ruta)) <> cardinality(p_rutas) then
        raise exception 'La lista contiene imágenes repetidas.';
    end if;
    if exists (
        select 1
        from unnest(p_rutas) as ruta(valor)
        where ruta.valor !~ ('^' || p_sugerencia_id::text || '/[0-9a-fA-F-]{36}\.(jpg|png|webp)$')
           or not exists (
               select 1 from storage.objects o
               where o.bucket_id = 'jc-sugerencias-adjuntos' and o.name = ruta.valor
           )
    ) then
        raise exception 'Una o más imágenes no pertenecen a este reporte.';
    end if;

    perform pg_advisory_xact_lock(hashtextextended('sugerencia:' || p_sugerencia_id::text, 0));
    select cardinality(s.adjuntos) into v_total
    from public.jc_sugerencias s
    where s.id = p_sugerencia_id
      and s.inscrito_id = v_inscrito_id
      and s.reportante_tipo = 'campamentista'
      and s.estado in ('pendiente', 'en_revision');
    if not found then
        raise exception 'El reporte no existe o ya fue cerrado.';
    end if;
    v_total := coalesce(v_total, 0);
    v_nuevos := cardinality(p_rutas);
    if v_total + v_nuevos > 3 then
        raise exception 'Cada reporte admite como máximo 3 imágenes.';
    end if;

    update public.jc_sugerencias
    set adjuntos = coalesce(adjuntos, array[]::text[]) || p_rutas,
        updated_at = now()
    where id = p_sugerencia_id;
    return v_nuevos;
end;
$$;

revoke all on function public.jc_sugerencia_adjuntar_campamentista(text, uuid, text[]) from public;
grant execute on function public.jc_sugerencia_adjuntar_campamentista(text, uuid, text[]) to anon, authenticated;

create or replace function public.jc_admin_adjuntar_sugerencia(
    p_admin_id text,
    p_password_hash text,
    p_sugerencia_id uuid,
    p_rutas text[]
)
returns integer
language plpgsql
security definer
set search_path = public, storage, pg_temp
as $$
declare
    v_total integer;
    v_nuevos integer;
begin
    if not public.jc_admin_autorizado_alguno(
        p_admin_id, p_password_hash, array['sugerenciasReportar', 'sugerencias']
    ) then
        raise exception 'No tienes permiso para reportar observaciones.';
    end if;
    if coalesce(cardinality(p_rutas), 0) not between 1 and 3 then
        raise exception 'Selecciona entre 1 y 3 imágenes.';
    end if;
    if (select count(distinct ruta) from unnest(p_rutas) as ruta(ruta)) <> cardinality(p_rutas) then
        raise exception 'La lista contiene imágenes repetidas.';
    end if;
    if exists (
        select 1
        from unnest(p_rutas) as ruta(valor)
        where ruta.valor !~ ('^' || p_sugerencia_id::text || '/[0-9a-fA-F-]{36}\.(jpg|png|webp)$')
           or not exists (
               select 1 from storage.objects o
               where o.bucket_id = 'jc-sugerencias-adjuntos' and o.name = ruta.valor
           )
    ) then
        raise exception 'Una o más imágenes no pertenecen a este reporte.';
    end if;

    perform pg_advisory_xact_lock(hashtextextended('sugerencia:' || p_sugerencia_id::text, 0));
    select cardinality(s.adjuntos) into v_total
    from public.jc_sugerencias s
    where s.id = p_sugerencia_id
      and s.administrador_id = p_admin_id
      and s.reportante_tipo = 'administrador'
      and s.estado in ('pendiente', 'en_revision');
    if not found then
        raise exception 'El reporte no existe o ya fue cerrado.';
    end if;
    v_total := coalesce(v_total, 0);
    v_nuevos := cardinality(p_rutas);
    if v_total + v_nuevos > 3 then
        raise exception 'Cada reporte admite como máximo 3 imágenes.';
    end if;

    update public.jc_sugerencias
    set adjuntos = coalesce(adjuntos, array[]::text[]) || p_rutas,
        updated_at = now()
    where id = p_sugerencia_id;
    return v_nuevos;
end;
$$;

revoke all on function public.jc_admin_adjuntar_sugerencia(text, text, uuid, text[]) from public;
grant execute on function public.jc_admin_adjuntar_sugerencia(text, text, uuid, text[]) to anon, authenticated;

create or replace function public.jc_sugerencia_estado(p_ci text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_inscrito_id text;
    v_maximo integer;
    v_reportes jsonb;
begin
    select i.id::text into v_inscrito_id
    from public.inscritos i
    where i.ci = btrim(coalesce(p_ci, ''))
    limit 1;

    select max_pendientes into v_maximo from public.jc_sugerencias_config where id = 'global';
    select coalesce(jsonb_agg(jsonb_build_object(
        'id', s.id, 'categoria', s.categoria, 'titulo', s.titulo,
        'descripcion', s.descripcion, 'estado', s.estado, 'respuesta', s.respuesta,
        'adjuntos', to_jsonb(s.adjuntos), 'created_at', s.created_at
    ) order by s.created_at desc), '[]'::jsonb)
    into v_reportes
    from public.jc_sugerencias s
    where s.inscrito_id = v_inscrito_id
      and s.reportante_tipo = 'campamentista'
      and s.estado in ('pendiente', 'en_revision');

    return jsonb_build_object(
        'max_pendientes', coalesce(v_maximo, 3),
        'reportes', coalesce(v_reportes, '[]'::jsonb)
    );
end;
$$;

create or replace function public.jc_admin_sugerencias_propias(p_admin_id text, p_password_hash text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_maximo integer;
    v_reportes jsonb;
begin
    if not public.jc_admin_autorizado_alguno(
        p_admin_id, p_password_hash, array['sugerenciasReportar', 'sugerencias']
    ) then
        raise exception 'No tienes permiso para reportar observaciones.';
    end if;
    select max_pendientes into v_maximo from public.jc_sugerencias_config where id = 'global';
    select coalesce(jsonb_agg(jsonb_build_object(
        'id', s.id, 'categoria', s.categoria, 'titulo', s.titulo,
        'descripcion', s.descripcion, 'estado', s.estado, 'respuesta', s.respuesta,
        'adjuntos', to_jsonb(s.adjuntos), 'created_at', s.created_at
    ) order by s.created_at desc), '[]'::jsonb)
    into v_reportes
    from public.jc_sugerencias s
    where s.administrador_id = p_admin_id
      and s.reportante_tipo = 'administrador'
      and s.estado in ('pendiente', 'en_revision');
    return jsonb_build_object('max_pendientes', coalesce(v_maximo, 3), 'reportes', v_reportes);
end;
$$;

create or replace function public.jc_admin_listar_sugerencias(p_admin_id text, p_password_hash text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
    if not public.jc_admin_autorizado_alguno(
        p_admin_id, p_password_hash, array['sugerenciasGestionar', 'sugerencias']
    ) then
        raise exception 'No tienes permiso para ver el buzón central.';
    end if;

    return coalesce((
        select jsonb_agg(jsonb_build_object(
            'id', s.id,
            'inscrito_id', s.inscrito_id,
            'administrador_id', s.administrador_id,
            'reportante_tipo', s.reportante_tipo,
            'ci', i.ci,
            'nombre', coalesce(i.nombre_completo, a.nombre),
            'rol', r.nombre,
            'categoria', s.categoria,
            'titulo', s.titulo,
            'descripcion', s.descripcion,
            'adjuntos', to_jsonb(s.adjuntos),
            'estado', s.estado,
            'respuesta', s.respuesta,
            'resuelto_por', s.resuelto_por,
            'resuelto_at', s.resuelto_at,
            'created_at', s.created_at,
            'updated_at', s.updated_at
        ) order by s.created_at desc)
        from public.jc_sugerencias s
        left join public.inscritos i on i.id::text = s.inscrito_id
        left join public.administradores a on a.id::text = s.administrador_id
        left join public.roles r on r.id = a.rol_id
    ), '[]'::jsonb);
end;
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
        'solo_cronograma', (select c.solo_cronograma from public.jc_cronograma_config c where c.id = 'global'),
        'puede_editar', v_puede_editar,
        'puede_configurar', v_puede_configurar
    );
end;
$$;

create or replace function public.jc_admin_guardar_modo_solo_cronograma(
    p_admin_id text,
    p_password_hash text,
    p_solo_cronograma boolean
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
    if not public.jc_admin_autorizado(p_admin_id, p_password_hash, 'cronogramaConfig') then
        raise exception 'No tienes permiso para configurar el contenido del inicio.';
    end if;
    update public.jc_cronograma_config
    set solo_cronograma = p_solo_cronograma, updated_at = now()
    where id = 'global';
    return found;
end;
$$;

create or replace function public.jc_modo_solo_cronograma_publico()
returns boolean
language sql
security definer
set search_path = public, pg_temp
as $$
    select coalesce(solo_cronograma, false)
    from public.jc_cronograma_config
    where id = 'global';
$$;

grant execute on function public.jc_sugerencia_estado(text) to anon, authenticated;
grant execute on function public.jc_admin_sugerencias_propias(text, text) to anon, authenticated;
grant execute on function public.jc_admin_listar_sugerencias(text, text) to anon, authenticated;
grant execute on function public.jc_admin_guardar_modo_solo_cronograma(text, text, boolean) to anon, authenticated;
grant execute on function public.jc_modo_solo_cronograma_publico() to anon, authenticated;

notify pgrst, 'reload schema';

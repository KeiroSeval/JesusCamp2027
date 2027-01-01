let actividadesCompetenciaGlobal = [];
let actividadCompetenciaActiva = null;
let partidosCompetenciaGlobal = [];
let partidoCompetenciaActivo = null;
let eventosCompetenciaGlobal = [];
let puntajesCompetenciaGlobal = [];
let sancionesCompetenciaGlobal = [];
let premiosCompetenciaGlobal = [];
let importacionPuntajesPendiente = [];
let configDisciplinaGlobal = { puntos_amarilla: 1, puntos_roja: 3, puntos_blanca: 2 };

function clavePartidoSesionCompetencia(actividadId) {
    return `jc_competencia_partido_${actividadId}`;
}

function claveEventosSesionCompetencia(actividadId) {
    return `jc_competencia_eventos_${actividadId}`;
}
const SQL_DISCIPLINA = `create table if not exists public.jc_disciplina_config (
    id text primary key,
    puntos_amarilla numeric not null default 1,
    puntos_roja numeric not null default 3,
    puntos_blanca numeric not null default 2,
    actualizado_por text,
    updated_at timestamptz not null default now()
);

create table if not exists public.jc_sanciones (
    id uuid primary key default gen_random_uuid(),
    equipo text not null,
    inscrito_id uuid,
    nombre_persona text not null default '',
    tipo_tarjeta text not null,
    motivo text not null,
    puntos_negativos numeric not null default 0,
    registrado_por text,
    created_at timestamptz not null default now()
);

create table if not exists public.jc_premios (
    id uuid primary key default gen_random_uuid(),
    equipo text not null,
    nombre text not null,
    detalle text not null default '',
    puntos numeric not null default 0,
    registrado_por text,
    created_at timestamptz not null default now()
);

alter table public.jc_disciplina_config enable row level security;
alter table public.jc_sanciones enable row level security;
alter table public.jc_premios enable row level security;`;
let vistaCompetenciasActiva = 'actividades';

function mostrarErrorCompetencias(mensaje) {
    const estado = document.getElementById('estadoCompetencias');
    if (estado) {
        estado.textContent = mensaje;
        estado.className = 'mt-3 text-xs font-semibold text-red-700';
    }
}

function mostrarEstadoCompetencias(mensaje) {
    const estado = document.getElementById('estadoCompetencias');
    if (estado) {
        estado.textContent = mensaje;
        estado.className = 'mt-3 text-xs font-semibold text-indigo-900';
    }
}

function inicializarCompetencias() {
    const sql = document.getElementById('sqlDisciplina');
    if (sql && !sql.textContent.trim()) sql.textContent = SQL_DISCIPLINA;
    const formConfig = document.getElementById('formConfigDisciplina');
    const formSancion = document.getElementById('formSancionDisciplina');
    const formPremio = document.getElementById('formPremioCompetencia');
    const equipoSancion = document.getElementById('sancionEquipo');
    if (formConfig) formConfig.onsubmit = guardarConfigDisciplina;
    if (formSancion) formSancion.onsubmit = guardarSancionDisciplina;
    if (formPremio) formPremio.onsubmit = guardarPremioCompetencia;
    if (equipoSancion) equipoSancion.onchange = renderizarParticipantesDisciplina;
    if (document.getElementById('formNuevaCompetencia')) {
        document.getElementById('formNuevaCompetencia').onsubmit = guardarCompetencia;
    }
    actualizarFormularioCompetencia();
    cambiarVistaCompetencias(vistaCompetenciasActiva);
    renderizarEquiposCompetencia();
    renderizarEquiposDisciplina();
    cargarDisciplina();
    cargarTablaPuntajeGeneral();
    cargarCompetencias();
}

function renderizarEquiposCompetencia() {
    const contenedor = document.getElementById('equiposCompetencia');
    if (!contenedor) return;

    const equipos = obtenerEquiposCampamento();

    if (!equipos.length) {
        contenedor.innerHTML = '<p class="text-xs text-yellow-800">No hay equipos asignados a campamentistas. Asígnalos desde Inscritos &amp; Staff para configurar actividades.</p>';
        return;
    }

    contenedor.innerHTML = `<p class="text-xs text-gray-700">Todas las actividades incluirán automáticamente a los ${equipos.length} equipos que tienen campamentistas asignados:</p>
        <p class="mt-2 flex flex-wrap gap-2">${equipos.map(equipo => `<span class="rounded-full bg-indigo-50 px-2.5 py-1 text-xs font-semibold text-indigo-900">${escaparHtml(equipo)}</span>`).join('')}</p>`;
}

function obtenerEquiposCampamento() {
    return [...new Set([
        ...(listaInscritosGlobal || [])
            .filter(inscrito => !inscrito.es_staff)
            .map(inscrito => String(inscrito.equipo || '').trim())
    ].filter(equipo => equipo && equipo !== 'Sin Asignar'))]
        .sort((a, b) => a.localeCompare(b, 'es'));
}

function minimoParticipantesActividadCompetencia(actividad) {
    const minimo = Number(actividad?.min_participantes_por_equipo);
    return Number.isInteger(minimo) && minimo >= 1 ? minimo : 1;
}

function renderizarEquiposDisciplina() {
    const equipos = obtenerEquiposCampamento();
    ['sancionEquipo', 'premioEquipo'].forEach(id => {
        const select = document.getElementById(id);
        if (!select) return;
        const seleccionado = select.value;
        select.innerHTML = '<option value="">Selecciona un equipo</option>' + equipos.map(equipo =>
            `<option value="${escaparHtml(equipo)}">${escaparHtml(equipo)}</option>`).join('');
        if (equipos.includes(seleccionado)) select.value = seleccionado;
    });
    renderizarParticipantesDisciplina();
}

function asegurarOpcionEquipo(selectId, equipo) {
    const select = document.getElementById(selectId);
    if (!select) return;
    if (![...select.options].some(option => option.value === equipo)) {
        select.add(new Option(equipo, equipo));
    }
    select.value = equipo;
}

function renderizarParticipantesDisciplina() {
    const select = document.getElementById('sancionParticipante');
    if (!select) return;
    const equipo = document.getElementById('sancionEquipo')?.value;
    const seleccionado = select.value;
    const personas = (listaInscritosGlobal || []).filter(inscrito => inscrito.equipo === equipo);
    select.innerHTML = '<option value="">Sin participante específico</option>' + personas.map(persona =>
        `<option value="${escaparHtml(persona.id)}">${escaparHtml(persona.nombre_completo)}</option>`).join('');
    if (personas.some(persona => String(persona.id) === seleccionado)) select.value = seleccionado;
}

function obtenerCostoTarjeta(tipo) {
    return Number(configDisciplinaGlobal[`puntos_${tipo}`] || 0);
}

async function cargarDisciplina() {
    const [configResult, sancionesResult, premiosResult] = await Promise.all([
        db.from('jc_disciplina_config').select('*').eq('id', 'global').maybeSingle(),
        db.from('jc_sanciones').select('*').order('created_at', { ascending: false }),
        db.from('jc_premios').select('*').order('created_at', { ascending: false })
    ]);
    if (configResult.error || sancionesResult.error || premiosResult.error) {
        const error = configResult.error || sancionesResult.error || premiosResult.error;
        console.error('Error cargando disciplina:', error);
        ['listaSancionesDisciplina', 'listaPremiosCompetencia'].forEach(id => {
            const contenedor = document.getElementById(id);
            if (contenedor) contenedor.innerHTML =
                `<p class="rounded-xl bg-red-50 p-3 text-xs text-red-800">No se pudo cargar la información: ${escaparHtml(error.message)}. Ejecuta la migración indicada y revisa las políticas RLS.</p>`;
        });
        mostrarErrorCompetencias(`No se pudo cargar disciplina y premios: ${error.message}`);
        return;
    }

    configDisciplinaGlobal = configResult.data || configDisciplinaGlobal;
    sancionesCompetenciaGlobal = sancionesResult.data || [];
    premiosCompetenciaGlobal = premiosResult.data || [];
    document.getElementById('puntosAmarilla').value = configDisciplinaGlobal.puntos_amarilla;
    document.getElementById('puntosRoja').value = configDisciplinaGlobal.puntos_roja;
    document.getElementById('puntosBlanca').value = configDisciplinaGlobal.puntos_blanca;
    renderizarListaSanciones();
    renderizarListaPremios();
    renderizarEquiposDisciplina();
    await cargarTablaPuntajeGeneral();
}

async function guardarConfigDisciplina(event) {
    event.preventDefault();
    const config = {
        id: 'global',
        puntos_amarilla: Number(document.getElementById('puntosAmarilla').value),
        puntos_roja: Number(document.getElementById('puntosRoja').value),
        puntos_blanca: Number(document.getElementById('puntosBlanca').value),
        actualizado_por: adminSesion?.nombre || 'Administrador',
        updated_at: new Date().toISOString()
    };
    if ([config.puntos_amarilla, config.puntos_roja, config.puntos_blanca]
        .some(puntos => !Number.isFinite(puntos) || puntos < 0)) {
        alert('Los descuentos deben ser números iguales o mayores a cero.');
        return;
    }
    const { error } = await db.from('jc_disciplina_config')
        .upsert([config], { onConflict: 'id' });
    if (error) {
        console.error('Error guardando configuración disciplinaria:', error);
        mostrarErrorCompetencias(`No se pudieron guardar los descuentos: ${error.message}`);
        return;
    }
    configDisciplinaGlobal = config;
    await registrarLogAuditoria('Configuración disciplinaria', 'Competencias', 'Actualizó el descuento de puntos por tarjeta.');
    mostrarEstadoCompetencias('Descuentos disciplinarios guardados.');
}

async function guardarSancionDisciplina(event) {
    event.preventDefault();
    const tipo = document.getElementById('sancionTipo').value;
    const personaId = document.getElementById('sancionParticipante').value;
    const persona = (listaInscritosGlobal || []).find(inscrito => String(inscrito.id) === personaId);
    const equipo = document.getElementById('sancionEquipo').value;
    if (!equipo || (personaId && (!persona || persona.equipo !== equipo))) {
        alert('Selecciona un equipo y, si corresponde, un participante perteneciente a ese equipo.');
        return;
    }
    const puntosNegativos = obtenerCostoTarjeta(tipo);
    if (!Number.isFinite(puntosNegativos) || puntosNegativos < 0) {
        mostrarErrorCompetencias('Configura primero un descuento válido para esta tarjeta.');
        return;
    }
    const payload = {
        equipo,
        inscrito_id: persona?.id || null,
        nombre_persona: persona?.nombre_completo || '',
        tipo_tarjeta: tipo,
        motivo: document.getElementById('sancionMotivo').value.trim(),
        puntos_negativos: puntosNegativos,
        registrado_por: adminSesion?.nombre || 'Administrador'
    };
    if (!payload.motivo) {
        alert('Escribe el motivo de la sanción.');
        return;
    }
    const id = document.getElementById('sancionIdEdit').value;
    const { error } = id
        ? await db.from('jc_sanciones').update(payload).eq('id', id)
        : await db.from('jc_sanciones').insert([payload]);
    if (error) {
        console.error('Error guardando tarjeta disciplinaria:', error);
        mostrarErrorCompetencias(`No se pudo guardar la tarjeta: ${error.message}`);
        return;
    }
    await registrarLogAuditoria(id ? 'Sanción actualizada' : 'Tarjeta disciplinaria', 'Competencias',
        `${tipo} para ${equipo}${persona ? ` (${persona.nombre_completo})` : ''}: −${puntosNegativos} puntos.`);
    event.target.reset();
    cancelarEdicionSancion();
    renderizarEquiposDisciplina();
    await cargarDisciplina();
    mostrarEstadoCompetencias(id
        ? 'Sanción actualizada.'
        : `Tarjeta ${tipo} registrada; se descontaron ${puntosNegativos} puntos a ${equipo}.`);
}

function renderizarListaSanciones() {
    const contenedor = document.getElementById('listaSancionesDisciplina');
    if (!contenedor) return;
    if (!sancionesCompetenciaGlobal.length) {
        contenedor.innerHTML = '<p class="rounded-xl bg-gray-50 p-3 text-xs text-gray-500">Todavía no hay tarjetas disciplinarias registradas.</p>';
        return;
    }
    const etiquetas = { amarilla: 'Amarilla', roja: 'Roja', blanca: 'Blanca' };
    contenedor.innerHTML = `<div class="overflow-x-auto"><table class="w-full text-left text-xs">
        <thead class="bg-gray-50 uppercase text-gray-500"><tr><th class="p-2">Fecha</th><th class="p-2">Tarjeta</th><th class="p-2">Equipo / participante</th><th class="p-2">Motivo</th><th class="p-2 text-right">Descuento</th><th class="p-2 text-center">Acciones</th></tr></thead>
        <tbody class="divide-y">${sancionesCompetenciaGlobal.map(sancion => `<tr>
            <td class="whitespace-nowrap p-2">${escaparHtml(formatearFechaHora24(sancion.created_at))}</td>
            <td class="p-2 font-bold">${escaparHtml(etiquetas[sancion.tipo_tarjeta] || sancion.tipo_tarjeta)}</td>
            <td class="p-2">${escaparHtml(sancion.equipo)}${sancion.nombre_persona ? `<br><span class="text-gray-500">${escaparHtml(sancion.nombre_persona)}</span>` : ''}</td>
            <td class="p-2">${escaparHtml(sancion.motivo)}</td>
            <td class="p-2 text-right font-bold text-rose-700">−${Number(sancion.puntos_negativos).toLocaleString('es')}</td>
            <td class="p-2 text-center"><div class="flex justify-center gap-1">
                <button type="button" onclick="prepararEditarSancion(decodeURIComponent('${argumentoSeguroJs(sancion.id)}'))" class="rounded-lg bg-yellow-100 px-2 py-1 font-bold text-yellow-900" aria-label="Editar sanción">Editar</button>
                <button type="button" onclick="eliminarSancionCompetencia(decodeURIComponent('${argumentoSeguroJs(sancion.id)}'))" class="rounded-lg bg-rose-100 px-2 py-1 font-bold text-rose-800" aria-label="Eliminar sanción">Eliminar</button>
            </div></td>
        </tr>`).join('')}</tbody></table></div>`;
}

function prepararEditarSancion(id) {
    const sancion = sancionesCompetenciaGlobal.find(item => String(item.id) === String(id));
    if (!sancion) return;
    document.getElementById('sancionIdEdit').value = sancion.id;
    asegurarOpcionEquipo('sancionEquipo', sancion.equipo);
    renderizarParticipantesDisciplina();
    document.getElementById('sancionParticipante').value = sancion.inscrito_id || '';
    document.getElementById('sancionTipo').value = sancion.tipo_tarjeta;
    document.getElementById('sancionMotivo').value = sancion.motivo || '';
    document.getElementById('btnGuardarSancion').textContent = 'Guardar cambios';
    document.getElementById('btnCancelarEdicionSancion').classList.remove('hidden');
    cambiarVistaCompetencias('sanciones');
    document.getElementById('formSancionDisciplina').scrollIntoView({ behavior: 'smooth', block: 'center' });
}

function cancelarEdicionSancion() {
    const form = document.getElementById('formSancionDisciplina');
    if (!form) return;
    form.reset();
    document.getElementById('sancionIdEdit').value = '';
    document.getElementById('btnGuardarSancion').textContent = 'Registrar tarjeta y descuento';
    document.getElementById('btnCancelarEdicionSancion').classList.add('hidden');
    renderizarEquiposDisciplina();
}

async function eliminarSancionCompetencia(id) {
    if (!confirm('¿Eliminar esta sanción? Los puntos descontados se recalcularán en el puntaje general.')) return;
    const sancion = sancionesCompetenciaGlobal.find(item => String(item.id) === String(id));
    const { error } = await db.from('jc_sanciones').delete().eq('id', id);
    if (error) {
        console.error('Error eliminando sanción:', error);
        mostrarErrorCompetencias(`No se pudo eliminar la sanción: ${error.message}`);
        return;
    }
    await registrarLogAuditoria('Sanción eliminada', 'Competencias', `Eliminó una sanción de ${sancion?.equipo || 'un equipo'}.`);
    await cargarDisciplina();
    mostrarEstadoCompetencias('Sanción eliminada.');
}

function renderizarListaPremios() {
    const contenedor = document.getElementById('listaPremiosCompetencia');
    if (!contenedor) return;
    if (!premiosCompetenciaGlobal.length) {
        contenedor.innerHTML = '<p class="rounded-xl bg-gray-50 p-3 text-xs text-gray-500">Todavía no hay premios registrados.</p>';
        return;
    }
    contenedor.innerHTML = `<div class="overflow-x-auto"><table class="w-full text-left text-xs">
        <thead class="bg-gray-50 uppercase text-gray-500"><tr><th class="p-2">Fecha</th><th class="p-2">Equipo</th><th class="p-2">Premio</th><th class="p-2">Detalle</th><th class="p-2 text-right">Puntos</th><th class="p-2 text-center">Acciones</th></tr></thead>
        <tbody class="divide-y">${premiosCompetenciaGlobal.map(premio => `<tr>
            <td class="whitespace-nowrap p-2">${escaparHtml(formatearFechaDDMMYYYY(premio.created_at))}</td>
            <td class="p-2 font-semibold">${escaparHtml(premio.equipo)}</td>
            <td class="p-2 font-bold">${escaparHtml(premio.nombre)}</td>
            <td class="p-2">${escaparHtml(premio.detalle || '—')}</td>
            <td class="p-2 text-right font-bold text-yellow-700">+${Number(premio.puntos).toLocaleString('es')}</td>
            <td class="p-2 text-center"><div class="flex justify-center gap-1">
                <button type="button" onclick="prepararEditarPremio(decodeURIComponent('${argumentoSeguroJs(premio.id)}'))" class="rounded-lg bg-yellow-100 px-2 py-1 font-bold text-yellow-900">Editar</button>
                <button type="button" onclick="eliminarPremioCompetencia(decodeURIComponent('${argumentoSeguroJs(premio.id)}'))" class="rounded-lg bg-rose-100 px-2 py-1 font-bold text-rose-800">Eliminar</button>
            </div></td>
        </tr>`).join('')}</tbody></table></div>`;
}

async function guardarPremioCompetencia(event) {
    event.preventDefault();
    const id = document.getElementById('premioIdEdit').value;
    const payload = {
        equipo: document.getElementById('premioEquipo').value,
        nombre: document.getElementById('premioNombre').value.trim(),
        detalle: document.getElementById('premioDetalle').value.trim(),
        puntos: Number(document.getElementById('premioPuntos').value),
        registrado_por: adminSesion?.nombre || 'Administrador'
    };
    if (!payload.equipo || !payload.nombre || !Number.isFinite(payload.puntos) || payload.puntos < 0) {
        mostrarErrorCompetencias('Selecciona el equipo, describe el premio e ingresa puntos válidos (0 o más).');
        return;
    }
    const result = id
        ? await db.from('jc_premios').update(payload).eq('id', id)
        : await db.from('jc_premios').insert([payload]);
    if (result.error) {
        console.error('Error guardando premio:', result.error);
        mostrarErrorCompetencias(`No se pudo guardar el premio: ${result.error.message}`);
        return;
    }
    await registrarLogAuditoria(id ? 'Premio actualizado' : 'Premio registrado', 'Competencias',
        `${payload.nombre} para ${payload.equipo}: +${payload.puntos} puntos.`);
    cancelarEdicionPremio();
    await cargarDisciplina();
    mostrarEstadoCompetencias(id ? 'Premio actualizado.' : 'Premio registrado.');
}

function prepararEditarPremio(id) {
    const premio = premiosCompetenciaGlobal.find(item => String(item.id) === String(id));
    if (!premio) return;
    document.getElementById('premioIdEdit').value = premio.id;
    asegurarOpcionEquipo('premioEquipo', premio.equipo);
    document.getElementById('premioNombre').value = premio.nombre || '';
    document.getElementById('premioPuntos').value = premio.puntos;
    document.getElementById('premioDetalle').value = premio.detalle || '';
    document.getElementById('btnGuardarPremio').textContent = 'Guardar cambios';
    document.getElementById('btnCancelarEdicionPremio').classList.remove('hidden');
    cambiarVistaCompetencias('sanciones');
    document.getElementById('formPremioCompetencia').scrollIntoView({ behavior: 'smooth', block: 'center' });
}

function cancelarEdicionPremio() {
    const form = document.getElementById('formPremioCompetencia');
    if (!form) return;
    form.reset();
    document.getElementById('premioIdEdit').value = '';
    document.getElementById('btnGuardarPremio').textContent = 'Registrar premio';
    document.getElementById('btnCancelarEdicionPremio').classList.add('hidden');
    renderizarEquiposDisciplina();
}

async function eliminarPremioCompetencia(id) {
    if (!confirm('¿Eliminar este premio? Los puntos se descontarán del puntaje general.')) return;
    const premio = premiosCompetenciaGlobal.find(item => String(item.id) === String(id));
    const { error } = await db.from('jc_premios').delete().eq('id', id);
    if (error) {
        console.error('Error eliminando premio:', error);
        mostrarErrorCompetencias(`No se pudo eliminar el premio: ${error.message}`);
        return;
    }
    await registrarLogAuditoria('Premio eliminado', 'Competencias', `Eliminó ${premio?.nombre || 'un premio'} de ${premio?.equipo || 'un equipo'}.`);
    await cargarDisciplina();
    mostrarEstadoCompetencias('Premio eliminado.');
}

function cambiarVistaCompetencias(vista, actividadId = null) {
    const vistasPermitidas = ['parametros', 'sanciones', 'actividades'];
    if (!vistasPermitidas.includes(vista)) return;
    const panel = document.getElementById('tabCompetencias');
    if (panel?.classList.contains('hidden')) cambiarPestana('competencias');
    if (!panel || panel.classList.contains('hidden')) return;

    vistaCompetenciasActiva = vista;
    const actividadEspecifica = vista === 'actividades' && Boolean(actividadId);
    document.querySelectorAll('[data-competencia-vista]').forEach(elemento => {
        elemento.classList.toggle('hidden', elemento.dataset.competenciaVista !== vista);
    });
    document.getElementById('seccionPuntajeGeneral')?.classList.toggle('hidden', vista !== 'actividades' || actividadEspecifica);
    const seccionActividades = document.querySelector('[data-competencia-vista="actividades"].grid');
    seccionActividades?.firstElementChild?.classList.toggle('hidden', actividadEspecifica);
    const detalleActividad = document.getElementById('detalleCompetencia');
    if (detalleActividad) {
        detalleActividad.classList.toggle('xl:col-span-2', !actividadEspecifica);
        detalleActividad.classList.toggle('xl:col-span-3', actividadEspecifica);
    }
    document.querySelectorAll('.competencia-subnav-btn[data-vista]').forEach(boton => {
        const activa = boton.dataset.vista === vista;
        boton.classList.toggle('is-active', Boolean(activa));
        if (activa) boton.setAttribute('aria-current', 'page');
        else boton.removeAttribute('aria-current');
    });
    if (vista === 'actividades' && !actividadId) {
        actividadCompetenciaActiva = null;
        const detalle = document.getElementById('detalleCompetencia');
        if (detalle) detalle.innerHTML = '<div class="py-8 text-center text-sm text-gray-500">Selecciona una actividad para aplicar sus puntajes.</div>';
        renderizarListaCompetencias();
    }
    const actividadNavActiva = actividadEspecifica ? actividadId : null;
    document.querySelectorAll('[data-actividad-nav]').forEach(boton => {
        const activa = String(boton.dataset.actividadNav) === String(actividadNavActiva);
        boton.classList.toggle('is-active', activa);
        if (activa) boton.setAttribute('aria-current', 'page');
        else boton.removeAttribute('aria-current');
    });
    if (window.matchMedia('(max-width: 767px)').matches) establecerAdminSidebarVisible(false);
    if (actividadId) {
        abrirDetalleCompetencia(actividadId);
    }
}

function abrirCompetenciasDesdeNav() {
    const panel = document.getElementById('tabCompetencias');
    const submenu = document.getElementById('submenuCompetencias');
    const boton = document.getElementById('navCompetencias');
    if (!tienePermisoAdmin('competencias')) {
        const participantesActivo = !document.getElementById('tabParticipantes')?.classList.contains('hidden');
        if (participantesActivo && submenu && !submenu.classList.contains('hidden')) {
            submenu.classList.add('hidden');
            boton?.setAttribute('aria-expanded', 'false');
            return;
        }
        cambiarPestana('participantes');
        submenu?.classList.remove('hidden');
        boton?.setAttribute('aria-expanded', 'true');
        return;
    }
    if (panel && !panel.classList.contains('hidden') && submenu && !submenu.classList.contains('hidden')) {
        submenu.classList.add('hidden');
        boton?.setAttribute('aria-expanded', 'false');
        return;
    }
    cambiarPestana('competencias');
    cambiarVistaCompetencias('actividades');
}

function iconoActividadCompetencia(tipo) {
    if (tipo === 'futbol') return 'fa-futbol';
    if (tipo === 'voley') return 'fa-volleyball';
    return 'fa-khanda';
}

function actualizarFormularioCompetencia() {
    const tipo = document.getElementById('competenciaTipo')?.value || 'juego';
    const esDeporte = tipo === 'futbol' || tipo === 'voley';
    document.getElementById('contenedorModoCalificacion')?.classList.toggle('hidden', tipo !== 'juego');
    document.getElementById('contenedorModalidad')?.classList.toggle('hidden', !esDeporte);
    document.getElementById('contenedorPuntosPartido')?.classList.toggle('hidden', !esDeporte);
    document.getElementById('configFutbol')?.classList.toggle('hidden', tipo !== 'futbol');
    document.getElementById('configVoley')?.classList.toggle('hidden', tipo !== 'voley');
    const etiquetaEquipos = document.getElementById('etiquetaEquiposCompetencia');
    if (etiquetaEquipos) etiquetaEquipos.textContent = 'Equipos incluidos automáticamente';
}

async function copiarSqlDisciplina() {
    try {
        await navigator.clipboard.writeText(SQL_DISCIPLINA);
        mostrarEstadoCompetencias('Migración copiada. Ejecútala una vez en Supabase para habilitar el registro disciplinario.');
    } catch (error) {
        console.error('No se pudo copiar la migración disciplinaria:', error);
        mostrarErrorCompetencias('No se pudo copiar automáticamente. Selecciona y copia el script de migración desde el apartado de disciplina.');
    }
}

function validarActividadCompetencia(actividad) {
    if (!actividad) throw new Error('No se seleccionó una actividad.');
    if (actividad.estado === 'finalizada') throw new Error('Esta actividad ya está finalizada.');
    if (typeof obtenerEquiposSinRoster === 'function') {
        const pendientes = obtenerEquiposSinRoster(actividad);
        if (pendientes.length) {
            throw new Error(`Antes de habilitar esta actividad, registra el mínimo de ${minimoParticipantesActividadCompetencia(actividad)} participante(s) por equipo. Pendiente: ${pendientes.join(', ')}.`);
        }
    }
}

async function cargarCompetencias() {
    const lista = document.getElementById('listaCompetencias');
    if (!lista) return;
    mostrarEstadoCompetencias('Cargando actividades...');

    const { data, error } = await db.from('jc_actividades')
        .select('*')
        .order('created_at', { ascending: false });

    if (error) {
        console.error('Error cargando actividades:', error);
        lista.innerHTML = '<p class="rounded-xl bg-red-50 p-3 text-xs text-red-800">No se pudieron cargar las actividades.</p>';
        mostrarErrorCompetencias(`No se puede acceder a las actividades: ${error.message}. Verifica la conexión y las políticas RLS.`);
        return;
    }

    const equiposActuales = obtenerEquiposCampamento();
    actividadesCompetenciaGlobal = (data || []).map(actividad => ({
        ...actividad,
        equipos: equiposActuales,
        min_participantes_por_equipo: minimoParticipantesActividadCompetencia(actividad)
    }));
    renderizarEquiposCompetencia();
    renderizarEquiposDisciplina();
    await cargarTablaPuntajeGeneral();
    renderizarListaCompetencias();
    mostrarEstadoCompetencias(`${actividadesCompetenciaGlobal.length} actividad(es) cargada(s).`);

    if (actividadCompetenciaActiva) {
        const actualizada = actividadesCompetenciaGlobal.find(item => item.id === actividadCompetenciaActiva.id);
        if (actualizada) {
            actividadCompetenciaActiva = actualizada;
            await abrirDetalleCompetencia(actualizada.id);
        } else {
            actividadCompetenciaActiva = null;
            document.getElementById('detalleCompetencia').innerHTML = '<div class="py-8 text-center text-sm text-gray-500">Selecciona una actividad para ver sus partidos y resultados.</div>';
            cambiarVistaCompetencias('actividades');
        }
    } else {
        document.getElementById('detalleCompetencia').innerHTML = '<div class="py-8 text-center text-sm text-gray-500">Selecciona una actividad para ver sus partidos y resultados.</div>';
    }
}

function renderizarListaCompetencias() {
    const lista = document.getElementById('listaCompetencias');
    const nombresTipo = { juego: 'Juego / prueba', futbol: 'Fútbol', voley: 'Vóley' };
    if (lista) {
        lista.innerHTML = actividadesCompetenciaGlobal.length
            ? actividadesCompetenciaGlobal.map(actividad => `<details class="rounded-xl border border-gray-200 bg-white">
                <summary class="cursor-pointer list-none p-3">
                    <span class="flex items-start justify-between gap-2">
                        <span class="font-bold text-gray-800"><i class="fa-solid ${iconoActividadCompetencia(actividad.tipo)} mr-1 text-indigo-600" aria-hidden="true"></i>${escaparHtml(actividad.nombre)}</span>
                        <span class="shrink-0 rounded-full bg-gray-100 px-2 py-1 text-[10px] font-bold text-gray-600">${escaparHtml(nombresTipo[actividad.tipo] || actividad.tipo)}</span>
                    </span>
                    <span class="mt-1 block text-[11px] text-gray-500">${(actividad.equipos || []).length} equipo(s) · mínimo ${minimoParticipantesActividadCompetencia(actividad)} por equipo · ${actividad.estado === 'finalizada' ? 'Finalizada' : 'Activa'}</span>
                </summary>
                <div class="border-t p-3">
                    <button type="button" data-actividad-id="${escaparHtml(actividad.id)}" class="competencia-seleccionar rounded-lg bg-indigo-700 px-3 py-2 text-xs font-bold text-white">Abrir actividad</button>
                </div>
            </details>`).join('')
            : '<p class="rounded-xl bg-gray-50 p-3 text-xs text-gray-500">Aún no hay actividades configuradas. Crea una en Parámetros.</p>';
        lista.querySelectorAll('.competencia-seleccionar').forEach(boton => {
            boton.addEventListener('click', () => cambiarVistaCompetencias('actividades', boton.dataset.actividadId));
        });
    }

    const nav = document.getElementById('competenciasActividadNav');
    if (nav) nav.innerHTML = actividadesCompetenciaGlobal.map(actividad => `
        <button type="button" data-actividad-nav="${escaparHtml(actividad.id)}"
            class="competencia-subnav-btn competencia-subnav-btn--actividad ${actividadCompetenciaActiva?.id === actividad.id ? 'is-active' : ''}"
            ${actividadCompetenciaActiva?.id === actividad.id ? 'aria-current="page"' : ''}
            onclick="cambiarVistaCompetencias('actividades', decodeURIComponent('${argumentoSeguroJs(actividad.id)}'))">
            <i class="fa-solid ${iconoActividadCompetencia(actividad.tipo)}"></i><span class="truncate">${escaparHtml(actividad.nombre)}</span>
        </button>`).join('');

    const configuracion = document.getElementById('listaConfiguracionCompetencias');
    if (configuracion) {
        configuracion.innerHTML = actividadesCompetenciaGlobal.length
            ? actividadesCompetenciaGlobal.map(actividad => `<details class="rounded-xl border border-gray-200 bg-white">
                <summary class="cursor-pointer p-3">
                    <span class="block truncate font-bold text-gray-800">${escaparHtml(actividad.nombre)}</span>
                    <span class="block text-[11px] text-gray-500">${escaparHtml(nombresTipo[actividad.tipo] || actividad.tipo)} · ${actividad.estado === 'finalizada' ? 'Finalizada' : 'Activa'} · ${(actividad.equipos || []).length} equipos</span>
                </summary>
                <div class="flex gap-2 border-t p-3">
                    <button type="button" onclick="prepararEditarCompetencia(decodeURIComponent('${argumentoSeguroJs(actividad.id)}'))" class="rounded-lg bg-yellow-100 px-2 py-1 text-xs font-bold text-yellow-900">Editar</button>
                    <button type="button" onclick="eliminarActividadCompetencia(decodeURIComponent('${argumentoSeguroJs(actividad.id)}'))" class="rounded-lg bg-rose-100 px-2 py-1 text-xs font-bold text-rose-800">Eliminar</button>
                </div>
            </details>`).join('')
            : '<p class="rounded-xl bg-gray-50 p-3 text-xs text-gray-500">Todavía no hay actividades configuradas.</p>';
    }
}

async function exportarCompetenciasCsv() {
    const [{ data: actividades, error: errorActividades }, { data: puntajes, error: errorPuntajes }] = await Promise.all([
        db.from('jc_actividades').select('id, nombre, tipo, fecha_realizacion'),
        db.from('jc_puntajes').select('actividad_id, equipo, lugar, puntos, resultado_bruto, resultado_segundos, detalle')
    ]);
    if (errorActividades || errorPuntajes) {
        const error = errorActividades || errorPuntajes;
        console.error('Error exportando competencias:', error);
        mostrarErrorCompetencias(`No se pudieron exportar las actividades y puntajes: ${error.message}`);
        return;
    }
    const porId = new Map((actividades || []).map(actividad => [String(actividad.id), actividad]));
    const filas = (puntajes || []).map(puntaje => ({
        actividad_id: puntaje.actividad_id,
        actividad: porId.get(String(puntaje.actividad_id))?.nombre || '',
        tipo: porId.get(String(puntaje.actividad_id))?.tipo || '',
        fecha_realizacion: porId.get(String(puntaje.actividad_id))?.fecha_realizacion || '',
        equipo: puntaje.equipo,
        lugar: puntaje.lugar,
        puntos: puntaje.puntos,
        resultado_bruto: puntaje.resultado_bruto,
        resultado_segundos: puntaje.resultado_segundos,
        detalle: puntaje.detalle
    }));
    descargarCsv('actividades-y-puntajes-jesus-camp-2027.csv', [
        'actividad_id', 'actividad', 'tipo', 'fecha_realizacion', 'equipo', 'lugar', 'puntos',
        'resultado_bruto', 'resultado_segundos', 'detalle'
    ], filas);
}

function cancelarImportacionPuntajesCsv() {
    importacionPuntajesPendiente = [];
    document.getElementById('vistaPreviaImportacionPuntajes').classList.add('hidden');
}

function prepararImportacionPuntajesCsv(archivo) {
    if (!archivo) return;
    if (!tienePermisoAdmin('competencias')) {
        alert('No tienes permiso para importar puntajes.');
        document.getElementById('archivoImportarPuntajes').value = '';
        return;
    }
    archivo.text().then(texto => {
        const filas = analizarCsv(texto);
        const columnasPermitidas = new Set([
            'actividad_id', 'actividad', 'tipo', 'fecha_realizacion', 'equipo', 'lugar', 'puntos',
            'resultado_bruto', 'resultado_segundos', 'detalle'
        ]);
        const actividadesPorId = new Map(actividadesCompetenciaGlobal.map(item => [String(item.id), item]));
        const paresVistos = new Set();
        const errores = [];
        importacionPuntajesPendiente = filas.map(({ numero, datos }) => {
            const actividad = actividadesPorId.get(String(datos.actividad_id || '').trim());
            const equipo = (datos.equipo || '').trim();
            const clave = `${datos.actividad_id}\u0000${equipo}`;
            let error = '';
            const desconocidas = Object.keys(datos).filter(campo => campo && !columnasPermitidas.has(campo));
            const puntos = Number(datos.puntos);
            if (desconocidas.length) error = `Columnas no admitidas: ${desconocidas.join(', ')}`;
            else if (!actividad || !equipo || !(actividad.equipos || []).includes(equipo)) error = 'actividad_id o equipo no válidos.';
            else if (paresVistos.has(clave)) error = 'Equipo duplicado para la misma actividad.';
            else if (datos.puntos === '' || !Number.isFinite(puntos) || puntos < 0) error = 'puntos debe ser un número no negativo.';
            else if (datos.lugar && (!Number.isInteger(Number(datos.lugar)) || Number(datos.lugar) < 1)) error = 'lugar debe ser un entero positivo.';
            else if (datos.resultado_bruto && (!Number.isFinite(Number(datos.resultado_bruto)) || Number(datos.resultado_bruto) < 0)) error = 'resultado_bruto debe ser no negativo.';
            else if (datos.resultado_segundos && (!Number.isInteger(Number(datos.resultado_segundos)) || Number(datos.resultado_segundos) < 0)) error = 'resultado_segundos debe ser un entero no negativo.';
            if (!error) paresVistos.add(clave);
            if (error) errores.push(`Fila ${numero}: ${error}`);
            return { numero, datos, actividad, equipo, puntos, error };
        });
        const validas = importacionPuntajesPendiente.filter(fila => !fila.error);
        document.getElementById('estadoImportacionPuntajes').textContent =
            `${validas.length} puntaje(s) listo(s) para importar; ${errores.length} error(es).`;
        document.getElementById('tablaVistaPreviaImportacionPuntajes').innerHTML = `
            ${errores.length ? `<ul class="mb-3 list-disc pl-5 text-xs text-red-800">${errores.map(escaparHtml).join('')}</ul>` : ''}
            <table class="w-full text-left text-xs"><thead><tr><th class="p-2">Fila</th><th class="p-2">Actividad</th><th class="p-2">Equipo</th><th class="p-2">Puntos</th><th class="p-2">Validación</th></tr></thead>
            <tbody>${importacionPuntajesPendiente.slice(0, 100).map(fila => `<tr class="border-t ${fila.error ? 'text-red-700' : ''}">
                <td class="p-2">${fila.numero}</td><td class="p-2">${escaparHtml(fila.actividad?.nombre || fila.datos.actividad_id)}</td>
                <td class="p-2">${escaparHtml(fila.equipo)}</td><td class="p-2">${escaparHtml(fila.datos.puntos)}</td>
                <td class="p-2">${escaparHtml(fila.error || 'Lista')}</td>
            </tr>`).join('')}</tbody></table>
            ${importacionPuntajesPendiente.length > 100 ? `<p class="mt-2 text-xs text-gray-600">Mostrando las primeras 100 filas de ${importacionPuntajesPendiente.length}.</p>` : ''}`;
        document.getElementById('btnConfirmarImportacionPuntajes').disabled = errores.length > 0 || !validas.length;
        document.getElementById('vistaPreviaImportacionPuntajes').classList.remove('hidden');
    }).catch(error => {
        console.error('Error leyendo CSV de puntajes:', error);
        mostrarErrorCompetencias(`No se pudo leer el CSV: ${error.message}`);
    }).finally(() => {
        document.getElementById('archivoImportarPuntajes').value = '';
    });
}

async function confirmarImportacionPuntajesCsv() {
    if (!importacionPuntajesPendiente.length || importacionPuntajesPendiente.some(fila => fila.error)) return;
    const payload = importacionPuntajesPendiente.map(fila => ({
        actividad_id: fila.actividad.id,
        equipo: fila.equipo,
        lugar: fila.datos.lugar ? Number(fila.datos.lugar) : null,
        puntos: fila.puntos,
        resultado_bruto: fila.datos.resultado_bruto === '' ? null : Number(fila.datos.resultado_bruto),
        resultado_segundos: fila.datos.resultado_segundos === '' ? null : Number(fila.datos.resultado_segundos),
        detalle: fila.datos.detalle || '',
        registrado_por: adminSesion?.nombre || 'Administrador'
    }));
    if (!confirm(`Se crearán o actualizarán ${payload.length} puntaje(s). ¿Continuar?`)) return;
    const boton = document.getElementById('btnConfirmarImportacionPuntajes');
    boton.disabled = true;
    const { error } = await db.from('jc_puntajes').upsert(payload, { onConflict: 'actividad_id,equipo' });
    if (error) {
        console.error('Error importando puntajes:', error);
        mostrarErrorCompetencias(`No se pudieron importar los puntajes: ${error.message}`);
        boton.disabled = false;
        return;
    }
    await registrarLogAuditoria('Importación CSV', 'Competencias', `Importó ${payload.length} puntaje(s).`);
    cancelarImportacionPuntajesCsv();
    await cargarCompetencias();
    mostrarEstadoCompetencias(`${payload.length} puntaje(s) importado(s).`);
}

async function guardarCompetencia(event) {
    event.preventDefault();
    const editId = document.getElementById('competenciaIdEdit').value;
    const actividadExistente = actividadesCompetenciaGlobal.find(item => String(item.id) === String(editId));
    const tipo = document.getElementById('competenciaTipo').value;
    const equipos = obtenerEquiposCampamento();
    const deporte = tipo === 'futbol' || tipo === 'voley';
    const modalidad = deporte ? document.getElementById('competenciaModalidad').value : 'libre';

    if (!equipos.length) {
        alert('Asigna al menos un equipo a campamentistas antes de crear la actividad.');
        return;
    }
    if (deporte && equipos.length < 2) {
        alert('Un campeonato de fútbol o vóley requiere al menos dos equipos asignados.');
        return;
    }
    const minimoParticipantes = Number(document.getElementById('competenciaMinParticipantes').value);
    if (!Number.isInteger(minimoParticipantes) || minimoParticipantes < 1) {
        alert('El mínimo de participantes por equipo debe ser un número entero de al menos 1.');
        document.getElementById('competenciaMinParticipantes').focus();
        return;
    }
    const equiposConPocosInscritos = equipos.filter(equipo =>
        (listaInscritosGlobal || []).filter(persona => !persona.es_staff && persona.equipo === equipo).length < minimoParticipantes
    );
    if (equiposConPocosInscritos.length) {
        alert(`El mínimo supera la cantidad de campamentistas asignados a: ${equiposConPocosInscritos.join(', ')}.`);
        return;
    }
    const fechaRealizacionTexto = document.getElementById('competenciaFecha').value;
    const fechaRealizacion = convertirFechaDDMMYYYYaISO(fechaRealizacionTexto);
    if (!fechaRealizacion) {
        alert('Cada actividad debe tener una fecha válida de realización con formato dd/mm/yyyy.');
        document.getElementById('competenciaFecha').focus();
        return;
    }
    if (tipo === 'futbol' && (!Number.isInteger(Number(document.getElementById('futbolMinutos').value)) || Number(document.getElementById('futbolMinutos').value) < 1)) {
        alert('Indica una duración válida por tiempo para el campeonato de fútbol.');
        return;
    }
    if (tipo === 'voley' && [document.getElementById('voleyPuntosSet').value, document.getElementById('voleyPuntosFinal').value]
        .some(value => !Number.isInteger(Number(value)) || Number(value) < 1)) {
        alert('Configura puntajes enteros y mayores a cero para los sets de vóley.');
        return;
    }
    if (tipo === 'voley' && Number(document.getElementById('voleySetsGanar').value) !== 2 && Number(document.getElementById('voleySetsGanar').value) !== 3) {
        alert('Selecciona un formato de vóley válido.');
        return;
    }
    if (modalidad === 'eliminacion_directa' && (equipos.length & (equipos.length - 1)) !== 0) {
        alert('Para generar un cuadro de eliminación directa se requiere una cantidad de equipos potencia de dos (2, 4, 8, 16...).');
        return;
    }

    const puntosPorLugar = {
        1: Number(document.getElementById('puntosLugar1').value),
        2: Number(document.getElementById('puntosLugar2').value),
        3: Number(document.getElementById('puntosLugar3').value),
        4: Number(document.getElementById('puntosLugar4').value)
    };
    if (Object.values(puntosPorLugar).some(puntos => !Number.isFinite(puntos) || puntos < 0)) {
        alert('Los puntajes por puesto deben ser números iguales o mayores a cero.');
        return;
    }

    const payload = {
        nombre: document.getElementById('competenciaNombre').value.trim(),
        tipo,
        modalidad,
        equipos,
        min_participantes_por_equipo: minimoParticipantes,
        reglas: document.getElementById('competenciaReglas').value.trim(),
        fecha_inicio: fechaRealizacion,
        fecha_realizacion: fechaRealizacion,
        deporte_config: {
            ...(actividadExistente?.deporte_config || {}),
            modo_calificacion: document.getElementById('competenciaModoCalificacion').value,
            ...(tipo === 'futbol' ? {
                minutos_por_tiempo: Number(document.getElementById('futbolMinutos').value)
            } : {}),
            ...(tipo === 'voley' ? {
                sets_para_ganar: Number(document.getElementById('voleySetsGanar').value),
                puntos_set: Number(document.getElementById('voleyPuntosSet').value),
                puntos_set_final: Number(document.getElementById('voleyPuntosFinal').value)
            } : {})
        },
        puntos_victoria: Number(document.getElementById('competenciaPuntosVictoria').value),
        puntos_empate: Number(document.getElementById('competenciaPuntosEmpate').value),
        puntos_derrota: Number(document.getElementById('competenciaPuntosDerrota').value),
        puntos_por_lugar: puntosPorLugar,
        creado_por: adminSesion?.nombre || 'Administrador'
    };

    const boton = event.submitter;
    if (boton) boton.disabled = true;
    const result = editId
        ? await db.from('jc_actividades').update(payload).eq('id', editId).select().single()
        : await db.from('jc_actividades').insert([payload]).select().single();
    if (boton) boton.disabled = false;
    if (result.error) {
        console.error('Error guardando actividad:', result.error);
        mostrarErrorCompetencias(`No se pudo guardar la actividad: ${result.error.message}`);
        return;
    }

    await registrarLogAuditoria(editId ? 'Actividad actualizada' : 'Nueva actividad', 'Competencias',
        `${editId ? 'Actualizó' : 'Creó'} ${tipo}: ${payload.nombre}`);
    event.target.reset();
    document.getElementById('competenciaPuntosVictoria').value = '3';
    document.getElementById('competenciaPuntosEmpate').value = '1';
    document.getElementById('competenciaPuntosDerrota').value = '0';
    document.getElementById('competenciaMinParticipantes').value = '1';
    document.getElementById('puntosLugar1').value = '10';
    document.getElementById('puntosLugar2').value = '7';
    document.getElementById('puntosLugar3').value = '5';
    document.getElementById('puntosLugar4').value = '0';
    cancelarEdicionCompetencia();
    actualizarFormularioCompetencia();
    actividadCompetenciaActiva = result.data;
    await cargarCompetencias();
    mostrarEstadoCompetencias(editId ? 'Actividad actualizada.' : 'Actividad creada.');
}

function prepararEditarCompetencia(id) {
    const actividad = actividadesCompetenciaGlobal.find(item => String(item.id) === String(id));
    if (!actividad) return;
    const form = document.getElementById('formNuevaCompetencia');
    const fechaActividad = actividad.fecha_realizacion || actividad.fecha_inicio;
    document.getElementById('competenciaIdEdit').value = actividad.id;
    document.getElementById('competenciaNombre').value = actividad.nombre || '';
    document.getElementById('competenciaTipo').value = actividad.tipo;
    document.getElementById('competenciaTipo').disabled = true;
    document.getElementById('competenciaModalidad').value = actividad.modalidad || 'todos_contra_todos';
    document.getElementById('competenciaFecha').value = fechaActividad ? formatearFechaDDMMYYYY(fechaActividad) : '';
    document.getElementById('competenciaMinParticipantes').value = minimoParticipantesActividadCompetencia(actividad);
    document.getElementById('competenciaPuntosVictoria').value = actividad.puntos_victoria ?? 3;
    document.getElementById('competenciaPuntosEmpate').value = actividad.puntos_empate ?? 1;
    document.getElementById('competenciaPuntosDerrota').value = actividad.puntos_derrota ?? 0;
    document.getElementById('competenciaReglas').value = actividad.reglas || '';
    document.getElementById('competenciaModoCalificacion').value = actividad.deporte_config?.modo_calificacion || 'directo';
    document.getElementById('futbolMinutos').value = actividad.deporte_config?.minutos_por_tiempo || 20;
    document.getElementById('voleySetsGanar').value = actividad.deporte_config?.sets_para_ganar || 3;
    document.getElementById('voleyPuntosSet').value = actividad.deporte_config?.puntos_set || 25;
    document.getElementById('voleyPuntosFinal').value = actividad.deporte_config?.puntos_set_final || 15;
    const puntos = actividad.puntos_por_lugar || {};
    document.getElementById('puntosLugar1').value = puntos['1'] ?? 10;
    document.getElementById('puntosLugar2').value = puntos['2'] ?? 7;
    document.getElementById('puntosLugar3').value = puntos['3'] ?? 5;
    document.getElementById('puntosLugar4').value = puntos['4'] ?? 0;
    renderizarEquiposCompetencia();
    actualizarFormularioCompetencia();
    document.getElementById('btnGuardarCompetencia').innerHTML = '<i class="fa-solid fa-floppy-disk mr-1"></i>Guardar cambios';
    document.getElementById('btnCancelarEdicionCompetencia').classList.remove('hidden');
    cambiarVistaCompetencias('parametros');
    form.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

function cancelarEdicionCompetencia() {
    const editId = document.getElementById('competenciaIdEdit');
    if (!editId) return;
    editId.value = '';
    document.getElementById('competenciaTipo').disabled = false;
    document.getElementById('btnGuardarCompetencia').innerHTML = '<i class="fa-solid fa-plus mr-1"></i>Crear actividad';
    document.getElementById('btnCancelarEdicionCompetencia').classList.add('hidden');
}

async function eliminarActividadCompetencia(id) {
    const actividad = actividadesCompetenciaGlobal.find(item => String(item.id) === String(id));
    if (!actividad || !confirm(`¿Eliminar "${actividad.nombre}" y todos sus resultados, partidos y eventos? Esta acción no se puede deshacer.`)) return;

    const { data: partidos, error: errorPartidos } = await db.from('jc_partidos').select('id').eq('actividad_id', id);
    if (errorPartidos) {
        console.error('Error consultando partidos para eliminar actividad:', errorPartidos);
        mostrarErrorCompetencias(`No se pudo preparar la eliminación: ${errorPartidos.message}`);
        return;
    }
    if (partidos?.length) {
        const { error: errorEventos } = await db.from('jc_eventos').delete().in('partido_id', partidos.map(partido => partido.id));
        if (errorEventos) {
            console.error('Error eliminando eventos de actividad:', errorEventos);
            mostrarErrorCompetencias(`No se pudieron eliminar los eventos asociados: ${errorEventos.message}`);
            return;
        }
    }
    const { error: errorPuntajes } = await db.from('jc_puntajes').delete().eq('actividad_id', id);
    if (errorPuntajes) {
        console.error('Error eliminando puntajes de actividad:', errorPuntajes);
        mostrarErrorCompetencias(`No se pudieron eliminar los puntajes: ${errorPuntajes.message}`);
        return;
    }
    const { error: errorEliminarPartidos } = await db.from('jc_partidos').delete().eq('actividad_id', id);
    if (errorEliminarPartidos) {
        console.error('Error eliminando partidos de actividad:', errorEliminarPartidos);
        mostrarErrorCompetencias(`No se pudieron eliminar los partidos: ${errorEliminarPartidos.message}`);
        return;
    }
    const { error } = await db.from('jc_actividades').delete().eq('id', id);
    if (error) {
        console.error('Error eliminando actividad:', error);
        mostrarErrorCompetencias(`No se pudo eliminar la actividad: ${error.message}`);
        return;
    }
    if (String(actividadCompetenciaActiva?.id) === String(id)) actividadCompetenciaActiva = null;
    await registrarLogAuditoria('Actividad eliminada', 'Competencias', `Eliminó ${actividad.nombre} y sus resultados asociados.`);
    await cargarCompetencias();
    mostrarEstadoCompetencias('Actividad y registros asociados eliminados.');
}

async function cargarTablaPuntajeGeneral() {
    const contenedor = document.getElementById('tablaPuntajeGeneral');
    if (!contenedor) return;
    const [puntajesResult, sancionesResult, premiosResult, sancionesDiariasResult] = await Promise.all([
        db.from('jc_puntajes').select('actividad_id, equipo, puntos'),
        db.from('jc_sanciones').select('equipo, puntos_negativos'),
        db.from('jc_premios').select('equipo, puntos'),
        db.rpc('jc_admin_sanciones_diarias', {
            ...parametrosAdminRPC(),
            p_fecha: null
        })
    ]);
    if (puntajesResult.error || sancionesResult.error || premiosResult.error || sancionesDiariasResult.error) {
        const error = puntajesResult.error || sancionesResult.error || premiosResult.error || sancionesDiariasResult.error;
        console.error('Error cargando puntaje general:', error);
        contenedor.innerHTML = `<p class="rounded-xl bg-red-50 p-3 text-xs text-red-800">No se pudo calcular la tabla general: ${escaparHtml(error.message)}</p>`;
        return;
    }

    const actividades = actividadesCompetenciaGlobal || [];
    const equipos = new Set(obtenerEquiposCampamento());
    const puntosPorActividad = new Map();
    const totales = new Map();
    const asegurarTotal = equipo => {
        if (!totales.has(equipo)) totales.set(equipo, { actividades: 0, premios: 0, sanciones: 0 });
        return totales.get(equipo);
    };

    (puntajesResult.data || []).forEach(registro => {
        const puntos = Number(registro.puntos) || 0;
        const actividadId = String(registro.actividad_id);
        if (!puntosPorActividad.has(actividadId)) puntosPorActividad.set(actividadId, new Map());
        const puntajesEquipo = puntosPorActividad.get(actividadId);
        puntajesEquipo.set(registro.equipo, (puntajesEquipo.get(registro.equipo) || 0) + puntos);
        equipos.add(registro.equipo);
        asegurarTotal(registro.equipo).actividades += puntos;
    });
    (premiosResult.data || []).forEach(registro => {
        const puntos = Number(registro.puntos) || 0;
        equipos.add(registro.equipo);
        asegurarTotal(registro.equipo).premios += puntos;
    });
    (sancionesResult.data || []).forEach(registro => {
        const puntos = Number(registro.puntos_negativos) || 0;
        equipos.add(registro.equipo);
        asegurarTotal(registro.equipo).sanciones += puntos;
    });
    (sancionesDiariasResult.data || []).forEach(registro => {
        const puntos = Number(registro.puntos_negativos) || 0;
        equipos.add(registro.equipo);
        asegurarTotal(registro.equipo).sanciones += puntos;
    });

    if (!equipos.size) {
        contenedor.innerHTML = '<p class="rounded-xl bg-gray-50 p-3 text-xs text-gray-500">No hay equipos asignados ni puntajes cargados.</p>';
        return;
    }

    const filas = [
        ...actividades.map(actividad => ({
            id: `actividad-${actividad.id}`,
            nombre: actividad.nombre,
            tipo: { juego: 'Juego / prueba', futbol: 'Fútbol', voley: 'Vóley' }[actividad.tipo] || actividad.tipo,
            clase: 'text-gray-800',
            puntos: puntosPorActividad.get(String(actividad.id)) || new Map()
        })),
        {
            id: 'sanciones',
            nombre: 'Sanciones',
            tipo: 'Descuentos disciplinarios',
            clase: 'font-semibold text-rose-700',
            puntos: new Map([...totales].map(([equipo, total]) => [equipo, -total.sanciones]))
        },
        {
            id: 'premios',
            nombre: 'Premios',
            tipo: 'Reconocimientos',
            clase: 'font-semibold text-yellow-700',
            puntos: new Map([...totales].map(([equipo, total]) => [equipo, total.premios]))
        }
    ];
    const equiposOrdenados = [...equipos].sort((a, b) => {
        const totalA = asegurarTotal(a);
        const totalB = asegurarTotal(b);
        const puntajeA = totalA.actividades + totalA.premios - totalA.sanciones;
        const puntajeB = totalB.actividades + totalB.premios - totalB.sanciones;
        return puntajeB - puntajeA || a.localeCompare(b, 'es');
    });
    const formatoPuntos = puntos => Number(puntos || 0).toLocaleString('es');

    contenedor.innerHTML = `<div class="overflow-x-auto"><table class="w-full border-collapse text-sm">
        <thead class="bg-gray-50 text-xs text-gray-500">
            <tr>
                <th scope="col" class="sticky left-0 min-w-48 bg-gray-50 p-3 text-left uppercase">Actividad</th>
                ${equiposOrdenados.map(equipo => {
                    const total = asegurarTotal(equipo);
                    const puntajeTotal = total.actividades + total.premios - total.sanciones;
                    return `<th scope="col" class="min-w-36 border-l border-gray-200 p-3 text-center">
                        <span class="mb-1 block text-[10px] font-bold uppercase tracking-wide text-indigo-700">Total: ${formatoPuntos(puntajeTotal)} pts</span>
                        <span class="block text-xs font-extrabold uppercase text-gray-700">${escaparHtml(equipo)}</span>
                    </th>`;
                }).join('')}
            </tr>
        </thead>
        <tbody class="divide-y divide-gray-100">
            ${filas.map(fila => `<tr>
                <th scope="row" class="sticky left-0 bg-white p-3 text-left ${fila.clase}">
                    <span class="block">${escaparHtml(fila.nombre)}</span>
                    <span class="mt-0.5 block text-[10px] font-normal text-gray-500">${escaparHtml(fila.tipo)}</span>
                </th>
                ${equiposOrdenados.map(equipo => {
                    const puntos = fila.puntos.get(equipo) || 0;
                    const valor = fila.id === 'sanciones' && puntos < 0
                        ? `−${formatoPuntos(Math.abs(puntos))}`
                        : formatoPuntos(puntos);
                    return `<td class="border-l border-gray-100 p-3 text-center font-semibold ${fila.id === 'sanciones' && puntos < 0 ? 'text-rose-700' : fila.id === 'premios' && puntos > 0 ? 'text-yellow-700' : 'text-gray-700'}">${valor}</td>`;
                }).join('')}
            </tr>`).join('')}
        </tbody>
    </table></div>`;
}

async function abrirDetalleCompetencia(id) {
    const actividad = actividadesCompetenciaGlobal.find(item => item.id === id);
    if (!actividad) return;
    actividadCompetenciaActiva = actividad;
    document.getElementById('seccionPuntajeGeneral')?.classList.add('hidden');
    renderizarListaCompetencias();

    const detalle = document.getElementById('detalleCompetencia');
    detalle.innerHTML = '<p class="py-8 text-center text-sm text-gray-500">Cargando actividad...</p>';

    const { data: puntajes, error: errorPuntajes } = await db.from('jc_puntajes')
        .select('*')
        .eq('actividad_id', id)
        .order('puntos', { ascending: false });
    if (errorPuntajes) {
        console.error('Error cargando puntajes de actividad:', errorPuntajes);
        detalle.innerHTML = `<p class="rounded-xl bg-red-50 p-3 text-xs text-red-800">No se pudieron cargar los puntajes: ${escaparHtml(errorPuntajes.message)}</p>`;
        return;
    }
    puntajesCompetenciaGlobal = puntajes || [];

    if (actividad.tipo === 'juego') {
        renderizarDetalleJuego(actividad);
        agregarBotonVolverActividad();
        return;
    }

    const { data: partidos, error: errorPartidos } = await db.from('jc_partidos')
        .select('*')
        .eq('actividad_id', id)
        .order('fecha', { ascending: true, nullsFirst: false })
        .order('orden', { ascending: true })
        .order('created_at', { ascending: true });
    if (errorPartidos) {
        console.error('Error cargando partidos:', errorPartidos);
        detalle.innerHTML = `<p class="rounded-xl bg-red-50 p-3 text-xs text-red-800">No se pudieron cargar los partidos: ${escaparHtml(errorPartidos.message)}</p>`;
        return;
    }
    partidosCompetenciaGlobal = ordenarPartidosCompetencia(partidos || []);
    const finalesCreadas = await asegurarPartidosDeClasificacion(actividad, partidosCompetenciaGlobal);
    if (finalesCreadas) {
        await abrirDetalleCompetencia(id);
        return;
    }
    const partidoGuardadoId = sessionStorage.getItem(clavePartidoSesionCompetencia(id));
    partidoCompetenciaActivo = partidosCompetenciaGlobal.find(partido =>
        String(partido.id) === String(partidoGuardadoId)
    ) || partidosCompetenciaGlobal[0] || null;

    const { data: eventos, error: errorEventos } = await db.from('jc_eventos')
        .select('*')
        .in('partido_id', partidosCompetenciaGlobal.length ? partidosCompetenciaGlobal.map(partido => partido.id) : ['00000000-0000-0000-0000-000000000000'])
        .order('created_at', { ascending: true });
    if (errorEventos) {
        console.error('Error cargando eventos deportivos:', errorEventos);
        detalle.innerHTML = `<p class="rounded-xl bg-red-50 p-3 text-xs text-red-800">No se pudieron cargar los eventos: ${escaparHtml(errorEventos.message)}</p>`;
        return;
    }
    eventosCompetenciaGlobal = eventos || [];
    renderizarDetalleCampeonato(actividad);
    agregarBotonVolverActividad();
}

function agregarBotonVolverActividad() {
    const boton = document.createElement('button');
    boton.type = 'button';
    boton.className = 'mb-4 rounded-lg bg-gray-100 px-3 py-2 text-xs font-bold text-gray-700 hover:bg-gray-200';
    boton.innerHTML = '<i class="fa-solid fa-arrow-left mr-1"></i>Volver a actividades';
    boton.addEventListener('click', () => cambiarVistaCompetencias('actividades'));
    document.getElementById('detalleCompetencia')?.prepend(boton);
}

function opcionesEquiposCompetencia(actividad, seleccionado = '') {
    return `<option value="">Selecciona un equipo</option>` + (actividad.equipos || []).map(equipo => `
        <option value="${escaparHtml(equipo)}" ${equipo === seleccionado ? 'selected' : ''}>${escaparHtml(equipo)}</option>`).join('');
}

function renderizarDetalleJuego(actividad) {
    const detalle = document.getElementById('detalleCompetencia');
    const puntajes = puntajesCompetenciaGlobal;
    const modo = actividad.deporte_config?.modo_calificacion || 'directo';
    const formularioCaptura = modo === 'directo' ? '' : `
        <section class="mt-5 rounded-xl border border-indigo-200 bg-indigo-50 p-4">
            <h4 class="font-bold text-indigo-950">${modo === 'tiempo' ? 'Tiempo de cada equipo' : 'Puntos obtenidos por cada equipo'}</h4>
            <p class="mt-1 text-xs text-indigo-800">${modo === 'tiempo'
        ? 'El sistema ordenará desde el menor tiempo y asignará el puntaje configurado por lugar.'
        : 'El sistema ordenará desde el mayor resultado y asignará el puntaje configurado por lugar.'}</p>
            <div class="mt-3 space-y-2">${(actividad.equipos || []).map(equipo => {
        const guardado = puntajes.find(item => item.equipo === equipo);
        const segundos = Number(guardado?.resultado_segundos);
        const valor = guardado?.resultado_bruto ?? '';
        return `<div class="grid grid-cols-1 items-end gap-2 rounded-lg border border-indigo-100 bg-white p-3 sm:grid-cols-3">
                    <span class="text-sm font-bold text-gray-800">${escaparHtml(equipo)}</span>
                    ${modo === 'tiempo'
                ? `<label class="text-xs font-semibold text-gray-600">Minutos<input data-tiempo-minutos="${escaparHtml(equipo)}" type="number" min="0" step="1" value="${Number.isFinite(segundos) ? Math.floor(segundos / 60) : ''}" class="mt-1 w-full rounded-lg border p-2 text-sm"></label>
                           <label class="text-xs font-semibold text-gray-600">Segundos<input data-tiempo-segundos="${escaparHtml(equipo)}" type="number" min="0" max="59" step="1" value="${Number.isFinite(segundos) ? segundos % 60 : ''}" class="mt-1 w-full rounded-lg border p-2 text-sm"></label>`
                : `<label class="text-xs font-semibold text-gray-600 sm:col-span-2">Puntos obtenidos<input data-resultado-equipo="${escaparHtml(equipo)}" type="number" min="0" step="0.01" value="${escaparHtml(valor)}" class="mt-1 w-full rounded-lg border p-2 text-sm"></label>`}
                </div>`;
    }).join('')}</div>
            <button type="button" onclick="calcularPuntajeActividad()" ${actividad.estado === 'finalizada' ? 'disabled' : ''}
                class="mt-3 rounded-xl bg-indigo-700 px-4 py-2.5 text-xs font-bold text-white disabled:opacity-50">Calcular y guardar puntajes</button>
            <button type="button" onclick="toggleFormulario('formPuntajeJuego')" class="mt-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs font-bold text-amber-900">
                Puntuar directamente (emergencia)
            </button>
        </section>`;
    detalle.innerHTML = `
        <div class="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
            <div><h3 class="font-bold text-gray-900">${escaparHtml(actividad.nombre)}</h3>
            <p class="mt-1 text-xs text-gray-500">${(actividad.equipos || []).map(escaparHtml).join(' · ')}</p></div>
            <button type="button" onclick="finalizarActividadCompetencia('${argumentoSeguroJs(actividad.id)}')"
                class="rounded-lg bg-yellow-100 px-3 py-2 text-xs font-bold text-yellow-900" ${actividad.estado === 'finalizada' ? 'disabled' : ''}>
                ${actividad.estado === 'finalizada' ? 'Actividad finalizada' : 'Finalizar actividad'}
            </button>
        </div>
        ${formularioCaptura}
        <form id="formPuntajeJuego" class="${modo === 'directo' ? 'mt-5' : 'hidden mt-5'} grid grid-cols-1 gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 sm:grid-cols-3">
            ${modo !== 'directo' ? '<h4 class="font-bold text-amber-950 sm:col-span-3">Puntaje final manual de emergencia</h4>' : ''}
            <input id="juegoPuntajeEditId" type="hidden">
            <label class="text-xs font-bold text-gray-600">Equipo
                <select id="juegoEquipo" required class="mt-1 w-full rounded-xl border bg-white p-3 text-sm">${opcionesEquiposCompetencia(actividad)}</select>
            </label>
            <label class="text-xs font-bold text-gray-600">Puntaje final
                <input id="juegoPuntos" type="number" min="0" step="0.5" required class="mt-1 w-full rounded-xl border p-3 text-sm">
            </label>
            <label class="text-xs font-bold text-gray-600">Detalle del resultado
                <input id="juegoDetalle" maxlength="250" placeholder="Ej. 3.er lugar, completó la prueba" class="mt-1 w-full rounded-xl border p-3 text-sm">
            </label>
            <div class="flex flex-wrap gap-2 sm:col-span-3">
                <button id="btnGuardarPuntajeJuego" type="submit" class="rounded-xl bg-indigo-700 px-4 py-3 text-sm font-bold text-white">Guardar puntaje del equipo</button>
                <button id="btnCancelarEdicionPuntajeJuego" type="button" onclick="cancelarEdicionPuntajeJuego()" class="hidden rounded-xl bg-gray-200 px-4 py-3 text-sm font-bold text-gray-700">Cancelar edición</button>
            </div>
        </form>
        <div class="mt-5">
            <h4 class="mb-2 text-sm font-bold text-gray-800">Resultados y puntos asignados</h4>
            ${renderizarFilasPuntaje(actividad, puntajes)}
        </div>`;

    const form = document.getElementById('formPuntajeJuego');
    if (form) form.addEventListener('submit', guardarPuntajeJuego);
}

function renderizarFormularioParticipantes(actividad) {
    const participantes = actividad.deporte_config?.participantes || {};
    const equipos = (actividad.equipos || []).map(equipo => {
        const ids = new Set((participantes[equipo] || []).map(id => String(id)));
        const inscritos = (listaInscritosGlobal || []).filter(persona =>
            !persona.es_staff && persona.equipo === equipo && ids.has(String(persona.id))
        );
        const minimo = minimoParticipantesActividadCompetencia(actividad);
        const completo = inscritos.length >= minimo;
        return `<details class="rounded-xl border bg-white">
            <summary class="cursor-pointer px-3 py-2 text-xs font-bold text-gray-800">
                ${escaparHtml(equipo)} <span class="${completo ? 'text-green-700' : 'text-red-700'}">· ${inscritos.length}/${minimo} mínimo</span>
            </summary>
            <div class="border-t px-3 py-2 text-xs text-gray-700">
                ${inscritos.length ? inscritos.map(persona => `<p class="py-1">${escaparHtml(persona.nombre_completo)}</p>`).join('') : 'Aún no hay participantes en la lista.'}
            </div>
        </details>`;
    }).join('');
    return `<section class="mt-5 rounded-xl border border-sky-200 bg-sky-50 p-3 sm:p-4">
        <h4 class="font-bold text-sky-950">Participantes inscritos por equipo</h4>
        <p class="mt-1 text-xs text-sky-800">Estas listas se administran desde Participantes por actividad. Para habilitar resultados, cada equipo debe alcanzar el mínimo configurado.</p>
        <div class="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">${equipos || '<p class="text-xs text-yellow-800">No hay equipos asignados actualmente.</p>'}</div>
    </section>`;
}

function equiposSinParticipantes(actividad, equipos = actividad?.equipos || []) {
    const participantes = actividad?.deporte_config?.participantes || {};
    const minimo = minimoParticipantesActividadCompetencia(actividad);
    return equipos.filter(equipo => !Array.isArray(participantes[equipo]) || participantes[equipo].length < minimo);
}

function renderizarFilasPuntaje(actividad, puntajes) {
    if (!puntajes.length) return '<p class="rounded-xl bg-gray-50 p-3 text-xs text-gray-500">No hay puntajes registrados.</p>';
    const resultado = item => item.resultado_segundos !== null && item.resultado_segundos !== undefined
        ? `${Math.floor(Number(item.resultado_segundos) / 60)} min ${Number(item.resultado_segundos) % 60} s`
        : item.resultado_bruto !== null && item.resultado_bruto !== undefined
            ? `${Number(item.resultado_bruto).toLocaleString('es')} puntos obtenidos`
            : item.detalle || 'Puntaje manual';
    return `<div class="overflow-x-auto"><table class="w-full text-left text-sm">
        <thead class="bg-gray-50 text-xs uppercase text-gray-500"><tr><th class="p-3">Equipo</th><th class="p-3">Resultado anotado</th><th class="p-3">Puesto</th><th class="p-3 text-right">Puntaje final</th><th class="p-3 text-center">Acciones</th></tr></thead>
        <tbody class="divide-y">${puntajes.map(item => `<tr><td class="p-3 font-semibold">${escaparHtml(item.equipo)}</td><td class="p-3 text-gray-600">${escaparHtml(resultado(item))}</td><td class="p-3 text-gray-600">${escaparHtml(item.lugar ? `${item.lugar}°` : '-')}</td><td class="p-3 text-right font-bold text-indigo-700">${Number(item.puntos).toLocaleString('es')}</td>
            <td class="p-3 text-center"><div class="flex justify-center gap-1">
                <button type="button" onclick="editarPuntajeCompetencia(decodeURIComponent('${argumentoSeguroJs(actividad.id)}'), decodeURIComponent('${argumentoSeguroJs(item.equipo)}'))" class="rounded-lg bg-yellow-100 px-2 py-1 text-xs font-bold text-yellow-900">Editar</button>
                <button type="button" onclick="eliminarPuntajeCompetencia(decodeURIComponent('${argumentoSeguroJs(actividad.id)}'), decodeURIComponent('${argumentoSeguroJs(item.equipo)}'))" class="rounded-lg bg-rose-100 px-2 py-1 text-xs font-bold text-rose-800">Eliminar</button>
            </div></td></tr>`).join('')}</tbody>
    </table></div>`;
}

async function guardarPuntajeJuego(event) {
    event.preventDefault();
    const actividad = actividadCompetenciaActiva;
    const editId = document.getElementById('juegoPuntajeEditId').value;
    if (actividad?.estado === 'finalizada' && !editId) {
        alert('La actividad está finalizada. Solo puedes editar puntajes ya registrados.');
        return;
    }
    if (!actividad) return;
    if (!editId) {
        try {
            validarActividadCompetencia(actividad);
        } catch (error) {
            mostrarErrorCompetencias(error.message);
            return;
        }
    }
    const equipo = document.getElementById('juegoEquipo').value;
    const puntos = Number(document.getElementById('juegoPuntos').value);
    if (!actividad.equipos.includes(equipo) || !Number.isFinite(puntos) || puntos < 0) {
        alert('Verifica el equipo y los puntos ingresados.');
        return;
    }
    const payload = {
        actividad_id: actividad.id,
        equipo,
        puntos,
        lugar: puntajesCompetenciaGlobal.find(item => item.equipo === equipo)?.lugar || null,
        detalle: document.getElementById('juegoDetalle').value.trim(),
        resultado_bruto: null,
        resultado_segundos: null,
        registrado_por: adminSesion?.nombre || 'Administrador'
    };
    const result = editId
        ? await db.from('jc_puntajes').update(payload).eq('actividad_id', actividad.id).eq('equipo', equipo)
        : await db.from('jc_puntajes').upsert([payload], { onConflict: 'actividad_id,equipo' });

    if (result.error) {
        console.error('Error guardando puntaje:', result.error);
        mostrarErrorCompetencias(`No se pudo guardar el puntaje: ${result.error.message}`);
        return;
    }
    await registrarLogAuditoria(editId ? 'Puntaje actualizado' : 'Puntaje registrado', 'Competencias',
        `${actividad.nombre}: ${equipo} obtuvo ${puntos} puntos.`);
    cancelarEdicionPuntajeJuego();
    await abrirDetalleCompetencia(actividad.id);
}

async function calcularPuntajeActividad() {
    const actividad = actividadCompetenciaActiva;
    if (!actividad || actividad.estado === 'finalizada') return;
    const modo = actividad.deporte_config?.modo_calificacion || 'directo';
    if (modo !== 'puntos' && modo !== 'tiempo') return;
    try {
        validarActividadCompetencia(actividad);
    } catch (error) {
        mostrarErrorCompetencias(error.message);
        return;
    }
    const filas = (actividad.equipos || []).map(equipo => {
        if (modo === 'tiempo') {
            const inputMinutos = document.querySelector(`[data-tiempo-minutos="${CSS.escape(equipo)}"]`);
            const inputSegundos = document.querySelector(`[data-tiempo-segundos="${CSS.escape(equipo)}"]`);
            const minutos = Number(inputMinutos?.value);
            const segundos = Number(inputSegundos?.value);
            if (!inputMinutos?.value || !inputSegundos?.value || !Number.isInteger(minutos) ||
                minutos < 0 || !Number.isInteger(segundos) || segundos < 0 || segundos > 59) {
                return { equipo, error: 'Ingresa minutos y segundos válidos para cada equipo.' };
            }
            return { equipo, valor: minutos * 60 + segundos, resultado_bruto: null, resultado_segundos: minutos * 60 + segundos };
        }
        const input = document.querySelector(`[data-resultado-equipo="${CSS.escape(equipo)}"]`);
        const valor = Number(input?.value);
        if (input?.value === '' || !Number.isFinite(valor) || valor < 0) {
            return { equipo, error: 'Ingresa un resultado no negativo para cada equipo.' };
        }
        return { equipo, valor, resultado_bruto: valor, resultado_segundos: null };
    });
    const error = filas.find(fila => fila.error);
    if (error) {
        mostrarErrorCompetencias(`${error.error} (${error.equipo})`);
        return;
    }
    const descendente = modo === 'puntos';
    filas.sort((a, b) => descendente ? b.valor - a.valor : a.valor - b.valor);
    let lugarActual = 0;
    let valorAnterior;
    const asignaciones = filas.map((fila, indice) => {
        if (indice === 0 || fila.valor !== valorAnterior) lugarActual = indice + 1;
        valorAnterior = fila.valor;
        const puntos = Number(actividad.puntos_por_lugar?.[String(lugarActual)] || 0);
        return {
            actividad_id: actividad.id,
            equipo: fila.equipo,
            lugar: lugarActual,
            puntos,
            resultado_bruto: fila.resultado_bruto,
            resultado_segundos: fila.resultado_segundos,
            detalle: modo === 'tiempo' ? `Tiempo: ${Math.floor(fila.valor / 60)} min ${fila.valor % 60} s` : `Resultado: ${fila.valor}`,
            registrado_por: adminSesion?.nombre || 'Administrador'
        };
    });
    const { error: errorGuardar } = await db.from('jc_puntajes').upsert(asignaciones, { onConflict: 'actividad_id,equipo' });
    if (errorGuardar) {
        console.error('Error calculando puntajes de actividad:', errorGuardar);
        mostrarErrorCompetencias(`No se pudieron guardar los puntajes calculados: ${errorGuardar.message}`);
        return;
    }
    await registrarLogAuditoria('Puntajes calculados', 'Competencias', `Calculó los resultados de ${actividad.nombre} según ${modo === 'tiempo' ? 'tiempo' : 'puntos'} anotados.`);
    mostrarEstadoCompetencias('Puntajes calculados y guardados para todos los equipos.');
    await abrirDetalleCompetencia(actividad.id);
}

function prepararEditarPuntajeJuego(actividadId, equipo) {
    const actividad = actividadesCompetenciaGlobal.find(item => String(item.id) === String(actividadId));
    const puntaje = puntajesCompetenciaGlobal.find(item => item.equipo === equipo);
    if (!actividad || !puntaje) return;
    cambiarVistaCompetencias('actividades');
    if (actividadCompetenciaActiva?.id !== actividad.id) {
        abrirDetalleCompetencia(actividad.id).then(() => prepararEditarPuntajeJuego(actividadId, equipo));
        return;
    }
    const form = document.getElementById('formPuntajeJuego');
    if (!form) return;
    form.classList.remove('hidden');
    document.getElementById('juegoPuntajeEditId').value = puntaje.id || 'existing';
    document.getElementById('juegoEquipo').value = equipo;
    document.getElementById('juegoEquipo').disabled = true;
    document.getElementById('juegoPuntos').value = puntaje.puntos;
    document.getElementById('juegoDetalle').value = puntaje.detalle || '';
    document.getElementById('btnGuardarPuntajeJuego').textContent = 'Guardar cambios';
    document.getElementById('btnCancelarEdicionPuntajeJuego').classList.remove('hidden');
    form.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

function editarPuntajeCompetencia(actividadId, equipo) {
    const actividad = actividadesCompetenciaGlobal.find(item => String(item.id) === String(actividadId));
    const puntaje = puntajesCompetenciaGlobal.find(item => item.equipo === equipo);
    if (!actividad || !puntaje) return;
    if (actividad.tipo === 'juego' && document.getElementById('formPuntajeJuego')) {
        prepararEditarPuntajeJuego(actividadId, equipo);
        return;
    }

    const modal = document.createElement('div');
    modal.className = 'fixed inset-0 z-[80] flex items-center justify-center bg-gray-900/60 p-3';
    modal.innerHTML = `<div class="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl">
        <div class="mb-4 flex items-center justify-between">
            <h3 class="font-bold text-gray-900">Editar puntaje de ${escaparHtml(equipo)}</h3>
            <button type="button" class="cerrar-edicion-puntaje text-gray-500" aria-label="Cerrar">✕</button>
        </div>
        <form class="form-editar-puntaje grid grid-cols-1 gap-3">
            <label class="text-xs font-bold text-gray-700">Puesto (opcional)
                <input name="lugar" type="number" min="1" max="${(actividad.equipos || []).length}" value="${puntaje.lugar ?? ''}" class="mt-1 w-full rounded-lg border p-2.5 text-sm">
            </label>
            <label class="text-xs font-bold text-gray-700">Puntos
                <input name="puntos" type="number" min="0" step="0.5" required value="${Number(puntaje.puntos)}" class="mt-1 w-full rounded-lg border p-2.5 text-sm">
            </label>
            <label class="text-xs font-bold text-gray-700">Detalle
                <input name="detalle" maxlength="250" value="${escaparHtml(puntaje.detalle || '')}" class="mt-1 w-full rounded-lg border p-2.5 text-sm">
            </label>
            <p class="mensaje-edicion-puntaje hidden text-xs font-semibold text-rose-700" role="alert"></p>
            <div class="flex justify-end gap-2">
                <button type="button" class="cerrar-edicion-puntaje rounded-lg bg-gray-100 px-4 py-2 text-sm font-bold text-gray-700">Cancelar</button>
                <button type="submit" class="rounded-lg bg-indigo-700 px-4 py-2 text-sm font-bold text-white">Guardar cambios</button>
            </div>
        </form>
    </div>`;
    document.body.appendChild(modal);
    const cerrar = () => modal.remove();
    modal.querySelectorAll('.cerrar-edicion-puntaje').forEach(boton => boton.addEventListener('click', cerrar));
    modal.querySelector('.form-editar-puntaje').addEventListener('submit', async event => {
        event.preventDefault();
        const form = event.currentTarget;
        const puntos = Number(form.elements.puntos.value);
        const lugarTexto = form.elements.lugar.value;
        const lugar = lugarTexto ? Number(lugarTexto) : null;
        if (!Number.isFinite(puntos) || puntos < 0 ||
            (lugar !== null && (!Number.isInteger(lugar) || lugar < 1 || lugar > actividad.equipos.length))) {
            const mensaje = modal.querySelector('.mensaje-edicion-puntaje');
            mensaje.textContent = 'Ingresa un puesto válido y un puntaje igual o mayor a cero.';
            mensaje.classList.remove('hidden');
            return;
        }
        if (lugar !== null && puntajesCompetenciaGlobal.some(item =>
            item.equipo !== equipo && Number(item.lugar) === lugar)) {
            const mensaje = modal.querySelector('.mensaje-edicion-puntaje');
            mensaje.textContent = 'Ese puesto ya está asignado a otro equipo.';
            mensaje.classList.remove('hidden');
            return;
        }
        const { error } = await db.from('jc_puntajes').update({
            lugar,
            puntos,
            detalle: form.elements.detalle.value.trim(),
            registrado_por: adminSesion?.nombre || 'Administrador'
        }).eq('actividad_id', actividad.id).eq('equipo', equipo);
        if (error) {
            console.error('Error actualizando puntaje:', error);
            const mensaje = modal.querySelector('.mensaje-edicion-puntaje');
            mensaje.textContent = `No se pudo guardar el puntaje: ${error.message}`;
            mensaje.classList.remove('hidden');
            return;
        }
        await registrarLogAuditoria('Puntaje actualizado', 'Competencias', `Actualizó el puntaje de ${equipo} en ${actividad.nombre}.`);
        cerrar();
        await abrirDetalleCompetencia(actividad.id);
        await cargarTablaPuntajeGeneral();
    });
}

function cancelarEdicionPuntajeJuego() {
    const form = document.getElementById('formPuntajeJuego');
    if (!form) return;
    form.reset();
    document.getElementById('juegoPuntajeEditId').value = '';
    document.getElementById('juegoEquipo').disabled = false;
    document.getElementById('btnGuardarPuntajeJuego').textContent = 'Guardar puntaje del equipo';
    document.getElementById('btnCancelarEdicionPuntajeJuego').classList.add('hidden');
    if (actividadCompetenciaActiva?.deporte_config?.modo_calificacion !== 'directo') {
        form.classList.add('hidden');
    }
}

async function eliminarPuntajeCompetencia(actividadId, equipo) {
    if (!confirm(`¿Eliminar los puntos registrados para ${equipo}?`)) return;
    const { error } = await db.from('jc_puntajes').delete().eq('actividad_id', actividadId).eq('equipo', equipo);
    if (error) {
        console.error('Error eliminando puntaje:', error);
        mostrarErrorCompetencias(`No se pudo eliminar el puntaje: ${error.message}`);
        return;
    }
    await registrarLogAuditoria('Puntaje eliminado', 'Competencias', `Eliminó el puntaje de ${equipo}.`);
    await abrirDetalleCompetencia(actividadId);
    await cargarTablaPuntajeGeneral();
}

function renderizarDetalleCampeonato(actividad) {
    const detalle = document.getElementById('detalleCompetencia');
    const matches = partidosCompetenciaGlobal;
    detalle.innerHTML = `
        <div class="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
            <div><h3 class="font-bold text-gray-900">${escaparHtml(actividad.nombre)}</h3>
            <p class="mt-1 text-xs text-gray-500">${actividad.tipo === 'futbol' ? 'Fútbol' : 'Vóley'} · ${actividad.modalidad === 'todos_contra_todos' ? 'Todos contra todos' : 'Eliminación directa'} · ${matches.length} partido(s)</p></div>
            <button type="button" onclick="finalizarActividadCompetencia('${argumentoSeguroJs(actividad.id)}')"
                class="rounded-lg bg-yellow-100 px-3 py-2 text-xs font-bold text-yellow-900" ${actividad.estado === 'finalizada' ? 'disabled' : ''}>
                ${actividad.estado === 'finalizada' ? 'Campeonato finalizado' : 'Cerrar campeonato y asignar puestos'}
            </button>
        </div>
        <p class="mt-2 whitespace-pre-wrap text-xs text-gray-600">${escaparHtml(actividad.reglas || 'Sin reglas adicionales.')}</p>
        ${actividad.estado === 'activa' ? `
        ${renderizarFormularioParticipantes(actividad)}
        <div class="mt-5 rounded-xl border border-gray-200 bg-gray-50 p-3 sm:p-4">
            <div class="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h4 class="font-bold text-gray-800">Calendario y resultados</h4>
                <div class="flex flex-wrap gap-2">
                    <button id="btnGenerarFixture" type="button" class="rounded-lg bg-indigo-100 px-3 py-2 text-xs font-bold text-indigo-900">Generar calendario inicial</button>
                    <button id="btnNuevoPartido" type="button" class="rounded-lg bg-white px-3 py-2 text-xs font-bold text-gray-700">Nuevo partido</button>
                </div>
            </div>
            <p class="mb-3 text-[11px] text-gray-500">${actividad.modalidad === 'eliminacion_directa'
        ? 'El calendario crea la primera ronda; registra manualmente las siguientes rondas con los equipos clasificados.'
        : 'Se programa un cruce por cada pareja de equipos. Al finalizar la fase regular, se crea una final entre los dos primeros; con cuatro o más equipos también se programa el partido por el tercer puesto.'}</p>
            <p class="mb-3 text-[11px] text-gray-500">El calendario se ordena por fecha; usa las flechas para cambiar el orden entre partidos de la misma fecha o sin fecha.</p>
            <div class="overflow-x-auto">${renderizarTablaPartidos(actividad, matches)}</div>
            <details id="panelConfiguracionPartido" class="mt-4 rounded-xl border border-gray-200 bg-white">
                <summary class="cursor-pointer select-none rounded-xl px-3 py-3 text-sm font-bold text-gray-800">Configurar partido o corregir resultado</summary>
            <form id="formPartido" class="grid grid-cols-1 gap-3 border-t p-3 sm:grid-cols-2 lg:grid-cols-3">
                <input id="partidoId" type="hidden">
                <label class="text-xs font-bold text-gray-600">Partido programado
                    <select id="partidoSeleccionar" class="mt-1 w-full rounded-lg border bg-white p-2.5 text-sm">
                        <option value="">Nuevo partido</option>
                        ${matches.map(match => `<option value="${escaparHtml(match.id)}">${escaparHtml(match.fase)}: ${escaparHtml(match.equipo_local)} vs ${escaparHtml(match.equipo_visitante)}</option>`).join('')}
                    </select>
                </label>
                <label class="text-xs font-bold text-gray-600">Fase
                    <input id="partidoFase" maxlength="60" value="Fase regular" class="mt-1 w-full rounded-lg border p-2.5 text-sm">
                </label>
                <label class="text-xs font-bold text-gray-600">Fecha (dd/mm/yyyy)
                    <input id="partidoFecha" type="text" inputmode="numeric" maxlength="10" placeholder="dd/mm/yyyy" oninput="aplicarMascaraFechaDDMMYYYY(this)" class="mt-1 w-full rounded-lg border p-2.5 text-sm">
                </label>
                <label class="text-xs font-bold text-gray-600">Equipo local
                    <select id="partidoLocal" required class="mt-1 w-full rounded-lg border bg-white p-2.5 text-sm">${opcionesEquiposCompetencia(actividad)}</select>
                </label>
                <label class="text-xs font-bold text-gray-600">Equipo visitante
                    <select id="partidoVisitante" required class="mt-1 w-full rounded-lg border bg-white p-2.5 text-sm">${opcionesEquiposCompetencia(actividad)}</select>
                </label>
                <details id="marcadorManualPartido" class="rounded-lg border border-amber-200 bg-amber-50 p-3 sm:col-span-2 lg:col-span-3">
                    <summary class="cursor-pointer text-xs font-bold text-amber-950">Marcador manual (corrección o resultado histórico)</summary>
                    <p class="mt-1 text-[11px] text-amber-900">Para partidos nuevos, registra las acciones y usa «Cerrar partido» para calcular el resultado automáticamente.</p>
                    <div class="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                ${actividad.tipo === 'futbol' ? `
                    <label class="text-xs font-bold text-gray-600">Goles · local
                        <input id="marcadorLocal" type="number" min="0" class="mt-1 w-full rounded-lg border p-2.5 text-sm">
                    </label>
                    <label class="text-xs font-bold text-gray-600">Goles · visitante
                        <input id="marcadorVisitante" type="number" min="0" class="mt-1 w-full rounded-lg border p-2.5 text-sm">
                    </label>
                    <label class="text-xs font-bold text-gray-600">Penales · local (opcional)
                        <input id="penalesLocal" type="number" min="0" class="mt-1 w-full rounded-lg border p-2.5 text-sm">
                    </label>
                    <label class="text-xs font-bold text-gray-600">Penales · visitante (opcional)
                        <input id="penalesVisitante" type="number" min="0" class="mt-1 w-full rounded-lg border p-2.5 text-sm">
                    </label>` : `
                    ${Array.from({ length: Number(actividad.deporte_config?.sets_para_ganar || 3) * 2 - 1 }, (_, index) => index + 1).map(set => `
                        <label class="text-xs font-bold text-gray-600">Set ${set} · local / visitante
                            <span class="mt-1 flex gap-2">
                                <input id="set${set}Local" type="number" min="0" placeholder="Local" class="w-full min-w-0 rounded-lg border p-2.5 text-sm">
                                <input id="set${set}Visitante" type="number" min="0" placeholder="Visitante" class="w-full min-w-0 rounded-lg border p-2.5 text-sm">
                            </span>
                        </label>`).join('')}`}
                    </div>
                </details>
                <button type="submit" class="rounded-xl bg-indigo-700 px-4 py-3 text-sm font-bold text-white sm:col-span-2 lg:col-span-3">Guardar partido / resultado</button>
            </form>
            </details>
        </div>
        <div class="mt-5 rounded-xl border border-gray-200 p-3 sm:p-4">
            <h4 class="font-bold text-gray-800">Registrar evento individual</h4>
            <p class="mt-1 text-xs text-gray-500">En vóley, registra el equipo y jugador de la acción. Punto, Saque/ace y Bloqueo suman al equipo elegido; Saque incorrecto queda en el equipo que falló y suma al rival. Registra una sola acción por punto.</p>
            <form id="formEvento" class="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
                <label class="text-xs font-bold text-gray-600">Partido
                    <select id="eventoPartido" required class="mt-1 w-full rounded-lg border bg-white p-2.5 text-sm">
                        <option value="">Selecciona un partido</option>
                        ${matches.filter(match => match.estado !== 'finalizado').map(match => `<option value="${escaparHtml(match.id)}">${escaparHtml(match.equipo_local)} vs ${escaparHtml(match.equipo_visitante)}</option>`).join('')}
                    </select>
                </label>
                <label class="text-xs font-bold text-gray-600">Equipo de la acción
                    <select id="eventoEquipo" required class="mt-1 w-full rounded-lg border bg-white p-2.5 text-sm">
                        <option value="">Selecciona un equipo</option>
                    </select>
                </label>
                <label class="text-xs font-bold text-gray-600">Jugador
                    <select id="eventoJugador" required class="mt-1 w-full rounded-lg border bg-white p-2.5 text-sm">
                        <option value="">Selecciona un jugador/a</option>
                    </select>
                </label>
                <label class="text-xs font-bold text-gray-600">Evento
                    <select id="eventoTipo" required class="mt-1 w-full rounded-lg border bg-white p-2.5 text-sm">
                        <option value="">Selecciona un evento</option>
                        ${opcionesEvento(actividad.tipo)}
                    </select>
                </label>
                <label class="text-xs font-bold text-gray-600">${actividad.tipo === 'futbol' ? 'Minuto' : 'N.º de set'}
                    <input id="eventoMomento" type="number" min="${actividad.tipo === 'futbol' ? '0' : '1'}" max="${actividad.tipo === 'futbol' ? Number(actividad.deporte_config?.minutos_por_tiempo || 20) * 2 : Number(actividad.deporte_config?.sets_para_ganar || 3) * 2 - 1}" class="mt-1 w-full rounded-lg border p-2.5 text-sm">
                </label>
                <label class="text-xs font-bold text-gray-600 sm:col-span-2 lg:col-span-4">Nota
                    <input id="eventoNota" maxlength="200" placeholder="Detalle opcional" class="mt-1 w-full rounded-lg border p-2.5 text-sm">
                </label>
                <button type="submit" class="rounded-xl bg-gray-900 px-4 py-3 text-sm font-bold text-white">Guardar evento</button>
            </form>
            <div id="marcadorEnVivo" class="mt-3 rounded-lg border border-indigo-100 bg-indigo-50 p-3 text-sm font-semibold text-indigo-950" aria-live="polite"></div>
            <label class="mt-4 block text-xs font-bold text-gray-700">Acciones del partido
                <select id="partidoEventosConsulta" class="mt-1 w-full rounded-lg border bg-white p-2.5 text-sm sm:max-w-xl">
                    ${matches.map(match => `<option value="${escaparHtml(match.id)}">${escaparHtml(match.fecha ? `${formatearFechaDDMMYYYY(match.fecha)} · ` : '')}${escaparHtml(match.fase)}: ${escaparHtml(match.equipo_local)} vs ${escaparHtml(match.equipo_visitante)}${match.estado === 'finalizado' ? ' · Finalizado' : ''}</option>`).join('')}
                </select>
            </label>
            <div id="listaEventos" class="mt-3"></div>
            <details id="resumenEventosGlobal" class="mt-4 rounded-xl border border-indigo-100 bg-indigo-50/40">
                <summary class="cursor-pointer p-3 text-sm font-bold text-indigo-950">Resumen de todas las acciones (${eventosCompetenciaGlobal.length})</summary>
                <div id="resumenEventosGlobalContenido" class="space-y-3 p-3 pt-0"></div>
            </details>
        </div>
        <div class="mt-5">
            <h4 class="mb-2 text-sm font-bold text-gray-800">Tabla de posiciones (fase regular)</h4>
            ${renderizarTablaPosiciones(actividad, matches)}
        </div>
        ` : ''}
        <div class="mt-5">
            <h4 class="mb-2 text-sm font-bold text-gray-800">Puntos por puesto registrados</h4>
            ${renderizarFilasPuntaje(actividad, puntajesCompetenciaGlobal)}
        </div>`;

    if (actividad.estado !== 'activa') {
        detalle.insertAdjacentHTML('beforeend', `<section class="mt-5 rounded-xl border border-gray-200 p-3 sm:p-4">
            <h4 class="mb-3 font-bold text-gray-800">Acciones de partidos finalizados</h4>
            <label class="block text-xs font-bold text-gray-700">Acciones del partido
                <select id="partidoEventosConsulta" class="mt-1 w-full rounded-lg border bg-white p-2.5 text-sm sm:max-w-xl">
                    ${matches.map(match => `<option value="${escaparHtml(match.id)}">${escaparHtml(match.fecha ? `${formatearFechaDDMMYYYY(match.fecha)} · ` : '')}${escaparHtml(match.fase)}: ${escaparHtml(match.equipo_local)} vs ${escaparHtml(match.equipo_visitante)}</option>`).join('')}
                </select>
            </label>
            <div id="listaEventos" class="mt-3"></div>
            <details id="resumenEventosGlobal" class="mt-4 rounded-xl border border-indigo-100 bg-indigo-50/40">
                <summary class="cursor-pointer p-3 text-sm font-bold text-indigo-950">Resumen de todas las acciones (${eventosCompetenciaGlobal.length})</summary>
                <div id="resumenEventosGlobalContenido" class="space-y-3 p-3 pt-0"></div>
            </details>
        </section>`);
    } else {
        document.getElementById('btnGenerarFixture').addEventListener('click', generarCalendarioCompetencia);
        document.getElementById('btnNuevoPartido').addEventListener('click', () => limpiarFormularioPartido(actividad));
        document.getElementById('partidoSeleccionar').addEventListener('change', () => cargarPartidoEnFormulario(actividad));
        document.getElementById('formPartido').addEventListener('submit', guardarPartidoCompetencia);
        detalle.querySelectorAll('.partido-editar').forEach(boton => {
            boton.addEventListener('click', () => {
                document.getElementById('partidoSeleccionar').value = boton.dataset.partidoId;
                cargarPartidoEnFormulario(actividad);
                const consulta = document.getElementById('partidoEventosConsulta');
                if (consulta) {
                    consulta.value = boton.dataset.partidoId;
                    sessionStorage.setItem(claveEventosSesionCompetencia(actividad.id), boton.dataset.partidoId);
                    actualizarListaEventosCompetencia(actividad);
                }
                document.getElementById('formPartido').scrollIntoView({ behavior: 'smooth', block: 'center' });
            });
        });
        detalle.querySelectorAll('.partido-mover').forEach(boton => {
            boton.addEventListener('click', () =>
                reordenarPartidoCompetencia(boton.dataset.partidoId, boton.dataset.direccion));
        });
        document.getElementById('eventoEquipo').addEventListener('change', actualizarJugadoresEvento);
        document.getElementById('eventoPartido').addEventListener('change', () => {
            const partidoId = document.getElementById('eventoPartido').value;
            actualizarEquiposEvento();
            const consulta = document.getElementById('partidoEventosConsulta');
            if (consulta && partidoId) {
                consulta.value = partidoId;
                sessionStorage.setItem(claveEventosSesionCompetencia(actividad.id), partidoId);
                actualizarListaEventosCompetencia(actividad);
            }
            if (partidoId) {
                sessionStorage.setItem(clavePartidoSesionCompetencia(actividad.id), partidoId);
            } else {
                sessionStorage.removeItem(clavePartidoSesionCompetencia(actividad.id));
            }
            actualizarMarcadorEnVivo();
        });
        document.getElementById('formEvento').addEventListener('submit', guardarEventoCompetencia);
        if (partidoCompetenciaActivo) {
            document.getElementById('partidoSeleccionar').value = partidoCompetenciaActivo.id;
            cargarPartidoEnFormulario(actividad);
        }
        const partidoEventoInicial = partidosCompetenciaGlobal.find(partido =>
            String(partido.id) === String(sessionStorage.getItem(clavePartidoSesionCompetencia(actividad.id))) &&
            partido.estado !== 'finalizado'
        ) || partidosCompetenciaGlobal.find(partido => partido.estado !== 'finalizado');
        if (partidoEventoInicial) {
            document.getElementById('eventoPartido').value = partidoEventoInicial.id;
            sessionStorage.setItem(clavePartidoSesionCompetencia(actividad.id), partidoEventoInicial.id);
        }
        actualizarEquiposEvento();
        actualizarMarcadorEnVivo();
    }

    const selectorEventosConsulta = document.getElementById('partidoEventosConsulta');
    if (selectorEventosConsulta) {
        selectorEventosConsulta.addEventListener('change', event => {
            sessionStorage.setItem(claveEventosSesionCompetencia(actividad.id), event.target.value);
            actualizarListaEventosCompetencia(actividad);
        });
        const partidoConsultaInicial = partidosCompetenciaGlobal.find(partido =>
            String(partido.id) === String(sessionStorage.getItem(claveEventosSesionCompetencia(actividad.id)))
        ) || partidoCompetenciaActivo || partidosCompetenciaGlobal[0];
        if (partidoConsultaInicial) {
            selectorEventosConsulta.value = partidoConsultaInicial.id;
            sessionStorage.setItem(claveEventosSesionCompetencia(actividad.id), partidoConsultaInicial.id);
        }
        actualizarListaEventosCompetencia(actividad);
    }

    detalle.querySelectorAll('.partido-ver').forEach(boton => {
        boton.addEventListener('click', () => {
            if (selectorEventosConsulta) {
                selectorEventosConsulta.value = boton.dataset.partidoId;
                sessionStorage.setItem(claveEventosSesionCompetencia(actividad.id), boton.dataset.partidoId);
                actualizarListaEventosCompetencia(actividad);
            }
            document.getElementById('partidoEventosConsulta')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        });
    });

    detalle.querySelectorAll('.partido-eliminar').forEach(boton => {
        boton.addEventListener('click', () => eliminarPartidoCompetencia(boton.dataset.partidoId));
    });
    detalle.querySelectorAll('.partido-cerrar').forEach(boton => {
        boton.addEventListener('click', () => cerrarPartidoCompetencia(boton.dataset.partidoId));
    });
    if (actividad.estado !== 'activa') {
        detalle.querySelectorAll('.partido-editar').forEach(boton => {
            boton.addEventListener('click', () => editarPartidoFinalizado(boton.dataset.partidoId));
        });
    }
}

function opcionesEvento(tipo) {
    const tipos = tipo === 'futbol'
        ? [['gol', 'Gol'], ['amarilla', 'Tarjeta amarilla'], ['roja', 'Tarjeta roja'], ['otro', 'Otro']]
        : [['punto', 'Punto'], ['saque', 'Saque / ace'], ['bloqueo', 'Bloqueo'], ['saque_incorrecto', 'Saque incorrecto'], ['otro', 'Otro']];
    return tipos.map(([value, label]) => `<option value="${value}">${label}</option>`).join('');
}

function actualizarMarcadorEnVivo() {
    const contenedor = document.getElementById('marcadorEnVivo');
    if (!contenedor) return;
    const actividad = actividadCompetenciaActiva;
    const partidoId = document.getElementById('eventoPartido')?.value;
    const partido = partidosCompetenciaGlobal.find(item => String(item.id) === String(partidoId));
    if (!actividad || !partido) {
        contenedor.textContent = 'Selecciona un partido para ver el marcador parcial.';
        return;
    }

    const eventos = eventosCompetenciaGlobal.filter(evento =>
        String(evento.partido_id) === String(partido.id)
    );
    if (actividad.tipo === 'futbol') {
        const goles = eventos.filter(evento => evento.tipo === 'gol');
        const local = goles.filter(evento => evento.equipo === partido.equipo_local).length;
        const visitante = goles.filter(evento => evento.equipo === partido.equipo_visitante).length;
        contenedor.innerHTML = `<span class="mr-2 uppercase tracking-wide text-[10px] text-indigo-700">Marcador parcial</span>${escaparHtml(partido.equipo_local)} ${local} - ${visitante} ${escaparHtml(partido.equipo_visitante)}`;
        return;
    }

    const puntosPorSet = new Map();
    eventos.filter(evento =>
        ['punto', 'saque', 'bloqueo', 'saque_incorrecto'].includes(evento.tipo)
    ).forEach(evento => {
        const numeroSet = Number(evento.set_numero);
        if (!Number.isInteger(numeroSet) || numeroSet < 1 ||
            ![partido.equipo_local, partido.equipo_visitante].includes(evento.equipo)) return;
        const marcador = puntosPorSet.get(numeroSet) || { local: 0, visitante: 0 };
        const equipoQueSuma = evento.tipo === 'saque_incorrecto'
            ? evento.equipo === partido.equipo_local ? partido.equipo_visitante : partido.equipo_local
            : evento.equipo;
        if (equipoQueSuma === partido.equipo_local) marcador.local++;
        else marcador.visitante++;
        puntosPorSet.set(numeroSet, marcador);
    });
    const sets = [...puntosPorSet.entries()].sort(([a], [b]) => a - b);
    const detalleSets = sets.length
        ? sets.map(([numero, marcador]) =>
            `<span class="whitespace-nowrap">Set ${numero}: ${marcador.local}-${marcador.visitante}</span>`
        ).join('<span class="text-indigo-300">·</span>')
        : 'Sin puntos registrados';
    contenedor.innerHTML = `<div class="mb-1 text-[10px] font-bold uppercase tracking-wide text-indigo-700">Marcador parcial por set</div><div class="flex flex-wrap items-center gap-x-2 gap-y-1">${detalleSets}</div><p class="mt-1 text-[11px] font-normal text-indigo-800">${escaparHtml(partido.equipo_local)} / ${escaparHtml(partido.equipo_visitante)}</p>`;
}

function renderizarTablaPartidos(actividad, partidos) {
    if (!partidos.length) return '<p class="rounded-xl bg-white p-3 text-xs text-gray-500">Todavía no hay partidos. Genera el calendario inicial o crea un partido manual.</p>';
    return `<table class="competencia-tabla-partidos w-full text-left text-xs">
        <thead class="bg-white uppercase text-gray-500"><tr><th class="p-2">Orden</th><th class="p-2">Fase / fecha</th><th class="p-2">Local</th><th class="p-2">Resultado</th><th class="p-2">Visitante</th><th class="p-2">Estado</th><th class="p-2">Acción</th></tr></thead>
        <tbody class="divide-y">${partidos.map(partido => {
            const grupoMismaFecha = partidos.filter(item => item.fecha === partido.fecha);
            const posicionGrupo = grupoMismaFecha.findIndex(item => String(item.id) === String(partido.id));
            const resultado = actividad.tipo === 'futbol'
                ? (partido.marcador_local === null ? '—' : `${partido.marcador_local} - ${partido.marcador_visitante}${partido.penales_local !== null ? ` (pen. ${partido.penales_local}-${partido.penales_visitante})` : ''}`)
                : (partido.marcador_local === null
                    ? '—'
                    : `${partido.marcador_local} sets - ${partido.marcador_visitante} sets${Array.isArray(partido.sets) && partido.sets.length
                        ? ` (${partido.sets.map(set => `${set.local}-${set.visitante}`).join(', ')})`
                        : ''}`);
            return `<tr>
                <td class="p-2"><div class="flex gap-1">
                    <button type="button" data-partido-id="${escaparHtml(partido.id)}" data-direccion="arriba" aria-label="Subir partido" title="Subir partido" class="partido-mover rounded-md border px-2 py-1 font-bold text-gray-700 hover:bg-gray-100 disabled:cursor-not-allowed disabled:opacity-40" ${posicionGrupo === 0 || actividad.estado !== 'activa' ? 'disabled' : ''}><i class="fa-solid fa-arrow-up" aria-hidden="true"></i></button>
                    <button type="button" data-partido-id="${escaparHtml(partido.id)}" data-direccion="abajo" aria-label="Bajar partido" title="Bajar partido" class="partido-mover rounded-md border px-2 py-1 font-bold text-gray-700 hover:bg-gray-100 disabled:cursor-not-allowed disabled:opacity-40" ${posicionGrupo === grupoMismaFecha.length - 1 || actividad.estado !== 'activa' ? 'disabled' : ''}><i class="fa-solid fa-arrow-down" aria-hidden="true"></i></button>
                </div></td>
                <td class="p-2">${escaparHtml(partido.fase)}<br><span class="text-gray-500">${escaparHtml(partido.fecha ? formatearFechaDDMMYYYY(partido.fecha) : 'Sin fecha')}</span></td>
                <td class="p-2 font-semibold">${escaparHtml(partido.equipo_local)}</td>
                <td class="p-2 text-center font-black">${escaparHtml(resultado)}</td>
                <td class="p-2 font-semibold">${escaparHtml(partido.equipo_visitante)}</td>
                <td class="p-2">${partido.estado === 'finalizado' ? 'Finalizado' : 'Programado'}</td>
                <td class="p-2"><div class="flex gap-1">
                    <button type="button" data-partido-id="${escaparHtml(partido.id)}" class="partido-ver rounded-lg bg-gray-100 px-2 py-1 font-bold text-gray-700">Ver acciones</button>
                    <button type="button" data-partido-id="${escaparHtml(partido.id)}" class="partido-editar rounded-lg bg-indigo-50 px-2 py-1 font-bold text-indigo-800">${actividad.estado !== 'activa' ? 'Editar' : 'Abrir'}</button>
                    ${partido.estado === 'programado' ? `<button type="button" data-partido-id="${escaparHtml(partido.id)}" class="partido-cerrar rounded-lg bg-emerald-100 px-2 py-1 font-bold text-emerald-800">Cerrar partido</button>` : ''}
                    <button type="button" data-partido-id="${escaparHtml(partido.id)}" class="partido-eliminar rounded-lg bg-rose-100 px-2 py-1 font-bold text-rose-800">Eliminar</button>
                </div></td>
            </tr>`;
        }).join('')}</tbody>
    </table>`;
}

async function reordenarPartidoCompetencia(id, direccion) {
    const actividad = actividadCompetenciaActiva;
    if (!actividad || !tienePermisoAdmin('competencias')) {
        return alert('No tienes permiso para reordenar partidos.');
    }
    const { data, error } = await db.rpc('jc_admin_partido_reordenar', {
        p_admin_id: String(adminSesion?.id || ''),
        p_password_hash: adminHashSesion,
        p_partido_id: id,
        p_direccion: direccion
    });
    if (error) {
        console.error('Error reordenando partido:', error);
        mostrarErrorCompetencias(`No se pudo cambiar el orden del partido: ${error.message}`);
        return;
    }
    if (data !== true && data !== false) {
        mostrarErrorCompetencias('La base de datos no confirmó el nuevo orden del partido.');
        return;
    }
    if (data) {
        await registrarLogAuditoria('Partido reordenado', 'Competencias',
            `Movió un partido ${direccion === 'arriba' ? 'hacia arriba' : 'hacia abajo'} en ${actividad.nombre}.`);
        await abrirDetalleCompetencia(actividad.id);
    }
}

function limpiarFormularioPartido(actividad) {
    partidoCompetenciaActivo = null;
    sessionStorage.removeItem(clavePartidoSesionCompetencia(actividad.id));
    const form = document.getElementById('formPartido');
    if (!form) return;
    form.reset();
    document.getElementById('panelConfiguracionPartido').open = true;
    document.getElementById('partidoId').value = '';
    document.getElementById('partidoFase').value = 'Fase regular';
    document.getElementById('partidoSeleccionar').value = '';
    document.getElementById('marcadorManualPartido').open = false;
    form.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

function cargarPartidoEnFormulario(actividad) {
    const id = document.getElementById('partidoSeleccionar').value;
    if (!id) {
        limpiarFormularioPartido(actividad);
        return;
    }
    const partido = partidosCompetenciaGlobal.find(item => item.id === id);
    if (!partido) return;
    document.getElementById('panelConfiguracionPartido').open = true;
    partidoCompetenciaActivo = partido;
    sessionStorage.setItem(clavePartidoSesionCompetencia(actividad.id), partido.id);
    document.getElementById('partidoId').value = partido.id;
    document.getElementById('partidoFase').value = partido.fase || 'Fase regular';
    document.getElementById('partidoFecha').value = partido.fecha ? formatearFechaDDMMYYYY(partido.fecha) : '';
    document.getElementById('partidoLocal').value = partido.equipo_local;
    document.getElementById('partidoVisitante').value = partido.equipo_visitante;
    document.getElementById('marcadorManualPartido').open = partido.estado === 'finalizado';
    if (actividad.tipo === 'futbol') {
        document.getElementById('marcadorLocal').value = partido.marcador_local ?? '';
        document.getElementById('marcadorVisitante').value = partido.marcador_visitante ?? '';
        document.getElementById('penalesLocal').value = partido.penales_local ?? '';
        document.getElementById('penalesVisitante').value = partido.penales_visitante ?? '';
    } else {
        (partido.sets || []).forEach((set, index) => {
            const num = index + 1;
            const local = document.getElementById(`set${num}Local`);
            if (local) {
                local.value = set.local;
                document.getElementById(`set${num}Visitante`).value = set.visitante;
            }
        });
    }
    document.getElementById('eventoPartido').value = partido.id;
    actualizarEquiposEvento();
    actualizarMarcadorEnVivo();
}

async function generarCalendarioCompetencia() {
    const actividad = actividadCompetenciaActiva;
    try {
        validarActividadCompetencia(actividad);
    } catch (error) {
        alert(error.message);
        return;
    }
    if (partidosCompetenciaGlobal.length) {
        alert('Ya existe un calendario. Agrega o edita partidos manualmente para evitar duplicados.');
        return;
    }

    const equipos = actividad.equipos || [];
    if ((actividad.tipo === 'futbol' || actividad.tipo === 'voley') && equipos.length < 2) {
        alert('Un campeonato de fútbol o vóley requiere al menos dos equipos asignados.');
        return;
    }
    const sinParticipantes = equiposSinParticipantes(actividad);
    if (sinParticipantes.length) {
        alert(`Inscribe al menos un participante por equipo antes de generar el fixture. Falta: ${sinParticipantes.join(', ')}.`);
        return;
    }
    const fixtures = [];
    let fase = 'Fase regular';
    if (actividad.modalidad === 'eliminacion_directa') {
        if ((equipos.length & (equipos.length - 1)) !== 0) {
            alert('La eliminación directa necesita una cantidad de equipos potencia de dos. Cambia a todos contra todos o ajusta los equipos asignados.');
            return;
        }
        let partidosEnRonda = equipos.length / 2;
        let rondas = 0;
        while (partidosEnRonda >= 1) {
            rondas++;
            partidosEnRonda /= 2;
        }
        fase = rondas === 1 ? 'Final' : rondas === 2 ? 'Semifinal' : rondas === 3 ? 'Cuartos de final' : `${2 ** rondas}vos de final`;
        for (let index = 0; index < equipos.length; index += 2) {
            fixtures.push({ actividad_id: actividad.id, equipo_local: equipos[index], equipo_visitante: equipos[index + 1], fase });
        }
    } else {
        for (let local = 0; local < equipos.length; local++) {
            for (let visitante = local + 1; visitante < equipos.length; visitante++) {
                fixtures.push({ actividad_id: actividad.id, equipo_local: equipos[local], equipo_visitante: equipos[visitante], fase });
            }
        }
    }

    const siguienteOrden = siguienteOrdenPartido(partidosCompetenciaGlobal, null);
    fixtures.forEach((partido, indice) => {
        partido.orden = siguienteOrden + indice;
    });
    const { error } = await db.from('jc_partidos').insert(fixtures);
    if (error) {
        console.error('Error generando calendario:', error);
        mostrarErrorCompetencias(`No se pudo generar el calendario: ${error.message}`);
        return;
    }
    await registrarLogAuditoria('Calendario creado', 'Competencias', `Generó ${fixtures.length} partido(s) para ${actividad.nombre}.`);
    await abrirDetalleCompetencia(actividad.id);
}

function esFaseRegular(partido) {
    return String(partido.fase || '').trim().toLocaleLowerCase('es') === 'fase regular';
}

function claveCruce(equipoA, equipoB) {
    return [equipoA, equipoB].sort((a, b) => a.localeCompare(b, 'es')).join('::');
}

function siguienteOrdenPartido(partidos, fecha) {
    return partidos
        .filter(partido => (partido.fecha || null) === (fecha || null))
        .reduce((mayor, partido) => Math.max(mayor, Number(partido.orden) || 0), -1) + 1;
}

function ordenarPartidosCompetencia(partidos) {
    return [...partidos].sort((a, b) => {
        const fechaA = a.fecha || '';
        const fechaB = b.fecha || '';
        if (fechaA !== fechaB) {
            if (!fechaA) return 1;
            if (!fechaB) return -1;
            return fechaA.localeCompare(fechaB);
        }
        const orden = (Number(a.orden) || 0) - (Number(b.orden) || 0);
        if (orden) return orden;
        const creacion = String(a.created_at || '').localeCompare(String(b.created_at || ''));
        return creacion || String(a.id || '').localeCompare(String(b.id || ''));
    });
}

async function asegurarPartidosDeClasificacion(actividad, partidos) {
    if (actividad.estado !== 'activa' || actividad.tipo === 'juego' ||
        actividad.modalidad !== 'todos_contra_todos' ||
        (actividad.equipos || []).length < 2) return false;

    const partidosRegulares = partidos.filter(esFaseRegular);
    const crucesEsperados = new Set();
    for (let local = 0; local < actividad.equipos.length; local++) {
        for (let visitante = local + 1; visitante < actividad.equipos.length; visitante++) {
            crucesEsperados.add(claveCruce(actividad.equipos[local], actividad.equipos[visitante]));
        }
    }
    const crucesRegulares = new Set(partidosRegulares.map(partido =>
        claveCruce(partido.equipo_local, partido.equipo_visitante)));
    if (partidosRegulares.length !== crucesEsperados.size ||
        crucesRegulares.size !== crucesEsperados.size ||
        [...crucesEsperados].some(cruce => !crucesRegulares.has(cruce)) ||
        partidosRegulares.some(partido => partido.estado !== 'finalizado')) return false;

    const fasesExistentes = new Set(partidos
        .filter(partido => !esFaseRegular(partido))
        .map(partido => String(partido.fase || '').trim().toLocaleLowerCase('es')));
    const fixtures = [];
    if (!fasesExistentes.has('final')) {
        const posiciones = calcularTablaPosiciones(actividad, partidosRegulares);
        fixtures.push({
            actividad_id: actividad.id,
            equipo_local: posiciones[0].equipo,
            equipo_visitante: posiciones[1].equipo,
            fase: 'Final'
        });
    }
    if ((actividad.equipos || []).length >= 4 && !fasesExistentes.has('tercer y cuarto lugar')) {
        const posiciones = calcularTablaPosiciones(actividad, partidosRegulares);
        fixtures.push({
            actividad_id: actividad.id,
            equipo_local: posiciones[2].equipo,
            equipo_visitante: posiciones[3].equipo,
            fase: 'Tercer y cuarto lugar'
        });
    }
    if (!fixtures.length) return false;

    const siguienteOrden = siguienteOrdenPartido(partidos, null);
    fixtures.forEach((partido, indice) => {
        partido.orden = siguienteOrden + indice;
    });
    const { error } = await db.from('jc_partidos').insert(fixtures);
    if (error) {
        console.error('Error creando partidos de clasificación:', error);
        mostrarErrorCompetencias(`La fase regular terminó, pero no se pudieron crear automáticamente los partidos por el 1.er/2.º y 3.er/4.º lugar: ${error.message}`);
        return false;
    }
    await registrarLogAuditoria('Partidos de clasificación creados', 'Competencias',
        `Generó los partidos de clasificación de ${actividad.nombre}.`);
    mostrarEstadoCompetencias('Fase regular completa: se crearon automáticamente los partidos de clasificación.');
    return true;
}

function obtenerResultadoVoley() {
    const sets = [];
    let vacioEncontrado = false;
    const setsParaGanar = Number(actividadCompetenciaActiva?.deporte_config?.sets_para_ganar || 3);
    const maxSets = setsParaGanar * 2 - 1;
    const puntosSet = Number(actividadCompetenciaActiva?.deporte_config?.puntos_set || 25);
    const puntosSetFinal = Number(actividadCompetenciaActiva?.deporte_config?.puntos_set_final || 15);
    for (let num = 1; num <= maxSets; num++) {
        const localTexto = document.getElementById(`set${num}Local`).value;
        const visitanteTexto = document.getElementById(`set${num}Visitante`).value;
        if (!localTexto && !visitanteTexto) {
            vacioEncontrado = true;
            continue;
        }
        if (vacioEncontrado || !localTexto || !visitanteTexto) throw new Error('Completa ambos puntajes de cada set y no dejes sets intermedios vacíos.');
        const local = Number(localTexto);
        const visitante = Number(visitanteTexto);
        if (!Number.isInteger(local) || !Number.isInteger(visitante) || local < 0 || visitante < 0 || local === visitante) {
            throw new Error(`El set ${num} requiere puntajes enteros y un ganador.`);
        }
        const meta = num === maxSets ? puntosSetFinal : puntosSet;
        if (Math.max(local, visitante) < meta || Math.abs(local - visitante) < 2) {
            throw new Error(`El set ${num} debe llegar a ${meta} puntos y terminar con 2 puntos de diferencia.`);
        }
        sets.push({ local, visitante });
    }
    if (sets.length < setsParaGanar) throw new Error(`Registra al menos ${setsParaGanar} sets para este formato de vóley.`);

    const localSets = sets.filter(set => set.local > set.visitante).length;
    const visitanteSets = sets.length - localSets;
    if (localSets !== setsParaGanar && visitanteSets !== setsParaGanar) {
        throw new Error(`El partido termina cuando un equipo gana ${setsParaGanar} sets.`);
    }
    return { sets, localSets, visitanteSets };
}

function calcularResultadoDesdeEventos(actividad, partido, eventos) {
    const eventosPartido = eventos.filter(evento => String(evento.partido_id) === String(partido.id));
    if (actividad.tipo === 'futbol') {
        const goles = eventosPartido.filter(evento => evento.tipo === 'gol');
        if (goles.some(evento =>
            ![partido.equipo_local, partido.equipo_visitante].includes(evento.equipo)
        )) {
            throw new Error('Hay un gol asociado a un equipo que no pertenece al partido.');
        }
        return {
            marcador_local: goles.filter(evento => evento.equipo === partido.equipo_local).length,
            marcador_visitante: goles.filter(evento => evento.equipo === partido.equipo_visitante).length,
            sets: []
        };
    }

    const setsParaGanar = Number(actividad.deporte_config?.sets_para_ganar || 3);
    const maxSets = setsParaGanar * 2 - 1;
    const puntosSet = Number(actividad.deporte_config?.puntos_set || 25);
    const puntosSetFinal = Number(actividad.deporte_config?.puntos_set_final || 15);
    if (![2, 3].includes(setsParaGanar) ||
        !Number.isInteger(puntosSet) || puntosSet < 1 ||
        !Number.isInteger(puntosSetFinal) || puntosSetFinal < 1) {
        throw new Error('La configuración de sets del campeonato no es válida.');
    }

    const puntosPorSet = new Map();
    const eventosQueSuman = eventosPartido.filter(evento =>
        ['punto', 'saque', 'bloqueo', 'saque_incorrecto'].includes(evento.tipo)
    );
    if (!eventosQueSuman.length) {
        throw new Error('Registra los puntos del partido antes de cerrarlo.');
    }
    eventosQueSuman.forEach(evento => {
        const numeroSet = Number(evento.set_numero);
        if (!Number.isInteger(numeroSet) || numeroSet < 1 || numeroSet > maxSets) {
            throw new Error('Cada punto de vóley debe indicar un número de set válido.');
        }
        if (![partido.equipo_local, partido.equipo_visitante].includes(evento.equipo)) {
            throw new Error('Hay una acción de vóley asociada a un equipo que no pertenece al partido.');
        }
        const marcadorSet = puntosPorSet.get(numeroSet) || { local: 0, visitante: 0 };
        let equipoQueSuma = evento.equipo;
        if (evento.tipo === 'saque_incorrecto') {
            equipoQueSuma = evento.equipo === partido.equipo_local
                ? partido.equipo_visitante
                : partido.equipo_local;
        }
        if (equipoQueSuma === partido.equipo_local) marcadorSet.local++;
        else marcadorSet.visitante++;
        puntosPorSet.set(numeroSet, marcadorSet);
    });

    const ultimoSetRegistrado = Math.max(...puntosPorSet.keys());
    const sets = [];
    let localSets = 0;
    let visitanteSets = 0;
    for (let numeroSet = 1; numeroSet <= ultimoSetRegistrado; numeroSet++) {
        const marcador = puntosPorSet.get(numeroSet);
        if (!marcador) {
            throw new Error(`Faltan puntos registrados en el set ${numeroSet}.`);
        }
        if (localSets === setsParaGanar || visitanteSets === setsParaGanar) {
            throw new Error('Hay puntos registrados después de que el partido ya tenía un ganador.');
        }
        const meta = numeroSet === maxSets ? puntosSetFinal : puntosSet;
        const mayorPuntaje = Math.max(marcador.local, marcador.visitante);
        if (mayorPuntaje < meta || Math.abs(marcador.local - marcador.visitante) < 2) {
            throw new Error(`El set ${numeroSet} aún no tiene un ganador válido: debe llegar a ${meta} puntos con 2 de diferencia.`);
        }
        sets.push(marcador);
        if (marcador.local > marcador.visitante) localSets++;
        else visitanteSets++;
    }
    if (localSets !== setsParaGanar && visitanteSets !== setsParaGanar) {
        throw new Error(`Registra los sets necesarios hasta que un equipo gane ${setsParaGanar}.`);
    }
    return { marcador_local: localSets, marcador_visitante: visitanteSets, sets };
}

async function cerrarPartidoCompetencia(id) {
    const actividad = actividadCompetenciaActiva;
    const partido = partidosCompetenciaGlobal.find(item => String(item.id) === String(id));
    if (!actividad || !partido || partido.estado !== 'programado') {
        return alert('El partido ya fue cerrado o no está disponible.');
    }

    const { data: eventos, error: errorEventos } = await db.from('jc_eventos')
        .select('*')
        .eq('partido_id', partido.id);
    if (errorEventos) {
        console.error('Error cargando acciones antes de cerrar el partido:', errorEventos);
        return mostrarErrorCompetencias(`No se pudieron consultar las acciones del partido: ${errorEventos.message}`);
    }
    if (!Array.isArray(eventos)) {
        return mostrarErrorCompetencias('La base de datos devolvió una lista de acciones inválida.');
    }

    let resultado;
    try {
        resultado = calcularResultadoDesdeEventos(actividad, partido, eventos);
    } catch (error) {
        return alert(error.message);
    }
    const fase = String(partido.fase || '').trim().toLocaleLowerCase('es');
    const requierePenales = actividad.tipo === 'futbol' &&
        resultado.marcador_local === resultado.marcador_visitante &&
        (actividad.modalidad === 'eliminacion_directa' ||
            ['final', 'tercer y cuarto lugar'].includes(fase));
    if (requierePenales) {
        return alert('Este partido empatado debe definirse por penales. Abre el partido, despliega «Marcador manual» y registra ambos resultados de penales.');
    }
    if (actividad.tipo === 'futbol' && resultado.marcador_local === 0 && resultado.marcador_visitante === 0) {
        const confirmarCeroACero = confirm('No hay goles registrados. ¿Cerrar el partido con resultado 0 - 0?');
        if (!confirmarCeroACero) return;
    }
    const marcador = actividad.tipo === 'futbol'
        ? `${partido.equipo_local} ${resultado.marcador_local} - ${resultado.marcador_visitante} ${partido.equipo_visitante}`
        : `${partido.equipo_local} ${resultado.marcador_local} - ${resultado.marcador_visitante} ${partido.equipo_visitante} sets (${resultado.sets.map(set => `${set.local}-${set.visitante}`).join(', ')})`;
    if (!confirm(`Resultado calculado: ${marcador}. ¿Cerrar el partido?`)) return;

    const { data, error } = await db.from('jc_partidos')
        .update({
            estado: 'finalizado',
            marcador_local: resultado.marcador_local,
            marcador_visitante: resultado.marcador_visitante,
            sets: resultado.sets,
            penales_local: null,
            penales_visitante: null
        })
        .eq('id', partido.id)
        .eq('estado', 'programado')
        .select('id')
        .maybeSingle();
    if (error) {
        console.error('Error cerrando partido desde las acciones registradas:', error);
        return mostrarErrorCompetencias(`No se pudo cerrar el partido: ${error.message}`);
    }
    if (!data) {
        return mostrarErrorCompetencias('El partido cambió mientras se cerraba. Actualiza el detalle antes de intentarlo de nuevo.');
    }
    await registrarLogAuditoria('Partido cerrado desde acciones', 'Competencias',
        `${marcador} en ${actividad.nombre}.`);
    await abrirDetalleCompetencia(actividad.id);
}

async function guardarPartidoCompetencia(event) {
    event.preventDefault();
    const actividad = actividadCompetenciaActiva;
    try {
        validarActividadCompetencia(actividad);
    } catch (error) {
        alert(error.message);
        return;
    }
    const equipoLocal = document.getElementById('partidoLocal').value;
    const equipoVisitante = document.getElementById('partidoVisitante').value;
    if (!equipoLocal || !equipoVisitante || equipoLocal === equipoVisitante) {
        alert('Elige dos equipos diferentes.');
        return;
    }
    const sinParticipantes = equiposSinParticipantes(actividad, [equipoLocal, equipoVisitante]);
    if (sinParticipantes.length) {
        alert(`Inscribe participantes antes de guardar el partido. Falta: ${sinParticipantes.join(', ')}.`);
        return;
    }

    const fechaPartidoTexto = document.getElementById('partidoFecha').value.trim();
    const fechaPartido = fechaPartidoTexto ? convertirFechaDDMMYYYYaISO(fechaPartidoTexto) : null;
    if (fechaPartidoTexto && !fechaPartido) {
        alert('Ingresa una fecha válida para el partido con formato dd/mm/yyyy.');
        document.getElementById('partidoFecha').focus();
        return;
    }

    const id = document.getElementById('partidoId').value;
    const partidoExistente = partidosCompetenciaGlobal.find(partido =>
        String(partido.id) === String(id)
    );
    let ordenPartido = Number(partidoExistente?.orden) || 0;
    if (!partidoExistente || (partidoExistente.fecha || null) !== (fechaPartido || null)) {
        let consultaOrden = db.from('jc_partidos')
            .select('orden')
            .eq('actividad_id', actividad.id);
        consultaOrden = fechaPartido
            ? consultaOrden.eq('fecha', fechaPartido)
            : consultaOrden.is('fecha', null);
        const { data: partidosFecha, error: errorOrden } = await consultaOrden;
        if (errorOrden) {
            console.error('Error obteniendo el orden de partidos:', errorOrden);
            mostrarErrorCompetencias(`No se pudo determinar el orden del partido: ${errorOrden.message}`);
            return;
        }
        ordenPartido = (partidosFecha || []).reduce((mayor, partido) =>
            Math.max(mayor, Number(partido.orden) || 0), -1) + 1;
    }
    const payload = {
        actividad_id: actividad.id,
        orden: ordenPartido,
        equipo_local: equipoLocal,
        equipo_visitante: equipoVisitante,
        fase: document.getElementById('partidoFase').value.trim() || 'Fase regular',
        fecha: fechaPartido,
        estado: 'programado',
        marcador_local: null,
        marcador_visitante: null,
        sets: [],
        penales_local: null,
        penales_visitante: null
    };
    if (actividad.tipo === 'futbol') {
        const local = document.getElementById('marcadorLocal').value;
        const visitante = document.getElementById('marcadorVisitante').value;
        if ((local !== '' && visitante === '') || (local === '' && visitante !== '')) {
            alert('Ingresa ambos marcadores de goles.');
            return;
        }
        if (local !== '' && visitante !== '') {
            payload.marcador_local = Number(local);
            payload.marcador_visitante = Number(visitante);
            payload.estado = 'finalizado';
        }
        const penalesLocal = document.getElementById('penalesLocal').value;
        const penalesVisitante = document.getElementById('penalesVisitante').value;
        if ((penalesLocal !== '' && penalesVisitante === '') || (penalesLocal === '' && penalesVisitante !== '')) {
            alert('Ingresa ambos puntajes de la tanda de penales.');
            return;
        }
        if (penalesLocal !== '' && penalesVisitante !== '') {
            if (payload.estado !== 'finalizado' || payload.marcador_local !== payload.marcador_visitante) {
                alert('Registra penales solo si el partido finalizó empatado.');
                return;
            }
            if (Number(penalesLocal) === Number(penalesVisitante)) {
                alert('La tanda de penales debe tener un ganador.');
                return;
            }
            payload.penales_local = Number(penalesLocal);
            payload.penales_visitante = Number(penalesVisitante);
        } else if (payload.estado === 'finalizado' && payload.marcador_local === payload.marcador_visitante &&
            (actividad.modalidad === 'eliminacion_directa' ||
                ['final', 'tercer y cuarto lugar'].includes(payload.fase.toLocaleLowerCase('es')))) {
            alert('En la final y el partido por el tercer lugar, un empate debe definirse por penales.');
            return;
        }
    } else {
        const maxSets = Number(actividad.deporte_config?.sets_para_ganar || 3) * 2 - 1;
        const algunSet = Array.from({ length: maxSets }, (_, index) => index + 1)
            .some(num => document.getElementById(`set${num}Local`).value || document.getElementById(`set${num}Visitante`).value);
        if (algunSet) {
            try {
                const resultado = obtenerResultadoVoley();
                payload.sets = resultado.sets;
                payload.marcador_local = resultado.localSets;
                payload.marcador_visitante = resultado.visitanteSets;
                payload.estado = 'finalizado';
            } catch (error) {
                alert(error.message);
                return;
            }
        }
    }

    const query = id
        ? await db.from('jc_partidos').update(payload).eq('id', id)
        : await db.from('jc_partidos').insert([payload]);
    if (query.error) {
        console.error('Error guardando partido:', query.error);
        mostrarErrorCompetencias(`No se pudo guardar el partido: ${query.error.message}`);
        return;
    }
    await registrarLogAuditoria(id ? 'Partido actualizado' : 'Partido creado', 'Competencias', `${equipoLocal} vs ${equipoVisitante} en ${actividad.nombre}.`);
    await abrirDetalleCompetencia(actividad.id);
}

function actualizarEquiposEvento() {
    const partido = partidosCompetenciaGlobal.find(item => item.id === document.getElementById('eventoPartido').value);
    const equipo = document.getElementById('eventoEquipo');
    equipo.innerHTML = '<option value="">Selecciona un equipo</option>' +
        (partido ? [partido.equipo_local, partido.equipo_visitante]
            .map(nombre => `<option value="${escaparHtml(nombre)}">${escaparHtml(nombre)}</option>`).join('') : '');
    actualizarJugadoresEvento();
}

function actualizarJugadoresEvento() {
    const equipo = document.getElementById('eventoEquipo')?.value;
    const select = document.getElementById('eventoJugador');
    if (!select) return;
    const participantes = actividadCompetenciaActiva?.deporte_config?.participantes?.[equipo] || [];
    const personas = (listaInscritosGlobal || []).filter(inscrito =>
        inscrito.equipo === equipo && participantes.some(id => String(id) === String(inscrito.id)));
    select.innerHTML = '<option value="">Selecciona un jugador/a</option>' + personas.map(persona =>
        `<option value="${escaparHtml(persona.id)}">${escaparHtml(persona.nombre_completo)}</option>`).join('');
}

async function guardarEventoCompetencia(event) {
    event.preventDefault();
    const actividad = actividadCompetenciaActiva;
    const partidoId = document.getElementById('eventoPartido').value;
    const partido = partidosCompetenciaGlobal.find(item => item.id === partidoId);
    if (!partido) {
        alert('Crea o selecciona un partido antes de registrar eventos.');
        return;
    }
    if (partido.estado === 'finalizado') {
        alert('El partido está cerrado. Usa la corrección manual del resultado si necesitas modificarlo.');
        return;
    }
    const persona = listaInscritosGlobal.find(inscrito =>
        String(inscrito.id) === document.getElementById('eventoJugador').value);
    const participantes = actividad?.deporte_config?.participantes?.[document.getElementById('eventoEquipo').value] || [];
    if (!persona || persona.equipo !== document.getElementById('eventoEquipo').value ||
        !participantes.some(id => String(id) === String(persona.id))) {
        alert('Selecciona una persona inscrita en la lista de participantes del equipo.');
        return;
    }

    const momento = document.getElementById('eventoMomento').value;
    const tipoEvento = document.getElementById('eventoTipo').value;
    if (actividad.tipo === 'voley' &&
        ['punto', 'saque', 'bloqueo', 'saque_incorrecto'].includes(tipoEvento) &&
        !momento) {
        alert('Indica el número de set para registrar una acción que suma puntos.');
        document.getElementById('eventoMomento').focus();
        return;
    }
    const payload = {
        partido_id: partidoId,
        equipo: document.getElementById('eventoEquipo').value,
        inscrito_id: persona.id,
        nombre_jugador: persona.nombre_completo,
        tipo: tipoEvento,
        minuto: actividad.tipo === 'futbol' && momento !== '' ? Number(momento) : null,
        set_numero: actividad.tipo === 'voley' && momento !== '' ? Number(momento) : null,
        observacion: document.getElementById('eventoNota').value.trim()
    };
    const boton = event.submitter || document.querySelector('#formEvento button[type="submit"]');
    if (boton) boton.disabled = true;
    let resultado;
    try {
        resultado = await db.from('jc_eventos')
            .insert([payload])
            .select('*')
            .single();
    } catch (error) {
        console.error('Error guardando evento deportivo:', error);
        mostrarErrorCompetencias(`No se pudo guardar el evento: ${error.message || 'error de conexión'}`);
        return;
    } finally {
        if (boton) boton.disabled = false;
    }
    const { data, error } = resultado;
    if (error) {
        console.error('Error guardando evento deportivo:', error);
        mostrarErrorCompetencias(`No se pudo guardar el evento: ${error.message}`);
        return;
    }
    if (!data) {
        mostrarErrorCompetencias('La base de datos no confirmó el evento registrado.');
        return;
    }
    eventosCompetenciaGlobal.push(data);
    document.getElementById('eventoNota').value = '';
    const consultaEventos = document.getElementById('partidoEventosConsulta');
    if (consultaEventos) {
        consultaEventos.value = partido.id;
        sessionStorage.setItem(claveEventosSesionCompetencia(actividad.id), partido.id);
    }
    actualizarListaEventosCompetencia(actividad);
    actualizarMarcadorEnVivo();
    await registrarLogAuditoria('Evento deportivo', 'Competencias', `${persona.nombre_completo}: ${payload.tipo} en ${actividad.nombre}.`);
}

function renderizarResumenGlobalEventos(actividad, eventos) {
    const etiquetas = {
        gol: 'Goles',
        amarilla: 'Tarjetas amarillas',
        roja: 'Tarjetas rojas',
        punto: 'Puntos',
        saque: 'Saques / ace',
        bloqueo: 'Bloqueos',
        saque_incorrecto: 'Saques incorrectos',
        otro: 'Otros'
    };
    const tipos = new Map();
    eventos.forEach(evento => tipos.set(evento.tipo, (tipos.get(evento.tipo) || 0) + 1));
    const puntos = actividad.tipo === 'futbol'
        ? tipos.get('gol') || 0
        : ['punto', 'saque', 'bloqueo', 'saque_incorrecto']
            .reduce((total, tipo) => total + (tipos.get(tipo) || 0), 0);
    const tarjetas = [...tipos.entries()]
        .sort(([a], [b]) => a.localeCompare(b, 'es'))
        .map(([tipo, cantidad]) => `
            <div class="rounded-lg border border-gray-200 bg-white p-3">
                <p class="text-[10px] font-bold uppercase text-gray-500">${escaparHtml(etiquetas[tipo] || tipo)}</p>
                <p class="mt-1 text-lg font-black text-gray-900">${cantidad.toLocaleString('es-BO')}</p>
            </div>`).join('');
    return `<div class="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
        <div class="rounded-lg border border-indigo-200 bg-white p-3">
            <p class="text-[10px] font-bold uppercase text-indigo-700">Acciones registradas</p>
            <p class="mt-1 text-lg font-black text-indigo-950">${eventos.length.toLocaleString('es-BO')}</p>
        </div>
        <div class="rounded-lg border border-indigo-200 bg-white p-3">
            <p class="text-[10px] font-bold uppercase text-indigo-700">${actividad.tipo === 'futbol' ? 'Goles' : 'Acciones que suman puntos'}</p>
            <p class="mt-1 text-lg font-black text-indigo-950">${puntos.toLocaleString('es-BO')}</p>
        </div>
        ${tarjetas}
    </div>
    <details class="rounded-lg border border-gray-200 bg-white">
        <summary class="cursor-pointer p-3 text-xs font-bold text-gray-700">Ver registro completo de todos los partidos</summary>
        <div class="overflow-x-auto p-2">${renderizarEventos(actividad, eventos, true)}</div>
    </details>`;
}

function actualizarListaEventosCompetencia(actividad) {
    const selector = document.getElementById('partidoEventosConsulta');
    const lista = document.getElementById('listaEventos');
    if (!selector || !lista) return;
    const partidoId = selector.value;
    const eventosPartido = filtrarEventosPartido(eventosCompetenciaGlobal, partidoId);
    const partido = partidosCompetenciaGlobal.find(item => String(item.id) === String(partidoId));
    lista.innerHTML = `<h5 class="mb-2 text-xs font-bold text-gray-700">${partido
        ? `${escaparHtml(partido.equipo_local)} vs ${escaparHtml(partido.equipo_visitante)} · ${partido.estado === 'finalizado' ? 'Finalizado' : 'Programado'}`
        : 'Selecciona un partido'}</h5>${renderizarEventos(actividad, eventosPartido)}`;
    const resumen = document.getElementById('resumenEventosGlobal');
    const contenido = document.getElementById('resumenEventosGlobalContenido');
    if (resumen && contenido) {
        const abierto = resumen.open;
        resumen.querySelector('summary').textContent =
            `Resumen de todas las acciones (${eventosCompetenciaGlobal.length})`;
        contenido.innerHTML = renderizarResumenGlobalEventos(actividad, eventosCompetenciaGlobal);
        resumen.open = abierto;
    }
}

function filtrarEventosPartido(eventos, partidoId) {
    return eventos.filter(evento => String(evento.partido_id) === String(partidoId));
}

function renderizarEventos(actividad, eventos, incluirPartido = false) {
    if (!eventos.length) return '<p class="text-xs text-gray-500">No hay eventos individuales registrados.</p>';
    const etiquetas = { gol: 'Gol', amarilla: 'Tarjeta amarilla', roja: 'Tarjeta roja', punto: 'Punto', saque: 'Saque / ace', bloqueo: 'Bloqueo', saque_incorrecto: 'Saque incorrecto', otro: 'Otro' };
    return `<div class="overflow-x-auto">    <table class="competencia-tabla-eventos w-full text-left text-xs">
        <thead class="bg-gray-50 uppercase text-gray-500"><tr>${incluirPartido ? '<th class="p-2">Partido</th>' : ''}<th class="p-2">Evento</th><th class="p-2">Jugador</th><th class="p-2">Equipo</th><th class="p-2">${actividad.tipo === 'futbol' ? 'Minuto' : 'Set'}</th><th class="p-2">Nota</th><th class="p-2">Acciones</th></tr></thead>
        <tbody class="divide-y">${eventos.map(item => {
            const partidoCerrado = partidosCompetenciaGlobal.find(partido =>
                String(partido.id) === String(item.partido_id)
            )?.estado === 'finalizado';
            const partido = partidosCompetenciaGlobal.find(actual =>
                String(actual.id) === String(item.partido_id)
            );
            return `<tr>${incluirPartido ? `<td class="p-2 font-semibold">${escaparHtml(partido ? `${partido.equipo_local} vs ${partido.equipo_visitante}` : '')}</td>` : ''}<td class="p-2 font-semibold">${escaparHtml(etiquetas[item.tipo] || item.tipo)}</td><td class="p-2">${escaparHtml(item.nombre_jugador)}</td><td class="p-2">${escaparHtml(item.equipo)}</td><td class="p-2">${item.minuto ?? item.set_numero ?? '—'}</td><td class="p-2">${escaparHtml(item.observacion || '')}</td>
                <td class="p-2">${partidoCerrado ? '<span class="text-gray-400">Partido cerrado</span>' : `<div class="flex gap-1">
                    <button type="button" onclick="editarEventoCompetencia(decodeURIComponent('${argumentoSeguroJs(item.id)}'))" class="rounded-lg bg-yellow-100 px-2 py-1 font-bold text-yellow-900">Editar</button>
                    <button type="button" onclick="eliminarEventoCompetencia(decodeURIComponent('${argumentoSeguroJs(item.id)}'))" class="rounded-lg bg-rose-100 px-2 py-1 font-bold text-rose-800">Eliminar</button>
                </div>`}</td></tr>`;
        }).join('')}</tbody>
    </table></div>`;
}

function editarEventoCompetencia(id) {
    const evento = eventosCompetenciaGlobal.find(item => String(item.id) === String(id));
    const actividad = actividadCompetenciaActiva;
    if (!evento || !actividad) return;
    if (partidosCompetenciaGlobal.find(partido => String(partido.id) === String(evento.partido_id))?.estado === 'finalizado') {
        return alert('No se pueden modificar acciones de un partido cerrado.');
    }
    const modal = document.createElement('div');
    modal.className = 'fixed inset-0 z-[80] flex items-center justify-center bg-gray-900/60 p-3';
    const opcionesPartidos = partidosCompetenciaGlobal.filter(partido => partido.estado !== 'finalizado').map(partido =>
        `<option value="${escaparHtml(partido.id)}" ${String(partido.id) === String(evento.partido_id) ? 'selected' : ''}>${escaparHtml(partido.equipo_local)} vs ${escaparHtml(partido.equipo_visitante)}</option>`
    ).join('');
    modal.innerHTML = `<div class="w-full max-w-lg rounded-2xl bg-white p-5 shadow-2xl">
        <div class="mb-4 flex items-center justify-between">
            <h3 class="font-bold text-gray-900">Editar evento deportivo</h3>
            <button type="button" class="cerrar-edicion-evento rounded-lg px-2 py-1 text-gray-500" aria-label="Cerrar">✕</button>
        </div>
        <form class="form-editar-evento grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label class="text-xs font-bold text-gray-700 sm:col-span-2">Partido
                <select name="partido" required class="mt-1 w-full rounded-lg border bg-white p-2.5 text-sm">${opcionesPartidos}</select>
            </label>
            <label class="text-xs font-bold text-gray-700">Equipo
                <select name="equipo" required class="mt-1 w-full rounded-lg border bg-white p-2.5 text-sm"></select>
            </label>
            <label class="text-xs font-bold text-gray-700">Jugador
                <select name="jugador" required class="mt-1 w-full rounded-lg border bg-white p-2.5 text-sm"></select>
            </label>
            <label class="text-xs font-bold text-gray-700">Evento
                <select name="tipo" required class="mt-1 w-full rounded-lg border bg-white p-2.5 text-sm">${opcionesEvento(actividad.tipo)}</select>
            </label>
            <label class="text-xs font-bold text-gray-700">${actividad.tipo === 'futbol' ? 'Minuto' : 'Set'}
                <input name="momento" type="number" min="${actividad.tipo === 'futbol' ? '0' : '1'}" value="${evento.minuto ?? evento.set_numero ?? ''}" class="mt-1 w-full rounded-lg border p-2.5 text-sm">
            </label>
            <label class="text-xs font-bold text-gray-700 sm:col-span-2">Nota
                <input name="nota" maxlength="200" value="${escaparHtml(evento.observacion || '')}" class="mt-1 w-full rounded-lg border p-2.5 text-sm">
            </label>
            <div class="flex justify-end gap-2 sm:col-span-2">
                <button type="button" class="cerrar-edicion-evento rounded-lg bg-gray-100 px-4 py-2 text-sm font-bold text-gray-700">Cancelar</button>
                <button type="submit" class="rounded-lg bg-indigo-700 px-4 py-2 text-sm font-bold text-white">Guardar cambios</button>
            </div>
            <p class="mensaje-edicion-evento hidden text-xs font-semibold text-rose-700 sm:col-span-2" role="alert"></p>
        </form>
    </div>`;
    document.body.appendChild(modal);
    const form = modal.querySelector('.form-editar-evento');
    const partidoSelect = form.elements.partido;
    const equipoSelect = form.elements.equipo;
    const jugadorSelect = form.elements.jugador;
    const renderizarEquipos = () => {
        const partido = partidosCompetenciaGlobal.find(item => String(item.id) === partidoSelect.value);
        const equipos = partido ? [partido.equipo_local, partido.equipo_visitante] : [];
        equipoSelect.innerHTML = equipos.map(equipo =>
            `<option value="${escaparHtml(equipo)}">${escaparHtml(equipo)}</option>`).join('');
        if (equipos.includes(evento.equipo)) equipoSelect.value = evento.equipo;
        renderizarJugadores();
    };
    const renderizarJugadores = () => {
        const equipo = equipoSelect.value;
        const participantes = actividad.deporte_config?.participantes?.[equipo] || [];
        const personas = (listaInscritosGlobal || []).filter(persona =>
            persona.equipo === equipo &&
            (participantes.some(id => String(id) === String(persona.id)) || String(persona.id) === String(evento.inscrito_id)));
        jugadorSelect.innerHTML = personas.map(persona =>
            `<option value="${escaparHtml(persona.id)}">${escaparHtml(persona.nombre_completo)}</option>`).join('');
        jugadorSelect.value = String(evento.inscrito_id);
    };
    const cerrar = () => modal.remove();
    modal.querySelectorAll('.cerrar-edicion-evento').forEach(boton => boton.addEventListener('click', cerrar));
    partidoSelect.addEventListener('change', renderizarEquipos);
    equipoSelect.addEventListener('change', renderizarJugadores);
    form.elements.tipo.value = evento.tipo;
    renderizarEquipos();
    form.addEventListener('submit', async submitEvent => {
        submitEvent.preventDefault();
        const persona = listaInscritosGlobal.find(item => String(item.id) === jugadorSelect.value);
        const partido = partidosCompetenciaGlobal.find(item => String(item.id) === partidoSelect.value);
        if (!persona || !partido || ![partido.equipo_local, partido.equipo_visitante].includes(equipoSelect.value)) {
            modal.querySelector('.mensaje-edicion-evento').textContent = 'Selecciona un participante y un equipo del partido.';
            modal.querySelector('.mensaje-edicion-evento').classList.remove('hidden');
            return;
        }
        const momento = form.elements.momento.value;
        const tipoEvento = form.elements.tipo.value;
        if (actividad.tipo === 'voley' &&
            ['punto', 'saque', 'bloqueo', 'saque_incorrecto'].includes(tipoEvento) &&
            !momento) {
            modal.querySelector('.mensaje-edicion-evento').textContent = 'Indica el número de set para una acción que suma puntos.';
            modal.querySelector('.mensaje-edicion-evento').classList.remove('hidden');
            return;
        }
        const payload = {
            partido_id: partido.id,
            equipo: equipoSelect.value,
            inscrito_id: persona.id,
            nombre_jugador: persona.nombre_completo,
            tipo: tipoEvento,
            minuto: actividad.tipo === 'futbol' && momento !== '' ? Number(momento) : null,
            set_numero: actividad.tipo === 'voley' && momento !== '' ? Number(momento) : null,
            observacion: form.elements.nota.value.trim()
        };
        const { error } = await db.from('jc_eventos').update(payload).eq('id', evento.id);
        if (error) {
            console.error('Error actualizando evento deportivo:', error);
            const mensaje = modal.querySelector('.mensaje-edicion-evento');
            mensaje.textContent = `No se pudo guardar el evento: ${error.message}`;
            mensaje.classList.remove('hidden');
            return;
        }
        await registrarLogAuditoria('Evento deportivo actualizado', 'Competencias', `${persona.nombre_completo}: ${payload.tipo} en ${actividad.nombre}.`);
        cerrar();
        await abrirDetalleCompetencia(actividad.id);
    });
}

async function eliminarEventoCompetencia(id) {
    const evento = eventosCompetenciaGlobal.find(item => String(item.id) === String(id));
    if (partidosCompetenciaGlobal.find(partido => String(partido.id) === String(evento?.partido_id))?.estado === 'finalizado') {
        return alert('No se pueden eliminar acciones de un partido cerrado.');
    }
    if (!confirm('¿Eliminar este evento deportivo?')) return;
    const { error } = await db.from('jc_eventos').delete().eq('id', id);
    if (error) {
        console.error('Error eliminando evento deportivo:', error);
        mostrarErrorCompetencias(`No se pudo eliminar el evento: ${error.message}`);
        return;
    }
    await registrarLogAuditoria('Evento deportivo eliminado', 'Competencias', `Eliminó un evento de ${actividadCompetenciaActiva?.nombre || 'un campeonato'}.`);
    if (actividadCompetenciaActiva) await abrirDetalleCompetencia(actividadCompetenciaActiva.id);
}

async function eliminarPartidoCompetencia(id) {
    const partido = partidosCompetenciaGlobal.find(item => String(item.id) === String(id));
    if (!partido || !confirm(`¿Eliminar el partido ${partido.equipo_local} vs ${partido.equipo_visitante} y sus eventos?`)) return;
    const { error: errorEventos } = await db.from('jc_eventos').delete().eq('partido_id', id);
    if (errorEventos) {
        console.error('Error eliminando eventos del partido:', errorEventos);
        mostrarErrorCompetencias(`No se pudieron eliminar los eventos del partido: ${errorEventos.message}`);
        return;
    }
    const { error } = await db.from('jc_partidos').delete().eq('id', id);
    if (error) {
        console.error('Error eliminando partido:', error);
        mostrarErrorCompetencias(`No se pudo eliminar el partido: ${error.message}`);
        return;
    }
    await registrarLogAuditoria('Partido eliminado', 'Competencias', `Eliminó ${partido.equipo_local} vs ${partido.equipo_visitante}.`);
    if (actividadCompetenciaActiva) await abrirDetalleCompetencia(actividadCompetenciaActiva.id);
}

function editarPartidoFinalizado(id) {
    const partido = partidosCompetenciaGlobal.find(item => String(item.id) === String(id));
    const actividad = actividadCompetenciaActiva;
    if (!partido || !actividad) return;
    const esFutbol = actividad.tipo === 'futbol';
    const numeroSets = Number(actividad.deporte_config?.sets_para_ganar || 3) * 2 - 1;
    const camposResultado = esFutbol
        ? `<label class="text-xs font-bold text-gray-700">Goles · local<input id="marcadorLocal" type="number" min="0" value="${partido.marcador_local ?? ''}" class="mt-1 w-full rounded-lg border p-2.5"></label>
           <label class="text-xs font-bold text-gray-700">Goles · visitante<input id="marcadorVisitante" type="number" min="0" value="${partido.marcador_visitante ?? ''}" class="mt-1 w-full rounded-lg border p-2.5"></label>
           <label class="text-xs font-bold text-gray-700">Penales · local<input id="penalesLocal" type="number" min="0" value="${partido.penales_local ?? ''}" class="mt-1 w-full rounded-lg border p-2.5"></label>
           <label class="text-xs font-bold text-gray-700">Penales · visitante<input id="penalesVisitante" type="number" min="0" value="${partido.penales_visitante ?? ''}" class="mt-1 w-full rounded-lg border p-2.5"></label>`
        : Array.from({ length: numeroSets }, (_, index) => {
            const set = partido.sets?.[index] || {};
            return `<label class="text-xs font-bold text-gray-700">Set ${index + 1}
                <span class="mt-1 flex gap-2"><input id="set${index + 1}Local" type="number" min="0" value="${set.local ?? ''}" placeholder="Local" class="w-full rounded-lg border p-2.5">
                <input id="set${index + 1}Visitante" type="number" min="0" value="${set.visitante ?? ''}" placeholder="Visitante" class="w-full rounded-lg border p-2.5"></span>
            </label>`;
        }).join('');
    const modal = document.createElement('div');
    modal.className = 'fixed inset-0 z-[80] flex items-center justify-center bg-gray-900/60 p-3';
    modal.innerHTML = `<div class="w-full max-w-xl rounded-2xl bg-white p-5 shadow-2xl">
        <div class="mb-4 flex items-center justify-between">
            <h3 class="font-bold text-gray-900">Editar partido finalizado</h3>
            <button type="button" class="cerrar-edicion-partido text-gray-500" aria-label="Cerrar">✕</button>
        </div>
        <form class="form-editar-partido grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label class="text-xs font-bold text-gray-700">Fase<input name="fase" maxlength="60" required value="${escaparHtml(partido.fase || '')}" class="mt-1 w-full rounded-lg border p-2.5"></label>
            <label class="text-xs font-bold text-gray-700">Fecha (dd/mm/yyyy)<input name="fecha" type="text" inputmode="numeric" maxlength="10" placeholder="dd/mm/yyyy" oninput="aplicarMascaraFechaDDMMYYYY(this)" value="${escaparHtml(partido.fecha ? formatearFechaDDMMYYYY(partido.fecha) : '')}" class="mt-1 w-full rounded-lg border p-2.5"></label>
            ${camposResultado}
            <p class="mensaje-edicion-partido hidden text-xs font-semibold text-rose-700 sm:col-span-2" role="alert"></p>
            <div class="flex justify-end gap-2 sm:col-span-2">
                <button type="button" class="cerrar-edicion-partido rounded-lg bg-gray-100 px-4 py-2 text-sm font-bold text-gray-700">Cancelar</button>
                <button type="submit" class="rounded-lg bg-indigo-700 px-4 py-2 text-sm font-bold text-white">Guardar cambios</button>
            </div>
        </form>
    </div>`;
    document.body.appendChild(modal);
    const cerrar = () => modal.remove();
    modal.querySelectorAll('.cerrar-edicion-partido').forEach(boton => boton.addEventListener('click', cerrar));
    modal.querySelector('.form-editar-partido').addEventListener('submit', async event => {
        event.preventDefault();
        const form = event.currentTarget;
        const payload = {
            fase: form.elements.fase.value.trim(),
            fecha: form.elements.fecha.value.trim()
                ? convertirFechaDDMMYYYYaISO(form.elements.fecha.value)
                : null
        };
        if (form.elements.fecha.value.trim() && !payload.fecha) {
            mostrarErrorEdicion('Ingresa una fecha válida para el partido con formato dd/mm/yyyy.');
            form.elements.fecha.focus();
            return;
        }
        if (esFutbol) {
            const local = document.getElementById('marcadorLocal').value;
            const visitante = document.getElementById('marcadorVisitante').value;
            if ((local === '') !== (visitante === '')) {
                mostrarErrorEdicion('Ingresa ambos marcadores de goles.');
                return;
            }
            payload.marcador_local = local === '' ? null : Number(local);
            payload.marcador_visitante = visitante === '' ? null : Number(visitante);
            payload.estado = local === '' ? 'programado' : 'finalizado';
            const penalesLocal = document.getElementById('penalesLocal').value;
            const penalesVisitante = document.getElementById('penalesVisitante').value;
            if ((penalesLocal === '') !== (penalesVisitante === '')) {
                mostrarErrorEdicion('Ingresa ambos puntajes de penales o déjalos vacíos.');
                return;
            }
            if (penalesLocal !== '') {
                if (payload.estado !== 'finalizado' || payload.marcador_local !== payload.marcador_visitante ||
                    Number(penalesLocal) === Number(penalesVisitante)) {
                    mostrarErrorEdicion('Los penales requieren un partido empatado y un ganador.');
                    return;
                }
                payload.penales_local = Number(penalesLocal);
                payload.penales_visitante = Number(penalesVisitante);
            } else {
                payload.penales_local = null;
                payload.penales_visitante = null;
            }
            payload.sets = [];
        } else {
            const algunSet = Array.from({ length: numeroSets }, (_, index) => index + 1)
                .some(num => document.getElementById(`set${num}Local`).value || document.getElementById(`set${num}Visitante`).value);
            if (algunSet) {
                try {
                    const resultado = obtenerResultadoVoley();
                    payload.sets = resultado.sets;
                    payload.marcador_local = resultado.localSets;
                    payload.marcador_visitante = resultado.visitanteSets;
                    payload.estado = 'finalizado';
                } catch (error) {
                    mostrarErrorEdicion(error.message);
                    return;
                }
            } else {
                payload.sets = [];
                payload.marcador_local = null;
                payload.marcador_visitante = null;
                payload.estado = 'programado';
            }
        }
        const { error } = await db.from('jc_partidos').update(payload).eq('id', partido.id);
        if (error) {
            console.error('Error actualizando partido finalizado:', error);
            mostrarErrorEdicion(`No se pudo guardar el partido: ${error.message}`);
            return;
        }
        await registrarLogAuditoria('Partido actualizado', 'Competencias', `Corrigió ${partido.equipo_local} vs ${partido.equipo_visitante} en ${actividad.nombre}.`);
        cerrar();
        await abrirDetalleCompetencia(actividad.id);

        function mostrarErrorEdicion(mensaje) {
            const salida = modal.querySelector('.mensaje-edicion-partido');
            salida.textContent = mensaje;
            salida.classList.remove('hidden');
        }
    });
}

function calcularTablaPosiciones(actividad, partidos) {
    const tabla = new Map((actividad.equipos || []).map(equipo => [equipo, {
        equipo, jugados: 0, ganados: 0, empatados: 0, perdidos: 0, aFavor: 0, enContra: 0, puntos: 0
    }]));
    partidos.filter(partido => partido.estado === 'finalizado').forEach(partido => {
        const local = tabla.get(partido.equipo_local);
        const visitante = tabla.get(partido.equipo_visitante);
        if (!local || !visitante) return;
        local.jugados++;
        visitante.jugados++;
        local.aFavor += Number(partido.marcador_local || 0);
        local.enContra += Number(partido.marcador_visitante || 0);
        visitante.aFavor += Number(partido.marcador_visitante || 0);
        visitante.enContra += Number(partido.marcador_local || 0);
        if (partido.marcador_local === partido.marcador_visitante && partido.penales_local !== null && partido.penales_local !== undefined) {
            const localGanaPenales = partido.penales_local > partido.penales_visitante;
            const ganador = localGanaPenales ? local : visitante;
            const perdedor = localGanaPenales ? visitante : local;
            ganador.ganados++;
            perdedor.perdidos++;
            ganador.puntos += Number(actividad.puntos_victoria || 0);
            perdedor.puntos += Number(actividad.puntos_derrota || 0);
        } else if (partido.marcador_local > partido.marcador_visitante) {
            local.ganados++;
            visitante.perdidos++;
            local.puntos += Number(actividad.puntos_victoria || 0);
            visitante.puntos += Number(actividad.puntos_derrota || 0);
        } else if (partido.marcador_local < partido.marcador_visitante) {
            visitante.ganados++;
            local.perdidos++;
            visitante.puntos += Number(actividad.puntos_victoria || 0);
            local.puntos += Number(actividad.puntos_derrota || 0);
        } else {
            local.empatados++;
            visitante.empatados++;
            local.puntos += Number(actividad.puntos_empate || 0);
            visitante.puntos += Number(actividad.puntos_empate || 0);
        }
    });
    return [...tabla.values()].sort((a, b) =>
        b.puntos - a.puntos ||
        (b.aFavor - b.enContra) - (a.aFavor - a.enContra) ||
        b.aFavor - a.aFavor ||
        a.equipo.localeCompare(b.equipo, 'es'));
}

function ganadorPartido(partido) {
    if (partido.marcador_local === partido.marcador_visitante &&
        partido.penales_local !== null && partido.penales_local !== undefined) {
        if (partido.penales_local === partido.penales_visitante) return null;
        return partido.penales_local > partido.penales_visitante
            ? partido.equipo_local
            : partido.equipo_visitante;
    }
    if (partido.marcador_local > partido.marcador_visitante) return partido.equipo_local;
    if (partido.marcador_local < partido.marcador_visitante) return partido.equipo_visitante;
    return null;
}

function calcularOrdenFinalCampeonato(actividad, partidos) {
    const partidosRegulares = partidos.filter(esFaseRegular);
    const posiciones = calcularTablaPosiciones(actividad, partidosRegulares);
    if (actividad.modalidad !== 'todos_contra_todos') return posiciones.map(item => item.equipo);

    const final = partidos.find(partido => String(partido.fase).toLocaleLowerCase('es') === 'final');
    const tercerLugar = partidos.find(partido =>
        String(partido.fase).toLocaleLowerCase('es') === 'tercer y cuarto lugar');
    if (!final || final.estado !== 'finalizado') {
        throw new Error('La final debe estar finalizada.');
    }
    const ganadorFinal = ganadorPartido(final);
    if (!ganadorFinal) {
        throw new Error('La final debe tener un ganador.');
    }
    const orden = [
        ganadorFinal,
        final.equipo_local === ganadorFinal ? final.equipo_visitante : final.equipo_local
    ];
    if ((actividad.equipos || []).length >= 4) {
        if (!tercerLugar || tercerLugar.estado !== 'finalizado') {
            throw new Error('El partido por el tercer puesto debe estar finalizado.');
        }
        const ganadorTercerLugar = ganadorPartido(tercerLugar);
        if (!ganadorTercerLugar) {
            throw new Error('El partido por el tercer puesto debe tener un ganador.');
        }
        orden.push(
            ganadorTercerLugar,
            tercerLugar.equipo_local === ganadorTercerLugar ? tercerLugar.equipo_visitante : tercerLugar.equipo_local
        );
    }
    const clasificados = new Set(orden);
    posiciones.forEach(({ equipo }) => {
        if (!clasificados.has(equipo)) {
            clasificados.add(equipo);
            orden.push(equipo);
        }
    });
    if (orden.length !== actividad.equipos.length ||
        orden.some(equipo => !actividad.equipos.includes(equipo))) {
        throw new Error('Los partidos de clasificación no corresponden a los equipos actuales del campeonato.');
    }
    return orden;
}

function renderizarTablaPosiciones(actividad, partidos) {
    const tabla = calcularTablaPosiciones(actividad, partidos.filter(esFaseRegular));
    return `<div class="overflow-x-auto"><table class="competencia-tabla-posiciones w-full text-left text-xs">
        <thead class="bg-gray-50 uppercase text-gray-500"><tr><th class="p-2">#</th><th class="p-2">Equipo</th><th class="p-2">PJ</th><th class="p-2">G</th><th class="p-2">E</th><th class="p-2">P</th><th class="p-2">DIF</th><th class="p-2">Pts torneo</th></tr></thead>
        <tbody class="divide-y">${tabla.map((fila, indice) => `<tr><td class="p-2">${indice + 1}</td><td class="p-2 font-semibold">${escaparHtml(fila.equipo)}</td><td class="p-2">${fila.jugados}</td><td class="p-2">${fila.ganados}</td><td class="p-2">${fila.empatados}</td><td class="p-2">${fila.perdidos}</td><td class="p-2">${fila.aFavor - fila.enContra}</td><td class="p-2 font-bold">${fila.puntos}</td></tr>`).join('')}</tbody>
    </table></div><p class="mt-2 text-[10px] text-gray-500">PJ: partidos jugados · G: ganados · E: empatados · P: perdidos · Pts torneo: puntos de clasificación configurados para este campeonato.</p>`;
}

async function finalizarActividadCompetencia(id) {
    const actividad = actividadesCompetenciaGlobal.find(item => item.id === id);
    if (!actividad) return;
    if (actividad.estado === 'finalizada') {
        alert('Esta actividad ya está finalizada.');
        return;
    }

    let ordenInicial;
    if (actividad.tipo === 'juego') {
        const sinResultado = actividad.equipos.filter(equipo => !puntajesCompetenciaGlobal.some(item => item.equipo === equipo));
        if (sinResultado.length) {
            alert(`Registra primero el puntaje de todos los equipos. Falta: ${sinResultado.join(', ')}.`);
            return;
        }
        ordenInicial = [...puntajesCompetenciaGlobal].sort((a, b) => Number(b.puntos) - Number(a.puntos)).map(item => item.equipo);
    } else {
        const pendientes = partidosCompetenciaGlobal.filter(partido => partido.estado !== 'finalizado');
        if (!partidosCompetenciaGlobal.length || pendientes.length) {
            alert(!partidosCompetenciaGlobal.length
                ? 'Registra el calendario y los resultados de los partidos antes de finalizar.'
                : `No se puede cerrar todavía: hay ${pendientes.length} partido(s) sin resultado.`);
            return;
        }
        if (actividad.modalidad === 'todos_contra_todos') {
            const partidosEsperados = actividad.equipos.length * (actividad.equipos.length - 1) / 2;
            const regulares = partidosCompetenciaGlobal.filter(esFaseRegular);
            const crucesEsperados = new Set();
            for (let local = 0; local < actividad.equipos.length; local++) {
                for (let visitante = local + 1; visitante < actividad.equipos.length; visitante++) {
                    crucesEsperados.add(claveCruce(actividad.equipos[local], actividad.equipos[visitante]));
                }
            }
            const cruces = new Set(regulares.map(partido =>
                claveCruce(partido.equipo_local, partido.equipo_visitante)));
            if (regulares.length !== partidosEsperados ||
                cruces.size !== partidosEsperados ||
                [...crucesEsperados].some(cruce => !cruces.has(cruce))) {
                alert(`Completa todos los ${partidosEsperados} cruces de la fase regular antes de finalizar.`);
                return;
            }
            const requiereTercerPuesto = actividad.equipos.length >= 4;
            if (!partidosCompetenciaGlobal.some(partido => partido.fase === 'Final') ||
                (requiereTercerPuesto && !partidosCompetenciaGlobal.some(partido => partido.fase === 'Tercer y cuarto lugar'))) {
                alert('No están creados todos los partidos de clasificación. Actualiza el campeonato para generarlos automáticamente.');
                return;
            }
        }
        if (actividad.modalidad === 'eliminacion_directa' && partidosCompetenciaGlobal.length < actividad.equipos.length - 1) {
            alert('Faltan rondas de eliminación. Registra los partidos de semifinales/final o las rondas que correspondan antes de cerrar.');
            return;
        }
        try {
            ordenInicial = calcularOrdenFinalCampeonato(actividad, partidosCompetenciaGlobal);
        } catch (error) {
            alert(error.message);
            return;
        }
    }

    const puestos = ordenInicial.map((equipo, index) => {
        const actual = puntajesCompetenciaGlobal.find(item => item.equipo === equipo);
        const lugarInicial = actual?.lugar || index + 1;
        return {
            equipo,
            lugar: lugarInicial,
            puntos: actual?.lugar
                ? actual.puntos
                : Number(actividad.puntos_por_lugar?.[String(lugarInicial)] || 0),
            puntajePrueba: actual?.lugar ? null : actual?.puntos
        };
    });
    const editor = document.createElement('div');
    editor.className = 'fixed inset-0 z-[70] flex items-center justify-center bg-gray-900/60 p-3';
    editor.innerHTML = `
        <div class="competencia-modal__panel w-full max-w-xl overflow-y-auto rounded-2xl bg-white p-4 shadow-2xl">
            <h3 class="font-bold text-gray-900">Asignar puestos y puntos</h3>
            <p class="mt-1 text-xs text-gray-500">Revisa los puestos sugeridos según resultados. Los puntos se toman de la configuración de esta actividad; cada puesto debe ser único.</p>
            <form id="formAsignarPuestos" class="mt-4 space-y-2">
                ${puestos.map((item, index) => `
                    <label class="grid grid-cols-[minmax(0,1fr)_5rem_5rem] items-center gap-2 rounded-lg border p-2 text-xs">
                        <span class="truncate font-semibold">${escaparHtml(item.equipo)}${item.puntajePrueba !== null ? `<small class="block font-normal text-gray-500">Resultado: ${escaparHtml(item.puntajePrueba)} puntos</small>` : ''}</span>
                        <select data-puesto="${index}" required class="rounded border bg-white p-2">
                            <option value="">Puesto</option>${puestos.map((_, place) => `<option value="${place + 1}" ${Number(item.lugar) === place + 1 ? 'selected' : ''}>${place + 1}°</option>`).join('')}
                        </select>
                        <input data-puntos="${index}" type="number" min="0" step="0.5" required value="${escaparHtml(item.puntos)}" class="rounded border p-2">
                    </label>`).join('')}
                <div class="flex justify-end gap-2 pt-2">
                    <button type="button" id="cancelarPuestos" class="rounded-lg bg-gray-100 px-4 py-2 font-bold">Cancelar</button>
                    <button type="submit" class="rounded-lg bg-indigo-700 px-4 py-2 font-bold text-white">Guardar puestos y finalizar</button>
                </div>
            </form>
        </div>`;
    document.body.appendChild(editor);
    editor.querySelector('#cancelarPuestos').addEventListener('click', () => editor.remove());
    editor.querySelector('#formAsignarPuestos').addEventListener('submit', async event => {
        event.preventDefault();
        const asignaciones = puestos.map((item, index) => ({
            equipo: item.equipo,
            lugar: Number(editor.querySelector(`[data-puesto="${index}"]`).value),
            puntos: Number(editor.querySelector(`[data-puntos="${index}"]`).value)
        }));
        const lugares = asignaciones.map(item => item.lugar);
        if (new Set(lugares).size !== lugares.length) {
            alert('Cada equipo debe tener un puesto diferente.');
            return;
        }
        if (asignaciones.some(item => !Number.isInteger(item.lugar) || item.puntos < 0 || !Number.isFinite(item.puntos))) {
            alert('Revisa los puestos y puntos. Deben ser valores válidos y no negativos.');
            return;
        }
        const { error: errorPuntajes } = await db.from('jc_puntajes').upsert(asignaciones.map(item => ({
            actividad_id: actividad.id,
            equipo: item.equipo,
            lugar: item.lugar,
            puntos: item.puntos,
        detalle: `${item.lugar}° lugar${puestos.find(puesto => puesto.equipo === item.equipo)?.puntajePrueba !== null
            ? ` · resultado de actividad: ${puestos.find(puesto => puesto.equipo === item.equipo).puntajePrueba} puntos`
            : ''}`,
            registrado_por: adminSesion?.nombre || 'Administrador'
        })), { onConflict: 'actividad_id,equipo' });
        if (errorPuntajes) {
            console.error('Error asignando puntos por puesto:', errorPuntajes);
            mostrarErrorCompetencias(`No se pudieron guardar los puestos: ${errorPuntajes.message}`);
            return;
        }
        const { error: errorActividad } = await db.from('jc_actividades').update({ estado: 'finalizada' }).eq('id', actividad.id);
        if (errorActividad) {
            console.error('Error finalizando actividad:', errorActividad);
            mostrarErrorCompetencias(`Los puestos se guardaron, pero no se pudo cerrar la actividad: ${errorActividad.message}`);
            return;
        }
        await registrarLogAuditoria('Actividad finalizada', 'Competencias', `Asignó puestos y finalizó ${actividad.nombre}.`);
        editor.remove();
        await cargarCompetencias();
    });
}

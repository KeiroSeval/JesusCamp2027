const ETIQUETAS_CAMPOS_CAPITAN = {
    ci: 'C.I. / carnet',
    nombre_completo: 'Nombre completo',
    foto_perfil_url: 'Foto de perfil',
    fecha_nacimiento: 'Fecha de nacimiento',
    telefono: 'Teléfono',
    celula: 'Célula',
    equipo: 'Equipo',
    talla_polera: 'Talla de polera',
    actividad_favorita: 'Actividad favorita',
    habilidad_especial: 'Habilidad o talento',
    sabe_nadar: 'Sabe nadar',
    es_menor: 'Es menor de edad',
    tutor_nombre: 'Nombre del tutor',
    tutor_telefono: 'Teléfono del tutor',
    contacto_emergencia: 'Contacto de emergencia',
    alergias_medicina: 'Alergias o medicamentos',
    estado_carta: 'Estado de carta',
    carta_compromiso_url: 'Carta de compromiso',
    tipo_inscripcion_id: 'Tipo de inscripción',
    precio_personalizado: 'Precio personalizado',
    genero: 'Género'
};
const CAMPOS_CAPITAN_NO_CONFIGURABLES = new Set([
    'id', 'es_staff', 'password', 'password_hash', 'token', 'token_hash',
    'access_token', 'session_token'
]);
const CAMPOS_CAPITAN_NO_SENSIBLES = new Set([
    'nombre_completo', 'equipo', 'foto_perfil_url', 'talla_polera',
    'actividad_favorita', 'habilidad_especial'
]);
let tokenCapitanPortal = null;
let ciCapitanPortal = null;
let idCapitanPortal = null;
let miembrosEquipoCapitan = [];
let actividadesCapitan = [];
let actividadesAdminRoster = [];
let rosterAdminGlobal = [];
let capitanesAdminGlobal = [];
let sancionesDiariasAdminGlobal = [];
let cronogramaAdminGlobal = [];
let editoresCronogramaGlobal = [];
let puedeEditarCronograma = false;
let configuracionCronogramaVisible = true;
let puedeConfigurarCronograma = false;

function etiquetaCampoCapitan(campo) {
    return ETIQUETAS_CAMPOS_CAPITAN[campo] ||
        campo.replace(/_/g, ' ').replace(/\b\w/g, letra => letra.toLocaleUpperCase('es'));
}

function campoNoConfigurableCapitan(campo) {
    return CAMPOS_CAPITAN_NO_CONFIGURABLES.has(campo) ||
        /(password|token|secret|hash|credential|session|auth|clave|otp|verification)/i.test(campo);
}

function campoSensibleCapitan(campo) {
    return !CAMPOS_CAPITAN_NO_SENSIBLES.has(campo);
}

function normalizarBusquedaEquipo(texto) {
    return String(texto || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase();
}

function formatearValorMiembro(valor) {
    if (valor === null || valor === undefined || valor === '') return 'Sin registrar';
    if (typeof valor === 'boolean') return valor ? 'Sí' : 'No';
    if (Array.isArray(valor)) return valor.map(item => typeof item === 'object' ? JSON.stringify(item) : String(item)).join(', ');
    if (typeof valor === 'object') return JSON.stringify(valor);
    return String(valor);
}

function obtenerEquiposParticipantesCampamento() {
    return [...new Set((listaInscritosGlobal || [])
        .filter(persona => !persona.es_staff)
        .map(persona => String(persona.equipo || '').trim())
        .filter(equipo => equipo && equipo !== 'Sin Asignar'))]
        .sort((a, b) => a.localeCompare(b, 'es'));
}

function minimoParticipantesActividad(actividad) {
    const minimo = Number(actividad?.min_participantes_por_equipo);
    return Number.isInteger(minimo) && minimo >= 1 ? minimo : 1;
}

function mostrarEstadoGestion(id, mensaje, error = false) {
    const elemento = document.getElementById(id);
    if (!elemento) return;
    elemento.textContent = mensaje;
    elemento.className = `mt-2 text-xs ${error ? 'font-semibold text-red-700' : 'text-gray-600'}`;
}

function parametrosAdminRPC() {
    if (!adminSesion?.id || !adminHashSesion) {
        throw new Error('La sesión administrativa expiró. Inicia sesión nuevamente.');
    }
    return { p_admin_id: String(adminSesion.id), p_password_hash: adminHashSesion };
}

async function llamarAdminRPC(nombre, parametros) {
    const { data, error } = await db.rpc(nombre, { ...parametrosAdminRPC(), ...parametros });
    if (error) throw error;
    return data;
}

function inicializarGestionCampamento() {
    const formCronograma = document.getElementById('formCronograma');
    if (formCronograma) formCronograma.onsubmit = guardarItemCronograma;

    const superAdmin = !adminSesion?.rol_id || adminSesion.roles?.nombre === 'SuperAdmin';
    const puedeCapitanes = superAdmin || permisosAdmin.capitanes;
    const puedeConfigurarCampos = superAdmin || permisosAdmin.capitanesConfig;
    const puedeParticipantes = superAdmin || permisosAdmin.participantes || permisosAdmin.competencias;
    const puedeCronograma = superAdmin || permisosAdmin.cronogramaVer ||
        permisosAdmin.cronogramaEditar || permisosAdmin.cronogramaConfig;
    document.getElementById('navCapitanes').style.display = (puedeCapitanes || puedeConfigurarCampos) ? 'block' : 'none';
    document.getElementById('navParticipantes').style.display = puedeParticipantes ? 'block' : 'none';
    document.getElementById('navCronograma').style.display = puedeCronograma ? 'block' : 'none';
    document.getElementById('seccionConfigDatosCapitan').classList.toggle('hidden', !puedeConfigurarCampos);
    document.getElementById('seccionGestionCapitanes').classList.toggle('hidden', !puedeCapitanes);

    const tareas = [cargarCronogramaAdmin()];
    if (puedeCapitanes) tareas.push(cargarCapitanesAdmin());
    if (puedeConfigurarCampos) tareas.push(cargarConfiguracionCapitanes());
    if (puedeParticipantes) tareas.push(cargarActividadesAdminRoster());
    return Promise.all(tareas);
}

async function cargarCapitanesAdmin() {
    try {
        const datos = await llamarAdminRPC('jc_admin_listar_capitanes', {});
        capitanesAdminGlobal = Array.isArray(datos) ? datos : [];
        filtrarCapitanesAdmin();
    } catch (error) {
        console.error('Error cargando capitanes:', error);
        mostrarEstadoGestion('estadoCapitanesAdmin', `No se pudieron cargar los capitanes: ${error.message}`, true);
    }
}

function evaluarHabilitacionCapitan(inscrito) {
    const cumpleRequisitos = !inscrito.es_staff &&
        inscrito.equipo &&
        inscrito.equipo !== 'Sin Asignar' &&
        ['varon', 'mujer'].includes(inscrito.genero);
    if (!cumpleRequisitos) {
        return { habilitado: false, mensaje: 'Requiere género válido, equipo asignado y no pertenecer al staff.' };
    }

    const capitanMismoCupo = capitanesAdminGlobal.find(otro =>
        String(otro.id) !== String(inscrito.id) &&
        otro.es_capitan &&
        otro.capitan_activo &&
        otro.genero === inscrito.genero &&
        String(otro.equipo || '').trim().toLocaleLowerCase() === String(inscrito.equipo || '').trim().toLocaleLowerCase()
    );
    if (capitanMismoCupo && !(inscrito.es_capitan && inscrito.capitan_activo)) {
        return { habilitado: false, mensaje: 'El cupo de capitán de este género en el equipo ya está ocupado.' };
    }
    return { habilitado: true, mensaje: inscrito.es_capitan ? 'Cuenta de capitán habilitada.' : 'Cumple los requisitos y tiene cupo disponible.' };
}

function normalizarTextoFiltroCapitan(texto) {
    return String(texto || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase();
}

function filtrarCapitanesAdmin() {
    const busqueda = normalizarTextoFiltroCapitan(document.getElementById('filtroNombreCapitan')?.value);
    const genero = document.getElementById('filtroGeneroCapitan')?.value || '';
    const filtroHabilitado = document.getElementById('filtroHabilitadoCapitan')?.value || '';
    const inscritos = capitanesAdminGlobal.filter(inscrito => {
        if (busqueda && !normalizarTextoFiltroCapitan(inscrito.nombre_completo).includes(busqueda)) return false;
        if (genero === 'sin_registrar' && ['varon', 'mujer'].includes(inscrito.genero)) return false;
        if (genero && genero !== 'sin_registrar' && inscrito.genero !== genero) return false;
        const habilitado = evaluarHabilitacionCapitan(inscrito).habilitado;
        if (filtroHabilitado === 'si' && !habilitado) return false;
        if (filtroHabilitado === 'no' && habilitado) return false;
        return true;
    });
    pintarCapitanesAdmin(inscritos);
    mostrarEstadoGestion('estadoCapitanesAdmin', `Mostrando ${inscritos.length} de ${capitanesAdminGlobal.length} campamentistas.`);
}

function pintarCapitanesAdmin(inscritos) {
    const contenedor = document.getElementById('listaCapitanesAdmin');
    if (!contenedor) return;
    if (!inscritos.length) {
        contenedor.innerHTML = capitanesAdminGlobal.length
            ? '<p class="rounded-lg bg-gray-50 p-3 text-xs text-gray-500">No hay campamentistas que coincidan con los filtros.</p>'
            : '<p class="rounded-lg bg-gray-50 p-3 text-xs text-gray-500">No hay campamentistas registrados.</p>';
        return;
    }
    contenedor.innerHTML = inscritos.map(inscrito => {
        const estadoHabilitacion = evaluarHabilitacionCapitan(inscrito);
        const foto = urlArchivoSegura(inscrito.foto_perfil_url);
        return `<article class="flex flex-col gap-3 rounded-xl border p-3 sm:flex-row sm:items-center">
            ${foto ? `<img src="${escaparHtml(foto)}" alt="" class="h-12 w-12 rounded-full border object-cover">` : '<span class="flex h-12 w-12 items-center justify-center rounded-full bg-gray-100 text-gray-400"><i class="fa-solid fa-user"></i></span>'}
            <div class="min-w-0 flex-1">
                <p class="truncate text-sm font-bold text-gray-900">${escaparHtml(inscrito.nombre_completo)}</p>
                <p class="text-xs text-gray-500">${escaparHtml(inscrito.equipo || 'Sin asignar')} · ${escaparHtml(inscrito.genero || 'Género sin registrar')}</p>
                <p class="mt-1 text-[11px] font-semibold ${estadoHabilitacion.habilitado ? 'text-green-700' : 'text-yellow-700'}">${escaparHtml(estadoHabilitacion.mensaje)}</p>
                ${inscrito.es_capitan ? `<p class="mt-1 text-[11px] font-semibold ${inscrito.debe_cambiar_password ? 'text-yellow-700' : 'text-green-700'}">${inscrito.debe_cambiar_password ? 'Debe cambiar contraseña al ingresar' : 'Cuenta configurada'}</p>` : ''}
            </div>
            <label class="flex items-center gap-2 text-xs font-bold text-gray-700">
                <input type="checkbox" data-capitan-id="${escaparHtml(inscrito.id)}" ${inscrito.es_capitan ? 'checked' : ''} ${!estadoHabilitacion.habilitado && !inscrito.es_capitan ? 'disabled' : ''}>
                Capitán
            </label>
            ${inscrito.es_capitan ? `<button type="button" data-reset-capitan="${escaparHtml(inscrito.id)}" class="rounded-lg bg-yellow-100 px-3 py-2 text-xs font-bold text-yellow-900">Restablecer clave</button>` : ''}
        </article>`;
    }).join('');

    contenedor.querySelectorAll('[data-capitan-id]').forEach(input => {
        input.addEventListener('change', async () => {
            input.disabled = true;
            try {
                await llamarAdminRPC('jc_admin_configurar_capitan', {
                    p_inscrito_id: input.dataset.capitanId,
                    p_habilitado: input.checked
                });
                mostrarEstadoGestion('estadoCapitanesAdmin', input.checked
                    ? 'Capitán asignado. Su contraseña temporal es el carnet.'
                    : 'Acceso de capitán desactivado.');
                await cargarCapitanesAdmin();
            } catch (error) {
                console.error('Error asignando capitán:', error);
                input.checked = !input.checked;
                input.disabled = false;
                mostrarEstadoGestion('estadoCapitanesAdmin', error.message, true);
            }
        });
    });

    contenedor.querySelectorAll('[data-reset-capitan]').forEach(button => {
        button.addEventListener('click', async () => {
            if (!confirm('¿Restablecer la contraseña al carnet y exigir el cambio en el próximo ingreso?')) return;
            button.disabled = true;
            try {
                await llamarAdminRPC('jc_admin_restablecer_password_capitan', {
                    p_inscrito_id: button.dataset.resetCapitan
                });
                mostrarEstadoGestion('estadoCapitanesAdmin', 'Contraseña restablecida al carnet; se solicitará un cambio al iniciar sesión.');
                await cargarCapitanesAdmin();
            } catch (error) {
                console.error('Error restableciendo contraseña de capitán:', error);
                button.disabled = false;
                mostrarEstadoGestion('estadoCapitanesAdmin', error.message, true);
            }
        });
    });
}

async function cargarConfiguracionCapitanes() {
    try {
        const configuracion = await llamarAdminRPC('jc_admin_config_capitan', {});
        const seleccionados = configuracion?.campos_visibles || ['nombre_completo', 'foto_perfil_url'];
        const contenedor = document.getElementById('camposVisiblesCapitan');
        const camposDisponibles = (configuracion?.campos_disponibles || [])
            .filter(campo => typeof campo === 'string' && campo !== 'nombre_completo' &&
                !campoNoConfigurableCapitan(campo));
        contenedor.innerHTML = camposDisponibles.map(campo => `
            <label class="flex items-center gap-2 rounded-lg border p-2 text-xs font-semibold text-gray-700">
                <input type="checkbox" data-campo-capitan="${escaparHtml(campo)}" ${seleccionados.includes(campo) ? 'checked' : ''}>
                <span>${escaparHtml(etiquetaCampoCapitan(campo))}</span>
                ${campoSensibleCapitan(campo) ? '<span class="ml-auto rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-900">Sensible</span>' : ''}
            </label>`).join('');
        if (!camposDisponibles.length) {
            contenedor.innerHTML = '<p class="text-xs text-gray-500">No se encontraron campos configurables en el esquema de inscritos.</p>';
        }
    } catch (error) {
        console.error('Error cargando configuración de capitanes:', error);
        mostrarEstadoGestion('estadoConfigCamposCapitan', `No se pudo cargar la configuración: ${error.message}`, true);
    }
}

async function guardarCamposCapitan() {
    const campos = [...document.querySelectorAll('[data-campo-capitan]:checked')].map(input => input.dataset.campoCapitan);
    const sensibles = campos.filter(campoSensibleCapitan);
    if (sensibles.length && !confirm(`Se mostrarán datos personales a los capitanes (${sensibles.map(etiquetaCampoCapitan).join(', ')}). ¿Confirmas guardar esta configuración?`)) {
        return;
    }
    try {
        await llamarAdminRPC('jc_admin_guardar_campos_capitan', { p_campos: campos });
        mostrarEstadoGestion('estadoConfigCamposCapitan', 'Configuración de visibilidad guardada.');
    } catch (error) {
        console.error('Error guardando configuración de capitanes:', error);
        mostrarEstadoGestion('estadoConfigCamposCapitan', error.message, true);
    }
}

async function cargarActividadesAdminRoster() {
    const actividadSelect = document.getElementById('adminActividadRoster');
    if (!actividadSelect) return;
    const { data, error } = await db.from('jc_actividades')
        .select('id, nombre, tipo, fecha_realizacion, equipos, estado, min_participantes_por_equipo')
        .order('fecha_realizacion', { ascending: true });
    if (error) {
        console.error('Error cargando actividades para las listas:', error);
        mostrarEstadoGestion('estadoRosterAdmin', `No se pudieron cargar las actividades: ${error.message}`, true);
        return;
    }
    const equiposActivos = obtenerEquiposParticipantesCampamento();
    actividadesAdminRoster = (data || []).map(actividad => ({
        ...actividad,
        equipos: equiposActivos,
        min_participantes_por_equipo: minimoParticipantesActividad(actividad)
    }));
    actividadSelect.innerHTML = actividadesAdminRoster.length
        ? actividadesAdminRoster.map(actividad => `<option value="${escaparHtml(actividad.id)}">${escaparHtml(actividad.nombre)} · ${escaparHtml(actividad.fecha_realizacion || 'Sin fecha')}</option>`).join('')
        : '<option value="">No hay actividades</option>';

    const equipos = [...new Set(actividadesAdminRoster.flatMap(actividad => actividad.equipos || []))]
        .filter(equipo => equipo && equipo !== 'Sin Asignar')
        .sort((a, b) => a.localeCompare(b, 'es'));
    const equipoSelect = document.getElementById('adminEquipoRoster');
    equipoSelect.innerHTML = equipos.map(equipo => `<option value="${escaparHtml(equipo)}">${escaparHtml(equipo)}</option>`).join('');
    const fechaSancionSelect = document.getElementById('adminFechaSancion');
    const fechas = [...new Set(actividadesAdminRoster.map(actividad => actividad.fecha_realizacion).filter(Boolean))].sort();
    const fechaSeleccionada = fechaSancionSelect.value;
    fechaSancionSelect.innerHTML = fechas.map(fecha => `<option value="${escaparHtml(fecha)}">${escaparHtml(fecha)}</option>`).join('');
    if (fechas.includes(fechaSeleccionada)) fechaSancionSelect.value = fechaSeleccionada;
    try {
        const rows = await llamarAdminRPC('jc_admin_listar_participantes', {});
        rosterAdminGlobal = Array.isArray(rows) ? rows : [];
        renderizarRosterAdmin();
        renderizarResumenRosterAdmin();
        await cargarSancionesDiariasAdmin();
    } catch (rpcError) {
        console.error('Error cargando inscripciones por actividad:', rpcError);
        mostrarEstadoGestion('estadoRosterAdmin', `No se pudieron cargar las listas: ${rpcError.message}`, true);
    }
}

async function cargarRosterAdmin() {
    await cargarActividadesAdminRoster();
}

function obtenerEquiposSinRoster(actividad) {
    const minimo = minimoParticipantesActividad(actividad);
    return (actividad?.equipos || []).flatMap(equipo => {
        const cantidad = rosterAdminGlobal.filter(row =>
            String(row.actividad_id) === String(actividad.id) &&
            row.equipo === equipo &&
            row.inscrito_id
        ).length;
        return cantidad < minimo ? [`${equipo} (${cantidad}/${minimo})`] : [];
    });
}

function renderizarRosterAdmin() {
    const contenedor = document.getElementById('listaRosterAdmin');
    if (!contenedor) return;
    const actividadId = document.getElementById('adminActividadRoster')?.value;
    const equipo = document.getElementById('adminEquipoRoster')?.value;
    const actividad = actividadesAdminRoster.find(item => String(item.id) === String(actividadId));
    const resumen = document.getElementById('adminListaRosterSummary');
    if (resumen) {
        resumen.textContent = actividad && equipo
            ? `Ver participantes de ${actividad.nombre} · ${equipo} (mínimo ${minimoParticipantesActividad(actividad)})`
            : 'Ver campamentistas del equipo seleccionado';
    }
    if (!actividad || !equipo) {
        contenedor.innerHTML = '<p class="text-xs text-gray-500">Selecciona una actividad y equipo.</p>';
        return;
    }
    if (!actividad.fecha_realizacion) {
        contenedor.innerHTML = '<p class="rounded-lg bg-yellow-50 p-3 text-xs text-yellow-800">Esta actividad no tiene fecha. Edita la actividad y establece su fecha para habilitar las listas.</p>';
        return;
    }
    const personas = (listaInscritosGlobal || []).filter(persona =>
        persona.equipo === equipo && !persona.es_staff
    ).sort((a, b) => a.nombre_completo.localeCompare(b.nombre_completo, 'es'));
    const registrados = new Set(rosterAdminGlobal
        .filter(row => String(row.actividad_id) === String(actividadId) && row.equipo === equipo)
        .map(row => String(row.inscrito_id)));
    contenedor.innerHTML = personas.length ? personas.map(persona => `
        <label class="flex items-center gap-2 rounded-lg border p-2 text-xs">
            <input type="checkbox" data-roster-admin="${escaparHtml(persona.id)}" ${registrados.has(String(persona.id)) ? 'checked' : ''}>
            <span class="font-semibold">${escaparHtml(persona.nombre_completo)}</span>
        </label>`).join('') : '<p class="text-xs text-yellow-800">No hay campamentistas de este equipo.</p>';
}

async function guardarRosterAdmin() {
    const actividadId = document.getElementById('adminActividadRoster')?.value;
    const equipo = document.getElementById('adminEquipoRoster')?.value;
    const ids = [...document.querySelectorAll('[data-roster-admin]:checked')].map(input => input.dataset.rosterAdmin);
    if (!actividadId || !equipo) {
        mostrarEstadoGestion('estadoRosterAdmin', 'Selecciona una actividad y equipo.', true);
        return;
    }
    if (!ids.length) {
        mostrarEstadoGestion('estadoRosterAdmin', 'Selecciona participantes para esta actividad.', true);
        return;
    }
    const actividad = actividadesAdminRoster.find(item => String(item.id) === String(actividadId));
    const minimo = minimoParticipantesActividad(actividad);
    if (ids.length < minimo) {
        mostrarEstadoGestion('estadoRosterAdmin', `Selecciona al menos ${minimo} participantes de ${equipo}.`, true);
        return;
    }
    try {
        await llamarAdminRPC('jc_admin_guardar_participantes', {
            p_actividad_id: actividadId,
            p_equipo: equipo,
            p_inscritos_ids: ids
        });
        const inscritos = new Map((listaInscritosGlobal || []).map(persona => [String(persona.id), persona.nombre_completo]));
        rosterAdminGlobal = rosterAdminGlobal.filter(row =>
            !(String(row.actividad_id) === String(actividadId) && row.equipo === equipo)
        ).concat(ids.map(id => ({
            actividad_id: actividadId,
            inscrito_id: id,
            equipo,
            nombre_completo: inscritos.get(String(id))
        })));
        mostrarEstadoGestion('estadoRosterAdmin', `Lista de ${equipo} guardada con ${ids.length} participante(s).`);
        renderizarResumenRosterAdmin();
        renderizarSancionesDiariasAdmin();
    } catch (error) {
        console.error('Error guardando participantes de actividad:', error);
        mostrarEstadoGestion('estadoRosterAdmin', error.message, true);
    }
}

function renderizarResumenRosterAdmin() {
    const contenedor = document.getElementById('resumenRosterAdmin');
    if (!contenedor) return;
    const filas = actividadesAdminRoster.flatMap(actividad =>
        (actividad.equipos || []).filter(equipo => equipo !== 'Sin Asignar').map(equipo => {
            const participantes = rosterAdminGlobal.filter(row =>
                String(row.actividad_id) === String(actividad.id) && row.equipo === equipo
            );
            const minimo = minimoParticipantesActividad(actividad);
            const completo = participantes.length >= minimo;
            return `<details class="portal-details rounded-lg border bg-white">
                <summary class="flex flex-wrap items-center justify-between gap-2 px-3 py-3 text-xs">
                    <span class="font-bold text-gray-800">${escaparHtml(actividad.fecha_realizacion || 'Sin fecha')} · ${escaparHtml(actividad.nombre)} · ${escaparHtml(equipo)}</span>
                    <span class="${completo ? 'text-green-700' : 'font-bold text-red-700'}">${participantes.length}/${minimo} mínimo</span>
                </summary>
                <div class="border-t px-3 py-2 text-xs ${completo ? 'text-gray-700' : 'font-bold text-red-700'}">
                    ${participantes.length ? participantes.map(row => escaparHtml(row.nombre_completo)).join(', ') : 'Falta asignar participantes.'}
                </div>
            </details>`;
        })
    );
    contenedor.innerHTML = filas.length ? filas.join('') : '<p class="text-xs text-gray-500">No hay actividad/equipo configurado.</p>';
}

function personasSinParticipacionDiaria(fecha) {
    const actividades = actividadesAdminRoster.filter(actividad => actividad.fecha_realizacion === fecha);
    const equipos = [...new Set(actividades.flatMap(actividad => actividad.equipos || []))]
        .filter(equipo => equipo && equipo !== 'Sin Asignar');
    const participantes = new Set();
    actividades.forEach(actividad => {
        const equiposActividad = new Set(actividad.equipos || []);
        rosterAdminGlobal.forEach(row => {
            if (String(row.actividad_id) === String(actividad.id) && equiposActividad.has(row.equipo)) {
                participantes.add(String(row.inscrito_id));
            }
        });
    });
    return equipos.flatMap(equipo => (listaInscritosGlobal || [])
        .filter(persona => !persona.es_staff && persona.equipo === equipo && !participantes.has(String(persona.id)))
        .map(persona => ({ ...persona, equipo })));
}

function renderizarSancionesDiariasAdmin() {
    const candidatos = document.getElementById('listaAusenciasDiarias');
    const registradas = document.getElementById('listaSancionesDiariasAdmin');
    if (!candidatos || !registradas) return;
    const fecha = document.getElementById('adminFechaSancion')?.value;
    if (!fecha) {
        candidatos.innerHTML = '<p class="text-xs text-gray-500">No hay actividades con fecha configurada.</p>';
        registradas.innerHTML = '<p class="text-xs text-gray-500">Selecciona un día para consultar sanciones.</p>';
        return;
    }

    const personasSancionadas = new Set(sancionesDiariasAdminGlobal.map(item => String(item.inscrito_id)));
    const personasAusentes = personasSinParticipacionDiaria(fecha);
    candidatos.innerHTML = personasAusentes.length ? personasAusentes.map(persona => `
        <label class="flex items-center gap-2 rounded-lg border bg-white p-2 text-xs">
            <input type="checkbox" data-sancion-diaria="${escaparHtml(persona.id)}" ${personasSancionadas.has(String(persona.id)) ? 'checked' : ''}>
            <span class="min-w-0 flex-1"><span class="block truncate font-semibold">${escaparHtml(persona.nombre_completo)}</span>
            <span class="text-gray-500">${escaparHtml(persona.equipo)}</span></span>
        </label>`).join('') : '<p class="text-xs text-green-700">Todos los campamentistas de los equipos participantes aparecen en al menos una lista de este día.</p>';
    registradas.innerHTML = sancionesDiariasAdminGlobal.length ? sancionesDiariasAdminGlobal.map(item => `
        <div class="flex items-center justify-between gap-2 rounded-lg border bg-white p-2 text-xs">
            <span><strong>${escaparHtml(item.nombre_persona)}</strong> · ${escaparHtml(item.equipo)}</span>
            <span class="font-bold text-rose-700">−${Number(item.puntos_negativos).toLocaleString('es')} pts</span>
        </div>`).join('') : '<p class="text-xs text-gray-500">No hay sanciones registradas para este día.</p>';
    if (sancionesDiariasAdminGlobal.length) {
        document.getElementById('puntosSancionDiaria').value = sancionesDiariasAdminGlobal[0].puntos_negativos;
    }
}

async function cargarSancionesDiariasAdmin() {
    const fecha = document.getElementById('adminFechaSancion')?.value;
    sancionesDiariasAdminGlobal = [];
    document.getElementById('puntosSancionDiaria').value = '5';
    if (!fecha) {
        renderizarSancionesDiariasAdmin();
        return;
    }
    renderizarSancionesDiariasAdmin();
    try {
        const items = await llamarAdminRPC('jc_admin_sanciones_diarias', { p_fecha: fecha });
        sancionesDiariasAdminGlobal = Array.isArray(items) ? items : [];
        renderizarSancionesDiariasAdmin();
    } catch (error) {
        console.error('Error cargando sanciones diarias:', error);
        mostrarEstadoGestion('estadoSancionesDiarias', `No se pudieron cargar las sanciones: ${error.message}`, true);
    }
}

async function guardarSancionesDiariasAdmin() {
    const fecha = document.getElementById('adminFechaSancion')?.value;
    const puntos = Number(document.getElementById('puntosSancionDiaria')?.value);
    const ids = [...document.querySelectorAll('[data-sancion-diaria]:checked')]
        .map(input => input.dataset.sancionDiaria);
    if (!fecha || !Number.isFinite(puntos) || puntos < 0) {
        mostrarEstadoGestion('estadoSancionesDiarias', 'Selecciona un día e ingresa un descuento válido (0 o más).', true);
        return;
    }
    if (!confirm('Se guardará la selección completa de este día. Las personas desmarcadas dejarán de tener esta sanción. ¿Continuar?')) return;
    try {
        const cantidad = await llamarAdminRPC('jc_admin_guardar_sanciones_diarias', {
            p_fecha: fecha,
            p_inscritos_ids: ids,
            p_puntos_por_persona: puntos
        });
        await registrarLogAuditoria(
            'Sanciones diarias actualizadas',
            'Competencias',
            `Registró ${cantidad} sanción(es) para ${fecha}, con ${puntos} puntos por persona.`
        );
        mostrarEstadoGestion('estadoSancionesDiarias', `${cantidad} sanción(es) registradas para ${fecha}.`);
        await cargarSancionesDiariasAdmin();
        await cargarTablaPuntajeGeneral();
    } catch (error) {
        console.error('Error guardando sanciones diarias:', error);
        mostrarEstadoGestion('estadoSancionesDiarias', error.message, true);
    }
}

async function cargarCronogramaAdmin() {
    const respuesta = await db.rpc('jc_admin_cronograma', parametrosAdminRPC());
    if (!respuesta.error) {
        const configuracion = respuesta.data || {};
        puedeEditarCronograma = configuracion.puede_editar === true;
        puedeConfigurarCronograma = configuracion.puede_configurar === true;
        document.getElementById('navCronograma').style.display = 'block';
        cronogramaAdminGlobal = configuracion.items || [];
        editoresCronogramaGlobal = configuracion.editores || [];
        configuracionCronogramaVisible = configuracion.visible_portal !== false;
        document.getElementById('cronogramaVisiblePortal').checked = configuracionCronogramaVisible;
        document.getElementById('formCronograma').classList.toggle('hidden', !puedeEditarCronograma);
        document.getElementById('cronogramaVisiblePortal').disabled = !puedeConfigurarCronograma;
        document.getElementById('selectorEditoresCronograma').classList.toggle('hidden', !puedeConfigurarCronograma);
        if (puedeConfigurarCronograma) await cargarListaAdminsCronograma();
    } else {
        puedeEditarCronograma = false;
        puedeConfigurarCronograma = false;
        console.info('Cronograma en modo lectura para esta cuenta administrativa:', respuesta.error.message);
        document.getElementById('formCronograma').classList.add('hidden');
        document.getElementById('cronogramaVisiblePortal').disabled = true;
        document.getElementById('selectorEditoresCronograma').classList.add('hidden');
        const publico = await db.rpc('jc_cronograma_publico');
        if (publico.error) {
            console.error('Error cargando cronograma de solo lectura:', publico.error);
            mostrarEstadoGestion('estadoCronogramaAdmin', `No se pudo cargar el cronograma: ${publico.error.message}`, true);
            return;
        }
        cronogramaAdminGlobal = publico.data || [];
    }
    renderizarCronogramaAdmin();
}

async function cargarListaAdminsCronograma() {
    const { data, error } = await db.from('administradores')
        .select('id, nombre, usuario')
        .order('nombre', { ascending: true });
    if (error) {
        console.error('Error cargando administradores del cronograma:', error);
        mostrarEstadoGestion('estadoCronogramaAdmin', `No se pudo cargar la lista de administradores: ${error.message}`, true);
        return;
    }
    const contenedor = document.getElementById('listaEditoresCronograma');
    contenedor.innerHTML = (data || []).map(admin => `
        <label class="flex items-center gap-2 rounded-lg border bg-white p-2 text-xs">
            <input type="checkbox" data-editor-cronograma="${escaparHtml(admin.id)}" ${editoresCronogramaGlobal.includes(String(admin.id)) ? 'checked' : ''}>
            <span>${escaparHtml(admin.nombre)} <span class="text-gray-500">(${escaparHtml(admin.usuario)})</span></span>
        </label>`).join('');
}

function renderizarCronogramaAdmin() {
    const contenedor = document.getElementById('listaCronogramaAdmin');
    if (!contenedor) return;
    contenedor.innerHTML = cronogramaAdminGlobal.length ? cronogramaAdminGlobal.map(item => `
        <article class="flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3">
            <div class="min-w-0">
                <p class="font-bold text-gray-900">${escaparHtml(item.titulo)}</p>
                <p class="text-xs text-gray-600">${escaparHtml(item.fecha)}${item.hora_inicio ? ` · ${escaparHtml(item.hora_inicio.slice(0, 5))}` : ''}${item.hora_fin ? `–${escaparHtml(item.hora_fin.slice(0, 5))}` : ''}${item.ubicacion ? ` · ${escaparHtml(item.ubicacion)}` : ''}</p>
                ${item.descripcion ? `<p class="mt-1 text-xs text-gray-500">${escaparHtml(item.descripcion)}</p>` : ''}
            </div>
            ${puedeEditarCronograma ? `<div class="flex gap-2"><button type="button" data-editar-cronograma="${escaparHtml(item.id)}" class="rounded-lg bg-yellow-100 px-3 py-2 text-xs font-bold text-yellow-900">Editar</button><button type="button" data-eliminar-cronograma="${escaparHtml(item.id)}" class="rounded-lg bg-rose-100 px-3 py-2 text-xs font-bold text-rose-900">Eliminar</button></div>` : ''}
        </article>`).join('') : '<p class="rounded-lg bg-gray-50 p-3 text-xs text-gray-500">Aún no hay elementos en el cronograma.</p>';
    contenedor.querySelectorAll('[data-editar-cronograma]').forEach(button =>
        button.addEventListener('click', () => prepararEdicionCronograma(button.dataset.editarCronograma)));
    contenedor.querySelectorAll('[data-eliminar-cronograma]').forEach(button =>
        button.addEventListener('click', () => eliminarItemCronograma(button.dataset.eliminarCronograma)));
}

function bloquearModulosRegularesCapitan(bloquear) {
    ['btnTabCarta', 'btnTabDatos', 'btnTabPago', 'btnTabHistorial'].forEach(id => {
        const boton = document.getElementById(id);
        if (boton) boton.disabled = bloquear;
    });
}

async function guardarItemCronograma(event) {
    event.preventDefault();
    const respuesta = await llamarAdminRPC('jc_admin_guardar_cronograma_item', {
        p_id: document.getElementById('cronogramaId').value || null,
        p_titulo: document.getElementById('cronogramaTitulo').value.trim(),
        p_fecha: document.getElementById('cronogramaFecha').value,
        p_hora_inicio: document.getElementById('cronogramaHoraInicio').value || null,
        p_hora_fin: document.getElementById('cronogramaHoraFin').value || null,
        p_ubicacion: document.getElementById('cronogramaUbicacion').value.trim(),
        p_descripcion: document.getElementById('cronogramaDescripcion').value.trim(),
        p_orden: Number(document.getElementById('cronogramaOrden').value) || 0
    }).catch(error => {
        console.error('Error guardando cronograma:', error);
        mostrarEstadoGestion('estadoCronogramaAdmin', error.message, true);
        return null;
    });
    if (!respuesta) return;
    limpiarFormularioCronograma();
    await cargarCronogramaAdmin();
    mostrarEstadoGestion('estadoCronogramaAdmin', 'Cronograma guardado.');
}

function prepararEdicionCronograma(id) {
    const item = cronogramaAdminGlobal.find(fila => String(fila.id) === String(id));
    if (!item) return;
    document.getElementById('cronogramaId').value = item.id;
    document.getElementById('cronogramaTitulo').value = item.titulo || '';
    document.getElementById('cronogramaFecha').value = item.fecha || '';
    document.getElementById('cronogramaHoraInicio').value = item.hora_inicio || '';
    document.getElementById('cronogramaHoraFin').value = item.hora_fin || '';
    document.getElementById('cronogramaUbicacion').value = item.ubicacion || '';
    document.getElementById('cronogramaDescripcion').value = item.descripcion || '';
    document.getElementById('cronogramaOrden').value = item.orden || 0;
    document.getElementById('formCronograma').scrollIntoView({ behavior: 'smooth', block: 'center' });
}

function limpiarFormularioCronograma() {
    document.getElementById('formCronograma').reset();
    document.getElementById('cronogramaId').value = '';
    document.getElementById('cronogramaOrden').value = '0';
}

async function eliminarItemCronograma(id) {
    if (!confirm('¿Eliminar este elemento del cronograma?')) return;
    try {
        await llamarAdminRPC('jc_admin_eliminar_cronograma_item', { p_id: id });
        await cargarCronogramaAdmin();
        mostrarEstadoGestion('estadoCronogramaAdmin', 'Elemento eliminado del cronograma.');
    } catch (error) {
        console.error('Error eliminando elemento del cronograma:', error);
        mostrarEstadoGestion('estadoCronogramaAdmin', error.message, true);
    }
}

async function guardarVisibilidadCronograma() {
    try {
        await llamarAdminRPC('jc_admin_guardar_cronograma_config', {
            p_visible: document.getElementById('cronogramaVisiblePortal').checked
        });
        configuracionCronogramaVisible = document.getElementById('cronogramaVisiblePortal').checked;
        mostrarEstadoGestion('estadoCronogramaAdmin', 'Visibilidad del cronograma actualizada.');
    } catch (error) {
        console.error('Error actualizando visibilidad del cronograma:', error);
        document.getElementById('cronogramaVisiblePortal').checked = configuracionCronogramaVisible;
        mostrarEstadoGestion('estadoCronogramaAdmin', error.message, true);
    }
}

async function guardarEditoresCronograma() {
    const admins = [...document.querySelectorAll('[data-editor-cronograma]:checked')]
        .map(input => input.dataset.editorCronograma);
    try {
        await llamarAdminRPC('jc_admin_guardar_editores_cronograma', { p_admins: admins });
        editoresCronogramaGlobal = admins;
        mostrarEstadoGestion('estadoCronogramaAdmin', 'Permisos de edición del cronograma actualizados.');
    } catch (error) {
        console.error('Error guardando editores del cronograma:', error);
        mostrarEstadoGestion('estadoCronogramaAdmin', error.message, true);
    }
}

async function cargarCronogramaPublico() {
    const seccion = document.getElementById('secCronogramaPublico');
    if (!seccion) return;
    const { data, error } = await db.rpc('jc_cronograma_publico');
    if (error) {
        console.error('Error cargando cronograma público:', error);
        seccion.classList.add('hidden');
        return;
    }
    const items = data || [];
    seccion.classList.toggle('hidden', !items.length);
    document.getElementById('listaCronogramaPublico').innerHTML = items.map(item => `
        <article class="rounded-xl border p-3">
            <p class="font-bold text-gray-900">${escaparHtml(item.titulo)}</p>
            <p class="text-xs text-indigo-700">${escaparHtml(item.fecha)}${item.hora_inicio ? ` · ${escaparHtml(item.hora_inicio.slice(0, 5))}` : ''}${item.hora_fin ? `–${escaparHtml(item.hora_fin.slice(0, 5))}` : ''}${item.ubicacion ? ` · ${escaparHtml(item.ubicacion)}` : ''}</p>
            ${item.descripcion ? `<p class="mt-1 text-xs text-gray-600">${escaparHtml(item.descripcion)}</p>` : ''}
        </article>`).join('');
}

async function inicializarPortalCapitan(acceso, ci) {
    tokenCapitanPortal = acceso.token;
    ciCapitanPortal = ci;
    idCapitanPortal = acceso.inscrito_id;
    document.getElementById('inputPasswordCapitan').value = '';
    document.getElementById('secPortalCapitan').classList.remove('hidden');
    document.getElementById('secCronogramaPublico').classList.add('hidden');
    document.getElementById('formCambiarPasswordCapitan').classList.toggle('hidden', !acceso.debe_cambiar_password);
    document.getElementById('contenidoPortalCapitan').classList.toggle('hidden', !!acceso.debe_cambiar_password);
    document.getElementById('resumenFinanzasPortal').classList.toggle('hidden', !!acceso.debe_cambiar_password);
    bloquearModulosRegularesCapitan(!!acceso.debe_cambiar_password);
    document.getElementById('tituloPortalCapitan').textContent = `Hola, ${acceso.nombre || ci}`;
    document.getElementById('equipoPortalCapitan').textContent = acceso.equipo || '';
    if (acceso.debe_cambiar_password) {
        document.getElementById('formCambiarPasswordCapitan').onsubmit = cambiarPasswordCapitan;
        return;
    }
    await cargarDatosPortalCapitan();
}

async function cambiarPasswordCapitan(event) {
    event.preventDefault();
    const password = document.getElementById('nuevaPasswordCapitan').value;
    const confirmacion = document.getElementById('confirmarPasswordCapitan').value;
    if (password !== confirmacion) {
        mostrarEstadoGestion('estadoPasswordCapitan', 'Las contraseñas no coinciden.', true);
        return;
    }
    const { error } = await db.rpc('jc_capitan_cambiar_password', {
        p_token: tokenCapitanPortal,
        p_password_nueva: password
    });
    if (error) {
        console.error('Error cambiando contraseña de capitán:', error);
        mostrarEstadoGestion('estadoPasswordCapitan', error.message, true);
        return;
    }
    document.getElementById('formCambiarPasswordCapitan').classList.add('hidden');
    document.getElementById('contenidoPortalCapitan').classList.remove('hidden');
    document.getElementById('resumenFinanzasPortal').classList.remove('hidden');
    bloquearModulosRegularesCapitan(false);
    await cargarDatosPortalCapitan();
}

async function cargarDatosPortalCapitan() {
    const [equipoResult, actividadesResult] = await Promise.all([
        db.rpc('jc_capitan_equipo', { p_token: tokenCapitanPortal }),
        db.rpc('jc_capitan_actividades', { p_token: tokenCapitanPortal })
    ]);
    if (equipoResult.error || actividadesResult.error) {
        const error = equipoResult.error || actividadesResult.error;
        console.error('Error cargando datos del equipo:', error);
        mostrarEstadoGestion('estadoPortalCapitan', `No se pudo cargar la información: ${error.message}`, true);
        return;
    }
    const equipo = equipoResult.data || {};
    document.getElementById('equipoPortalCapitan').textContent = equipo.equipo || '';
    miembrosEquipoCapitan = equipo.miembros || [];
    actividadesCapitan = actividadesResult.data || [];
    const fotoActual = miembrosEquipoCapitan.find(persona => String(persona.id) === String(idCapitanPortal))?.foto_perfil_url;
    const imagen = document.getElementById('fotoPortalCapitan');
    imagen.src = urlArchivoSegura(fotoActual) || '';
    imagen.classList.toggle('hidden', !imagen.src);
    renderizarEquipoCapitan();
    renderizarActividadesCapitan();
}

function renderizarEquipoCapitan() {
    const contenedor = document.getElementById('listaEquipoCapitan');
    const resumen = document.getElementById('resumenEquipoCapitan');
    const busqueda = normalizarBusquedaEquipo(document.getElementById('filtroEquipoCapitan')?.value);
    const visibles = miembrosEquipoCapitan.filter(persona => {
        if (!busqueda) return true;
        const valores = Object.entries(persona)
            .filter(([campo]) => !campoNoConfigurableCapitan(campo) && campo !== 'foto_perfil_url')
            .map(([, valor]) => formatearValorMiembro(valor));
        return normalizarBusquedaEquipo([persona.nombre_completo, ...valores].join(' ')).includes(busqueda);
    });
    if (resumen) resumen.textContent = `Ver integrantes del equipo (${visibles.length} de ${miembrosEquipoCapitan.length})`;
    contenedor.innerHTML = visibles.length ? visibles.map(persona => {
        const foto = urlArchivoSegura(persona.foto_perfil_url);
        const campos = Object.entries(persona)
            .filter(([campo, valor]) =>
                campo !== 'id' && campo !== 'nombre_completo' && campo !== 'foto_perfil_url' &&
                !campoNoConfigurableCapitan(campo) && valor !== null && valor !== undefined && valor !== '')
            .map(([campo, valor]) => `<div class="grid grid-cols-[minmax(7rem,auto)_1fr] gap-2 border-t border-gray-100 py-2 text-xs">
                <dt class="font-semibold text-gray-500">${escaparHtml(etiquetaCampoCapitan(campo))}</dt>
                <dd class="break-words text-gray-700">${escaparHtml(formatearValorMiembro(valor))}</dd>
            </div>`).join('');
        return `<article class="flex gap-3 rounded-xl border p-3">
            ${foto ? `<img src="${escaparHtml(foto)}" alt="Foto de ${escaparHtml(persona.nombre_completo)}" class="h-14 w-14 rounded-full border object-cover">` : '<span class="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-indigo-50 text-indigo-500"><i class="fa-solid fa-user"></i></span>'}
            <div class="min-w-0 flex-1">
                <h4 class="font-bold text-gray-900">${escaparHtml(persona.nombre_completo)}</h4>
                <details class="mt-2">
                    <summary class="inline-flex cursor-pointer items-center rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-bold text-indigo-800 hover:bg-indigo-100">Ver más detalles</summary>
                    <dl class="mt-2 rounded-lg bg-gray-50 px-3">${campos || '<p class="py-2 text-xs text-gray-500">No hay otros datos configurados para mostrar.</p>'}</dl>
                </details>
            </div>
        </article>`;
    }).join('') : `<p class="text-xs text-gray-500">${busqueda ? 'No se encontraron integrantes con ese filtro.' : 'No se encontraron integrantes para este equipo.'}</p>`;
}

function renderizarActividadesCapitan() {
    const contenedor = document.getElementById('listaActividadesCapitan');
    contenedor.innerHTML = actividadesCapitan.length ? actividadesCapitan.map(actividad => {
        const seleccionados = new Set((actividad.participantes || []).map(persona => String(persona.id)));
        const minimo = minimoParticipantesActividad(actividad);
        const checkboxes = miembrosEquipoCapitan.map(persona => `
            <label class="flex items-center gap-2 rounded-lg border p-2 text-xs">
                <input type="checkbox" data-actividad-capitan="${escaparHtml(actividad.id)}" data-participante-capitan="${escaparHtml(persona.id)}" ${seleccionados.has(String(persona.id)) ? 'checked' : ''}>
                ${escaparHtml(persona.nombre_completo)}
            </label>`).join('');
        return `<details class="portal-details rounded-xl border border-gray-200 bg-white">
            <summary class="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                <span><span class="block text-sm font-bold text-gray-900">${escaparHtml(actividad.nombre)}</span>
                <span class="text-xs text-gray-600">${escaparHtml(actividad.fecha_realizacion || 'Sin fecha')}</span></span>
                <span class="text-xs font-bold ${seleccionados.size >= minimo ? 'text-green-700' : 'text-red-700'}">${seleccionados.size}/${minimo} mínimo</span>
            </summary>
            <div class="border-t border-gray-200 p-4">
                ${actividad.reglas ? `<p class="mb-3 text-xs text-gray-600">${escaparHtml(actividad.reglas)}</p>` : ''}
                <p class="mb-3 text-xs text-gray-600">Selecciona al menos ${minimo} participante(s) de tu equipo.</p>
                <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">${checkboxes || '<p class="text-xs text-yellow-700">No hay integrantes para seleccionar.</p>'}</div>
                <div class="mt-3 flex flex-wrap items-center gap-3">
                    <button type="button" data-guardar-actividad-capitan="${escaparHtml(actividad.id)}" class="rounded-lg bg-indigo-700 px-3 py-2 text-xs font-bold text-white">Guardar lista</button>
                    <p data-estado-actividad-capitan="${escaparHtml(actividad.id)}" class="text-xs" role="status"></p>
                </div>
            </div>
        </details>`;
    }).join('') : '<p class="rounded-lg bg-gray-50 p-3 text-xs text-gray-500">No hay actividades activas con fecha asignadas a tu equipo.</p>';
    contenedor.querySelectorAll('[data-guardar-actividad-capitan]').forEach(button =>
        button.addEventListener('click', () => guardarParticipantesCapitan(button.dataset.guardarActividadCapitan)));
}

async function guardarParticipantesCapitan(actividadId) {
    const ids = [...document.querySelectorAll(`[data-actividad-capitan="${CSS.escape(actividadId)}"]:checked`)]
        .map(input => input.dataset.participanteCapitan);
    const estado = document.querySelector(`[data-estado-actividad-capitan="${CSS.escape(actividadId)}"]`);
    const actividad = actividadesCapitan.find(item => String(item.id) === String(actividadId));
    const minimo = minimoParticipantesActividad(actividad);
    if (ids.length < minimo) {
        estado.textContent = `Debes seleccionar al menos ${minimo} participante(s).`;
        estado.className = 'text-xs font-semibold text-red-700';
        return;
    }
    const boton = document.querySelector(`[data-guardar-actividad-capitan="${CSS.escape(actividadId)}"]`);
    boton.disabled = true;
    const { error } = await db.rpc('jc_capitan_guardar_participantes', {
        p_token: tokenCapitanPortal,
        p_actividad_id: actividadId,
        p_inscritos_ids: ids
    });
    boton.disabled = false;
    if (error) {
        console.error('Error guardando participantes de actividad:', error);
        estado.textContent = error.message;
        estado.className = 'text-xs font-semibold text-red-700';
        return;
    }
    estado.textContent = 'Lista guardada.';
    estado.className = 'text-xs font-semibold text-green-700';
    await cargarDatosPortalCapitan();
}

async function subirFotoArchivo(inputId, statusId, storagePath, registrarUrl) {
    const input = document.getElementById(inputId);
    const archivo = input?.files?.[0];
    if (!archivo) {
        mostrarEstadoGestion(statusId, 'Selecciona una imagen antes de guardar.', true);
        return null;
    }
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(archivo.type) || archivo.size > 3 * 1024 * 1024) {
        mostrarEstadoGestion(statusId, 'Usa una imagen JPG, PNG o WebP de hasta 3 MB.', true);
        return null;
    }
    const nombreUnico = `${crypto.randomUUID()}.${archivo.type.split('/')[1].replace('jpeg', 'jpg')}`;
    const ruta = `${storagePath}/${nombreUnico}`;
    const { error: errorSubida } = await db.storage.from('jc-profile-photos').upload(ruta, archivo, {
        cacheControl: '3600',
        upsert: false,
        contentType: archivo.type
    });
    if (errorSubida) {
        console.error('Error subiendo foto de perfil:', errorSubida);
        mostrarEstadoGestion(statusId, `No se pudo subir la foto: ${errorSubida.message}`, true);
        return null;
    }
    const { data } = db.storage.from('jc-profile-photos').getPublicUrl(ruta);
    const fotoUrl = urlArchivoSegura(data?.publicUrl);
    if (!fotoUrl) {
        mostrarEstadoGestion(statusId, 'Storage no devolvió una URL válida para la foto.', true);
        return null;
    }
    const guardado = await registrarUrl(fotoUrl);
    if (!guardado) return null;
    input.value = '';
    mostrarEstadoGestion(statusId, 'Foto de perfil actualizada.');
    return fotoUrl;
}

async function subirFotoPerfilCampamentista() {
    if (!usuarioActual?.id) return;
    const foto = await subirFotoArchivo('archivoFotoPerfil', 'estadoFotoPerfil',
        `inscritos/${usuarioActual.id}`, async url => {
            const { error } = await db.from('inscritos')
                .update({ foto_perfil_url: url })
                .eq('id', usuarioActual.id);
            if (error) {
                console.error('Error guardando foto del campamentista:', error);
                mostrarEstadoGestion('estadoFotoPerfil', error.message, true);
                return false;
            }
            usuarioActual.foto_perfil_url = url;
            return true;
        });
    if (foto) {
        const imagen = document.getElementById('fotoPerfilCampamentista');
        imagen.src = foto;
        imagen.classList.remove('hidden');
    }
}

async function subirFotoPerfilAdmin() {
    if (!adminSesion?.id) return;
    const foto = await subirFotoArchivo('archivoFotoAdmin', 'estadoFotoAdmin',
        `administradores/${adminSesion.id}`, async url => {
            const { error } = await db.from('administradores')
                .update({ foto_perfil_url: url })
                .eq('id', adminSesion.id);
            if (error) {
                console.error('Error guardando foto administrativa:', error);
                mostrarEstadoGestion('estadoFotoAdmin', error.message, true);
                return false;
            }
            adminSesion.foto_perfil_url = url;
            return true;
        });
    if (foto) {
        const imagen = document.getElementById('fotoPerfilAdmin');
        imagen.src = foto;
        imagen.classList.remove('hidden');
    }
}

async function subirFotoCapitan() {
    if (!tokenCapitanPortal) return;
    const foto = await subirFotoArchivo('archivoFotoCapitan', 'estadoFotoCapitan',
        `capitanes/${ciCapitanPortal}`, async url => {
            const { error } = await db.rpc('jc_capitan_actualizar_foto', {
                p_token: tokenCapitanPortal,
                p_foto_url: url
            });
            if (error) {
                console.error('Error guardando foto del capitán:', error);
                mostrarEstadoGestion('estadoFotoCapitan', error.message, true);
                return false;
            }
            return true;
        });
    if (foto) {
        const imagen = document.getElementById('fotoPortalCapitan');
        imagen.src = foto;
        imagen.classList.remove('hidden');
        await cargarDatosPortalCapitan();
    }
}

async function subirFotoInscritoAdmin() {
    const id = document.getElementById('editInsId')?.value;
    if (!id) {
        mostrarEstadoGestion('estadoFotoInscritoAdmin', 'Selecciona un campamentista antes de subir la foto.', true);
        return;
    }
    const foto = await subirFotoArchivo('archivoFotoInscritoAdmin', 'estadoFotoInscritoAdmin',
        `inscritos/${id}`, async url => {
            const { error } = await db.from('inscritos')
                .update({ foto_perfil_url: url })
                .eq('id', id);
            if (error) {
                console.error('Error guardando la foto del campamentista:', error);
                mostrarEstadoGestion('estadoFotoInscritoAdmin', error.message, true);
                return false;
            }
            const inscrito = (listaInscritosGlobal || []).find(persona => String(persona.id) === String(id));
            if (inscrito) inscrito.foto_perfil_url = url;
            return true;
        });
    if (!foto) return;
    const preview = document.getElementById('editInsFotoPreview');
    preview.src = foto;
    preview.classList.remove('hidden');
    if (typeof renderizarTablaInscritos === 'function') renderizarTablaInscritos();
}

function cerrarSesionCapitanPortal(volverInicio = true) {
    const token = tokenCapitanPortal;
    tokenCapitanPortal = null;
    ciCapitanPortal = null;
    idCapitanPortal = null;
    miembrosEquipoCapitan = [];
    actividadesCapitan = [];
    bloquearModulosRegularesCapitan(false);
    document.getElementById('formCambiarPasswordCapitan')?.classList.add('hidden');
    document.getElementById('contenidoPortalCapitan')?.classList.add('hidden');
    document.getElementById('resumenFinanzasPortal')?.classList.remove('hidden');
    document.getElementById('nuevaPasswordCapitan').value = '';
    document.getElementById('confirmarPasswordCapitan').value = '';
    if (token) {
        db.rpc('jc_capitan_cerrar_sesion', { p_token: token }).then(({ error }) => {
            if (error) console.error('Error cerrando sesión de capitán:', error);
        });
    }
    document.getElementById('secPortalCapitan')?.classList.add('hidden');
    document.getElementById('secCronogramaPublico')?.classList.remove('hidden');
    if (volverInicio) regresarInicio();
}

if (document.getElementById('secCronogramaPublico')) cargarCronogramaPublico();

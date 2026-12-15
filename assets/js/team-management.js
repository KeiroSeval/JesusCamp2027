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
    genero: 'Género',
    edad: 'Edad'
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
let logosEquiposAdmin = [];
let personasEquipoAdminSeleccionadas = new Set();
let vistaEquipoCapitan = 'tarjetas';
let sancionesDiariasAdminGlobal = [];
let seleccionSancionesDiariasAdmin = new Set();
let cronogramaAdminGlobal = [];
let puedeEditarCronograma = false;
let configuracionCronogramaVisible = true;
let puedeConfigurarCronograma = false;
let modoSoloCronogramaAdmin = false;
let modoSoloCronogramaPortal = false;
let importacionCronogramaPendiente = [];
let importacionRosterPendiente = [];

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

function inicializarAdministracionEquipos() {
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
    document.getElementById('btnImportarRoster').classList.toggle('hidden', !puedeParticipantes);
    document.getElementById('navCronograma').style.display = puedeCronograma ? 'block' : 'none';
    document.getElementById('resumenCapitanesConfigurados').classList.toggle('hidden', !puedeCapitanes);
    document.getElementById('seccionGestionEquiposAdmin').classList.toggle('hidden', !puedeCapitanes);
    document.getElementById('seccionLogosEquiposAdmin').classList.toggle('hidden', !puedeCapitanes);
    document.getElementById('seccionConfigDatosCapitan').classList.toggle('hidden', !puedeConfigurarCampos);
    document.getElementById('seccionGestionCapitanes').classList.toggle('hidden', !puedeCapitanes);

    const tareas = [cargarCronogramaAdmin()];
    if (puedeCapitanes) tareas.push(cargarCapitanesAdmin());
    if (puedeCapitanes) tareas.push(cargarLogosEquiposAdmin());
    if (puedeConfigurarCampos) tareas.push(cargarConfiguracionCapitanes());
    if (puedeParticipantes) tareas.push(cargarActividadesAdminRoster());
    return Promise.all(tareas);
}

async function cargarCapitanesAdmin() {
    const estadoResumen = document.getElementById('estadoResumenCapitanes');
    if (estadoResumen) estadoResumen.textContent = 'Actualizando capitanes configurados...';
    try {
        const datos = await llamarAdminRPC('jc_admin_listar_capitanes', {});
        capitanesAdminGlobal = Array.isArray(datos) ? datos : [];
        const idsCampamentistas = new Set(capitanesAdminGlobal
            .filter(inscrito => !inscrito.es_staff)
            .map(inscrito => String(inscrito.id)));
        personasEquipoAdminSeleccionadas = new Set([...personasEquipoAdminSeleccionadas]
            .filter(id => idsCampamentistas.has(id)));
        renderizarResumenCapitanesAdmin();
        renderizarListaPersonasEquipoAdmin();
        renderizarGestorLogosEquiposAdmin();
        filtrarCapitanesAdmin();
    } catch (error) {
        console.error('Error cargando capitanes:', error);
        if (estadoResumen) estadoResumen.textContent = `No se pudieron cargar los capitanes: ${error.message}`;
        mostrarEstadoGestion('estadoCapitanesAdmin', `No se pudieron cargar los capitanes: ${error.message}`, true);
    }
}

function renderizarResumenCapitanesAdmin() {
    const contenedor = document.getElementById('listaCapitanesConfigurados');
    const contador = document.getElementById('cantidadCapitanesConfigurados');
    const estado = document.getElementById('estadoResumenCapitanes');
    if (!contenedor || !contador || !estado) return;

    const capitanes = capitanesAdminGlobal.filter(inscrito => inscrito.es_capitan);
    contador.textContent = String(capitanes.length);
    estado.textContent = capitanes.length
        ? `${capitanes.length} persona(s) configurada(s) como capitán.`
        : 'Todavía no hay capitanes configurados.';
    contenedor.innerHTML = capitanes.length ? capitanes.map(inscrito => {
        const habilitado = Boolean(inscrito.capitan_activo);
        const genero = inscrito.genero === 'varon' ? 'Varón' : inscrito.genero === 'mujer' ? 'Mujer' : 'Género sin registrar';
        return `<article class="flex items-start justify-between gap-3 rounded-xl border border-gray-200 bg-gray-50 p-3">
            <div class="min-w-0">
                <p class="truncate text-sm font-bold text-gray-900">${escaparHtml(inscrito.nombre_completo)}</p>
                <p class="mt-1 text-xs text-gray-600">${escaparHtml(inscrito.equipo || 'Sin asignar')} · ${genero}</p>
            </div>
            <span class="shrink-0 rounded-full px-2.5 py-1 text-[10px] font-bold ${habilitado ? 'bg-green-100 text-green-800' : 'bg-gray-200 text-gray-700'}">
                ${habilitado ? 'Activo' : 'Desactivado'}
            </span>
        </article>`;
    }).join('') : '<p class="rounded-xl border border-dashed border-gray-300 p-4 text-xs text-gray-500 sm:col-span-2 xl:col-span-3">Los capitanes asignados aparecerán aquí.</p>';
}

function personasFiltradasEquipoAdmin() {
    const consulta = normalizarTextoFiltroCapitan(document.getElementById('filtroPersonaEquipoAdmin')?.value);
    const equipo = document.getElementById('filtroEquipoActualAdmin')?.value || '';
    return capitanesAdminGlobal.filter(inscrito => !inscrito.es_staff).filter(inscrito => {
        if (equipo && String(inscrito.equipo || 'Sin Asignar') !== equipo) return false;
        const valores = [inscrito.nombre_completo, inscrito.equipo, inscrito.genero]
            .map(valor => normalizarTextoFiltroCapitan(valor))
            .join(' ');
        return !consulta || valores.includes(consulta);
    });
}

function actualizarContadorSeleccionEquipoAdmin() {
    const contador = document.getElementById('cantidadSeleccionadosEquipoAdmin');
    if (contador) contador.textContent = String(personasEquipoAdminSeleccionadas.size);
}

function renderizarListaPersonasEquipoAdmin() {
    const contenedor = document.getElementById('listaPersonasEquipoAdmin');
    if (!contenedor) return;

    const campamentistas = capitanesAdminGlobal.filter(inscrito => !inscrito.es_staff);
    const equipos = [...new Set(campamentistas.map(inscrito => String(inscrito.equipo || 'Sin Asignar').trim()))]
        .filter(Boolean)
        .sort((a, b) => a.localeCompare(b, 'es'));
    const filtroEquipo = document.getElementById('filtroEquipoActualAdmin');
    const equipoSeleccionado = filtroEquipo?.value || '';
    if (filtroEquipo) {
        const opciones = [['', 'Todos los equipos'], ...equipos.map(equipo => [equipo, equipo])];
        const opcionesActuales = [...filtroEquipo.options];
        const mismasOpciones = opcionesActuales.length === opciones.length &&
            opciones.every(([valor], index) => opcionesActuales[index].value === valor);
        if (!mismasOpciones) {
            filtroEquipo.replaceChildren(...opciones.map(([valor, etiqueta]) => new Option(etiqueta, valor)));
        }
        filtroEquipo.value = equipos.includes(equipoSeleccionado) ? equipoSeleccionado : '';
    }

    const selectorDestino = document.getElementById('destinoEquipoAdmin');
    const destinoSeleccionado = selectorDestino?.value || '';
    if (selectorDestino) {
        const equiposDestino = equipos.filter(equipo => equipo !== 'Sin Asignar');
        const opciones = [['', 'Selecciona un equipo'], ...equiposDestino.map(equipo => [equipo, equipo]), ['__nuevo__', '+ Crear equipo nuevo']];
        const opcionesActuales = [...selectorDestino.options];
        const mismasOpciones = opcionesActuales.length === opciones.length &&
            opciones.every(([valor], index) => opcionesActuales[index].value === valor);
        if (!mismasOpciones) {
            selectorDestino.replaceChildren(...opciones.map(([valor, etiqueta]) => new Option(etiqueta, valor)));
        }
        selectorDestino.value = [...equipos, '__nuevo__'].includes(destinoSeleccionado) ? destinoSeleccionado : '';
        actualizarDestinoEquipoAdmin();
    }

    const personas = personasFiltradasEquipoAdmin();
    const estado = document.getElementById('estadoListaPersonasEquipoAdmin');
    if (estado) estado.textContent = `${personas.length} persona(s) disponibles`;
    actualizarContadorSeleccionEquipoAdmin();
    contenedor.innerHTML = personas.length ? personas.map(inscrito => `
        <label class="flex cursor-pointer items-start gap-3 rounded-xl border border-gray-200 bg-white p-3 transition hover:border-indigo-300 hover:bg-indigo-50/40">
            <input type="checkbox" data-equipo-inscrito-id="${escaparHtml(inscrito.id)}" class="mt-1 h-4 w-4 accent-indigo-700" ${personasEquipoAdminSeleccionadas.has(String(inscrito.id)) ? 'checked' : ''}>
            <span class="min-w-0 flex-1">
                <span class="block truncate text-sm font-bold text-gray-900">${escaparHtml(inscrito.nombre_completo || 'Sin nombre')}</span>
                <span class="mt-1 block text-xs text-gray-600">${escaparHtml(inscrito.equipo || 'Sin Asignar')} · ${inscrito.genero === 'varon' ? 'Varón' : inscrito.genero === 'mujer' ? 'Mujer' : 'Género sin registrar'}</span>
            </span>
            ${inscrito.es_capitan ? '<span class="shrink-0 rounded-full bg-indigo-100 px-2 py-1 text-[10px] font-bold text-indigo-800"><i class="fa-solid fa-user-tie mr-1" aria-hidden="true"></i>Capitán</span>' : ''}
        </label>`).join('') : '<p class="rounded-lg bg-gray-50 p-4 text-xs text-gray-500">No hay campamentistas que coincidan con esta búsqueda.</p>';

    contenedor.querySelectorAll('[data-equipo-inscrito-id]').forEach(checkbox => {
        checkbox.addEventListener('change', () => {
            const id = String(checkbox.dataset.equipoInscritoId);
            if (checkbox.checked) personasEquipoAdminSeleccionadas.add(id);
            else personasEquipoAdminSeleccionadas.delete(id);
            actualizarContadorSeleccionEquipoAdmin();
        });
    });
}

function seleccionarPersonasEquipoAdmin() {
    personasFiltradasEquipoAdmin().forEach(inscrito => personasEquipoAdminSeleccionadas.add(String(inscrito.id)));
    renderizarListaPersonasEquipoAdmin();
}

function limpiarSeleccionEquipoAdmin() {
    personasEquipoAdminSeleccionadas.clear();
    renderizarListaPersonasEquipoAdmin();
}

async function moverSeleccionEquipoAdmin() {
    if (!permisosAdmin.capitanes && adminSesion?.roles?.nombre !== 'SuperAdmin' && adminSesion?.rol_id) {
        mostrarEstadoGestion('estadoGestionEquiposAdmin', 'No tienes permiso para administrar equipos.', true);
        return;
    }
    const ids = [...personasEquipoAdminSeleccionadas];
    const selectorDestino = document.getElementById('destinoEquipoAdmin');
    const equipo = selectorDestino.value === '__nuevo__'
        ? document.getElementById('nuevoEquipoDestinoAdmin').value.trim()
        : selectorDestino.value.trim();
    if (!ids.length) {
        mostrarEstadoGestion('estadoGestionEquiposAdmin', 'Selecciona al menos una persona.', true);
        return;
    }
    if (!equipo) {
        mostrarEstadoGestion('estadoGestionEquiposAdmin', 'Selecciona un equipo o escribe el nombre del nuevo equipo.', true);
        (selectorDestino.value === '__nuevo__'
            ? document.getElementById('nuevoEquipoDestinoAdmin')
            : selectorDestino).focus();
        return;
    }
    if (equipo.toLocaleLowerCase('es') === 'sin asignar' &&
        capitanesAdminGlobal.some(inscrito => ids.includes(String(inscrito.id)) && inscrito.es_capitan)) {
        mostrarEstadoGestion('estadoGestionEquiposAdmin', 'Desactiva el rol de capitán antes de quitar a esa persona de su equipo.', true);
        return;
    }
    if (!confirm(`¿Asignar ${ids.length} persona(s) al equipo "${equipo}"?`)) return;

    const boton = document.querySelector('#seccionGestionEquiposAdmin button[onclick="moverSeleccionEquipoAdmin()"]');
    if (boton) boton.disabled = true;
    try {
        const cantidad = Number(await llamarAdminRPC('jc_admin_asignar_equipo', {
            p_inscritos_ids: ids,
            p_equipo: equipo
        }));
        personasEquipoAdminSeleccionadas.clear();
        selectorDestino.value = '';
        document.getElementById('nuevoEquipoDestinoAdmin').value = '';
        actualizarDestinoEquipoAdmin();
        mostrarEstadoGestion('estadoGestionEquiposAdmin',
            cantidad ? `${cantidad} persona(s) asignada(s) al equipo ${equipo}.` : 'Las personas seleccionadas ya pertenecen a ese equipo.');
        await cargarCapitanesAdmin();
    } catch (error) {
        console.error('Error asignando campamentistas al equipo:', error);
        mostrarEstadoGestion('estadoGestionEquiposAdmin', `No se pudo actualizar el equipo: ${error.message}`, true);
    } finally {
        if (boton) boton.disabled = false;
    }
}

function actualizarDestinoEquipoAdmin() {
    const selector = document.getElementById('destinoEquipoAdmin');
    const campoNuevo = document.getElementById('campoNuevoEquipoDestinoAdmin');
    const esNuevo = selector?.value === '__nuevo__';
    campoNuevo?.classList.toggle('hidden', !esNuevo);
}

async function cargarLogosEquiposAdmin() {
    try {
        const datos = await llamarAdminRPC('jc_admin_listar_logos_equipos', {});
        logosEquiposAdmin = Array.isArray(datos) ? datos : [];
        renderizarGestorLogosEquiposAdmin();
    } catch (error) {
        console.error('Error cargando logos de equipos:', error);
        mostrarEstadoGestion('estadoLogoEquipoAdmin', `No se pudieron cargar los logos: ${error.message}`, true);
    }
}

function renderizarGestorLogosEquiposAdmin() {
    const selector = document.getElementById('equipoLogoAdmin');
    if (!selector) return;
    const seleccionado = selector.value;
    const equipos = [...new Set([
        ...capitanesAdminGlobal.filter(persona => !persona.es_staff)
            .map(persona => String(persona.equipo || '').trim()),
        ...logosEquiposAdmin.map(item => String(item.equipo || '').trim())
    ].filter(equipo => equipo && equipo !== 'Sin Asignar'))]
        .sort((a, b) => a.localeCompare(b, 'es'));
    selector.innerHTML = '<option value="">Selecciona un equipo</option>' +
        equipos.map(equipo => `<option value="${escaparHtml(equipo)}">${escaparHtml(equipo)}</option>`).join('');
    selector.value = equipos.includes(seleccionado) ? seleccionado : '';
    actualizarPreviewLogoEquipoAdmin();
}

function actualizarPreviewLogoEquipoAdmin() {
    const equipo = document.getElementById('equipoLogoAdmin')?.value || '';
    const logo = logosEquiposAdmin.find(item => item.equipo === equipo);
    const url = urlArchivoSegura(logo?.logo_url);
    const imagen = document.getElementById('previewLogoEquipoAdmin');
    const icono = document.getElementById('iconoPreviewLogoEquipoAdmin');
    if (imagen) {
        if (url) imagen.src = url;
        else imagen.removeAttribute('src');
        imagen.classList.toggle('hidden', !url);
    }
    icono?.classList.toggle('hidden', Boolean(url));
}

async function guardarLogoEquipoAdmin() {
    if (!permisosAdmin.capitanes && adminSesion?.roles?.nombre !== 'SuperAdmin' && adminSesion?.rol_id) {
        mostrarEstadoGestion('estadoLogoEquipoAdmin', 'No tienes permiso para administrar equipos.', true);
        return;
    }
    const equipo = document.getElementById('equipoLogoAdmin')?.value;
    if (!equipo) {
        mostrarEstadoGestion('estadoLogoEquipoAdmin', 'Selecciona un equipo.', true);
        return;
    }
    const boton = document.getElementById('btnGuardarLogoEquipoAdmin');
    boton.disabled = true;
    try {
        const segmentoEquipo = equipo.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
            .toLocaleLowerCase('es').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'equipo';
        const logoUrl = await subirFotoArchivo(
            'archivoLogoEquipoAdmin',
            'estadoLogoEquipoAdmin',
            `administradores/${adminSesion.id}/equipos/${segmentoEquipo}`,
            async url => {
                await llamarAdminRPC('jc_admin_guardar_logo_equipo', {
                    p_equipo: equipo,
                    p_logo_url: url
                });
                return true;
            }
        );
        if (!logoUrl) return;
        const logoExistente = logosEquiposAdmin.find(item => item.equipo === equipo);
        if (logoExistente) logoExistente.logo_url = logoUrl;
        else logosEquiposAdmin.push({ equipo, logo_url: logoUrl });
        actualizarPreviewLogoEquipoAdmin();
        mostrarEstadoGestion('estadoLogoEquipoAdmin', `Logo de ${equipo} actualizado.`);
    } catch (error) {
        console.error('Error guardando logo de equipo:', error);
        mostrarEstadoGestion('estadoLogoEquipoAdmin', `No se pudo guardar el logo: ${error.message}`, true);
    } finally {
        boton.disabled = false;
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
            ${inscrito.es_capitan ? `<button type="button" data-reset-capitan="${escaparHtml(inscrito.id)}" class="rounded-lg bg-yellow-100 px-3 py-2 text-xs font-bold text-yellow-900">Restablecer contraseña</button>` : ''}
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
                    ? 'Capitán asignado. Ingresará con la contraseña global de su cuenta.'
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
            if (!confirm('¿Restablecer la contraseña compartida al C.I. y exigir el cambio en el próximo ingreso? El cambio también afecta los otros accesos de esta cuenta.')) return;
            button.disabled = true;
            try {
                await llamarAdminRPC('jc_admin_restablecer_password_inscrito', {
                    p_inscrito_id: button.dataset.resetCapitan
                });
                mostrarEstadoGestion('estadoCapitanesAdmin', 'Contraseña compartida restablecida al C.I.; deberá cambiarla al iniciar sesión.');
                await cargarCapitanesAdmin();
            } catch (error) {
                console.error('Error restableciendo contraseña de capitán:', error);
                button.disabled = false;
                mostrarEstadoGestion('estadoCapitanesAdmin', error.message, true);
            }
        });
    });
}

function renderizarCamposVisiblesCapitan(campos) {
    const lista = document.getElementById('listaCamposVisiblesCapitan');
    if (!lista) return;
    const visibles = [...new Set(['nombre_completo', ...(Array.isArray(campos) ? campos : [])])]
        .filter(campo => typeof campo === 'string' && !campoNoConfigurableCapitan(campo));
    lista.innerHTML = visibles.map(campo => `
        <li class="flex items-center gap-2 rounded-lg border border-gray-200 bg-white px-3 py-2">
            <i class="fa-solid fa-circle-check text-indigo-600" aria-hidden="true"></i>
            <span>${escaparHtml(etiquetaCampoCapitan(campo))}</span>
        </li>`).join('');
}

async function cargarConfiguracionCapitanes() {
    const contenedor = document.getElementById('camposVisiblesCapitan');
    if (!contenedor) return;
    contenedor.innerHTML = '<p class="text-xs text-gray-500">Cargando campos disponibles...</p>';
    try {
        const configuracion = await llamarAdminRPC('jc_admin_config_capitan', {});
        const seleccionados = Array.isArray(configuracion?.campos_visibles)
            ? configuracion.campos_visibles
            : ['nombre_completo', 'foto_perfil_url'];
        const camposDisponibles = (configuracion?.campos_disponibles || [])
            .filter(campo => typeof campo === 'string' && campo !== 'nombre_completo' &&
                !campoNoConfigurableCapitan(campo));
        renderizarCamposVisiblesCapitan(seleccionados.filter(campo =>
            campo === 'nombre_completo' || camposDisponibles.includes(campo)));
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
        renderizarCamposVisiblesCapitan(campos);
        document.getElementById('editarCamposCapitan').open = false;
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
        ? '<option value="">Selecciona una actividad</option>' +
            actividadesAdminRoster.map(actividad => `<option value="${escaparHtml(actividad.id)}">${escaparHtml(actividad.nombre)} · ${escaparHtml(actividad.fecha_realizacion ? formatearFechaDDMMYYYY(actividad.fecha_realizacion) : 'Sin fecha')}</option>`).join('')
        : '<option value="">No hay actividades</option>';

    const equipos = [...new Set(actividadesAdminRoster.flatMap(actividad => actividad.equipos || []))]
        .filter(equipo => equipo && equipo !== 'Sin Asignar')
        .sort((a, b) => a.localeCompare(b, 'es'));
    const equipoSelect = document.getElementById('adminEquipoRoster');
    equipoSelect.innerHTML = equipos.length
        ? '<option value="">Selecciona un equipo</option>' +
            equipos.map(equipo => `<option value="${escaparHtml(equipo)}">${escaparHtml(equipo)}</option>`).join('')
        : '<option value="">No hay equipos disponibles</option>';
    const fechaSancionSelect = document.getElementById('adminFechaSancion');
    const fechas = [...new Set(actividadesAdminRoster.map(actividad => actividad.fecha_realizacion).filter(Boolean))].sort();
    const fechaSeleccionada = fechaSancionSelect.value;
    fechaSancionSelect.innerHTML = fechas.length
        ? '<option value="">Selecciona un día</option>' +
            fechas.map(fecha => `<option value="${escaparHtml(fecha)}">${escaparHtml(formatearFechaDDMMYYYY(fecha))}</option>`).join('')
        : '<option value="">No hay fechas disponibles</option>';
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
    const actividades = actividadesAdminRoster.map(actividad => {
        const equipos = (actividad.equipos || []).filter(equipo => equipo !== 'Sin Asignar').map(equipo => {
            const participantes = rosterAdminGlobal.filter(row =>
                String(row.actividad_id) === String(actividad.id) && row.equipo === equipo
            );
            const minimo = minimoParticipantesActividad(actividad);
            const completo = participantes.length >= minimo;
            return `<details class="portal-details rounded-lg border bg-white">
                <summary class="flex flex-wrap items-center justify-between gap-2 px-3 py-3 text-xs">
                    <span class="font-bold text-gray-800">${escaparHtml(equipo)}</span>
                    <span class="${completo ? 'text-green-700' : 'font-bold text-red-700'}">${participantes.length}/${minimo} mínimo</span>
                </summary>
                <div class="border-t px-3 py-2 text-xs ${completo ? 'text-gray-700' : 'font-bold text-red-700'}">
                    ${participantes.length ? participantes.map(row => escaparHtml(row.nombre_completo)).join(', ') : 'Falta asignar participantes.'}
                </div>
            </details>`;
        });
        return `<details class="portal-details rounded-xl border border-indigo-200 bg-indigo-50">
            <summary class="cursor-pointer px-4 py-3 text-xs">
                <span class="block font-bold text-indigo-950">${escaparHtml(actividad.nombre)}</span>
                <span class="mt-1 block text-gray-600">${escaparHtml(formatearFechaDDMMYYYY(actividad.fecha_realizacion))} · ${equipos.length} equipo(s)</span>
            </summary>
            <div class="grid grid-cols-1 gap-2 border-t border-indigo-200 p-3 sm:grid-cols-2">${equipos.join('') || '<p class="text-xs text-gray-500">No hay equipos asignados.</p>'}</div>
        </details>`;
    });
    contenedor.innerHTML = actividades.length ? actividades.join('') : '<p class="text-xs text-gray-500">No hay actividad/equipo configurado.</p>';
}

function exportarRosterCsv() {
    const inscritosPorId = new Map((listaInscritosGlobal || []).map(persona => [String(persona.id), persona]));
    const actividadPorId = new Map(actividadesAdminRoster.map(actividad => [String(actividad.id), actividad]));
    const filas = rosterAdminGlobal.map(row => {
        const actividad = actividadPorId.get(String(row.actividad_id));
        const inscrito = inscritosPorId.get(String(row.inscrito_id));
        return {
            actividad: actividad?.nombre || row.actividad_id,
            equipo: row.equipo,
            ci: inscrito?.ci || '',
            nombre_completo: row.nombre_completo || inscrito?.nombre_completo || ''
        };
    });
    descargarCsv('participantes-por-actividad-jesus-camp-2027.csv',
        ['actividad', 'equipo', 'ci', 'nombre_completo'], filas);
}

function importarRosterCsv(archivo) {
    if (!archivo) return;
    if (!tienePermisoAdmin('participantes') && !tienePermisoAdmin('competencias')) {
        mostrarEstadoGestion('estadoRosterAdmin', 'No tienes permiso para importar listas de participantes.', true);
        document.getElementById('archivoImportarRoster').value = '';
        return;
    }
    archivo.text().then(texto => {
        const filas = analizarCsv(texto);
        const actividadesPorNombre = new Map(actividadesAdminRoster.map(actividad => [
            actividad.nombre.trim().toLocaleLowerCase('es'), actividad
        ]));
        const personasPorCi = new Map((listaInscritosGlobal || []).map(persona => [
            String(persona.ci || '').trim().toLocaleLowerCase('es'), persona
        ]));
        const grupos = new Map();
        const errores = [];
        filas.forEach(({ numero, datos }) => {
            const actividad = actividadesPorNombre.get((datos.actividad || '').trim().toLocaleLowerCase('es')) ||
                actividadesAdminRoster.find(item => String(item.id) === datos.actividad);
            const equipo = (datos.equipo || '').trim();
            const persona = personasPorCi.get((datos.ci || '').trim().toLocaleLowerCase('es'));
            if (!actividad || !actividad.fecha_realizacion || !equipo || !persona || persona.es_staff || persona.equipo !== equipo ||
                !(actividad.equipos || []).includes(equipo)) {
                errores.push(`Fila ${numero}: actividad, equipo o C.I. inválidos; verifica que el inscrito pertenezca al equipo.`);
                return;
            }
            const clave = `${actividad.id}\u0000${equipo}`;
            if (!grupos.has(clave)) grupos.set(clave, { actividad, equipo, ids: [], nombres: [] });
            const grupo = grupos.get(clave);
            if (grupo.ids.includes(String(persona.id))) {
                errores.push(`Fila ${numero}: el inscrito aparece duplicado en su lista.`);
                return;
            }
            grupo.ids.push(String(persona.id));
            grupo.nombres.push(persona.nombre_completo);
        });
        for (const grupo of grupos.values()) {
            if (grupo.ids.length < minimoParticipantesActividad(grupo.actividad)) {
                errores.push(`${grupo.actividad.nombre} · ${grupo.equipo}: faltan participantes para cumplir el mínimo.`);
            }
        }
        importacionRosterPendiente = errores.length ? [] : [...grupos.values()];
        const resumen = errores.length
            ? errores.join(' ')
            : `${grupos.size} lista(s) válida(s). Importar reemplazará la selección completa de cada actividad/equipo incluido.`;
        mostrarEstadoGestion('estadoRosterAdmin', resumen, errores.length > 0);
        if (!errores.length && grupos.size && confirm(`${resumen} ¿Continuar?`)) {
            aplicarImportacionRoster();
        }
    }).catch(error => {
        console.error('Error leyendo CSV de participantes:', error);
        mostrarEstadoGestion('estadoRosterAdmin', `No se pudo leer el CSV: ${error.message}`, true);
    }).finally(() => {
        document.getElementById('archivoImportarRoster').value = '';
    });
}

async function aplicarImportacionRoster() {
    let guardadas = 0;
    try {
        for (const grupo of importacionRosterPendiente) {
            await llamarAdminRPC('jc_admin_guardar_participantes', {
                p_actividad_id: String(grupo.actividad.id),
                p_equipo: grupo.equipo,
                p_inscritos_ids: grupo.ids
            });
            rosterAdminGlobal = rosterAdminGlobal.filter(row =>
                !(String(row.actividad_id) === String(grupo.actividad.id) && row.equipo === grupo.equipo)
            ).concat(grupo.ids.map((id, indice) => ({
                actividad_id: grupo.actividad.id,
                inscrito_id: id,
                equipo: grupo.equipo,
                nombre_completo: grupo.nombres[indice]
            })));
            guardadas++;
        }
        await registrarLogAuditoria('Importación CSV', 'Participantes', `Actualizó ${guardadas} lista(s) de actividad/equipo.`);
        importacionRosterPendiente = [];
        renderizarResumenRosterAdmin();
        renderizarRosterAdmin();
        mostrarEstadoGestion('estadoRosterAdmin', `${guardadas} lista(s) importada(s).`);
    } catch (error) {
        console.error('Importación parcial de listas:', error);
        mostrarEstadoGestion('estadoRosterAdmin', `Importación detenida tras ${guardadas} lista(s): ${error.message}`, true);
    }
}

function personasParaControlDiario(fecha) {
    const actividades = actividadesAdminRoster.filter(actividad => actividad.fecha_realizacion === fecha);
    const equipos = [...new Set(actividades.flatMap(actividad => actividad.equipos || []))]
        .filter(equipo => equipo && equipo !== 'Sin Asignar');
    const participantes = new Set();
    actividades.forEach(actividad => {
        const equiposActividad = new Set(actividad.equipos || []);
        rosterAdminGlobal.forEach(row => {
            if (String(row.actividad_id) === String(actividad.id) && equiposActividad.has(row.equipo)) {
                participantes.add(`${row.equipo}\u0000${row.inscrito_id}`);
            }
        });
    });
    return equipos.flatMap(equipo => (listaInscritosGlobal || [])
        .filter(persona => !persona.es_staff && persona.equipo === equipo)
        .map(persona => ({
            ...persona,
            equipo,
            apareceEnLista: participantes.has(`${equipo}\u0000${persona.id}`)
        })))
        .sort((a, b) => a.equipo.localeCompare(b.equipo, 'es') ||
            a.nombre_completo.localeCompare(b.nombre_completo, 'es'));
}

function renderizarSancionesDiariasAdmin() {
    const candidatos = document.getElementById('listaAusenciasDiarias');
    const registradas = document.getElementById('listaSancionesDiariasAdmin');
    if (!candidatos || !registradas) return;
    const fecha = document.getElementById('adminFechaSancion')?.value;
    if (!fecha) {
        candidatos.innerHTML = '<p class="text-xs text-gray-500">No hay actividades con fecha configurada.</p>';
        registradas.innerHTML = '<p class="text-xs text-gray-500">Selecciona un día para consultar sanciones.</p>';
        const resumen = document.getElementById('resumenCandidatosSancionDiaria');
        if (resumen) resumen.textContent = '';
        return;
    }

    const filtro = document.getElementById('filtroParticipacionDiaria')?.value || 'ausentes';
    const busqueda = normalizarBusquedaEquipo(document.getElementById('busquedaSancionDiaria')?.value);
    const personasDia = personasParaControlDiario(fecha);
    const personasAusentes = personasDia.filter(persona => !persona.apareceEnLista);
    const baseFiltrada = filtro === 'todos' ? personasDia : personasAusentes;
    const personasVisibles = baseFiltrada.filter(persona =>
        !busqueda || normalizarBusquedaEquipo(`${persona.nombre_completo} ${persona.equipo}`).includes(busqueda)
    );
    const resumen = document.getElementById('resumenCandidatosSancionDiaria');
    if (resumen) {
        resumen.textContent = `${personasVisibles.length} de ${baseFiltrada.length} mostrados · ${personasAusentes.length} sin aparecer en listas · ${seleccionSancionesDiariasAdmin.size} seleccionados`;
    }
    let mensajeVacio = 'No hay personas que coincidan con el filtro.';
    if (!busqueda && filtro !== 'todos' && !personasAusentes.length) {
        mensajeVacio = 'Todos los campamentistas de los equipos participantes aparecen en al menos una lista. Usa “Todos” para marcar una ausencia real.';
    } else if (!busqueda && !personasDia.length) {
        mensajeVacio = 'No hay campamentistas en equipos con actividades ese día.';
    }
    candidatos.innerHTML = personasVisibles.length ? personasVisibles.map(persona => `
        <label class="flex items-center gap-2 rounded-lg border bg-white p-2 text-xs">
            <input type="checkbox" data-sancion-diaria="${escaparHtml(persona.id)}" onchange="actualizarSeleccionSancionDiaria(this)" ${seleccionSancionesDiariasAdmin.has(String(persona.id)) ? 'checked' : ''}>
            <span class="min-w-0 flex-1"><span class="block truncate font-semibold">${escaparHtml(persona.nombre_completo)}</span>
            <span class="text-gray-500">${escaparHtml(persona.equipo)}</span></span>
            <span class="shrink-0 rounded-full px-2 py-1 text-[10px] font-bold ${persona.apareceEnLista ? 'bg-blue-100 text-blue-800' : 'bg-amber-100 text-amber-800'}">${persona.apareceEnLista ? 'En lista' : 'Sin lista'}</span>
        </label>`).join('') : `<p class="text-xs ${!busqueda && filtro !== 'todos' && !personasAusentes.length ? 'text-green-700' : 'text-gray-500'}">${escaparHtml(mensajeVacio)}</p>`;
    registradas.innerHTML = sancionesDiariasAdminGlobal.length ? sancionesDiariasAdminGlobal.map(item => `
        <div class="flex items-center justify-between gap-2 rounded-lg border bg-white p-2 text-xs">
            <span><strong>${escaparHtml(item.nombre_persona)}</strong> · ${escaparHtml(item.equipo)}</span>
            <span class="font-bold text-rose-700">−${Number(item.puntos_negativos).toLocaleString('es')} pts</span>
        </div>`).join('') : '<p class="text-xs text-gray-500">No hay sanciones registradas para este día.</p>';
    if (sancionesDiariasAdminGlobal.length) {
        document.getElementById('puntosSancionDiaria').value = sancionesDiariasAdminGlobal[0].puntos_negativos;
    }
}

function actualizarSeleccionSancionDiaria(checkbox) {
    const inscritoId = String(checkbox.dataset.sancionDiaria);
    if (checkbox.checked) seleccionSancionesDiariasAdmin.add(inscritoId);
    else seleccionSancionesDiariasAdmin.delete(inscritoId);
    renderizarSancionesDiariasAdmin();
}

async function cargarSancionesDiariasAdmin() {
    const fecha = document.getElementById('adminFechaSancion')?.value;
    sancionesDiariasAdminGlobal = [];
    seleccionSancionesDiariasAdmin = new Set();
    document.getElementById('puntosSancionDiaria').value = '5';
    document.getElementById('estadoSancionesDiarias').textContent = '';
    if (!fecha) {
        renderizarSancionesDiariasAdmin();
        return;
    }
    renderizarSancionesDiariasAdmin();
    try {
        const items = await llamarAdminRPC('jc_admin_sanciones_diarias', { p_fecha: fecha });
        sancionesDiariasAdminGlobal = Array.isArray(items) ? items : [];
        seleccionSancionesDiariasAdmin = new Set(sancionesDiariasAdminGlobal.map(item => String(item.inscrito_id)));
        renderizarSancionesDiariasAdmin();
    } catch (error) {
        console.error('Error cargando sanciones diarias:', error);
        mostrarEstadoGestion('estadoSancionesDiarias', `No se pudieron cargar las sanciones: ${error.message}`, true);
    }
}

async function guardarSancionesDiariasAdmin() {
    const fecha = document.getElementById('adminFechaSancion')?.value;
    const puntos = Number(document.getElementById('puntosSancionDiaria')?.value);
    const ids = [...seleccionSancionesDiariasAdmin];
    if (!fecha || !Number.isFinite(puntos) || puntos < 0) {
        mostrarEstadoGestion('estadoSancionesDiarias', 'Selecciona un día e ingresa un descuento válido (0 o más).', true);
        return;
    }
    if (!confirm('Se guardará la selección completa de este día, incluidas las personas fuera del filtro o la búsqueda. Las personas desmarcadas dejarán de tener esta sanción. ¿Continuar?')) return;
    try {
        const cantidad = await llamarAdminRPC('jc_admin_guardar_sanciones_diarias', {
            p_fecha: fecha,
            p_inscritos_ids: ids,
            p_puntos_por_persona: puntos
        });
        await registrarLogAuditoria(
            'Sanciones diarias actualizadas',
            'Competencias',
            `Registró ${cantidad} sanción(es) para ${formatearFechaDDMMYYYY(fecha)}, con ${puntos} puntos por persona.`
        );
        mostrarEstadoGestion('estadoSancionesDiarias', `${cantidad} sanción(es) registradas para ${formatearFechaDDMMYYYY(fecha)}.`);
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
        configuracionCronogramaVisible = configuracion.visible_portal !== false;
        modoSoloCronogramaAdmin = configuracion.solo_cronograma === true;
        document.getElementById('cronogramaVisiblePortal').checked = configuracionCronogramaVisible;
        document.getElementById('modoSoloCronogramaPortal').checked = modoSoloCronogramaAdmin;
        if (!puedeEditarCronograma) document.getElementById('formCronograma').classList.add('hidden');
        document.getElementById('btnAgregarActividadCronograma').classList.toggle('hidden', !puedeEditarCronograma);
        document.getElementById('btnImportarCronograma').classList.toggle('hidden', !puedeEditarCronograma);
        document.getElementById('cronogramaVisiblePortal').disabled = !puedeConfigurarCronograma;
        document.getElementById('modoSoloCronogramaPortal').disabled = !puedeConfigurarCronograma;
    } else {
        puedeEditarCronograma = false;
        puedeConfigurarCronograma = false;
        console.info('Cronograma en modo lectura para esta cuenta administrativa:', respuesta.error.message);
        document.getElementById('formCronograma').classList.add('hidden');
        document.getElementById('btnAgregarActividadCronograma').classList.add('hidden');
        document.getElementById('btnImportarCronograma').classList.add('hidden');
        document.getElementById('cronogramaVisiblePortal').disabled = true;
        document.getElementById('modoSoloCronogramaPortal').disabled = true;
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

function renderizarCronogramaAdmin() {
    const contenedor = document.getElementById('listaCronogramaAdmin');
    if (!contenedor) return;
    contenedor.innerHTML = cronogramaAdminGlobal.length ? cronogramaAdminGlobal.map(item => `
        <details class="rounded-xl border bg-white">
            <summary class="cursor-pointer p-3">
                <span class="font-bold text-gray-900">${escaparHtml(item.titulo)}</span>
                <span class="mt-1 block text-xs text-gray-600">${escaparHtml(formatearFechaDDMMYYYY(item.fecha))}${item.hora_inicio ? ` · ${escaparHtml(formatearHora24(item.hora_inicio))}` : ''}${item.hora_fin ? `–${escaparHtml(formatearHora24(item.hora_fin))}` : ''}${item.ubicacion ? ` · ${escaparHtml(item.ubicacion)}` : ''}</span>
            </summary>
            ${item.descripcion ? `<p class="px-3 pb-3 text-xs text-gray-600">${escaparHtml(item.descripcion)}</p>` : ''}
            <p class="px-3 pb-2 text-xs font-bold ${item.visible_campamentistas === false ? 'text-amber-800' : 'text-emerald-800'}">
                ${item.visible_campamentistas === false ? 'Solo staff · no visible en el portal' : 'Visible para campamentistas'}
            </p>
            ${puedeEditarCronograma ? `<label class="flex items-center gap-2 border-t px-3 py-2 text-xs font-semibold text-gray-700">
                <input type="checkbox" data-visibilidad-cronograma="${escaparHtml(item.id)}" ${item.visible_campamentistas !== false ? 'checked' : ''}>
                Visible para campamentistas
            </label>` : ''}
            ${puedeEditarCronograma ? `<div class="flex gap-2 border-t p-3"><button type="button" data-editar-cronograma="${escaparHtml(item.id)}" class="rounded-lg bg-yellow-100 px-3 py-2 text-xs font-bold text-yellow-900">Editar</button><button type="button" data-eliminar-cronograma="${escaparHtml(item.id)}" class="rounded-lg bg-rose-100 px-3 py-2 text-xs font-bold text-rose-900">Eliminar</button></div>` : ''}
        </details>`).join('') : '<p class="rounded-lg bg-gray-50 p-3 text-xs text-gray-500">Aún no hay elementos en el cronograma.</p>';
    contenedor.querySelectorAll('[data-editar-cronograma]').forEach(button =>
        button.addEventListener('click', () => prepararEdicionCronograma(button.dataset.editarCronograma)));
    contenedor.querySelectorAll('[data-eliminar-cronograma]').forEach(button =>
        button.addEventListener('click', () => eliminarItemCronograma(button.dataset.eliminarCronograma)));
    contenedor.querySelectorAll('[data-visibilidad-cronograma]').forEach(input =>
        input.addEventListener('change', () => guardarVisibilidadCronogramaItem(input.dataset.visibilidadCronograma, input.checked)));
}

async function guardarItemCronograma(event) {
    event.preventDefault();
    const fecha = convertirFechaDDMMYYYYaISO(document.getElementById('cronogramaFecha').value);
    const horaInicioTexto = document.getElementById('cronogramaHoraInicio').value.trim();
    const horaFinTexto = document.getElementById('cronogramaHoraFin').value.trim();
    const horaInicio = horaInicioTexto ? formatearHora24(horaInicioTexto) : '';
    const horaFin = horaFinTexto ? formatearHora24(horaFinTexto) : '';
    if (!fecha) {
        mostrarEstadoGestion('estadoCronogramaAdmin', 'Ingresa una fecha válida con formato dd/mm/yyyy.', true);
        document.getElementById('cronogramaFecha').focus();
        return;
    }
    if ((horaInicioTexto && !horaInicio) || (horaFinTexto && !horaFin)) {
        mostrarEstadoGestion('estadoCronogramaAdmin', 'Ingresa las horas en formato de 24 horas HH:mm.', true);
        return;
    }
    const respuesta = await llamarAdminRPC('jc_admin_guardar_cronograma_item', {
        p_id: document.getElementById('cronogramaId').value || null,
        p_titulo: document.getElementById('cronogramaTitulo').value.trim(),
        p_fecha: fecha,
        p_hora_inicio: horaInicio || null,
        p_hora_fin: horaFin || null,
        p_ubicacion: document.getElementById('cronogramaUbicacion').value.trim(),
        p_descripcion: document.getElementById('cronogramaDescripcion').value.trim(),
        p_orden: Number(document.getElementById('cronogramaOrden').value) || 0
    }).catch(error => {
        console.error('Error guardando cronograma:', error);
        mostrarEstadoGestion('estadoCronogramaAdmin', error.message, true);
        return null;
    });
    if (!respuesta) return;
    try {
        await guardarVisibilidadCronogramaItem(respuesta.id, document.getElementById('cronogramaVisibleItem').checked, false);
    } catch (error) {
        mostrarEstadoGestion('estadoCronogramaAdmin', `La actividad se guardó, pero no se pudo guardar su visibilidad: ${error.message}`, true);
        await cargarCronogramaAdmin();
        return;
    }
    limpiarFormularioCronograma();
    await cargarCronogramaAdmin();
    mostrarEstadoGestion('estadoCronogramaAdmin', 'Cronograma guardado.');
}

function prepararEdicionCronograma(id) {
    const item = cronogramaAdminGlobal.find(fila => String(fila.id) === String(id));
    if (!item) return;
    document.getElementById('cronogramaId').value = item.id;
    document.getElementById('cronogramaTitulo').value = item.titulo || '';
    document.getElementById('cronogramaFecha').value = formatearFechaDDMMYYYY(item.fecha) === '-' ? '' : formatearFechaDDMMYYYY(item.fecha);
    document.getElementById('cronogramaHoraInicio').value = formatearHora24(item.hora_inicio);
    document.getElementById('cronogramaHoraFin').value = formatearHora24(item.hora_fin);
    document.getElementById('cronogramaUbicacion').value = item.ubicacion || '';
    document.getElementById('cronogramaDescripcion').value = item.descripcion || '';
    document.getElementById('cronogramaOrden').value = item.orden || 0;
    document.getElementById('cronogramaVisibleItem').checked = item.visible_campamentistas !== false;
    document.getElementById('formCronograma').classList.remove('hidden');
    document.getElementById('btnAgregarActividadCronograma').classList.add('hidden');
    document.getElementById('formCronograma').scrollIntoView({ behavior: 'smooth', block: 'center' });
}

function limpiarFormularioCronograma() {
    document.getElementById('formCronograma').reset();
    document.getElementById('cronogramaId').value = '';
    document.getElementById('cronogramaOrden').value = '0';
    document.getElementById('cronogramaVisibleItem').checked = true;
    document.getElementById('formCronograma').classList.add('hidden');
    document.getElementById('btnAgregarActividadCronograma').classList.toggle('hidden', !puedeEditarCronograma);
}

function mostrarFormularioCronograma() {
    if (!puedeEditarCronograma) return;
    limpiarFormularioCronograma();
    document.getElementById('formCronograma').classList.remove('hidden');
    document.getElementById('btnAgregarActividadCronograma').classList.add('hidden');
    document.getElementById('cronogramaTitulo').focus();
}

async function guardarVisibilidadCronogramaItem(id, visible, recargar = true) {
    const anterior = cronogramaAdminGlobal.find(item => String(item.id) === String(id));
    try {
        await llamarAdminRPC('jc_admin_guardar_visibilidad_cronograma_item', {
            p_id: String(id),
            p_visible: Boolean(visible)
        });
        if (anterior) anterior.visible_campamentistas = Boolean(visible);
        if (recargar) {
            renderizarCronogramaAdmin();
            mostrarEstadoGestion('estadoCronogramaAdmin', 'Visibilidad de la actividad actualizada.');
        }
    } catch (error) {
        console.error('Error actualizando visibilidad de actividad:', error);
        mostrarEstadoGestion('estadoCronogramaAdmin', error.message, true);
        if (recargar) await cargarCronogramaAdmin();
        else throw error;
    }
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

async function guardarModoSoloCronogramaPortal() {
    try {
        await llamarAdminRPC('jc_admin_guardar_modo_solo_cronograma', {
            p_solo_cronograma: document.getElementById('modoSoloCronogramaPortal').checked
        });
        modoSoloCronogramaAdmin = document.getElementById('modoSoloCronogramaPortal').checked;
        mostrarEstadoGestion('estadoModoSoloCronogramaPortal', 'Configuración de Inicio actualizada.');
    } catch (error) {
        console.error('Error actualizando el modo de inicio del portal:', error);
        document.getElementById('modoSoloCronogramaPortal').checked = modoSoloCronogramaAdmin;
        mostrarEstadoGestion('estadoModoSoloCronogramaPortal', error.message, true);
    }
}

function exportarCronogramaCsv() {
        const columnas = ['titulo', 'fecha', 'hora_inicio', 'hora_fin', 'ubicacion', 'descripcion', 'orden', 'visible_campamentistas'];
        descargarCsv('cronograma-jesus-camp-2027.csv', columnas, cronogramaAdminGlobal.map(item => ({
            ...item,
            fecha: String(item.fecha || '').slice(0, 10),
            hora_inicio: formatearHora24(item.hora_inicio),
            hora_fin: formatearHora24(item.hora_fin),
            visible_campamentistas: item.visible_campamentistas !== false
        })));
    }

function cancelarImportacionCronograma() {
        importacionCronogramaPendiente = [];
        document.getElementById('vistaPreviaImportacionCronograma').classList.add('hidden');
    }

function prepararImportacionCronograma(archivo) {
        if (!archivo) return;
        if (!puedeEditarCronograma) {
            mostrarEstadoGestion('estadoCronogramaAdmin', 'No tienes permiso para importar el cronograma.', true);
            document.getElementById('archivoImportarCronograma').value = '';
            return;
        }
        archivo.text().then(texto => {
            const filas = analizarCsv(texto);
            const titulosPermitidos = new Set([
                'titulo', 'fecha', 'hora_inicio', 'hora_fin', 'ubicacion', 'descripcion', 'orden', 'visible_campamentistas'
            ]);
            const errores = [];
            const clavesCsv = new Set();
            importacionCronogramaPendiente = filas.map(({ numero, datos }) => {
                let error = '';
                const camposDesconocidos = Object.keys(datos).filter(campo => campo && !titulosPermitidos.has(campo));
                const fecha = /^\d{4}-\d{2}-\d{2}$/.test(datos.fecha || '')
                    ? datos.fecha
                    : convertirFechaDDMMYYYYaISO(datos.fecha || '');
                const fechaDate = fecha ? new Date(`${fecha}T00:00:00Z`) : null;
                const inicio = datos.hora_inicio ? formatearHora24(datos.hora_inicio) : '';
                const fin = datos.hora_fin ? formatearHora24(datos.hora_fin) : '';
                if (camposDesconocidos.length) error = `Columnas no admitidas: ${camposDesconocidos.join(', ')}`;
                else if (!datos.titulo?.trim() || !fecha || Number.isNaN(fechaDate?.getTime()) || fechaDate.toISOString().slice(0, 10) !== fecha) {
                    error = 'titulo y fecha válida son obligatorios.';
                }
                else if ((datos.hora_inicio && !inicio) || (datos.hora_fin && !fin)) error = 'Hora inválida; usa HH:mm.';
                else if (inicio && fin && fin <= inicio) error = 'La hora final debe ser posterior a la inicial.';
                else if (datos.orden && !Number.isInteger(Number(datos.orden))) error = 'orden debe ser un entero.';
                else if (clavesCsv.has(`${datos.titulo.trim().toLocaleLowerCase('es')}\u0000${fecha}`)) error = 'Actividad duplicada en el archivo.';
                else {
                    try {
                        if (datos.visible_campamentistas !== '') normalizarBooleanoCsv(datos.visible_campamentistas, 'visible_campamentistas');
                    } catch (validationError) {
                        error = validationError.message;
                    }
                }
                if (!error) clavesCsv.add(`${datos.titulo.trim().toLocaleLowerCase('es')}\u0000${fecha}`);
                if (error) errores.push(`Fila ${numero}: ${error}`);
                const existente = cronogramaAdminGlobal.find(item =>
                    item.titulo?.trim().toLocaleLowerCase('es') === datos.titulo?.trim().toLocaleLowerCase('es') &&
                    String(item.fecha).slice(0, 10) === fecha
                );
                return { numero, datos, fecha, inicio, fin, existente, error };
            });
            const validas = importacionCronogramaPendiente.filter(fila => !fila.error);
            document.getElementById('estadoImportacionCronograma').textContent =
                `${validas.filter(fila => fila.existente).length} actualización(es), ${validas.filter(fila => !fila.existente).length} nueva(s), ${errores.length} error(es).`;
            document.getElementById('tablaVistaPreviaImportacionCronograma').innerHTML = `
                ${errores.length ? `<ul class="mb-3 list-disc pl-5 text-xs text-red-800">${errores.map(escaparHtml).join('')}</ul>` : ''}
                <table class="w-full text-left text-xs"><thead><tr><th class="p-2">Fila</th><th class="p-2">Actividad</th><th class="p-2">Fecha</th><th class="p-2">Acción</th><th class="p-2">Validación</th></tr></thead>
                <tbody>${importacionCronogramaPendiente.slice(0, 100).map(fila => `<tr class="border-t ${fila.error ? 'text-red-700' : ''}">
                    <td class="p-2">${fila.numero}</td><td class="p-2">${escaparHtml(fila.datos.titulo)}</td>
                    <td class="p-2">${escaparHtml(fila.fecha || '')}</td><td class="p-2">${fila.existente ? 'Actualizar' : 'Crear'}</td>
                    <td class="p-2">${escaparHtml(fila.error || 'Lista')}</td>
                </tr>`).join('')}</tbody></table>
                ${importacionCronogramaPendiente.length > 100 ? `<p class="mt-2 text-xs text-gray-600">Mostrando las primeras 100 filas de ${importacionCronogramaPendiente.length}.</p>` : ''}`;
            document.getElementById('btnConfirmarImportacionCronograma').disabled = errores.length > 0 || !validas.length;
            document.getElementById('vistaPreviaImportacionCronograma').classList.remove('hidden');
        }).catch(error => {
            console.error('Error leyendo CSV del cronograma:', error);
            mostrarEstadoGestion('estadoCronogramaAdmin', `No se pudo leer el CSV: ${error.message}`, true);
        }).finally(() => {
            document.getElementById('archivoImportarCronograma').value = '';
        });
    }

async function confirmarImportacionCronograma() {
        const filas = importacionCronogramaPendiente;
        if (!filas.length || filas.some(fila => fila.error)) return;
        const nuevas = filas.filter(fila => !fila.existente).length;
        if (!confirm(`Se crearán ${nuevas} actividad(es) y se actualizarán ${filas.length - nuevas} existentes. ¿Continuar?`)) return;
        const boton = document.getElementById('btnConfirmarImportacionCronograma');
        boton.disabled = true;
        let guardadas = 0;
        try {
            for (const fila of filas) {
                const respuesta = await llamarAdminRPC('jc_admin_guardar_cronograma_item', {
                    p_id: fila.existente?.id || null,
                    p_titulo: fila.datos.titulo.trim(),
                    p_fecha: fila.fecha,
                    p_hora_inicio: fila.inicio || null,
                    p_hora_fin: fila.fin || null,
                    p_ubicacion: fila.datos.ubicacion || '',
                    p_descripcion: fila.datos.descripcion || '',
                    p_orden: Number(fila.datos.orden) || 0
                });
                guardadas++;
                const visible = fila.datos.visible_campamentistas === ''
                    ? fila.existente?.visible_campamentistas !== false
                    : normalizarBooleanoCsv(fila.datos.visible_campamentistas, 'visible_campamentistas');
                await llamarAdminRPC('jc_admin_guardar_visibilidad_cronograma_item', {
                    p_id: String(respuesta.id),
                    p_visible: visible
                });
            }
            await registrarLogAuditoria('Importación CSV', 'Cronograma', `Importó ${guardadas} actividad(es).`);
            cancelarImportacionCronograma();
            await cargarCronogramaAdmin();
            mostrarEstadoGestion('estadoCronogramaAdmin', `${guardadas} actividad(es) importada(s).`);
        } catch (error) {
            console.error('Importación parcial del cronograma:', error);
            document.getElementById('estadoImportacionCronograma').textContent =
                    `Importación detenida tras ${guardadas} actividad(es): ${error.message}. Vuelve a seleccionar el CSV para revalidar el estado actual.`;
                boton.disabled = true;
                try {
                    await cargarCronogramaAdmin();
                } catch (errorCarga) {
                    console.error('No se pudo actualizar el cronograma tras la importación parcial:', errorCarga);
                }
        }
}

async function cargarCronogramaPublico() {
    const seccion = document.getElementById('secCronogramaPublico');
    const lista = document.getElementById('listaCronogramaPublico');
    if (!seccion || !lista) return;
    seccion.classList.add('hidden');
    if (!usuarioActual) {
        lista.replaceChildren();
        return;
    }
    const [cronograma, modo] = await Promise.all([
        db.rpc('jc_cronograma_publico'),
        db.rpc('jc_modo_solo_cronograma_publico')
    ]);
    if (modo.error) {
        console.error('Error cargando configuración del inicio:', modo.error);
        modoSoloCronogramaPortal = false;
    } else {
        modoSoloCronogramaPortal = modo.data === true;
    }
    if (cronograma.error) {
        console.error('Error cargando cronograma público:', cronograma.error);
        lista.replaceChildren();
        if (modoSoloCronogramaPortal) {
            lista.innerHTML = '<p class="rounded-xl bg-gray-50 p-4 text-xs text-gray-600">No se pudo cargar el cronograma. Actualiza la página o consulta con administración.</p>';
            seccion.classList.remove('hidden');
            aplicarModoSoloCronogramaPortal();
        } else {
            seccion.classList.add('hidden');
        }
        return;
    }
    if (!usuarioActual) {
        seccion.classList.add('hidden');
        lista.replaceChildren();
        return;
    }
    const items = cronograma.data || [];
    seccion.classList.toggle('hidden', !items.length && !modoSoloCronogramaPortal);
    if (!items.length && modoSoloCronogramaPortal) {
        lista.innerHTML = '<p class="rounded-xl bg-gray-50 p-4 text-xs text-gray-600">El cronograma aún no está publicado.</p>';
        aplicarModoSoloCronogramaPortal();
        return;
    }
    lista.innerHTML = items.map(item => `
        <details class="rounded-xl border bg-white">
            <summary class="cursor-pointer p-3">
                <span class="font-bold text-gray-900">${escaparHtml(item.titulo)}</span>
                <span class="mt-1 block text-xs text-indigo-700">${escaparHtml(formatearFechaDDMMYYYY(item.fecha))}${item.hora_inicio ? ` · ${escaparHtml(formatearHora24(item.hora_inicio))}` : ''}${item.hora_fin ? `–${escaparHtml(formatearHora24(item.hora_fin))}` : ''}${item.ubicacion ? ` · ${escaparHtml(item.ubicacion)}` : ''}</span>
            </summary>
            ${item.descripcion ? `<p class="px-3 pb-3 text-xs text-gray-600">${escaparHtml(item.descripcion)}</p>` : ''}
        </details>`).join('');
    aplicarModoSoloCronogramaPortal();
}

function aplicarModoSoloCronogramaPortal() {
    document.querySelectorAll('.portal-home-announcement').forEach(elemento => {
        elemento.classList.toggle('hidden', modoSoloCronogramaPortal);
    });
}

async function inicializarPortalCapitan(acceso, ci) {
    tokenCapitanPortal = acceso.token;
    ciCapitanPortal = ci;
    idCapitanPortal = acceso.inscrito_id;
    document.getElementById('secPortalCapitan').classList.remove('hidden');
    document.getElementById('contenidoPortalCapitan').classList.remove('hidden');
    document.getElementById('resumenFinanzasPortal').classList.remove('hidden');
    document.getElementById('tituloPortalCapitan').textContent = `Hola, ${acceso.nombre || ci}`;
    document.getElementById('equipoPortalCapitan').textContent = acceso.equipo || '';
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
    renderizarEquipoCapitan();
    renderizarActividadesCapitan();
}

function renderizarEquipoCapitan() {
    const contenedor = document.getElementById('listaEquipoCapitan');
    const resumen = document.getElementById('resumenEquipoCapitan');
    const busqueda = normalizarBusquedaEquipo(document.getElementById('filtroEquipoCapitan')?.value);
    const genero = document.getElementById('filtroGeneroEquipoCapitan')?.value || '';
    const filtroGenero = document.getElementById('filtroGeneroEquipoCapitan');
    const tieneGeneroVisible = miembrosEquipoCapitan.some(persona => Object.hasOwn(persona, 'genero'));
    if (filtroGenero) filtroGenero.disabled = !tieneGeneroVisible;
    const visibles = miembrosEquipoCapitan.filter(persona => {
        if (genero && persona.genero !== genero) return false;
        if (!busqueda) return true;
        const valores = Object.entries(persona)
            .filter(([campo]) => !campoNoConfigurableCapitan(campo) && campo !== 'foto_perfil_url')
            .map(([, valor]) => formatearValorMiembro(valor));
        return normalizarBusquedaEquipo([persona.nombre_completo, ...valores].join(' ')).includes(busqueda);
    });
    if (!contenedor) return;
    if (resumen) resumen.textContent = `Ver integrantes del equipo (${visibles.length} de ${miembrosEquipoCapitan.length})`;
    const tarjetas = vistaEquipoCapitan === 'tarjetas';
    contenedor.className = tarjetas
        ? 'grid grid-cols-1 gap-3 border-t border-gray-200 p-4 sm:grid-cols-2 lg:grid-cols-3'
        : 'max-h-[30rem] overflow-auto border-t border-gray-200';
    contenedor.setAttribute('role', tarjetas ? 'list' : 'region');
    contenedor.setAttribute('aria-label', tarjetas ? 'Integrantes del equipo en tarjetas' : 'Tabla de integrantes del equipo');
    document.getElementById('btnVistaEquipoTarjetas')?.setAttribute('aria-pressed', String(tarjetas));
    document.getElementById('btnVistaEquipoFilas')?.setAttribute('aria-pressed', String(!tarjetas));
    document.getElementById('btnVistaEquipoTarjetas')?.classList.toggle('bg-indigo-700', tarjetas);
    document.getElementById('btnVistaEquipoTarjetas')?.classList.toggle('text-white', tarjetas);
    document.getElementById('btnVistaEquipoTarjetas')?.classList.toggle('bg-white', !tarjetas);
    document.getElementById('btnVistaEquipoTarjetas')?.classList.toggle('text-gray-700', !tarjetas);
    document.getElementById('btnVistaEquipoFilas')?.classList.toggle('bg-indigo-700', !tarjetas);
    document.getElementById('btnVistaEquipoFilas')?.classList.toggle('text-white', !tarjetas);
    document.getElementById('btnVistaEquipoFilas')?.classList.toggle('bg-white', tarjetas);
    document.getElementById('btnVistaEquipoFilas')?.classList.toggle('text-gray-700', tarjetas);

    if (tarjetas) {
        contenedor.innerHTML = visibles.length ? visibles.map(persona => {
            const foto = urlArchivoSegura(persona.foto_perfil_url);
            const telefono = Object.hasOwn(persona, 'telefono') ? String(persona.telefono || '').trim() : '';
            const enlaceWhatsapp = enlaceWhatsAppEquipo(telefono);
            const campos = Object.entries(persona)
                .filter(([campo, valor]) =>
                    campo !== 'id' && campo !== 'nombre_completo' && campo !== 'foto_perfil_url' &&
                    !campoNoConfigurableCapitan(campo) && valor !== null && valor !== undefined && valor !== '')
                .map(([campo, valor]) => `<div class="grid grid-cols-[minmax(7rem,auto)_1fr] gap-2 border-t border-gray-100 py-2 text-xs">
                    <dt class="font-semibold text-gray-500">${escaparHtml(etiquetaCampoCapitan(campo))}</dt>
                    <dd class="break-words text-gray-700">${escaparHtml(formatearValorMiembro(valor))}</dd>
                </div>`).join('');
            const contenidoCampos = campos || '<p class="py-2 text-xs text-gray-500">No hay otros datos configurados para mostrar.</p>';
            return `<article role="listitem" class="flex gap-3 rounded-xl border p-3">
                ${foto ? `<img src="${escaparHtml(foto)}" alt="Foto de ${escaparHtml(persona.nombre_completo)}" class="h-14 w-14 shrink-0 rounded-full border object-cover">` : '<span class="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-indigo-50 text-indigo-500"><i class="fa-solid fa-user"></i></span>'}
                <div class="min-w-0 flex-1">
                    <h4 class="font-bold text-gray-900">${escaparHtml(persona.nombre_completo)}</h4>
                    ${enlaceWhatsapp ? `<a href="${enlaceWhatsapp}" target="_blank" rel="noopener noreferrer" aria-label="Enviar mensaje de WhatsApp a ${escaparHtml(persona.nombre_completo)}" class="mt-2 inline-flex items-center gap-1 rounded-lg bg-green-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-green-800"><i class="fa-brands fa-whatsapp" aria-hidden="true"></i> WhatsApp</a>` : ''}
                    <details class="mt-2">
                        <summary class="inline-flex cursor-pointer items-center rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-bold text-indigo-800 hover:bg-indigo-100">Ver más detalles</summary>
                        <dl class="mt-2 rounded-lg bg-gray-50 px-3">${contenidoCampos}</dl>
                    </details>
                </div>
            </article>`;
        }).join('') : `<p class="p-4 text-xs text-gray-500">${busqueda ? 'No se encontraron integrantes con ese filtro.' : 'No se encontraron integrantes para este equipo.'}</p>`;
        return;
    }

    const camposTabla = [...new Set(miembrosEquipoCapitan.flatMap(persona => Object.keys(persona)))]
        .filter(campo => campo !== 'id' && campo !== 'nombre_completo' && campo !== 'foto_perfil_url' &&
            !campoNoConfigurableCapitan(campo));
    const encabezados = camposTabla.map(campo =>
        `<th scope="col" class="sticky top-0 z-20 whitespace-nowrap border-b border-gray-300 bg-gray-100 px-2 py-2 text-left font-bold text-gray-700">${escaparHtml(etiquetaCampoCapitan(campo))}</th>`
    ).join('');
    const filas = visibles.map(persona => {
        const foto = urlArchivoSegura(persona.foto_perfil_url);
        const telefono = Object.hasOwn(persona, 'telefono') ? String(persona.telefono || '').trim() : '';
        const enlaceWhatsapp = enlaceWhatsAppEquipo(telefono);
        const fotoHtml = foto
            ? `<img src="${escaparHtml(foto)}" alt="" class="h-7 w-7 rounded-full border object-cover">`
            : '<span class="flex h-7 w-7 items-center justify-center rounded-full bg-indigo-50 text-indigo-500"><i class="fa-solid fa-user text-[10px]"></i></span>';
        const celdas = camposTabla.map(campo => {
            const valor = persona[campo];
            const contenido = valor === null || valor === undefined || valor === ''
                ? '—'
                : formatearValorMiembro(valor);
            return `<td class="whitespace-nowrap border-b border-gray-100 px-2 py-1.5 text-gray-700">${escaparHtml(contenido)}</td>`;
        }).join('');
        return `<tr class="hover:bg-indigo-50/60">
            <th scope="row" class="sticky left-0 z-10 border-b border-gray-100 bg-white px-2 py-1.5 text-left font-semibold text-gray-900">
                <span class="flex items-center gap-2 whitespace-nowrap">${fotoHtml}<span>${escaparHtml(persona.nombre_completo)}</span></span>
            </th>
            ${celdas}
            <td class="whitespace-nowrap border-b border-gray-100 px-2 py-1.5">
                ${enlaceWhatsapp ? `<a href="${enlaceWhatsapp}" target="_blank" rel="noopener noreferrer" aria-label="Enviar mensaje de WhatsApp a ${escaparHtml(persona.nombre_completo)}" class="inline-flex items-center gap-1 rounded-md bg-green-700 px-2 py-1 text-[11px] font-bold text-white hover:bg-green-800"><i class="fa-brands fa-whatsapp" aria-hidden="true"></i>WhatsApp</a>` : '<span class="text-gray-400">—</span>'}
            </td>
        </tr>`;
    }).join('');
    const mensajeVacio = busqueda
        ? 'No se encontraron integrantes con ese filtro.'
        : 'No se encontraron integrantes para este equipo.';
    contenedor.innerHTML = `<table class="w-full min-w-max border-separate border-spacing-0 text-left text-xs">
        <caption class="sr-only">Integrantes y datos visibles del equipo</caption>
        <thead><tr>
            <th scope="col" class="sticky left-0 top-0 z-30 whitespace-nowrap border-b border-gray-300 bg-gray-100 px-2 py-2 text-left font-bold text-gray-700">Integrante</th>
            ${encabezados}
            <th scope="col" class="sticky top-0 z-20 whitespace-nowrap border-b border-gray-300 bg-gray-100 px-2 py-2 text-left font-bold text-gray-700">Contacto</th>
        </tr></thead>
        <tbody>${filas || `<tr><td colspan="${camposTabla.length + 2}" class="px-3 py-5 text-center text-gray-500">${escaparHtml(mensajeVacio)}</td></tr>`}</tbody>
    </table>`;
}

function establecerVistaEquipoCapitan(vista) {
    if (!['tarjetas', 'filas'].includes(vista)) return;
    vistaEquipoCapitan = vista;
    renderizarEquipoCapitan();
}

function enlaceWhatsAppEquipo(telefono) {
    const digitos = String(telefono || '').replace(/\D/g, '');
    const numero = digitos.length === 8 ? `591${digitos}` : digitos;
    return /^\d{8,15}$/.test(numero) ? `https://wa.me/${numero}` : null;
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
                <span class="text-xs text-gray-600">${escaparHtml(actividad.fecha_realizacion ? formatearFechaDDMMYYYY(actividad.fecha_realizacion) : 'Sin fecha')}</span></span>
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

async function subirFotoPerfilActual() {
    if (!usuarioActual?.id) return;
    let foto;
    try {
        foto = await subirFotoArchivo('archivoFotoPerfil', 'estadoFotoPerfil',
            tokenCapitanPortal ? `capitanes/${ciCapitanPortal}` : `inscritos/${usuarioActual.id}`,
            async url => {
                const resultado = tokenCapitanPortal
                    ? await db.rpc('jc_capitan_actualizar_foto', {
                        p_token: tokenCapitanPortal,
                        p_foto_url: url
                    })
                    : await db.from('inscritos')
                        .update({ foto_perfil_url: url })
                        .eq('id', usuarioActual.id)
                        .select('id')
                        .maybeSingle();
                const { error } = resultado;
                if (error) {
                    console.error('Error guardando foto de perfil:', error);
                    mostrarEstadoGestion('estadoFotoPerfil', error.message, true);
                    return false;
                }
                if (tokenCapitanPortal ? resultado.data !== true : !resultado.data?.id) {
                    mostrarEstadoGestion('estadoFotoPerfil', 'No se encontró el perfil actualizado. Vuelve a iniciar sesión e inténtalo nuevamente.', true);
                    return false;
                }
                usuarioActual.foto_perfil_url = url;
                return true;
            });
    } catch (error) {
        console.error('Error actualizando foto de perfil:', error);
        mostrarEstadoGestion('estadoFotoPerfil', `No se pudo actualizar la foto: ${error.message}`, true);
        return;
    }

    if (foto) {
        const imagen = document.getElementById('fotoPerfilCampamentista');
        imagen.src = foto;
        imagen.classList.remove('hidden');
        if (tokenCapitanPortal) {
            const miembro = miembrosEquipoCapitan.find(persona => String(persona.id) === String(idCapitanPortal));
            if (miembro) miembro.foto_perfil_url = foto;
            renderizarEquipoCapitan();
        }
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

let adminFotoListaId = null;

function seleccionarFotoAdminLista(id) {
    if (!tienePermisoAdmin('usuarios')) {
        mostrarEstadoGestion('estadoFotoAdminLista', 'No tienes permiso para administrar usuarios.', true);
        return;
    }
    if (!listaAdminsGlobal?.some(admin => String(admin.id) === String(id))) {
        mostrarEstadoGestion('estadoFotoAdminLista', 'No se encontró el administrador seleccionado.', true);
        return;
    }
    const input = document.getElementById('archivoFotoAdminLista');
    if (!input) {
        mostrarEstadoGestion('estadoFotoAdminLista', 'No se encontró el selector de fotos.', true);
        return;
    }
    adminFotoListaId = String(id);
    input.value = '';
    input.click();
}

async function subirFotoAdminLista() {
    const id = adminFotoListaId;
    adminFotoListaId = null;
    if (!id) return;

    const administrador = listaAdminsGlobal?.find(admin => String(admin.id) === id);
    if (!administrador) {
        mostrarEstadoGestion('estadoFotoAdminLista', 'No se encontró el administrador seleccionado.', true);
        return;
    }

    let foto;
    try {
        foto = await subirFotoArchivo('archivoFotoAdminLista', 'estadoFotoAdminLista',
            `administradores/${id}`, async url => {
                const { data, error } = await db.from('administradores')
                    .update({ foto_perfil_url: url })
                    .eq('id', id)
                    .select('id')
                    .maybeSingle();
                if (error) {
                    console.error('Error guardando foto de administrador:', error);
                    mostrarEstadoGestion('estadoFotoAdminLista', error.message, true);
                    return false;
                }
                if (!data?.id) {
                    mostrarEstadoGestion('estadoFotoAdminLista', 'No se encontró el administrador actualizado.', true);
                    return false;
                }
                administrador.foto_perfil_url = url;
                if (String(adminSesion?.id) === id) adminSesion.foto_perfil_url = url;
                return true;
            });
    } catch (error) {
        console.error('Error actualizando foto de administrador:', error);
        mostrarEstadoGestion('estadoFotoAdminLista', `No se pudo actualizar la foto: ${error.message}`, true);
        return;
    }

    if (foto) renderizarListaAdministradores();
}

document.getElementById('archivoFotoAdminLista')?.addEventListener('change', subirFotoAdminLista);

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
    document.getElementById('contenidoPortalCapitan')?.classList.add('hidden');
    document.getElementById('resumenFinanzasPortal')?.classList.remove('hidden');
    if (token) {
        db.rpc('jc_capitan_cerrar_sesion', { p_token: token }).then(({ error }) => {
            if (error) console.error('Error cerrando sesión de capitán:', error);
        });
    }
    document.getElementById('secPortalCapitan')?.classList.add('hidden');
    document.getElementById('secCronogramaPublico')?.classList.add('hidden');
    document.getElementById('listaCronogramaPublico')?.replaceChildren();
    if (volverInicio) regresarInicio();
}

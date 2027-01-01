const SUPABASE_URL = 'https://bpwsdgkafjnsgfilbfgg.supabase.co';
const SUPABASE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImJwd3NkZ2thZmpuc2dmaWxiZmdnIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTIxODM1NzUsImV4cCI6MjEwNzc1OTU3NX0.rnSg8vNFpAuwNfECYwfyynERKwv3CJ7CGZRhAKbyDDM';

const db = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
let fuenteReporteActual = 'inscritos';

function escaparHtml(valor) {
    return String(valor ?? '').replace(/[&<>"']/g, caracter => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
    })[caracter]);
}

function obtenerCamposDisponiblesReporte(inscritos = listaInscritosGlobal) {
    const catalogo = fuenteReporteActual === 'acciones'
        ? CAMPOS_REPORTE_ACCIONES
        : fuenteReporteActual === 'resultados'
            ? CAMPOS_REPORTE_RESULTADOS
            : CAMPOS_REPORTE;
    const campos = catalogo.filter(campo =>
        !campo.permiso || tienePermisoAdmin(campo.permiso)
    );
    if (fuenteReporteActual !== 'inscritos') return campos;
    if (!tienePermisoAdmin('inscritosVer')) return campos;

    const camposPersonalizados = new Set();
    inscritos.forEach(inscrito => {
        Object.entries(inscrito || {}).forEach(([key, valor]) => {
            if (CAMPOS_INSCRITOS_ESTANDAR.has(key) || key.endsWith('_id') ||
                /(?:password|hash|token|secret|url)/i.test(key) ||
                (valor !== null && typeof valor === 'object')) return;
            camposPersonalizados.add(key);
        });
    });

    camposPersonalizados.forEach(key => {
        if (campos.some(campo => campo.id === key)) return;
        const label = key.replace(/_/g, ' ').replace(/\b\p{L}/gu, letra => letra.toLocaleUpperCase('es'));
        campos.push({ id: key, label, permiso: 'inscritosVer' });
    });
    return campos;
}

function argumentoSeguroJs(valor) {
    return encodeURIComponent(String(valor ?? ''));
}

function urlArchivoSegura(valor) {
    try {
        const url = new URL(valor);
        return url.protocol === 'https:' && url.origin === new URL(SUPABASE_URL).origin
            ? url.href
            : '';
    } catch {
        return '';
    }
}

function escaparCsv(valor) {
    const texto = String(valor ?? '');
    return /[",\r\n;]/.test(texto) ? `"${texto.replace(/"/g, '""')}"` : texto;
}

function descargarCsv(nombre, columnas, filas) {
    const contenido = [columnas.join(','), ...filas.map(fila => columnas.map(columna => escaparCsv(fila[columna])).join(','))]
        .join('\r\n');
    const archivo = new Blob(['\uFEFF', contenido], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(archivo);
    const enlace = document.createElement('a');
    enlace.href = url;
    enlace.download = nombre;
    enlace.click();
    URL.revokeObjectURL(url);
}

function analizarCsv(texto) {
    const contenido = String(texto || '').replace(/^\uFEFF/, '');
    const primeraLinea = contenido.split(/\r?\n/, 1)[0] || '';
    const delimitador = (primeraLinea.match(/;/g) || []).length > (primeraLinea.match(/,/g) || []).length ? ';' : ',';
    const filas = [];
    let fila = [];
    let campo = '';
    let entreComillas = false;
    for (let indice = 0; indice < contenido.length; indice++) {
        const caracter = contenido[indice];
        if (caracter === '"' && entreComillas && contenido[indice + 1] === '"') {
            campo += '"';
            indice++;
        } else if (caracter === '"') {
            entreComillas = !entreComillas;
        } else if (!entreComillas && caracter === delimitador) {
            fila.push(campo);
            campo = '';
        } else if (!entreComillas && (caracter === '\n' || caracter === '\r')) {
            if (caracter === '\r' && contenido[indice + 1] === '\n') indice++;
            fila.push(campo);
            if (fila.some(valor => valor.trim())) filas.push(fila);
            fila = [];
            campo = '';
        } else {
            campo += caracter;
        }
    }
    if (entreComillas) throw new Error('El CSV contiene comillas sin cerrar.');
    fila.push(campo);
    if (fila.some(valor => valor.trim())) filas.push(fila);
    if (!filas.length) throw new Error('El archivo CSV está vacío.');
    const encabezados = filas.shift().map(valor => valor.trim().toLowerCase());
    if (new Set(encabezados).size !== encabezados.length) throw new Error('El CSV contiene columnas duplicadas.');
    return filas.map((valores, indice) => ({
        numero: indice + 2,
        datos: Object.fromEntries(encabezados.map((encabezado, columna) => [encabezado, (valores[columna] || '').trim()]))
    }));
}

let adminSesion = null;
let adminHashSesion = null;
let cuentaGlobalPendiente = null;
let adminUsuarioGlobalId = null;
let permisosAdmin = {};
let listaAdminsGlobal = [];
let listaRolesGlobal = [];
let tiposInscripcionGlobal = [];
let listaInscritosGlobal = [];
let listaResponsablesAdminGlobal = [];
let errorListaResponsablesAdmin = null;
let configuracionCamposInscripcionAdmin = crearConfiguracionCamposInscripcionPredeterminada();
let configuracionCamposInscripcionAdminDisponible = false;
let listaPagosGlobal = [];
let listaPagosSaldoGlobal = [];
let solicitudesEdicionGlobal = [];
let plantillasCartasAdminGlobal = [];
let cartasAdminGlobal = [];
let sugerenciasAdminGlobal = [];
let accionPendienteProtegida = null;
let instanciasGraficosReporte = [];
let reporteCsvActual = null;
let plantillasReportesCompartidas = [];
let plantillasReportesCargadas = false;
let filasJerarquiaReporte = ['equipo'];
let importacionInscritosPendiente = [];
const CAMPOS_IMPORTABLES_INSCRITOS = [
    'ci', 'nombre_completo', 'genero', 'fecha_nacimiento', 'es_menor', 'telefono',
    'foto_perfil_url', 'celula', 'equipo', 'talla_polera', 'tipo_inscripcion_id', 'precio_personalizado',
    'es_staff', 'actividad_favorita', 'habilidad_especial', 'sabe_nadar',
    'contacto_emergencia', 'alergias_medicina', 'tutor_nombre', 'tutor_telefono'
];

function tienePermisoAdmin(permiso) {
    if (permiso === 'sugerenciasReportar') {
        return !adminSesion?.rol_id || adminSesion.roles?.nombre === 'SuperAdmin' ||
            !!permisosAdmin.sugerenciasReportar || !!permisosAdmin.sugerencias;
    }
    if (permiso === 'sugerenciasGestionar') {
        return !adminSesion?.rol_id || adminSesion.roles?.nombre === 'SuperAdmin' ||
            !!permisosAdmin.sugerenciasGestionar || !!permisosAdmin.sugerencias;
    }
    return !adminSesion?.rol_id || adminSesion.roles?.nombre === 'SuperAdmin' || !!permisosAdmin[permiso];
}

const CAMPOS_REPORTE = [
    { id: 'equipo', label: 'Equipo' },
    { id: 'celula', label: 'Célula' },
    { id: 'tipo_inscripcion', label: 'Categoría de inscripción' },
    { id: 'es_staff', label: 'Rol (staff / campamentista)' },
    { id: 'estado_carta', label: 'Estado de carta' },
    { id: 'foto_perfil_estado', label: 'Foto de perfil cargada', permiso: 'inscritosVer' },
    { id: 'documento_carta_estado', label: 'Documento de carta cargado', permiso: 'inscritosVer' },
    { id: 'fecha_registro', label: 'Fecha de registro' },
    { id: 'es_menor', label: 'Edad (menor / mayor)', permiso: 'inscritosVer' },
    { id: 'rango_edad', label: 'Rango de edad', permiso: 'inscritosVer' },
    { id: 'genero', label: 'Género', permiso: 'inscritosVer' },
    { id: 'nombre_completo', label: 'Nombre de persona', permiso: 'inscritosVer' },
    { id: 'ci', label: 'C.I.', permiso: 'inscritosVer' },
    { id: 'fecha_nacimiento', label: 'Fecha de nacimiento', permiso: 'inscritosVer' },
    { id: 'telefono', label: 'Teléfono / WhatsApp', permiso: 'inscritosVer' },
    { id: 'talla_polera', label: 'Talla de polera', permiso: 'inscritosVer' },
    { id: 'actividad_favorita', label: 'Actividad favorita', permiso: 'inscritosVer' },
    { id: 'habilidad_especial', label: 'Habilidad / talento', permiso: 'inscritosVer' },
    { id: 'sabe_nadar', label: 'Sabe nadar', permiso: 'inscritosVer' },
    { id: 'contacto_emergencia', label: 'Contacto de emergencia', permiso: 'inscritosVer' },
    { id: 'alergias_medicina', label: 'Alergias o medicamentos', permiso: 'inscritosVer' },
    { id: 'tutor_nombre', label: 'Nombre del tutor', permiso: 'inscritosVer' },
    { id: 'tutor_telefono', label: 'Teléfono del tutor', permiso: 'inscritosVer' },
    { id: 'responsable_staff_id', label: 'Responsable administrativo', permiso: 'reportesResponsables' },
    { id: 'incluye_cama', label: 'Categoría incluye cama', permiso: 'reportesCamas' },
    { id: 'estado_financiero', label: 'Estado financiero', permiso: 'verFinanzas' },
    { id: 'precio_inscripcion', label: 'Precio de inscripción (Bs)', permiso: 'verFinanzas' },
    { id: 'saldo_pendiente', label: 'Saldo pendiente (Bs)', permiso: 'verFinanzas' }
];
const VALORES_REPORTE = [
    { id: 'personas', label: 'Cantidad de personas' },
    { id: 'nombres_personas', label: 'Lista de nombres de personas', permiso: 'inscritosVer' },
    { id: 'personas_con_cama', label: 'Inscritos en categoría con cama', permiso: 'reportesCamas' },
    { id: 'monto_pagado', label: 'Total pagado (Bs)', financiero: true },
    { id: 'promedio_pagado', label: 'Promedio pagado por persona (Bs)', financiero: true },
    { id: 'precio_inscripcion', label: 'Total de inscripciones (Bs)', financiero: true },
    { id: 'promedio_inscripcion', label: 'Precio promedio de inscripción (Bs)', financiero: true },
    { id: 'saldo_pendiente', label: 'Saldo pendiente total (Bs)', financiero: true }
];
const CAMPOS_REPORTE_ACCIONES = [
    { id: 'campeonato', label: 'Campeonato' },
    { id: 'fecha', label: 'Fecha de la acción' },
    { id: 'partido', label: 'Partido' },
    { id: 'fase', label: 'Fase' },
    { id: 'equipo', label: 'Equipo de la acción' },
    { id: 'equipo_punto', label: 'Equipo que suma el punto' },
    { id: 'jugador', label: 'Jugador/a' },
    { id: 'tipo_accion', label: 'Tipo de acción' },
    { id: 'momento', label: 'Minuto / set' }
];
const CAMPOS_REPORTE_RESULTADOS = [
    { id: 'campeonato', label: 'Campeonato' },
    { id: 'fecha', label: 'Fecha del partido' },
    { id: 'partido', label: 'Partido' },
    { id: 'fase', label: 'Fase' },
    { id: 'equipo', label: 'Equipo' },
    { id: 'oponente', label: 'Oponente' },
    { id: 'resultado', label: 'Resultado del equipo' },
    { id: 'marcador_favor', label: 'Marcador a favor (goles / sets)' },
    { id: 'marcador_contra', label: 'Marcador en contra (goles / sets)' }
];
const VALORES_REPORTE_ACCIONES = [
    { id: 'acciones', label: 'Cantidad de acciones' },
    { id: 'goles', label: 'Goles' },
    { id: 'puntos', label: 'Puntos a favor' }
];
const VALORES_REPORTE_RESULTADOS = [
    { id: 'partidos', label: 'Partidos finalizados (por equipo)' },
    { id: 'victorias', label: 'Victorias' },
    { id: 'empates', label: 'Empates' },
    { id: 'derrotas', label: 'Derrotas' },
    { id: 'marcador_favor', label: 'Marcador a favor (goles / sets)' },
    { id: 'marcador_contra', label: 'Marcador en contra (goles / sets)' }
];
const CAMPOS_INSCRITOS_ESTANDAR = new Set([
    'id', 'ci', 'nombre_completo', 'genero', 'fecha_nacimiento', 'es_menor', 'telefono',
    'foto_perfil_url', 'celula', 'equipo', 'talla_polera', 'tipo_inscripcion_id',
    'precio_personalizado', 'es_staff', 'actividad_favorita', 'habilidad_especial',
    'sabe_nadar', 'contacto_emergencia', 'alergias_medicina', 'tutor_nombre',
    'tutor_telefono', 'estado_carta', 'carta_compromiso_url', 'responsable_staff_id',
    'created_at', 'updated_at'
]);
const CELULAS_PREDEFINIDAS = [
    'Alfa y Omega', 'Armadura de Dios', 'Beth Shalom', 'Ejercito de Dios', 'Gaditas',
    'Generación de Fuego', 'Getsemaní', 'Hijas del Rey', 'Talita Cumi', 'Segadores', 'Ninguna'
];
const TIPOS_ARCHIVO_ADMITIDOS = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];

function renderizarTablaConfiguracionCamposInscripcion() {
    const tbody = document.getElementById('tablaConfigCamposInscripcion');
    tbody.innerHTML = CAMPOS_CONFIGURABLES_INSCRIPCION.map(campo => {
        const controles = ['admin', 'portal'].map(superficie => {
            const config = obtenerConfiguracionCampoInscripcion(
                configuracionCamposInscripcionAdmin,
                campo.key,
                superficie
            );
            const idVisible = `configCampo_${campo.key}_${superficie}_visible`;
            const idRequired = `configCampo_${campo.key}_${superficie}_required`;
            return `<div class="flex flex-wrap gap-x-4 gap-y-2">
                <label for="${idVisible}" class="inline-flex items-center gap-1.5">
                    <input id="${idVisible}" type="checkbox" data-campo-config="${campo.key}" data-superficie-config="${superficie}" data-propiedad-config="visible" ${config.visible ? 'checked' : ''}>
                    Visible
                </label>
                <label for="${idRequired}" class="inline-flex items-center gap-1.5">
                    <input id="${idRequired}" type="checkbox" data-campo-config="${campo.key}" data-superficie-config="${superficie}" data-propiedad-config="required" ${config.required ? 'checked' : ''} ${config.visible ? '' : 'disabled'}>
                    Obligatorio
                </label>
            </div>`;
        });
        return `<tr>
            <th scope="row" class="p-2 font-semibold">${escaparHtml(campo.label)}</th>
            <td class="p-2">${controles[0]}</td>
            <td class="p-2">${controles[1]}</td>
        </tr>`;
    }).join('');
}

document.getElementById('tablaConfigCamposInscripcion').addEventListener(
    'change',
    cambiarCampoConfiguracionInscripcion
);

function aplicarConfiguracionCamposFormularioAdmin() {
    for (const campo of CAMPOS_CONFIGURABLES_INSCRIPCION) {
        const superficie = campo.admin;
        const config = obtenerConfiguracionCampoInscripcion(
            configuracionCamposInscripcionAdmin,
            campo.key,
            'admin'
        );
        const wrapper = document.getElementById(superficie.wrapper);
        const input = superficie.input ? document.getElementById(superficie.input) : null;
        if (wrapper) wrapper.classList.toggle('hidden', !config.visible);
        if (input) {
            const obligatorio = config.visible && config.required;
            input.required = obligatorio && campo.key !== 'foto_perfil_url';
            const label = document.querySelector(`label[for="${superficie.input}"]`);
            actualizarIndicadorCampoObligatorio(label, obligatorio);
        }
    }

    const fechaVisible = obtenerConfiguracionCampoInscripcion(
        configuracionCamposInscripcionAdmin,
        'fecha_nacimiento',
        'admin'
    ).visible;
    document.getElementById('newCampoEdad').classList.toggle('hidden', !fechaVisible);
    actualizarVisibilidadTutorInscripcionAdmin();
}

function actualizarVisibilidadTutorInscripcionAdmin() {
    const configNombre = obtenerConfiguracionCampoInscripcion(configuracionCamposInscripcionAdmin, 'tutor_nombre', 'admin');
    const configTelefono = obtenerConfiguracionCampoInscripcion(configuracionCamposInscripcionAdmin, 'tutor_telefono', 'admin');
    const fecha = convertirFechaNacimientoISO(document.getElementById('newFechaNac').value.trim());
    const esMenor = fecha ? calcularEdad(fecha) < 18 : document.getElementById('newEsMenor').checked;
    for (const [config, id] of [
        [configNombre, 'newTutorNombre'],
        [configTelefono, 'newTutorTel']
    ]) {
        const input = document.getElementById(id);
        input.required = esMenor && config.visible && config.required;
        actualizarIndicadorCampoObligatorio(
            document.querySelector(`label[for="${id}"]`),
            input.required
        );
    }
    document.getElementById('newSecTutor').classList.toggle(
        'hidden',
        !esMenor || (!configNombre.visible && !configTelefono.visible)
    );
}

function actualizarIndicadorCampoObligatorio(label, obligatorio) {
    if (!label) return;
    let indicador = label.querySelector('[data-indicador-obligatorio]');
    if (obligatorio && !indicador) {
        indicador = document.createElement('span');
        indicador.dataset.indicadorObligatorio = 'true';
        indicador.textContent = ' *';
        label.append(indicador);
    } else if (!obligatorio && indicador) {
        indicador.remove();
    }
}

async function cargarConfiguracionCamposInscripcionAdmin() {
    const estado = document.getElementById('estadoConfigCamposInscripcion');
    const boton = document.getElementById('btnGuardarConfigCamposInscripcion');
    boton.disabled = true;
    configuracionCamposInscripcionAdminDisponible = false;
    try {
        const { data, error } = await db.from('configuracion_sistema')
            .select('valor')
            .eq('clave', CLAVE_CONFIG_CAMPOS_INSCRIPCION)
            .maybeSingle();
        if (error) throw new Error(error.message);
        configuracionCamposInscripcionAdmin = normalizarConfiguracionCamposInscripcion(data?.valor ?? null);
        configuracionCamposInscripcionAdminDisponible = true;
        estado.textContent = 'Configuración cargada para la gestión activa.';
        estado.classList.remove('text-red-600');
    } catch (error) {
        console.error('Error cargando campos de inscripción:', error);
        estado.textContent = `No se pudo cargar la configuración de campos: ${error.message}`;
        estado.classList.add('text-red-600');
    }
    renderizarTablaConfiguracionCamposInscripcion();
    aplicarConfiguracionCamposFormularioAdmin();
    boton.disabled = !configuracionCamposInscripcionAdminDisponible || !tienePermisoAdmin('gestiones');
}

function cambiarCampoConfiguracionInscripcion(event) {
    const input = event.target.closest('[data-campo-config]');
    if (!input) return;
    const { campoConfig: key, superficieConfig: superficie, propiedadConfig: propiedad } = input.dataset;
    const config = configuracionCamposInscripcionAdmin.fields[key]?.[superficie];
    if (!config || !['admin', 'portal'].includes(superficie) || !['visible', 'required'].includes(propiedad)) return;
    config[propiedad] = input.checked;
    if (propiedad === 'visible' && !input.checked) {
        config.required = false;
        const obligatorio = document.getElementById(`configCampo_${key}_${superficie}_required`);
        obligatorio.checked = false;
        obligatorio.disabled = true;
    } else if (propiedad === 'visible') {
        const obligatorio = document.getElementById(`configCampo_${key}_${superficie}_required`);
        obligatorio.disabled = false;
    }
}

async function guardarConfiguracionCamposInscripcionAdmin() {
    if (!tienePermisoAdmin('gestiones') || !configuracionCamposInscripcionAdminDisponible) {
        return alert('No se puede guardar la configuración hasta cargarla correctamente y tener permiso para gestionar.');
    }
    const boton = document.getElementById('btnGuardarConfigCamposInscripcion');
    const estado = document.getElementById('estadoConfigCamposInscripcion');
    boton.disabled = true;
    estado.textContent = 'Guardando configuración…';
    try {
        const { error } = await db.from('configuracion_sistema').upsert({
            clave: CLAVE_CONFIG_CAMPOS_INSCRIPCION,
            valor: JSON.stringify(configuracionCamposInscripcionAdmin)
        });
        if (error) throw new Error(error.message);
        configuracionCamposInscripcionAdmin = normalizarConfiguracionCamposInscripcion(
            configuracionCamposInscripcionAdmin
        );
        renderizarTablaConfiguracionCamposInscripcion();
        aplicarConfiguracionCamposFormularioAdmin();
        estado.textContent = 'Configuración guardada para esta gestión.';
        estado.classList.remove('text-red-600');
    } catch (error) {
        console.error('Error guardando campos de inscripción:', error);
        estado.textContent = `No se pudo guardar la configuración: ${error.message}`;
        estado.classList.add('text-red-600');
    } finally {
        boton.disabled = false;
    }
}

function validarArchivo(file, soloImagen = false) {
    const tiposPermitidos = soloImagen
        ? TIPOS_ARCHIVO_ADMITIDOS.filter(tipo => tipo.startsWith('image/'))
        : TIPOS_ARCHIVO_ADMITIDOS;
    const limiteBytes = soloImagen ? 5 * 1024 * 1024 : 10 * 1024 * 1024;
    if (!file || !tiposPermitidos.includes(file.type)) {
        alert(soloImagen
            ? 'Selecciona una imagen PNG, JPG o WebP.'
            : 'Selecciona una imagen PNG, JPG, WebP o un documento PDF.');
        return false;
    }
    if (file.size > limiteBytes) {
        alert(`El archivo supera el límite de ${soloImagen ? '5' : '10'} MB.`);
        return false;
    }
    return true;
}

function nombreArchivoAleatorio(file) {
    const extensionPorTipo = {
        'image/jpeg': 'jpg',
        'image/png': 'png',
        'image/webp': 'webp',
        'application/pdf': 'pdf'
    };
    return `${crypto.randomUUID()}.${extensionPorTipo[file.type]}`;
}

function inicializarSelectoresCelula() {
    const opciones = CELULAS_PREDEFINIDAS.map(celula => `<option value="${celula}">${celula}</option>`).join('');
    document.querySelectorAll('.select-celula').forEach(select => {
        select.innerHTML = `<option value="">-- Seleccione Célula --</option>${opciones}<option value="Otra">Otra</option>`;
    });
}

function exportarInscritosCsv() {
    descargarCsv('inscritos-jesus-camp-2027.csv', CAMPOS_IMPORTABLES_INSCRITOS, listaInscritosGlobal);
}

function normalizarBooleanoCsv(valor, columna) {
    if (valor === undefined || valor === '') return null;
    const normalizado = valor.toLocaleLowerCase('es');
    if (['true', 'si', 'sí', '1', 'verdadero'].includes(normalizado)) return true;
    if (['false', 'no', '0', 'falso'].includes(normalizado)) return false;
    throw new Error(`El valor de ${columna} debe ser Sí/No o true/false.`);
}

function prepararImportacionInscritos(archivo) {
    const vista = document.getElementById('vistaPreviaImportacionInscritos');
    if (!archivo) return;
    if (!tienePermisoAdmin('inscritosVer') || !tienePermisoAdmin('inscritosCrear') || !tienePermisoAdmin('inscritosEditar')) {
        alert('Para importar, necesitas permisos para ver, crear y editar inscritos.');
        document.getElementById('archivoImportarInscritos').value = '';
        return;
    }
    archivo.text().then(texto => {
        const filas = analizarCsv(texto);
        const permitidas = new Set(CAMPOS_IMPORTABLES_INSCRITOS);
        const ciExistentes = new Map(listaInscritosGlobal.map(inscrito => [String(inscrito.ci || '').trim().toLowerCase(), inscrito]));
        const cisArchivo = new Set();
        const errores = [];
        importacionInscritosPendiente = filas.map(({ numero, datos }) => {
            const campos = Object.keys(datos).filter(campo => campo && !permitidas.has(campo));
            const ci = datos.ci?.trim();
            const nombre = datos.nombre_completo?.trim();
            let error = '';
            if (campos.length) error = `Columnas no admitidas: ${campos.join(', ')}`;
            else if (!ci || !nombre) error = 'C.I. y nombre_completo son obligatorios.';
            else if (cisArchivo.has(ci.toLowerCase())) error = `C.I. duplicada en el archivo: ${ci}`;
            else cisArchivo.add(ci.toLowerCase());
            const actual = ciExistentes.get((ci || '').toLowerCase());
            if (!error) {
                try {
                    const generoImportado = datos.genero?.toLowerCase();
                    const generoHistoricoSinCambios = actual &&
                        generoImportado === String(actual.genero || '').toLowerCase();
                    if (!generoImportado && !actual) {
                        throw new Error('genero es obligatorio y debe ser varon o mujer.');
                    }
                    if (generoImportado && !['varon', 'mujer'].includes(generoImportado) && !generoHistoricoSinCambios) {
                        throw new Error('genero debe ser varon o mujer para nuevas inscripciones.');
                    }
                    if (datos.foto_perfil_url && !urlFotoPerfilImportadaSegura(datos.foto_perfil_url)) {
                        throw new Error('foto_perfil_url debe ser una URL pública de fotos de este proyecto.');
                    }
                    const fecha = datos.fecha_nacimiento
                        ? (/^\d{4}-\d{2}-\d{2}$/.test(datos.fecha_nacimiento)
                            ? datos.fecha_nacimiento
                            : convertirFechaNacimientoISO(datos.fecha_nacimiento))
                        : null;
                    if (datos.fecha_nacimiento) {
                        const fechaDate = fecha ? new Date(`${fecha}T00:00:00Z`) : null;
                        if (!fechaDate || Number.isNaN(fechaDate.getTime()) || fechaDate.toISOString().slice(0, 10) !== fecha) {
                            throw new Error('fecha_nacimiento debe ser válida y usar AAAA-MM-DD o dd/mm/aaaa.');
                        }
                    }
                    ['es_menor', 'es_staff', 'sabe_nadar'].forEach(campo => normalizarBooleanoCsv(datos[campo], campo));
                    if (!actual && !datos.sabe_nadar) throw new Error('sabe_nadar es obligatorio al crear un registro.');
                    if (datos.precio_personalizado && !Number.isFinite(Number(datos.precio_personalizado))) {
                        throw new Error('precio_personalizado debe ser un número.');
                    }
                } catch (validationError) {
                    error = validationError.message;
                }
            }
            if (error) errores.push(`Fila ${numero}: ${error}`);
            return { numero, datos, actual, error };
        });
        const validas = importacionInscritosPendiente.filter(fila => !fila.error);
        document.getElementById('estadoImportacionInscritos').textContent =
            `${validas.filter(fila => fila.actual).length} actualización(es), ${validas.filter(fila => !fila.actual).length} nuevo(s), ${errores.length} error(es).`;
        document.getElementById('tablaVistaPreviaImportacionInscritos').innerHTML = `
            ${errores.length ? `<ul class="mb-3 list-disc pl-5 text-xs text-red-800">${errores.map(escaparHtml).join('')}</ul>` : ''}
            <table class="w-full text-left text-xs"><thead><tr><th class="p-2">Fila</th><th class="p-2">C.I.</th><th class="p-2">Nombre</th><th class="p-2">Acción</th><th class="p-2">Validación</th></tr></thead>
            <tbody>${importacionInscritosPendiente.slice(0, 100).map(fila => `<tr class="border-t ${fila.error ? 'text-red-700' : ''}">
                <td class="p-2">${fila.numero}</td><td class="p-2">${escaparHtml(fila.datos.ci)}</td><td class="p-2">${escaparHtml(fila.datos.nombre_completo)}</td>
                <td class="p-2">${fila.actual ? 'Actualizar' : 'Crear'}</td><td class="p-2">${escaparHtml(fila.error || 'Lista')}</td>
            </tr>`).join('')}</tbody></table>
            ${importacionInscritosPendiente.length > 100 ? `<p class="mt-2 text-xs text-gray-600">Mostrando las primeras 100 filas de ${importacionInscritosPendiente.length}.</p>` : ''}`;
        document.getElementById('btnConfirmarImportacionInscritos').disabled = errores.length > 0 || !validas.length;
        vista.classList.remove('hidden');
    }).catch(error => {
        console.error('Error leyendo CSV de inscritos:', error);
        alert(`No se pudo leer el CSV: ${error.message}`);
    }).finally(() => {
        document.getElementById('archivoImportarInscritos').value = '';
    });
}

function valorInscritoCsv(fila, campo) {
    if (fila[campo] === undefined || fila[campo] === '') return null;
    if (campo === 'genero') return fila[campo].toLowerCase();
    if (campo === 'foto_perfil_url') return urlFotoPerfilImportadaSegura(fila[campo]);
    if (campo === 'fecha_nacimiento') {
        return /^\d{4}-\d{2}-\d{2}$/.test(fila[campo]) ? fila[campo] : convertirFechaNacimientoISO(fila[campo]);
    }
    if (['es_menor', 'es_staff', 'sabe_nadar'].includes(campo)) {
        return normalizarBooleanoCsv(fila[campo], campo);
    }
    if (campo === 'precio_personalizado') return Number(fila[campo]);
    return fila[campo];
}

async function confirmarImportacionInscritos() {
    const filas = importacionInscritosPendiente;
    if (!filas.length || filas.some(fila => fila.error)) return;
    const insertables = filas.filter(fila => !fila.actual).length;
    const actualizables = filas.length - insertables;
    if (!confirm(`Se crearán ${insertables} inscrito(s) y se actualizarán ${actualizables} por C.I. ¿Continuar?`)) return;
    const boton = document.getElementById('btnConfirmarImportacionInscritos');
    boton.disabled = true;
    let creados = 0;
    let actualizados = 0;
    try {
        for (const fila of filas) {
            const payload = {};
            CAMPOS_IMPORTABLES_INSCRITOS
                .filter(campo => campo !== 'ci' && campo !== 'nombre_completo')
                .forEach(campo => {
                    if (Object.hasOwn(fila.datos, campo) && fila.datos[campo] !== '') {
                        payload[campo] = valorInscritoCsv(fila.datos, campo);
                    } else if (!fila.actual) {
                        payload[campo] = null;
                    }
                });
            payload.ci = fila.datos.ci.trim();
            payload.nombre_completo = fila.datos.nombre_completo.trim();
            if (!payload.equipo) payload.equipo = 'Sin Asignar';
            if (payload.es_staff === null || payload.es_staff === undefined) payload.es_staff = false;
            if (payload.es_menor === null || payload.es_menor === undefined) {
                payload.es_menor = payload.fecha_nacimiento ? calcularEdad(payload.fecha_nacimiento) < 18 : false;
            }
            if (!fila.actual && payload.sabe_nadar === null) payload.sabe_nadar = false;
            if (!fila.datos.estado_carta) payload.estado_carta = 'Pendiente';
            const consulta = fila.actual
                ? db.from('inscritos').update(payload).eq('id', fila.actual.id).select('id').maybeSingle()
                : db.from('inscritos').insert([payload]).select('id').single();
            const { data, error } = await consulta;
            if (error) throw new Error(`Fila ${fila.numero} (${fila.datos.ci}): ${error.message}`);
            if (!data) throw new Error(`Fila ${fila.numero} (${fila.datos.ci}): no se modificó ningún registro.`);
            if (fila.actual) actualizados++;
            else creados++;
        }
        await registrarLogAuditoria('Importación CSV', 'Inscritos', `Creó ${creados} y actualizó ${actualizados} registros.`);
        alert(`Importación completada: ${creados} nuevo(s), ${actualizados} actualizado(s).`);
        cancelarImportacionInscritos();
        await cargarTodoElDashboard();
    } catch (error) {
        console.error('Importación parcial de inscritos:', error);
        document.getElementById('estadoImportacionInscritos').textContent =
            `Importación detenida tras ${creados + actualizados} registro(s): ${error.message}. Vuelve a seleccionar el CSV para revalidar el estado actual.`;
        boton.disabled = true;
        try {
            await cargarTodoElDashboard();
        } catch (errorCarga) {
            console.error('No se pudo actualizar la lista tras la importación parcial:', errorCarga);
        }
    }
}

function cancelarImportacionInscritos() {
    importacionInscritosPendiente = [];
    document.getElementById('vistaPreviaImportacionInscritos').classList.add('hidden');
}

function verInscrito(id) {
    const inscrito = listaInscritosGlobal.find(item => String(item.id) === String(id));
    if (!inscrito) {
        db.from('inscritos').select('*').eq('id', id).single().then(({ data, error }) => {
            if (error || !data) {
                console.error('No se pudieron cargar los datos del inscrito:', error);
                alert(`No se pudieron cargar los datos del inscrito${error ? `: ${error.message}` : '.'}`);
                return;
            }
            mostrarVistaInscrito(data);
        });
        return;
    }
    mostrarVistaInscrito(inscrito);
}

function mostrarVistaInscrito(inscrito) {
    const foto = urlArchivoSegura(inscrito.foto_perfil_url);
    const campos = [
        ['C.I.', inscrito.ci], ['Nombre completo', inscrito.nombre_completo],
        ['Género', { varon: 'Varón', mujer: 'Mujer', otro: 'Otro / Prefiero no decir' }[inscrito.genero] || inscrito.genero],
        ['Fecha de nacimiento', inscrito.fecha_nacimiento ? formatearFechaLatina(inscrito.fecha_nacimiento) : ''],
        ['Teléfono', inscrito.telefono], ['Célula', inscrito.celula], ['Equipo', inscrito.equipo],
        ['Tipo de inscripción', inscrito.tipos_inscripcion?.nombre], ['Talla de polera', inscrito.talla_polera],
        ['Actividad favorita', inscrito.actividad_favorita], ['Habilidad / talento', inscrito.habilidad_especial],
        ['Sabe nadar', inscrito.sabe_nadar === true ? 'Sí' : inscrito.sabe_nadar === false ? 'No' : ''],
        ['Es staff', inscrito.es_staff ? 'Sí' : 'No'], ['Es menor de edad', inscrito.es_menor ? 'Sí' : 'No'],
        ['Contacto de emergencia', inscrito.contacto_emergencia], ['Alergias / medicamentos', inscrito.alergias_medicina],
        ['Tutor', inscrito.tutor_nombre], ['Teléfono del tutor', inscrito.tutor_telefono],
        ['Estado de carta', inscrito.estado_carta]
    ].filter(([, valor]) => valor !== null && valor !== undefined && valor !== '');
    document.getElementById('contenidoVistaInscrito').innerHTML = `
        <div class="flex flex-col gap-4 sm:flex-row">
            ${foto ? `<img src="${escaparHtml(foto)}" alt="Foto de ${escaparHtml(inscrito.nombre_completo)}" class="h-32 w-32 rounded-xl border object-cover">` : '<div class="flex h-32 w-32 items-center justify-center rounded-xl bg-gray-100 text-4xl text-gray-400"><i class="fa-solid fa-user"></i></div>'}
            <dl class="grid flex-1 grid-cols-1 gap-3 sm:grid-cols-2">${campos.map(([etiqueta, valor]) =>
        `<div><dt class="text-[10px] font-bold uppercase text-gray-500">${escaparHtml(etiqueta)}</dt><dd class="mt-0.5 break-words text-sm text-gray-900">${escaparHtml(valor)}</dd></div>`
    ).join('')}</dl>
        </div>`;
    document.getElementById('modalVistaInscrito').classList.remove('hidden');
    document.getElementById('modalVistaInscrito').classList.add('flex');
}

function cerrarVistaInscrito() {
    const modal = document.getElementById('modalVistaInscrito');
    modal.classList.add('hidden');
    modal.classList.remove('flex');
}

function actualizarCampoOtraCelula(select, inputId) {
    const input = document.getElementById(inputId);
    const esOtra = select.value === 'Otra';
    input.classList.toggle('hidden', !esOtra);
    document.querySelector(`label[for="${inputId}"]`)?.classList.toggle('hidden', !esOtra);
    input.required = esOtra;
}

function asignarCelula(selectId, inputId, valor) {
    const select = document.getElementById(selectId);
    const input = document.getElementById(inputId);
    const celula = valor || '';
    const esPredefinida = CELULAS_PREDEFINIDAS.includes(celula);

    select.value = esPredefinida ? celula : (celula ? 'Otra' : '');
    input.value = esPredefinida ? '' : celula;
    actualizarCampoOtraCelula(select, inputId);
}

function obtenerCelula(selectId, inputId) {
    const select = document.getElementById(selectId);
    return select.value === 'Otra'
        ? document.getElementById(inputId).value.trim()
        : select.value;
}

inicializarSelectoresCelula();

function formatearFechaLatina(fechaStr) {
    return formatearFechaDDMMYYYY(fechaStr);
}

function convertirFechaNacimientoISO(valor) {
    return convertirFechaDDMMYYYYaISO(valor);
}

function calcularEdad(fechaISO) {
    const [anio, mes, dia] = fechaISO.split('-').map(Number);
    const hoy = new Date();
    let edad = hoy.getFullYear() - anio;
    if (hoy.getMonth() + 1 < mes || (hoy.getMonth() + 1 === mes && hoy.getDate() < dia)) edad--;
    return edad;
}

function calcularEdadDesdeFecha(inputId, targetTextId, secMenorId) {
    const val = document.getElementById(inputId).value;
    const fechaISO = convertirFechaNacimientoISO(val);
    if (!fechaISO) {
        document.getElementById(targetTextId).value = '';
        return;
    }

    const edad = calcularEdad(fechaISO);

    document.getElementById(targetTextId).value = `${edad} años`;

    const secMenor = document.getElementById(secMenorId);
    if (secMenor) {
        if (edad < 18) secMenor.classList.remove('hidden');
        else secMenor.classList.add('hidden');
    }
}

async function optimizarYComprimirImagen(archivo, maxDimension = 1600, calidad = 0.8) {
    if (!archivo.type.startsWith('image/')) return archivo;

    return new Promise((resolve) => {
        const reader = new FileReader();
        reader.readAsDataURL(archivo);
        reader.onload = (e) => {
            const img = new Image();
            img.src = e.target.result;
            img.onload = () => {
                let width = img.width;
                let height = img.height;

                if (width > maxDimension || height > maxDimension) {
                    if (width > height) {
                        height = Math.round((height * maxDimension) / width);
                        width = maxDimension;
                    } else {
                        width = Math.round((width * maxDimension) / height);
                        height = maxDimension;
                    }
                }

                const canvas = document.createElement('canvas');
                canvas.width = width;
                canvas.height = height;
                const ctx = canvas.getContext('2d');
                ctx.drawImage(img, 0, 0, width, height);

                canvas.toBlob((blob) => {
                    if (!blob) return resolve(archivo);
                    const compressedFile = new File([blob], archivo.name.replace(/\.[^/.]+$/, ".jpg"), {
                        type: 'image/jpeg',
                        lastModified: Date.now()
                    });
                    resolve(compressedFile);
                }, 'image/jpeg', calidad);
            };
            img.onerror = () => resolve(archivo);
        };
        reader.onerror = () => resolve(archivo);
    });
}

function urlFotoPerfilImportadaSegura(valor) {
    const urlSegura = urlArchivoSegura(valor);
    if (!urlSegura) return '';
    try {
        return new URL(urlSegura).pathname.startsWith('/storage/v1/object/public/jc-profile-photos/')
            ? urlSegura
            : '';
    } catch {
        return '';
    }
}

async function subirFotoInscripcion(archivo, rutaBase) {
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(archivo.type) || archivo.size > 3 * 1024 * 1024) {
        throw new Error('Usa una imagen JPG, PNG o WebP de hasta 3 MB.');
    }
    const archivoOptimizado = await optimizarYComprimirImagen(archivo);
    const ruta = `${rutaBase}/${nombreArchivoAleatorio(archivoOptimizado)}`;
    const { error } = await db.storage.from('jc-profile-photos').upload(ruta, archivoOptimizado, {
        cacheControl: '3600',
        upsert: false,
        contentType: archivoOptimizado.type
    });
    if (error) throw new Error(`No se pudo subir la foto: ${error.message}`);
    const url = urlFotoPerfilImportadaSegura(
        db.storage.from('jc-profile-photos').getPublicUrl(ruta).data?.publicUrl
    );
    if (!url) {
        await eliminarFotoInscripcion(ruta, 'No se pudo limpiar una foto sin URL válida:');
        throw new Error('Storage no devolvió una URL válida para la foto.');
    }
    return { ruta, url };
}

async function eliminarFotoInscripcion(ruta, descripcion) {
    try {
        const { error } = await db.storage.from('jc-profile-photos').remove([ruta]);
        if (error) console.error(descripcion, error);
    } catch (error) {
        console.error(descripcion, error);
    }
}

function previsualizarFotoNuevaInscripcion(input) {
    const preview = document.getElementById('newFotoPerfilPreview');
    const estado = document.getElementById('newFotoPerfilEstado');
    if (preview.dataset.objectUrl) URL.revokeObjectURL(preview.dataset.objectUrl);
    const archivo = input.files?.[0];
    if (!archivo) {
        delete preview.dataset.objectUrl;
        if (!document.getElementById('newFotoPerfilUrl').value) {
            preview.removeAttribute('src');
            preview.classList.add('hidden');
            estado.textContent = 'Opcional. JPG, PNG o WebP; máximo 3 MB.';
        }
        return;
    }
    document.getElementById('newFotoPerfilUrl').value = '';
    preview.dataset.objectUrl = URL.createObjectURL(archivo);
    preview.src = preview.dataset.objectUrl;
    preview.classList.remove('hidden');
    estado.textContent = 'La foto se guardará junto con la inscripción.';
}

function mostrarFotoHistoricaNuevaInscripcion(valor) {
    const url = urlFotoPerfilImportadaSegura(valor);
    const input = document.getElementById('newFotoPerfil');
    const preview = document.getElementById('newFotoPerfilPreview');
    const estado = document.getElementById('newFotoPerfilEstado');
    if (preview.dataset.objectUrl) URL.revokeObjectURL(preview.dataset.objectUrl);
    delete preview.dataset.objectUrl;
    input.value = '';
    document.getElementById('newFotoPerfilUrl').value = url;
    if (!url) {
        preview.removeAttribute('src');
        preview.classList.add('hidden');
        estado.textContent = 'Opcional. JPG, PNG o WebP; máximo 3 MB.';
        return;
    }
    preview.src = url;
    preview.classList.remove('hidden');
    estado.textContent = 'Foto recuperada de la gestión anterior; puedes reemplazarla con otra imagen.';
}

function limpiarVistaPreviaFotoNuevaInscripcion() {
    const input = document.getElementById('newFotoPerfil');
    const preview = document.getElementById('newFotoPerfilPreview');
    if (preview.dataset.objectUrl) URL.revokeObjectURL(preview.dataset.objectUrl);
    delete preview.dataset.objectUrl;
    preview.removeAttribute('src');
    preview.classList.add('hidden');
    document.getElementById('newFotoPerfilUrl').value = '';
    document.getElementById('newFotoPerfilEstado').textContent = 'Opcional. JPG, PNG o WebP; máximo 3 MB.';
    if (input) input.value = '';
}

function toggleFormulario(idContainer) {
    const container = document.getElementById(idContainer);
    if (!container) return;
    const seAbrira = container.classList.contains('hidden');
    container.classList.toggle('hidden');
    if (seAbrira && idContainer === 'formContenedorCampamentista') {
        const select = document.getElementById('newResponsableStaff');
        const responsableActual = String(adminSesion?.id || '');
        if (Array.from(select.options).some(opcion => opcion.value === responsableActual)) {
            select.value = responsableActual;
        }
    }
}

async function guardarQrSistema() {
    const esSuper = !adminSesion?.rol_id || adminSesion.roles?.nombre === 'SuperAdmin';
    if (!(esSuper || permisosAdmin.ingresosConfig)) return alert('No tienes permiso para configurar el QR de pago.');
    const fileInput = document.getElementById('inputQrAdmin');
    if (fileInput.files.length === 0) return alert('Selecciona una imagen de QR.');

    const archivoOriginal = fileInput.files[0];
    if (!validarArchivo(archivoOriginal, true)) return;
    let file = await optimizarYComprimirImagen(archivoOriginal);
    const fileName = `qr_oficial_${nombreArchivoAleatorio(file)}`;

    const { data: uploadData, error: uploadErr } = await db.storage.from('comprobantes').upload(fileName, file);
    if (uploadErr) return alert('Error subiendo QR: ' + uploadErr.message);

    const { data: urlData } = db.storage.from('comprobantes').getPublicUrl(fileName);

    const { error } = await db.from('configuracion_sistema').upsert({ clave: 'qr_pago_url', valor: urlData.publicUrl });
    if (error) {
        console.error('Error guardando configuración del QR:', error);
        return alert(`No se pudo guardar la configuración del QR: ${error.message}`);
    }
    await registrarLogAuditoria('Actualización QR', 'Ingresos', 'Cambió la imagen del QR oficial de pago');
    alert('Código QR actualizado correctamente.');
}

async function registrarLogAuditoria(accion, modulo, detalle) {
    try {
        await db.from('auditoria_logs').insert([{
            admin_nombre: adminSesion?.nombre || 'Administración',
            accion: accion,
            modulo: modulo,
            detalle: detalle
        }]);
    } catch (err) {
        console.error('Error registrando log:', err);
    }
}

async function cargarAuditoriaLogs() {
    const { data: logs } = await db.from('auditoria_logs').select('*').order('created_at', { ascending: false }).limit(50);
    const tbody = document.getElementById('tblLogsAuditoria');
    if (!tbody) return;

    tbody.innerHTML = '';
    (logs || []).forEach(l => {
        const fechaFmt = formatearFechaHora24(l.created_at || l.fecha);
        tbody.innerHTML += `
            <tr>
                <td class="p-2 font-mono text-gray-500">${fechaFmt}</td>
                <td class="p-2 font-bold text-gray-800">${escaparHtml(l.admin_nombre || 'Sistema')}</td>
                <td class="p-2"><span class="bg-indigo-50 text-indigo-700 font-bold px-2 py-0.5 rounded">${escaparHtml(l.modulo || 'General')}</span></td>
                <td class="p-2 font-semibold">${escaparHtml(l.accion)}</td>
                <td class="p-2 text-gray-600">${escaparHtml(l.detalle || '-')}</td>
            </tr>
        `;
    });
}

function verCambiosSolicitadosModal(idSol) {
    const sol = solicitudesEdicionGlobal.find(s => s.id === idSol);
    if (!sol) return;

    const ins = sol.inscritos || {};
    const cont = document.getElementById('contenidoComparativoCambios');
    cont.innerHTML = `
        <p class="font-bold text-gray-700 border-b pb-1">Campamentista: <span class="text-indigo-700">${escaparHtml(ins.nombre_completo)}</span> (C.I. ${escaparHtml(ins.ci)})</p>
        <div class="grid grid-cols-2 gap-2 bg-gray-50 p-3 rounded-xl border text-[11px]">
            <div class="font-bold text-gray-500 uppercase">Campo</div>
            <div class="grid grid-cols-2 gap-1 font-bold text-gray-500 uppercase">
                <span>Valor Actual</span>
                <span class="text-blue-600">Nuevo Solicitado</span>
            </div>
        </div>
    `;

    const mapaCampos = {
        nombre_completo: 'Nombre Completo',
        telefono: 'Teléfono',
        fecha_nacimiento: 'Fecha Nacimiento',
        celula: 'Célula',
        talla_polera: 'Talla Polera',
        actividad_favorita: 'Actividad',
        habilidad_especial: 'Habilidad / Talento',
        sabe_nadar: '¿Sabe nadar?',
        contacto_emergencia: 'Contacto Emergencia',
        alergias_medicina: 'Alergias',
        tutor_nombre: 'Nombre Tutor',
        tutor_telefono: 'Teléfono Tutor'
    };

    Object.keys(mapaCampos).forEach(key => {
        if (sol[key] !== undefined && sol[key] !== null && sol[key] !== ins[key]) {
            let valActual = key === 'fecha_nacimiento'
                ? formatearFechaLatina(ins[key])
                : key === 'sabe_nadar'
                    ? (ins[key] === true ? 'Sí' : ins[key] === false ? 'No' : '(Vacío)')
                    : (ins[key] || '(Vacío)');
            let valNuevo = key === 'fecha_nacimiento'
                ? formatearFechaLatina(sol[key])
                : key === 'sabe_nadar'
                    ? (sol[key] === true ? 'Sí' : 'No')
                    : sol[key];

            cont.innerHTML += `
                <div class="grid grid-cols-2 gap-2 p-2 border-b items-center">
                    <span class="font-bold text-gray-700">${mapaCampos[key]}:</span>
                    <div class="grid grid-cols-2 gap-1 font-semibold">
                        <span class="text-gray-500 line-through">${escaparHtml(valActual)}</span>
                        <span class="text-blue-700 font-bold bg-blue-50 px-1.5 py-0.5 rounded border border-blue-200">${escaparHtml(valNuevo)}</span>
                    </div>
                </div>
            `;
        }
    });

    document.getElementById('pieModalCambiosAcciones').innerHTML = `
        <button onclick="cerrarModalVerCambios()" class="bg-gray-200 text-gray-700 font-bold px-4 py-2 rounded-xl">Cancelar</button>
        <button onclick="procesarEdicion(decodeURIComponent('${argumentoSeguroJs(sol.id)}'), 'Rechazado')" class="bg-red-600 text-white font-bold px-4 py-2 rounded-xl shadow">Rechazar ✕</button>
        <button onclick="procesarEdicion(decodeURIComponent('${argumentoSeguroJs(sol.id)}'), 'Aprobado')" class="bg-green-600 text-white font-bold px-5 py-2 rounded-xl shadow">Aprobar Cambios ✓</button>
    `;

    document.getElementById('modalVerCambiosSolicitados').classList.remove('hidden');
}

function cerrarModalVerCambios() {
    document.getElementById('modalVerCambiosSolicitados').classList.add('hidden');
}

function crearNuevoCampoPersonalizado(e) {
    e.preventDefault();
    if (!tienePermisoAdmin('campos')) return alert('No tienes permiso para gestionar los campos de inscripción.');
    const sqlName = document.getElementById('campoSqlName').value.trim().toLowerCase().replace(/\s+/g, '_');
    const labelName = document.getElementById('campoLabelName').value.trim();
    const tipo = document.getElementById('campoTipo').value;
    if (!/^[a-z][a-z0-9_]{0,62}$/.test(sqlName)) {
        alert('El nombre técnico debe iniciar con una letra y contener solo letras, números o guion bajo (máximo 63 caracteres).');
        return;
    }

    let tipoSql = 'TEXT';
    if (tipo === 'numeric') tipoSql = 'NUMERIC';
    else if (tipo === 'boolean') tipoSql = 'BOOLEAN DEFAULT FALSE';
    else if (tipo === 'date') tipoSql = 'DATE';

    const scriptSql = `-- Ejecutar este comando en Supabase -> SQL Editor:\nALTER TABLE inscritos ADD COLUMN IF NOT EXISTS ${sqlName} ${tipoSql};`;

    document.getElementById('codeSqlOutput').innerText = scriptSql;
    alert(`Campo "${labelName}" configurado. Copia y ejecuta el script generado en Supabase SQL Editor.`);
    e.target.reset();
}

function copiarScriptSql() {
    const code = document.getElementById('codeSqlOutput').innerText;
    navigator.clipboard.writeText(code);
    alert('Script SQL copiado al portapapeles.');
}

function verificarSaldoInscritoSelect(inscritoId) {
    const btnConfirmar = document.getElementById('btnConfirmarCobroDirecto');
    const estado = document.getElementById('pagoAdminSaldoEstado');
    if (!btnConfirmar) return;
    if (!inscritoId) {
        if (estado) estado.textContent = '';
        if (btnConfirmar) {
            btnConfirmar.disabled = false;
            btnConfirmar.classList.remove('opacity-50', 'cursor-not-allowed');
        }
        return;
    }
    const ins = listaInscritosGlobal.find(i => String(i.id) === String(inscritoId));
    if (!ins) {
        if (estado) estado.textContent = '';
        btnConfirmar.disabled = false;
        btnConfirmar.classList.remove('opacity-50', 'cursor-not-allowed');
        return;
    }

    let costo = ins.tipos_inscripcion?.es_manual ? (ins.precio_personalizado || 0) : (ins.tipos_inscripcion?.precio || 140);
    let misPagos = listaPagosSaldoGlobal.filter(p => String(p.inscrito_id) === String(ins.id));
    let abonado = misPagos.reduce((s, p) => s + Number(p.monto), 0);
    let saldo = costo - abonado;
    const estaEditando = Boolean(document.getElementById('pagoAdminIdEdit')?.value);
    if (saldo <= 0 && !estaEditando) {
        if (estado) estado.textContent = `${ins.nombre_completo} ya tiene pagada completamente su inscripción.`;
        btnConfirmar.disabled = true;
        btnConfirmar.classList.add('opacity-50', 'cursor-not-allowed');
    } else {
        if (estado) estado.textContent = '';
        btnConfirmar.disabled = false;
        btnConfirmar.classList.remove('opacity-50', 'cursor-not-allowed');
    }
}

function seleccionarInscritoPagoPorBusqueda(valor) {
    const entrada = document.getElementById('pagoAdminInscritoBusqueda');
    const inscritoId = document.getElementById('pagoAdminInscrito');
    if (!entrada || !inscritoId) return;
    const busqueda = String(valor || '').trim();
    const inscrito = listaInscritosGlobal.find(persona =>
        `${persona.nombre_completo} — C.I.: ${persona.ci}` === busqueda);
    inscritoId.value = inscrito ? String(inscrito.id) : '';
    verificarSaldoInscritoSelect(inscritoId.value);
}

async function guardarCobroDirecto(e) {
    e.preventDefault();
    const form = e.currentTarget;
    if (form.dataset.guardando === 'true') return;
    const editId = document.getElementById('pagoAdminIdEdit').value;
    const esSuper = !adminSesion?.rol_id || adminSesion.roles?.nombre === 'SuperAdmin';
    if (editId ? !(esSuper || permisosAdmin.ingresosEditar) : !(esSuper || permisosAdmin.ingresosCrear)) {
        return alert('No tienes permiso para registrar o editar ingresos.');
    }
    const inscritoId = document.getElementById('pagoAdminInscrito').value;
    const monto = document.getElementById('pagoAdminMonto').value;
    const obs = document.getElementById('pagoAdminObs').value.trim();
    const fileInput = document.getElementById('pagoAdminFile');

    if (!inscritoId || !monto) return alert('Selecciona un campamentista e ingresa el monto.');

    const boton = document.getElementById('btnConfirmarCobroDirecto');
    let guardado = false;
    form.dataset.guardando = 'true';
    boton.disabled = true;
    try {
        let comprobanteUrl = null;
        let archivoSubido = null;

        if (fileInput.files.length > 0) {
            const archivoOriginal = fileInput.files[0];
            if (!validarArchivo(archivoOriginal)) return;
            const file = await optimizarYComprimirImagen(archivoOriginal);
            archivoSubido = `admin_cobro_${nombreArchivoAleatorio(file)}`;
            const { error: uploadErr } = await db.storage.from('comprobantes').upload(archivoSubido, file);
            if (uploadErr) return alert('Error al subir el comprobante: ' + uploadErr.message);

            const { data: urlData } = db.storage.from('comprobantes').getPublicUrl(archivoSubido);
            comprobanteUrl = urlData.publicUrl;
        } else if (!editId) {
            return alert('⚠️ Es obligatorio adjuntar el comprobante.');
        }

        const payload = {
            inscrito_id: inscritoId,
            monto: monto,
            estado: 'Aprobado',
            observaciones: obs || `Cobro registrado por ${adminSesion.nombre}`
        };
        if (comprobanteUrl) payload.comprobante_url = comprobanteUrl;

        const resultado = editId
            ? await db.from('pagos').update(payload).eq('id', editId)
            : await db.from('pagos').insert([payload]);
        if (resultado.error) {
            console.error('Error guardando pago:', resultado.error);
            if (archivoSubido) {
                const { error: cleanupError } = await db.storage.from('comprobantes').remove([archivoSubido]);
                if (cleanupError) console.error('No se pudo limpiar el comprobante sin asociar:', cleanupError);
            }
            return alert(`No se pudo guardar el pago: ${resultado.error.message}`);
        }
        guardado = true;
        form.reset();
        document.getElementById('pagoAdminInscritoBusqueda').value = '';
        verificarSaldoInscritoSelect('');
        toggleFormulario('formContenedorPagoDirecto');
        cargarTodoElDashboard();

        try {
            if (editId) await registrarLogAuditoria('Edición Pago', 'Ingresos', `Actualizó pago ID: ${editId} a Bs ${monto}`);
            else await registrarLogAuditoria('Cobro Directo', 'Ingresos', `Registró pago de Bs ${monto}`);
        } catch (errorAuditoria) {
            console.error('Error registrando auditoría del pago:', errorAuditoria);
            return alert('El pago se guardó correctamente, pero no se pudo registrar la auditoría. No vuelvas a ingresarlo.');
        }
    } catch (error) {
        console.error('Error procesando el pago:', error);
        alert(guardado
            ? 'El pago se guardó, pero ocurrió un error después del registro. No vuelvas a ingresarlo; actualiza el panel.'
            : `No se pudo completar el pago: ${error.message}`);
    } finally {
        form.dataset.guardando = 'false';
        boton.disabled = false;
    }
}

async function cargarPendientes() {
    const { data: pagosPend } = await db.from('pagos').select('*, inscritos(nombre_completo)').eq('estado', 'Pendiente');
    const tbodyP = document.getElementById('tblPagosPendientes');
    tbodyP.innerHTML = '';
    (pagosPend || []).forEach(p => {
        const fechaFmt = formatearFechaHora24(p.created_at || p.fecha);
        const nombreInscrito = p.inscritos?.nombre_completo || 'Usuario';
        const comprobanteUrl = urlArchivoSegura(p.comprobante_url);
        tbodyP.innerHTML += `
  <tr>
    <td class="p-2 font-mono text-[10px] text-gray-500">${escaparHtml(fechaFmt)}</td>
    <td class="p-2 font-semibold">${escaparHtml(nombreInscrito)}</td>
    <td class="p-2 font-bold text-green-600">Bs ${escaparHtml(p.monto)}</td>
    <td class="p-2">${comprobanteUrl ? `<a href="${escaparHtml(comprobanteUrl)}" target="_blank" rel="noopener noreferrer" class="text-blue-600 underline font-bold">Ver Foto</a>` : 'Sin archivo'}</td>
    <td class="p-2 flex gap-1">
      <button onclick="procesarPago(decodeURIComponent('${argumentoSeguroJs(p.id)}'), 'Aprobado', decodeURIComponent('${argumentoSeguroJs(nombreInscrito)}'), decodeURIComponent('${argumentoSeguroJs(p.monto)}'), this)" class="bg-green-600 hover:bg-green-700 text-white px-2 py-1 rounded text-xs font-bold">✓</button>
      <button onclick="procesarPago(decodeURIComponent('${argumentoSeguroJs(p.id)}'), 'Rechazado', decodeURIComponent('${argumentoSeguroJs(nombreInscrito)}'), decodeURIComponent('${argumentoSeguroJs(p.monto)}'), this)" class="bg-red-600 hover:bg-red-700 text-white px-2 py-1 rounded text-xs font-bold">✕</button>
    </td>
  </tr>`;
    });

    const { data: edicPend } = await db.from('solicitudes_edicion').select('*, inscritos(*)').eq('estado', 'Pendiente');
    solicitudesEdicionGlobal = edicPend || [];
    const tbodyE = document.getElementById('tblEdicionesPendientes');
    tbodyE.innerHTML = '';

    solicitudesEdicionGlobal.forEach(e => {
        const fechaFmt = formatearFechaHora24(e.created_at || e.fecha);
        tbodyE.innerHTML += `
  <tr>
    <td class="p-2 font-mono text-[10px] text-gray-500">${escaparHtml(fechaFmt)}</td>
    <td class="p-2 font-semibold">${escaparHtml(e.inscritos?.nombre_completo)}</td>
    <td class="p-2 text-xs text-indigo-900 font-semibold">
      <button onclick="verCambiosSolicitadosModal(decodeURIComponent('${argumentoSeguroJs(e.id)}'))" class="bg-blue-100 hover:bg-blue-200 text-blue-800 font-bold px-2 py-1 rounded-lg border border-blue-300">
        👁️ Ver Cambios
      </button>
    </td>
    <td class="p-2 text-center flex justify-center gap-1">
      <button onclick="procesarEdicion(decodeURIComponent('${argumentoSeguroJs(e.id)}'), 'Aprobado')" class="bg-green-600 hover:bg-green-700 text-white px-2 py-1 rounded text-xs font-bold">Aprobar ✓</button>
      <button onclick="procesarEdicion(decodeURIComponent('${argumentoSeguroJs(e.id)}'), 'Rechazado')" class="bg-red-600 hover:bg-red-700 text-white px-2 py-1 rounded text-xs font-bold">Rechazar ✕</button>
    </td>
  </tr>`;
    });

    if (typeof cargarPreinscripcionesCama === 'function') {
        await cargarPreinscripcionesCama();
    }
}

async function procesarEdicion(idSol, estado) {
    if (!tienePermisoAdmin('solicitudes')) return alert('No tienes permiso para gestionar solicitudes.');
    const { data: sol, error: errorSolicitud } = await db.from('solicitudes_edicion').select('*').eq('id', idSol).single();
    if (errorSolicitud) {
        console.error('Error consultando solicitud de edición:', errorSolicitud);
        return alert(`No se pudo cargar la solicitud: ${errorSolicitud.message}`);
    }

    if (estado === 'Aprobado' && sol) {
        const updatePayload = {};
        if (sol.nombre_completo) updatePayload.nombre_completo = sol.nombre_completo;
        if (sol.telefono !== undefined) updatePayload.telefono = sol.telefono;
        if (sol.fecha_nacimiento !== undefined) {
            updatePayload.fecha_nacimiento = sol.fecha_nacimiento;
            updatePayload.es_menor = sol.fecha_nacimiento ? calcularEdad(sol.fecha_nacimiento) < 18 : false;
        }
        if (sol.celula !== undefined) updatePayload.celula = sol.celula;
        if (sol.talla_polera !== undefined) updatePayload.talla_polera = sol.talla_polera;
        if (sol.tipo_inscripcion_id !== undefined && sol.tipo_inscripcion_id !== null) updatePayload.tipo_inscripcion_id = sol.tipo_inscripcion_id;
        if (sol.actividad_favorita !== undefined) updatePayload.actividad_favorita = sol.actividad_favorita;
        if (sol.habilidad_especial !== undefined) updatePayload.habilidad_especial = sol.habilidad_especial;
        if (sol.sabe_nadar !== undefined) updatePayload.sabe_nadar = sol.sabe_nadar;
        if (sol.contacto_emergencia !== undefined) updatePayload.contacto_emergencia = sol.contacto_emergencia;
        if (sol.alergias_medicina !== undefined) updatePayload.alergias_medicina = sol.alergias_medicina;
        if (sol.tutor_nombre !== undefined) updatePayload.tutor_nombre = sol.tutor_nombre;
        if (sol.tutor_telefono !== undefined) updatePayload.tutor_telefono = sol.tutor_telefono;

        const { error: errorInscrito } = await db.from('inscritos').update(updatePayload).eq('id', sol.inscrito_id);
        if (errorInscrito) {
            console.error('Error aplicando cambios solicitados al inscrito:', errorInscrito);
            return alert(`No se pudieron aplicar los cambios al campamentista: ${errorInscrito.message}`);
        }
    }

    const { error: errorActualizarSolicitud } = await db.from('solicitudes_edicion').update({ estado }).eq('id', idSol);
    if (errorActualizarSolicitud) {
        console.error('Error actualizando estado de solicitud:', errorActualizarSolicitud);
        return alert(`No se pudo actualizar la solicitud: ${errorActualizarSolicitud.message}`);
    }
    if (estado === 'Aprobado') {
        await registrarLogAuditoria('Aprobación Cambios', 'Pendientes', 'Aprobó cambios de datos para campamentista.');
    }
    cerrarModalVerCambios();
    alert(`Solicitud ${estado}.`);
    cargarTodoElDashboard();
}

function cambiarPestana(tab) {
    const pestanasPermitidas = ['solicitudes', 'cartas', 'inscritos', 'gestiones', 'campos', 'categorias', 'ingresos', 'competencias', 'egresos', 'reportes', 'usuarios', 'roles', 'auditoria', 'sugerencias', 'reglas', 'capitanes', 'participantes', 'cronograma'];
    if (!pestanasPermitidas.includes(tab)) return;
    if (tab === 'competencias' && !tienePermisoAdmin('competencias')) return;
    if (tab === 'participantes' && !tienePermisoAdmin('participantes') &&
        !tienePermisoAdmin('competencias')) return;

    const sufijo = tab.charAt(0).toUpperCase() + tab.slice(1);
    const btnActivo = document.getElementById(tab === 'participantes' ? 'navParticipantes' : `nav${sufijo}`);
    const contenidoActivo = document.getElementById(`tab${sufijo}`);
    if (!btnActivo || !contenidoActivo || getComputedStyle(btnActivo).display === 'none') return;

    document.querySelectorAll('.tab-content').forEach(c => c.classList.add('hidden'));
    document.querySelectorAll('.tab-btn').forEach(b => {
        b.classList.remove('bg-gray-900', 'text-white');
        b.classList.add('bg-white', 'text-gray-600');
        b.removeAttribute('aria-current');
    });
    document.querySelectorAll('[data-competencia-participantes]').forEach(boton => {
        boton.classList.remove('is-active');
        boton.removeAttribute('aria-current');
    });

    if (tab === 'participantes') {
        btnActivo.classList.add('is-active');
        document.getElementById('submenuCompetencias')?.classList.remove('hidden');
        document.getElementById('navCompetencias')?.setAttribute('aria-expanded', 'true');
    } else {
        btnActivo.classList.remove('bg-white', 'text-gray-600');
        btnActivo.classList.add('bg-gray-900', 'text-white');
    }
    btnActivo.setAttribute('aria-current', 'page');
    contenidoActivo.classList.remove('hidden');
    document.getElementById('dashboardCards')?.classList.toggle('hidden', tab !== 'solicitudes');
    if (tab === 'reportes') cargarPlantillasSelect();
    if (tab === 'competencias') {
        const submenu = document.getElementById('submenuCompetencias');
        submenu?.classList.remove('hidden');
        btnActivo.setAttribute('aria-expanded', 'true');
    }

    const titulos = {
        solicitudes: ['Pendientes', 'Revisa y gestiona las tareas que requieren atención.'],
        cartas: ['Cartas de compromiso', 'Administra plantillas y consulta el historial completo de cartas recibidas.'],
        inscritos: ['Inscritos y staff', 'Consulta, organiza y administra los registros del campamento.'],
        campos: ['Campos y SQL', 'Configura los datos personalizados del formulario.'],
        categorias: ['Tipos de inscripción', 'Administra modalidades, precios y visibilidad.'],
        ingresos: ['Ingresos y QR', 'Registra pagos y consulta los ingresos del campamento.'],
        competencias: ['Juegos, campeonatos y puntajes', 'Configura actividades por equipo, registra partidos y consulta la puntuación general.'],
        egresos: ['Egresos', 'Registra y revisa los gastos del campamento.'],
        reportes: ['Reportes avanzados', 'Explora y organiza los datos del campamento.'],
        usuarios: ['Administradores', 'Gestiona las cuentas de acceso al panel.'],
        roles: ['Permisos y roles', 'Configura el acceso de cada rol administrativo.'],
        gestiones: ['Gestiones del campamento', 'Cambia entre gestiones, conserva el historial y recupera campamentistas anteriores.'],
        auditoria: ['Auditoría y logs', 'Consulta las acciones registradas en el panel.'],
        sugerencias: ['Buzón de errores y sugerencias', 'Revisa reportes y controla cuándo cada usuario puede enviar uno nuevo.'],
        reglas: ['Reglas y recomendaciones', 'Consulta y administra el documento oficial del campamento.'],
        capitanes: ['Administración de equipos', 'Organiza integrantes, logos, capitanes e información visible por equipo.'],
        participantes: ['Participantes por actividad', 'Revisa o modifica las listas de participación de cada equipo.'],
        cronograma: ['Cronograma', 'Consulta o edita el cronograma según tus permisos.'],

    };
    document.getElementById('tituloModuloActivo').textContent = titulos[tab][0];
    document.getElementById('descripcionModuloActivo').textContent = titulos[tab][1];
    if (window.matchMedia('(max-width: 767px)').matches) {
        establecerAdminSidebarVisible(false);
    }
    if (tab === 'reglas') {
        cargarDocumentoReglasAdmin();
    }
    if (tab === 'cartas') {
        cargarCartasAdmin();
    }
    if (tab === 'sugerencias') {
        cargarSugerenciasAdmin();
    }
    if (tab === 'participantes' && typeof cargarRosterAdmin === 'function') {
        cargarRosterAdmin().catch(error => console.error('Error actualizando participantes:', error));
    }
    if (tab === 'competencias') {
        inicializarCompetencias();
    }
    if (tab === 'gestiones') cargarGestionesCampamentoAdmin();
    if (tab === 'capitanes') {
        inicializarAdministracionEquipos().catch(error => {
            console.error('Error inicializando administración de equipos:', error);
        });
    }
}

function establecerAdminSidebarVisible(visible) {
    const workspace = document.querySelector('.admin-workspace');
    const boton = document.getElementById('btnToggleSidebar');
    const icono = document.getElementById('iconToggleSidebar');
    const sidebar = document.getElementById('adminSidebar');
    const backdrop = document.getElementById('adminSidebarBackdrop');
    if (!workspace || !boton || !icono || !sidebar || !backdrop) return;

    workspace.classList.toggle('sidebar-collapsed', !visible);
    boton.setAttribute('aria-expanded', String(visible));
    boton.setAttribute('aria-label', visible ? 'Cerrar menú' : 'Mostrar menú');
    icono.classList.toggle('fa-bars', !visible);
    icono.classList.toggle('fa-xmark', visible);
    sidebar.setAttribute('aria-hidden', String(!visible));
    sidebar.inert = !visible;
    backdrop.classList.toggle('hidden', !visible);
}

function toggleAdminSidebar() {
    const boton = document.getElementById('btnToggleSidebar');
    const visible = boton?.getAttribute('aria-expanded') === 'true';
    establecerAdminSidebarVisible(!visible);
}

document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && document.getElementById('btnToggleSidebar')?.getAttribute('aria-expanded') === 'true') {
        establecerAdminSidebarVisible(false);
    }
});

function cambiarPestanaModal(pestana) {
    document.getElementById('tabModalGen').classList.add('hidden');
    document.getElementById('tabModalAsig').classList.add('hidden');
    document.getElementById('tabModalSalud').classList.add('hidden');

    document.getElementById('btnTabModal1').className = "px-3 py-1.5 rounded-lg bg-gray-100 text-gray-600 hover:bg-gray-200";
    document.getElementById('btnTabModal2').className = "px-3 py-1.5 rounded-lg bg-gray-100 text-gray-600 hover:bg-gray-200";
    document.getElementById('btnTabModal3').className = "px-3 py-1.5 rounded-lg bg-gray-100 text-gray-600 hover:bg-gray-200";

    if (pestana === 'gen') {
        document.getElementById('tabModalGen').classList.remove('hidden');
        document.getElementById('btnTabModal1').className = "px-3 py-1.5 rounded-lg bg-gray-900 text-white";
    } else if (pestana === 'asig') {
        document.getElementById('tabModalAsig').classList.remove('hidden');
        document.getElementById('btnTabModal2').className = "px-3 py-1.5 rounded-lg bg-gray-900 text-white";
    } else if (pestana === 'salud') {
        document.getElementById('tabModalSalud').classList.remove('hidden');
        document.getElementById('btnTabModal3').className = "px-3 py-1.5 rounded-lg bg-gray-900 text-white";
    }
}

function prepararCrearCategoria() {
    if (!tienePermisoAdmin('categorias')) return alert('No tienes permiso para gestionar categorías.');
    document.getElementById('catIdEdit').value = '';
    document.getElementById('catNombre').value = '';
    document.getElementById('catPrecio').value = '';
    document.getElementById('catEsManual').checked = false;
    document.getElementById('catEsVisible').checked = true;
    document.getElementById('catIncluyeCama').checked = false;
    document.getElementById('formContenedorCategoria').classList.remove('hidden');
}

function editarCategoria(id) {
    if (!tienePermisoAdmin('categorias')) return alert('No tienes permiso para gestionar categorías.');
    const cat = tiposInscripcionGlobal.find(t => t.id === id);
    if (!cat) return;

    document.getElementById('catIdEdit').value = cat.id;
    document.getElementById('catNombre').value = cat.nombre;
    document.getElementById('catPrecio').value = cat.precio;
    document.getElementById('catEsManual').checked = !!cat.es_manual;
    document.getElementById('catEsVisible').checked = !!cat.es_visible;
    document.getElementById('catIncluyeCama').checked = !!cat.incluye_cama;
    document.getElementById('formContenedorCategoria').classList.remove('hidden');
}

async function guardarTipoInscripcion(e) {
    e.preventDefault();
    if (!tienePermisoAdmin('categorias')) return alert('No tienes permiso para gestionar categorías.');
    const id = document.getElementById('catIdEdit').value;
    const nombre = document.getElementById('catNombre').value.trim();
    const precio = parseFloat(document.getElementById('catPrecio').value) || 0;
    const esManual = document.getElementById('catEsManual').checked;
    const esVisible = document.getElementById('catEsVisible').checked;
    const incluyeCama = document.getElementById('catIncluyeCama').checked;

    const payload = { nombre, precio, es_manual: esManual, es_visible: esVisible, incluye_cama: incluyeCama };

    let resultado;
    if (id) {
        resultado = await db.from('tipos_inscripcion').update(payload).eq('id', id);
    } else {
        resultado = await db.from('tipos_inscripcion').insert([payload]);
    }
    if (resultado.error) {
        console.error('Error guardando tipo de inscripción:', resultado.error);
        return alert(`No se pudo guardar la categoría: ${resultado.error.message}`);
    }
    if (id) await registrarLogAuditoria('Editar Categoría', 'Categorías', `Modificó categoría: ${nombre}`);
    else await registrarLogAuditoria('Nueva Categoría', 'Categorías', `Creó categoría: ${nombre}`);

    alert('Tipo de inscripción guardado correctamente.');
    toggleFormulario('formContenedorCategoria');
    cargarTiposInscripcion();
}

async function cargarTiposInscripcion() {
    const { data } = await db.from('tipos_inscripcion').select('*').order('precio', { ascending: false });
    tiposInscripcionGlobal = data || [];

    const selectNew = document.getElementById('newTipoInscripcion');
    const selectEdit = document.getElementById('editInsTipoInscripcion');

    selectNew.innerHTML = '<option value="">-- Seleccionar Tipo --</option>';
    selectEdit.innerHTML = '<option value="">-- Seleccionar Tipo --</option>';

    tiposInscripcionGlobal.forEach(t => {
        let visibTag = t.es_visible ? '' : ' (Oculto en portal)';
        let camaTag = t.incluye_cama ? ' (Incluye cama)' : '';
        let label = t.es_manual ? `${t.nombre} (Precio manual)${camaTag}${visibTag}` : `${t.nombre} (Bs ${t.precio})${camaTag}${visibTag}`;
        selectNew.innerHTML += `<option value="${escaparHtml(t.id)}">${escaparHtml(label)}</option>`;
        selectEdit.innerHTML += `<option value="${escaparHtml(t.id)}">${escaparHtml(label)}</option>`;
    });

    const tbody = document.getElementById('tblTiposInscripcion');
    if (tbody) {
        tbody.innerHTML = '';
        tiposInscripcionGlobal.forEach(t => {
            let badgeVisib = t.es_visible
                ? `<span class="bg-green-100 text-green-800 font-bold px-2 py-0.5 rounded-full text-[10px]">👁️ Visible Público</span>`
                : `<span class="bg-gray-100 text-gray-600 font-bold px-2 py-0.5 rounded-full text-[10px]">🔒 Solo Admin</span>`;

            tbody.innerHTML += `
    <tr>
      <td class="p-2 font-bold text-indigo-900">${escaparHtml(t.nombre)}</td>
      <td class="p-2 font-semibold">Bs ${escaparHtml(t.precio)}</td>
      <td class="p-2"><span class="px-2 py-0.5 rounded-full text-[10px] font-bold ${t.es_manual ? 'bg-yellow-100 text-yellow-800' : 'bg-blue-100 text-blue-800'}">${t.es_manual ? 'Precio Personalizado' : 'Fijo'}</span></td>
      <td class="p-2">${t.incluye_cama ? '<span class="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-900">Incluye cama</span>' : '<span class="text-gray-400">Sin cama</span>'}</td>
      <td class="p-2">${badgeVisib}</td>
      <td class="p-2 text-center flex justify-center gap-1">
        <button onclick="editarCategoria(decodeURIComponent('${argumentoSeguroJs(t.id)}'))" class="bg-yellow-100 hover:bg-yellow-200 text-yellow-900 p-1.5 rounded-lg border border-yellow-300">
          <i class="fa-solid fa-pencil text-xs"></i>
        </button>
        <button onclick="solicitarSeguridad('borrarCategoria', decodeURIComponent('${argumentoSeguroJs(t.id)}'))" class="bg-red-50 hover:bg-red-100 text-red-600 p-1.5 rounded-lg border border-red-200">
          <i class="fa-solid fa-trash text-xs"></i>
        </button>
      </td>
    </tr>`;
        });
    }
}

function prepararCrearCobroDirecto() {
    const esSuper = !adminSesion?.rol_id || adminSesion.roles?.nombre === 'SuperAdmin';
    if (!(esSuper || permisosAdmin.ingresosCrear)) return alert('No tienes permiso para registrar ingresos.');
    document.getElementById('pagoAdminIdEdit').value = '';
    document.getElementById('lblTituloPagoForm').innerText = 'Registrar Pago Manual a Campamentista';
    document.getElementById('pagoAdminInscrito').value = '';
    document.getElementById('pagoAdminInscritoBusqueda').value = '';
    verificarSaldoInscritoSelect('');
    document.getElementById('pagoAdminMonto').value = '';
    document.getElementById('pagoAdminObs').value = '';
    document.getElementById('pagoAdminFile').value = '';
    document.getElementById('formContenedorPagoDirecto').classList.remove('hidden');
}

function abrirModalEditarIngreso(pagoId) {
    const esSuper = !adminSesion?.rol_id || adminSesion.roles?.nombre === 'SuperAdmin';
    if (!(esSuper || permisosAdmin.ingresosEditar)) return alert('No tienes permiso para editar ingresos.');
    const pago = listaPagosGlobal.find(p => p.id === pagoId);
    if (!pago) return;

    document.getElementById('pagoAdminIdEdit').value = pago.id;
    document.getElementById('lblTituloPagoForm').innerText = 'Editar Pago / Ingreso Registrado';
    document.getElementById('pagoAdminInscrito').value = pago.inscrito_id || '';
    const inscrito = listaInscritosGlobal.find(persona => String(persona.id) === String(pago.inscrito_id));
    document.getElementById('pagoAdminInscritoBusqueda').value = inscrito
        ? `${inscrito.nombre_completo} — C.I.: ${inscrito.ci}`
        : '';
    verificarSaldoInscritoSelect(pago.inscrito_id || '');
    document.getElementById('pagoAdminMonto').value = pago.monto;
    document.getElementById('pagoAdminObs').value = pago.observaciones || '';
    document.getElementById('formContenedorPagoDirecto').classList.remove('hidden');
}

function prepararCrearEgreso() {
    if (!tienePermisoAdmin('egresosCrear')) return alert('No tienes permiso para registrar egresos.');
    document.getElementById('egIdEdit').value = '';
    document.getElementById('egConcepto').value = '';
    document.getElementById('egCategoria').value = 'Alimentación';
    document.getElementById('egMonto').value = '';
    document.getElementById('formContenedorEgreso').classList.remove('hidden');
}

function abrirModalEditarEgreso(id, concepto, categoria, monto) {
    if (!tienePermisoAdmin('egresosEditar')) return alert('No tienes permiso para editar egresos.');
    document.getElementById('egIdEdit').value = id;
    document.getElementById('egConcepto').value = concepto;
    document.getElementById('egCategoria').value = categoria;
    document.getElementById('egMonto').value = monto;
    document.getElementById('formContenedorEgreso').classList.remove('hidden');
}

async function registrarNuevoEgreso(e) {
    e.preventDefault();
    const id = document.getElementById('egIdEdit').value;
    if (id ? !tienePermisoAdmin('egresosEditar') : !tienePermisoAdmin('egresosCrear')) {
        return alert('No tienes permiso para registrar o editar egresos.');
    }
    const concepto = document.getElementById('egConcepto').value.trim();
    const categoria = document.getElementById('egCategoria').value;
    const monto = parseFloat(document.getElementById('egMonto').value) || 0;

    const payload = { concepto, categoria, monto, registrado_por: adminSesion?.nombre || 'Admin' };

    let resultado;
    if (id) {
        resultado = await db.from('egresos').update(payload).eq('id', id);
    } else {
        resultado = await db.from('egresos').insert([payload]);
    }
    if (resultado.error) {
        console.error('Error guardando egreso:', resultado.error);
        return alert(`No se pudo guardar el egreso: ${resultado.error.message}`);
    }
    if (id) await registrarLogAuditoria('Editar Egreso', 'Egresos', `Modificó egreso: ${concepto}`);
    else await registrarLogAuditoria('Nuevo Egreso', 'Egresos', `Registró egreso por Bs ${monto}`);

    alert('Egreso guardado correctamente.');
    toggleFormulario('formContenedorEgreso');
    cargarTodoElDashboard();
}

async function guardarAdmin(e) {
    e.preventDefault();
    if (!tienePermisoAdmin('usuarios')) return alert('No tienes permiso para gestionar administradores.');
    const nombre = document.getElementById('adminNewNombre').value.trim();
    const user = document.getElementById('adminNewUser').value.trim();
    const pass = document.getElementById('adminNewPass').value;
    const tel = document.getElementById('adminNewTel').value.trim();
    const rolId = document.getElementById('adminRolSelect').value;

    if (pass.length < 12) return alert('La contraseña debe tener al menos 12 caracteres.');
    const hashHex = await calcularSHA256(pass);

    const { error } = await db.from('administradores').insert([{ nombre, usuario: user, password_hash: hashHex, telefono: tel, rol_id: rolId || null }]);
    if (error) {
        console.error('Error creando administrador:', error);
        return alert(`No se pudo crear el administrador: ${error.message}`);
    }
    await registrarLogAuditoria('Nuevo Admin', 'Administradores', `Creó usuario admin: ${user}`);
    alert('Administrador / Encargado registrado.');
    e.target.reset();
    toggleFormulario('formContenedorAdmin');
    cargarRolesYAdmins();
}

function abrirModalEditarAdmin(adminId) {
    if (!tienePermisoAdmin('usuarios')) return alert('No tienes permiso para gestionar administradores.');
    const admin = listaAdminsGlobal.find(a => a.id === adminId);
    if (!admin) return;

    document.getElementById('editAdminId').value = admin.id;
    document.getElementById('editAdminNombre').value = admin.nombre;
    document.getElementById('editAdminUser').value = admin.usuario;
    document.getElementById('editAdminTel').value = admin.telefono || '';
    document.getElementById('editAdminNewPass').value = '';

    const selectRol = document.getElementById('editAdminRolSelect');
    selectRol.innerHTML = '';
    listaRolesGlobal.forEach(r => {
        let sel = r.id === admin.rol_id ? 'selected' : '';
        selectRol.innerHTML += `<option value="${escaparHtml(r.id)}" ${sel}>${escaparHtml(r.nombre)}</option>`;
    });

    document.getElementById('modalEditAdmin').classList.remove('hidden');
}

function cerrarModalEditAdmin() {
    document.getElementById('modalEditAdmin').classList.add('hidden');
}

async function guardarEdicionAdmin(e) {
    e.preventDefault();
    const id = document.getElementById('editAdminId').value;
    const nombre = document.getElementById('editAdminNombre').value.trim();
    const usuario = document.getElementById('editAdminUser').value.trim();
    const telefono = document.getElementById('editAdminTel').value.trim();
    const rol_id = document.getElementById('editAdminRolSelect').value;
    const newPass = document.getElementById('editAdminNewPass').value;

    const payload = { nombre, usuario, telefono, rol_id };

    if (newPass) {
        if (newPass.length < 12) return alert('La contraseña debe tener al menos 12 caracteres.');
        payload.password_hash = await calcularSHA256(newPass);
    }

    const { error } = await db.from('administradores').update(payload).eq('id', id);
    if (error) {
        console.error('Error actualizando administrador:', error);
        return alert(`No se pudo actualizar el administrador: ${error.message}`);
    }
    await registrarLogAuditoria('Edición Admin', 'Administradores', `Actualizó datos/contraseña de usuario: ${usuario}`);
    alert('Administrador actualizado con éxito.');
    cerrarModalEditAdmin();
    cargarRolesYAdmins();
}

function abrirModalPerfilAdmin() {
    if (!adminSesion?.id) {
        alert('Inicia sesión nuevamente para editar tu perfil.');
        return;
    }

    document.getElementById('perfilAdminNombre').value = adminSesion.nombre || '';
    document.getElementById('perfilAdminUsuario').value = adminSesion.usuario || '';
    document.getElementById('perfilAdminTelefono').value = adminSesion.telefono || '';
    document.getElementById('perfilAdminNuevaPass').value = '';
    const imagenPerfil = document.getElementById('fotoPerfilAdmin');
    imagenPerfil.src = urlArchivoSegura(adminSesion.foto_perfil_url) || '';
    imagenPerfil.classList.toggle('hidden', !imagenPerfil.src);
    document.getElementById('archivoFotoAdmin').value = '';
    document.getElementById('estadoFotoAdmin').textContent = '';
    document.getElementById('perfilAdminError').classList.add('hidden');
    document.getElementById('perfilAdminError').textContent = '';
    document.getElementById('modalPerfilAdmin').classList.remove('hidden');
}

function cerrarModalPerfilAdmin() {
    document.getElementById('modalPerfilAdmin').classList.add('hidden');
}

async function guardarPerfilAdmin(e) {
    e.preventDefault();
    if (!adminSesion?.id) {
        alert('Tu sesión no está disponible. Inicia sesión nuevamente.');
        return;
    }

    const boton = document.getElementById('btnGuardarPerfilAdmin');
    const mensajeError = document.getElementById('perfilAdminError');
    const nombre = document.getElementById('perfilAdminNombre').value.trim();
    const usuario = document.getElementById('perfilAdminUsuario').value.trim();
    const telefono = document.getElementById('perfilAdminTelefono').value.trim();
    const nuevaPass = document.getElementById('perfilAdminNuevaPass').value;
    const payload = { nombre, usuario, telefono };

    if (nuevaPass) {
        if (nuevaPass.length < 12 || nuevaPass.length > 128) {
            mensajeError.textContent = 'La contraseña debe tener entre 12 y 128 caracteres.';
            mensajeError.classList.remove('hidden');
            return;
        }
    }

    boton.disabled = true;
    boton.textContent = 'Guardando…';
    mensajeError.classList.add('hidden');
    mensajeError.textContent = '';

    try {
        const { data, error } = await db.from('administradores')
            .update(payload)
            .eq('id', adminSesion.id)
            .select('id, nombre, usuario, telefono')
            .single();

        if (error) throw error;
        if (!data) throw new Error('No se recibió confirmación del cambio.');

        if (nuevaPass) {
            const passwordHashNueva = await calcularSHA256(nuevaPass);
            const { error: errorContrasena } = await db.rpc('im_cambiar_password', {
                p_usuario_id: adminUsuarioGlobalId,
                p_password_hash_actual: adminHashSesion,
                p_password_hash_nueva: passwordHashNueva
            });
            if (errorContrasena) throw errorContrasena;
            adminHashSesion = passwordHashNueva;
        }

        const nombreAnterior = adminSesion.nombre;
        adminSesion = { ...adminSesion, ...data };
        document.getElementById('txtAdminInfo').innerText = data.nombre;
        await registrarLogAuditoria('Actualización de perfil', 'Mi Perfil', `Actualizó sus datos de acceso${nuevaPass ? ' y contraseña' : ''}.`);
        cerrarModalPerfilAdmin();
        alert('Tu perfil se actualizó correctamente.');
        if (nombreAnterior !== data.nombre) cargarAuditoriaLogs();
    } catch (error) {
        console.error('Error actualizando el perfil del administrador:', error);
        mensajeError.textContent = `No se pudo guardar el perfil: ${error.message || 'error de conexión'}`;
        mensajeError.classList.remove('hidden');
    } finally {
        boton.disabled = false;
        boton.textContent = 'Guardar perfil';
    }
}

function prepararCrearRol() {
    if (!tienePermisoAdmin('roles')) return alert('No tienes permiso para gestionar roles.');
    document.getElementById('rolIdEdit').value = '';
    document.getElementById('rolNombre').value = '';
    document.querySelectorAll('#formContenedorRol input[type="checkbox"]').forEach(c => c.checked = false);
    document.getElementById('formContenedorRol').classList.remove('hidden');
}

async function guardarRol(e) {
    e.preventDefault();
    if (!tienePermisoAdmin('roles')) return alert('No tienes permiso para gestionar roles.');
    const id = document.getElementById('rolIdEdit').value;
    const nombre = document.getElementById('rolNombre').value.trim();

    const permisos = {
        verFinanzas: document.getElementById('permVerFinanzas').checked,
        solicitudes: document.getElementById('permSolicitudes').checked,
        inscritosVer: document.getElementById('permInscritosVer').checked,
        inscritosCrear: document.getElementById('permInscritosCrear').checked,
        inscritosEditar: document.getElementById('permInscritosEditar').checked,
        inscritosEliminar: document.getElementById('permInscritosEliminar').checked,
        categorias: document.getElementById('permCategorias').checked,
        ingresosVer: document.getElementById('permIngresosVer').checked,
        ingresosCrear: document.getElementById('permIngresosCrear').checked,
        ingresosEditar: document.getElementById('permIngresosEditar').checked,
        ingresosEliminar: document.getElementById('permIngresosEliminar').checked,
        ingresosConfig: document.getElementById('permIngresosConfig').checked,
        egresosVer: document.getElementById('permEgresosVer').checked,
        egresosCrear: document.getElementById('permEgresosCrear').checked,
        egresosEditar: document.getElementById('permEgresosEditar').checked,
        egresosEliminar: document.getElementById('permEgresosEliminar').checked,
        reportesVer: document.getElementById('permReportesVer').checked,
        reportesCrear: document.getElementById('permReportesCrear').checked,
        reportesCamas: document.getElementById('permReportesCamas').checked,
        reportesResponsables: document.getElementById('permReportesResponsables').checked,
        reportesExportar: document.getElementById('permReportesExportar').checked,
        competencias: document.getElementById('permCompetencias').checked,
        participantes: document.getElementById('permParticipantes').checked,
        capitanes: document.getElementById('permCapitanes').checked,
        capitanesConfig: document.getElementById('permCapitanesConfig').checked,
        campos: document.getElementById('permCampos').checked,
        auditoria: document.getElementById('permAuditoria').checked,
        sugerenciasReportar: document.getElementById('permSugerenciasReportar').checked,
        sugerenciasGestionar: document.getElementById('permSugerenciasGestionar').checked,
        gestiones: document.getElementById('permGestiones').checked,
        cronogramaVer: document.getElementById('permCronogramaVer').checked,
        cronogramaEditar: document.getElementById('permCronogramaEditar').checked,
        cronogramaConfig: document.getElementById('permCronogramaConfig').checked,
        usuarios: document.getElementById('permUsuarios').checked,
        roles: document.getElementById('permRoles').checked,
        reglas: document.getElementById('permReglas').checked,
    };

    if (permisos.reportesCrear && !permisos.reportesVer) {
        return alert('Para administrar plantillas compartidas también debes habilitar la lectura de reportes.');
    }

    const payload = { nombre, permisos };

    let resultado;
    if (id) {
        resultado = await db.from('roles').update(payload).eq('id', id);
    } else {
        resultado = await db.from('roles').insert([payload]);
    }
    if (resultado.error) {
        console.error('Error guardando rol:', resultado.error);
        return alert(`No se pudo guardar el rol: ${resultado.error.message}`);
    }
    if (id) await registrarLogAuditoria('Editar Rol', 'Roles', `Actualizó permisos del rol: ${nombre}`);
    else await registrarLogAuditoria('Nuevo Rol', 'Roles', `Creó rol: ${nombre}`);

    alert('Rol guardado correctamente.');
    toggleFormulario('formContenedorRol');
    cargarRolesYAdmins();
}

function evaluarPrecioManual(tipoId, idDivTarget) {
    const tipo = tiposInscripcionGlobal.find(t => t.id === tipoId);
    const divTarget = document.getElementById(idDivTarget);
    if (tipo && tipo.es_manual) divTarget.classList.remove('hidden');
    else divTarget.classList.add('hidden');
}

async function iniciarSesionAdmin(e) {
    e.preventDefault();
    const user = document.getElementById('loginUser').value.trim();
    const pass = document.getElementById('loginPass').value;
    const hashHex = await calcularSHA256(pass);
    const { data: cuenta, error: loginError } = await db.rpc('im_login', {
        p_usuario: user,
        p_password_hash: hashHex
    });
    if (loginError) {
        console.error('Error validando el acceso administrativo:', loginError);
        return alert(loginError.message === 'Usuario o contraseña incorrectos.'
            ? 'Usuario o contraseña incorrectos.'
            : 'No se pudo validar el acceso. Revisa tu conexión e inténtalo nuevamente.');
    }
    if (!cuenta?.id) return alert('Usuario o contraseña incorrectos.');
    const accesoJC = cuenta.accesos?.find(acceso =>
        acceso.proyecto_clave === 'jc2027' && ['admin', 'superadmin'].includes(acceso.rol_codigo)
    );
    if (!accesoJC) return alert('Esta cuenta no tiene acceso administrativo a JC2027.');

    const { data: admin, error } = await db.from('administradores')
        .select('id, nombre, usuario, telefono, rol_id, roles(*)')
        .eq('im_usuario_id', cuenta.id)
        .maybeSingle();
    if (error) {
        console.error('Error cargando el perfil administrativo:', error);
        return alert('No se pudo cargar el perfil administrativo. Confirma que las migraciones de identidad estén instaladas.');
    }
    if (!admin) return alert('No existe un perfil administrativo local asociado a esta cuenta.');

    adminHashSesion = hashHex;
    if (cuenta.debe_cambiar_password) {
        cuentaGlobalPendiente = { cuenta, admin };
        document.getElementById('secLogin').classList.add('hidden');
        document.getElementById('secPrimerIngreso').classList.remove('hidden');
        document.getElementById('loginPass').value = '';
        return;
    }
    await completarInicioSesionAdmin(admin, hashHex, cuenta.id);
}

async function guardarPasswordInicialAdmin(event) {
    event.preventDefault();
    const nueva = document.getElementById('primerLoginPassword').value;
    if (nueva !== document.getElementById('primerLoginPasswordRepetir').value) {
        document.getElementById('primerLoginMensaje').textContent = 'Las contraseñas no coinciden.';
        return;
    }
    if (nueva.length < 12 || nueva.length > 128) {
        document.getElementById('primerLoginMensaje').textContent = 'La contraseña debe tener entre 12 y 128 caracteres.';
        return;
    }
    if (!cuentaGlobalPendiente) {
        document.getElementById('primerLoginMensaje').textContent = 'La sesión expiró. Vuelve a ingresar.';
        return;
    }
    const newHash = await calcularSHA256(nueva);
    const { error } = await db.rpc('im_cambiar_password', {
        p_usuario_id: cuentaGlobalPendiente.cuenta.id,
        p_password_hash_actual: adminHashSesion,
        p_password_hash_nueva: newHash
    });
    if (error) {
        console.error('Error actualizando la contraseña inicial administrativa:', error);
        document.getElementById('primerLoginMensaje').textContent = error.message || 'No se pudo cambiar la contraseña.';
        return;
    }
    const admin = cuentaGlobalPendiente.admin;
    const globalUserId = cuentaGlobalPendiente.cuenta.id;
    cuentaGlobalPendiente = null;
    document.getElementById('formPrimerLoginAdmin').reset();
    document.getElementById('secPrimerIngreso').classList.add('hidden');
    await completarInicioSesionAdmin(admin, newHash, globalUserId);
}

async function completarInicioSesionAdmin(admin, passwordHash, globalUserId) {
    adminSesion = admin;
    adminHashSesion = passwordHash;
    adminUsuarioGlobalId = globalUserId;
    permisosAdmin = admin.roles?.permisos || {};
    db.from('administradores')
        .select('foto_perfil_url')
        .eq('id', admin.id)
        .maybeSingle()
        .then(({ data: perfil, error: errorPerfil }) => {
            if (errorPerfil) {
                console.warn('No se pudo cargar la foto del administrador; esta función requiere la migración de perfil.', errorPerfil);
                return;
            }
            if (String(adminSesion?.id) === String(admin.id)) {
                adminSesion.foto_perfil_url = perfil?.foto_perfil_url || null;
            }
        })
        .catch(error => console.error('Error cargando la foto del administrador:', error));
    cargarColumnasInscritosPerfil();

    document.getElementById('secLogin').classList.add('hidden');
    document.getElementById('secPrimerIngreso').classList.add('hidden');
    document.getElementById('secCargandoPanel').classList.remove('hidden');
    document.getElementById('loginPass').value = '';

    try {
        await cargarTiposInscripcion();
        aplicarPermisosVisuales();
        await cargarTodoElDashboard();
        if (typeof inicializarAdministracionEquipos === 'function') {
            await inicializarAdministracionEquipos();
        }
        if (typeof cargarGestionesCampamentoAdmin === 'function') {
            await cargarGestionesCampamentoAdmin();
        }
        inicializarCatalogoReportes();
        await cargarPlantillasSelect();
        const primeraPestanaDisponible = Array.from(document.querySelectorAll('.tab-btn'))
            .find(boton => getComputedStyle(boton).display !== 'none');
        if (primeraPestanaDisponible) {
            const pestanaInicial = primeraPestanaDisponible.id.replace(/^nav/, '').toLowerCase();
            if (pestanaInicial === 'competencias' && !tienePermisoAdmin('competencias') &&
                tienePermisoAdmin('participantes')) {
                cambiarPestana('participantes');
            } else {
                cambiarPestana(pestanaInicial);
            }
        }

        document.getElementById('txtAdminInfo').innerText = `${admin.nombre}`;
        document.getElementById('btnToggleSidebar').classList.remove('hidden');
        document.getElementById('btnPerfilAdmin').classList.remove('hidden');
        document.getElementById('btnCerrarSesion').classList.remove('hidden');
        document.getElementById('secCargandoPanel').classList.add('hidden');
        document.getElementById('secDashboard').classList.remove('hidden');
        try {
            await registrarLogAuditoria('Inicio de Sesión', 'Acceso', 'El administrador ingresó al sistema.');
        } catch (error) {
            console.error('No se pudo registrar el inicio de sesión en auditoría:', error);
        }
    } catch (error) {
        console.error('Error preparando el panel administrativo:', error);
        adminSesion = null;
        adminHashSesion = null;
        adminUsuarioGlobalId = null;
        permisosAdmin = {};
        document.getElementById('secCargandoPanel').classList.add('hidden');
        document.getElementById('secDashboard').classList.add('hidden');
        document.getElementById('btnToggleSidebar').classList.add('hidden');
        document.getElementById('btnPerfilAdmin').classList.add('hidden');
        document.getElementById('btnCerrarSesion').classList.add('hidden');
        document.getElementById('secLogin').classList.remove('hidden');
        alert(`No se pudo preparar el panel administrativo: ${error.message || 'error de conexión o carga'}. Vuelve a ingresar.`);
    }
}

async function calcularSHA256(texto) {
    const msgUint8 = new TextEncoder().encode(texto);
    const hashBuffer = await crypto.subtle.digest('SHA-256', msgUint8);
    return Array.from(new Uint8Array(hashBuffer)).map(b => b.toString(16).padStart(2, '0')).join('');
}

function aplicarPermisosVisuales() {
    const esSuper = !adminSesion.rol_id || adminSesion.roles?.nombre === 'SuperAdmin';

    const puedeVerFinanzas = esSuper || permisosAdmin.verFinanzas;
    document.getElementById('contTarjetasFinanzas').style.display = puedeVerFinanzas ? 'grid' : 'none';
    document.getElementById('col_saldo').disabled = !(esSuper || permisosAdmin.ingresosVer || permisosAdmin.ingresosCrear);
    document.getElementById('col_precio').disabled = !(esSuper || permisosAdmin.ingresosVer || permisosAdmin.ingresosCrear);

    document.getElementById('navSolicitudes').style.display = (esSuper || permisosAdmin.solicitudes) ? 'block' : 'none';
    const puedeVerInscritos = esSuper || permisosAdmin.inscritosVer;
    const puedeCrearInscritos = esSuper || permisosAdmin.inscritosCrear;
    document.getElementById('navInscritos').style.display = (puedeVerInscritos || puedeCrearInscritos) ? 'block' : 'none';
    document.getElementById('contenedorBuscarInscrito').classList.toggle('hidden', !puedeVerInscritos);
    document.getElementById('btnConfigColumnasInscritos').classList.toggle('hidden', !puedeVerInscritos);
    document.getElementById('btnExportarInscritos').classList.toggle('hidden', !puedeVerInscritos);
    document.getElementById('btnImportarInscritos').classList.toggle('hidden',
        !(esSuper || permisosAdmin.inscritosVer) || !(esSuper || permisosAdmin.inscritosCrear) || !(esSuper || permisosAdmin.inscritosEditar));
    if (!puedeVerInscritos) document.getElementById('panelConfigColumnas').classList.add('hidden');
    document.getElementById('seccionTablaInscritos').classList.toggle('hidden', !puedeVerInscritos);
    document.getElementById('btnInscribirCampamentista').classList.toggle('hidden', !puedeCrearInscritos);
    document.getElementById('btnEliminarCampamentista').classList.toggle('hidden', !(esSuper || permisosAdmin.inscritosEliminar));
    document.getElementById('btnGuardarEdicionCampamentista').classList.toggle('hidden', !(esSuper || permisosAdmin.inscritosEditar));
    if (!puedeCrearInscritos) document.getElementById('formContenedorCampamentista').classList.add('hidden');
    document.getElementById('navCampos').style.display = (esSuper || permisosAdmin.campos) ? 'block' : 'none';
    document.getElementById('navCategorias').style.display = (esSuper || permisosAdmin.categorias) ? 'block' : 'none';
    document.getElementById('seccionQrIngresos').classList.toggle('hidden', !(esSuper || permisosAdmin.ingresosConfig));
    document.getElementById('btnRegistrarCobroDirecto').classList.toggle('hidden', !(esSuper || permisosAdmin.ingresosCrear));
    document.getElementById('tablaHistorialIngresos').classList.toggle('hidden', !(esSuper || permisosAdmin.ingresosVer));
    document.getElementById('navIngresos').style.display = (esSuper || permisosAdmin.ingresosVer || permisosAdmin.ingresosCrear || permisosAdmin.ingresosConfig) ? 'block' : 'none';
    const puedeGestionarCompetencias = esSuper || permisosAdmin.competencias;
    const puedeVerParticipantes = esSuper || permisosAdmin.participantes || puedeGestionarCompetencias;
    document.getElementById('navCompetenciasGroup').style.display =
        (puedeGestionarCompetencias || puedeVerParticipantes) ? 'block' : 'none';
    document.getElementById('navCompetencias').style.display =
        (puedeGestionarCompetencias || puedeVerParticipantes) ? 'flex' : 'none';
    document.querySelectorAll('[data-requiere-competencias]').forEach(elemento => {
        elemento.style.display = puedeGestionarCompetencias ? '' : 'none';
    });
    const puedeVerEgresos = esSuper || permisosAdmin.egresosVer;
    const puedeCrearEgresos = esSuper || permisosAdmin.egresosCrear;
    const puedeEditarEgresos = esSuper || permisosAdmin.egresosEditar;
    document.getElementById('navEgresos').style.display = (puedeVerEgresos || puedeCrearEgresos) ? 'block' : 'none';
    document.getElementById('btnRegistrarEgreso').classList.toggle('hidden', !puedeCrearEgresos);
    document.getElementById('tablaEgresos').classList.toggle('hidden', !puedeVerEgresos);
    if (!(puedeCrearEgresos || puedeEditarEgresos)) document.getElementById('formContenedorEgreso').classList.add('hidden');
    document.getElementById('navReportes').style.display = (esSuper || permisosAdmin.reportesVer) ? 'block' : 'none';
    document.getElementById('navUsuarios').style.display = (esSuper || permisosAdmin.usuarios) ? 'block' : 'none';
    document.getElementById('navRoles').style.display = (esSuper || permisosAdmin.roles) ? 'block' : 'none';
    document.getElementById('navGestiones').style.display = (esSuper || permisosAdmin.gestiones) ? 'block' : 'none';
    document.getElementById('navAuditoria').style.display = (esSuper || permisosAdmin.auditoria) ? 'block' : 'none';
    const puedeReportarSugerencias = tienePermisoAdmin('sugerenciasReportar');
    const puedeGestionarSugerencias = tienePermisoAdmin('sugerenciasGestionar');
    document.getElementById('navSugerencias').style.display = (puedeReportarSugerencias || puedeGestionarSugerencias) ? 'block' : 'none';
    document.getElementById('panelReportarSugerenciaAdmin').classList.toggle('hidden', !puedeReportarSugerencias);
    document.getElementById('panelCentralSugerenciasAdmin').classList.toggle('hidden', !puedeGestionarSugerencias);
    document.getElementById('navReglas').style.display = (esSuper || permisosAdmin.reglas) ? 'block' : 'none';
    document.getElementById('navCartas').style.display = (esSuper || permisosAdmin.solicitudes) ? 'block' : 'none';
    document.getElementById('navCapitanes').style.display = (esSuper || permisosAdmin.capitanes || permisosAdmin.capitanesConfig) ? 'block' : 'none';
    document.getElementById('navParticipantes').style.display = puedeVerParticipantes ? 'flex' : 'none';
    document.getElementById('navCronograma').style.display = (esSuper || permisosAdmin.cronogramaVer ||
        permisosAdmin.cronogramaEditar || permisosAdmin.cronogramaConfig) ? 'block' : 'none';
}

async function cargarTodoElDashboard() {
    await cargarConfiguracionCamposInscripcionAdmin();
    const esSuper = !adminSesion?.rol_id || adminSesion.roles?.nombre === 'SuperAdmin';
    const puedeVerDatosCompletos = esSuper || permisosAdmin.inscritosVer;
    const necesitaListaBase = esSuper || permisosAdmin.competencias || permisosAdmin.participantes ||
        permisosAdmin.capitanes || permisosAdmin.ingresosCrear || permisosAdmin.ingresosEditar;
    let inscritos = [];
    if (puedeVerDatosCompletos) {
        const resultado = await db.from('inscritos').select('*, tipos_inscripcion(*)');
        inscritos = resultado.data || [];
    } else if (necesitaListaBase) {
        const columnas = permisosAdmin.ingresosCrear || permisosAdmin.ingresosEditar
            ? 'id, nombre_completo, equipo, es_staff, ci, tipo_inscripcion_id, precio_personalizado, tipos_inscripcion(*)'
            : 'id, nombre_completo, equipo, es_staff, ci';
        const resultado = await db.from('inscritos').select(columnas);
        inscritos = resultado.data || [];
    }
    listaInscritosGlobal = inscritos;
    listaResponsablesAdminGlobal = [];
    errorListaResponsablesAdmin = null;
    if (esSuper || permisosAdmin.inscritosVer || permisosAdmin.inscritosCrear ||
        permisosAdmin.inscritosEditar || permisosAdmin.reportesResponsables) {
        const { data: responsables, error: errorResponsables } = await db.rpc(
            'jc_inscritos_responsables_admin_listar',
            {
                p_admin_id: String(adminSesion?.id || ''),
                p_password_hash: adminHashSesion
            }
        );
        if (errorResponsables) {
            console.error('Error cargando usuarios administrativos para seguimiento:', errorResponsables);
            errorListaResponsablesAdmin = errorResponsables.message;
        } else if (!Array.isArray(responsables)) {
            errorListaResponsablesAdmin = 'La base de datos devolvió una lista inválida.';
        } else {
            listaResponsablesAdminGlobal = responsables;
        }
    }
    actualizarOpcionesResponsableAdmin();

    const puedeVerIngresos = esSuper || permisosAdmin.ingresosVer;
    const puedeVerMontosPagados = puedeVerIngresos || permisosAdmin.ingresosCrear || permisosAdmin.verFinanzas;
    let pagosParaTotales = [];
    if (puedeVerIngresos) {
        const { data } = await db.from('pagos').select('*, inscritos(nombre_completo)').eq('estado', 'Aprobado');
        listaPagosGlobal = data || [];
        listaPagosSaldoGlobal = listaPagosGlobal;
        pagosParaTotales = listaPagosGlobal;
    } else if (puedeVerMontosPagados) {
        const columnasPago = permisosAdmin.ingresosCrear ? 'inscrito_id, monto' : 'monto';
        const { data } = await db.from('pagos').select(columnasPago).eq('estado', 'Aprobado');
        listaPagosGlobal = [];
        listaPagosSaldoGlobal = data || [];
        pagosParaTotales = data || [];
    } else {
        listaPagosGlobal = [];
        listaPagosSaldoGlobal = [];
    }

    let ingresosEnEsperaCama = 0;
    const textoIngresosEnEspera = document.getElementById('stIngresosEnEspera');
    if (puedeVerMontosPagados) {
        const { data: datosEspera, error: errorEspera } = await db.rpc('jc_camas_ingresos_en_espera', {
            p_admin_id: String(adminSesion?.id || ''),
            p_password_hash: adminHashSesion
        });
        if (errorEspera) {
            console.error('Error consultando ingresos aprobados en lista de espera:', errorEspera);
            textoIngresosEnEspera.textContent = 'No se pudieron consultar ingresos en espera; revisa la migración de cupos de camas.';
            textoIngresosEnEspera.classList.add('text-red-600');
        } else {
            ingresosEnEsperaCama = Number(datosEspera?.monto) || 0;
            const cantidadEspera = Number(datosEspera?.cantidad) || 0;
            textoIngresosEnEspera.textContent =
                `Incluye Bs ${ingresosEnEsperaCama} de ${cantidadEspera} pago(s) aprobado(s) en espera de cama.`;
            textoIngresosEnEspera.classList.remove('text-red-600');
        }
    } else {
        textoIngresosEnEspera.textContent = '';
    }

    const puedeVerEgresos = esSuper || permisosAdmin.egresosVer;
    let egresosParaTotales = [];
    let egresos = [];
    if (puedeVerEgresos) {
        const { data } = await db.from('egresos').select('*');
        egresos = data || [];
        egresosParaTotales = egresos;
    } else if (esSuper || permisosAdmin.verFinanzas) {
        const { data } = await db.from('egresos').select('monto');
        egresosParaTotales = data || [];
    }

    let cntStaff = 0;
    let cntCampamentistas = 0;

    listaInscritosGlobal.forEach(i => {
        if (i.es_staff) cntStaff++;
        else cntCampamentistas++;
    });

    document.getElementById('stCampamentistas').innerText = cntCampamentistas;
    document.getElementById('stStaff').innerText = cntStaff;
    document.getElementById('stTotalGeneral').innerText = listaInscritosGlobal.length;

    let ing = 0, eg = 0;
    pagosParaTotales.forEach(p => ing += Number(p.monto));
    ing += ingresosEnEsperaCama;
    egresosParaTotales.forEach(e => eg += Number(e.monto));

    document.getElementById('stIngresos').innerText = `Bs ${ing}`;
    document.getElementById('stEgresos').innerText = `Bs ${eg}`;
    document.getElementById('stBalance').innerText = `Bs ${ing - eg}`;

    const selectPagoAdmin = document.getElementById('pagoAdminInscrito');
    const opcionesPagoAdmin = document.getElementById('pagoAdminInscritosOpciones');
    if (selectPagoAdmin && opcionesPagoAdmin) {
        opcionesPagoAdmin.replaceChildren(...listaInscritosGlobal.map(inscrito => {
            const etiqueta = `${inscrito.nombre_completo} — C.I.: ${inscrito.ci}`;
            return new Option(etiqueta, etiqueta);
        }));
    }

    renderizarTablaInscritos();

    const tbodyIng = document.getElementById('tblHistorialIngresos');
    tbodyIng.innerHTML = '';
    const puedeEditarIngreso = esSuper || permisosAdmin.ingresosEditar;
    const puedeEliminarIngreso = esSuper || permisosAdmin.ingresosEliminar;
    listaPagosGlobal.forEach(p => {
        const comprobanteUrl = urlArchivoSegura(p.comprobante_url);
        tbodyIng.innerHTML += `
  <tr>
    <td class="p-2">${escaparHtml(formatearFechaHora24(p.created_at || p.fecha))}</td>
    <td class="p-2 font-semibold">${escaparHtml(p.inscritos?.nombre_completo || 'Pago Directo')}</td>
    <td class="p-2 font-bold text-green-600">Bs ${escaparHtml(p.monto)}</td>
    <td class="p-2">${escaparHtml(p.observaciones || '-')}</td>
    <td class="p-2">${comprobanteUrl ? `<a href="${escaparHtml(comprobanteUrl)}" target="_blank" rel="noopener noreferrer" class="text-blue-600 underline font-bold">Ver Foto</a>` : 'Sin Foto'}</td>
    <td class="p-2 text-center flex justify-center gap-1">
      ${puedeEditarIngreso ? `<button onclick="abrirModalEditarIngreso(decodeURIComponent('${argumentoSeguroJs(p.id)}'))" class="bg-yellow-100 hover:bg-yellow-200 text-yellow-900 p-1.5 rounded-lg border border-yellow-300">
        <i class="fa-solid fa-pencil text-xs"></i>
      </button>` : ''}
      ${puedeEliminarIngreso ? `<button onclick="solicitarSeguridad('borrarIngreso', decodeURIComponent('${argumentoSeguroJs(p.id)}'))" class="bg-red-50 hover:bg-red-100 text-red-600 p-1.5 rounded-lg border border-red-200">
        <i class="fa-solid fa-trash text-xs"></i>
      </button>` : ''}
    </td>
  </tr>`;
    });

    const tbodyEg = document.getElementById('tblListaEgresos');
    tbodyEg.innerHTML = '';
    const puedeEditarEgreso = esSuper || permisosAdmin.egresosEditar;
    const puedeEliminarEgreso = esSuper || permisosAdmin.egresosEliminar;
    (egresos || []).forEach(e => {
        tbodyEg.innerHTML += `
  <tr>
    <td class="p-2">${escaparHtml(formatearFechaDDMMYYYY(e.created_at || e.fecha))}</td>
    <td class="p-2 font-semibold text-gray-800">${escaparHtml(e.concepto)}</td>
    <td class="p-2"><span class="bg-red-50 text-red-700 font-bold px-2 py-0.5 rounded text-[10px]">${escaparHtml(e.categoria)}</span></td>
    <td class="p-2 font-bold text-red-600">Bs ${escaparHtml(e.monto)}</td>
    <td class="p-2">${escaparHtml(e.registrado_por || 'Admin')}</td>
    <td class="p-2 text-center flex justify-center gap-1">
      ${puedeEditarEgreso ? `<button onclick="abrirModalEditarEgreso(decodeURIComponent('${argumentoSeguroJs(e.id)}'), decodeURIComponent('${argumentoSeguroJs(e.concepto)}'), decodeURIComponent('${argumentoSeguroJs(e.categoria)}'), decodeURIComponent('${argumentoSeguroJs(e.monto)}'))" class="bg-yellow-100 hover:bg-yellow-200 text-yellow-800 p-1.5 rounded-lg border border-yellow-300">
        <i class="fa-solid fa-pencil text-xs"></i>
      </button>` : ''}
      ${puedeEliminarEgreso ? `<button onclick="solicitarSeguridad('borrarEgreso', decodeURIComponent('${argumentoSeguroJs(e.id)}'))" class="bg-red-50 hover:bg-red-100 text-red-600 p-1.5 rounded-lg border border-red-200">
        <i class="fa-solid fa-trash text-xs"></i>
      </button>` : ''}
    </td>
  </tr>`;
    });

    if (!adminSesion?.rol_id || adminSesion.roles?.nombre === 'SuperAdmin' || permisosAdmin.solicitudes) cargarPendientes();
    if (!adminSesion?.rol_id || adminSesion.roles?.nombre === 'SuperAdmin' || permisosAdmin.usuarios || permisosAdmin.roles) cargarRolesYAdmins();
    if (!adminSesion?.rol_id || adminSesion.roles?.nombre === 'SuperAdmin' || permisosAdmin.auditoria) cargarAuditoriaLogs();
}

function claveColumnasInscritosPerfil() {
    const perfil = adminSesion?.id || adminSesion?.usuario;
    return perfil ? `jc2027_columnas_inscritos_${perfil}` : null;
}

function actualizarOpcionesResponsableAdmin() {
    const responsables = [...listaResponsablesAdminGlobal].sort((a, b) =>
        (a.nombre || '').localeCompare(b.nombre || '')
    );
    const nombresPorId = new Map(responsables.map(admin => [String(admin.id), admin.nombre]));
    const selectoresResponsable = [
        ['newResponsableStaff', false],
        ['editInsResponsableStaff', false],
        ['filtroResponsableInscrito', true]
    ];

    selectoresResponsable.forEach(([id, esFiltro]) => {
        const select = document.getElementById(id);
        if (!select) return;
        const valorActual = select.value;
        const opciones = esFiltro
            ? [new Option('Todos los responsables', ''), new Option('Sin asignar', '__sin_responsable__')]
            : [new Option('Sin asignar', '')];
        responsables.forEach(admin => {
            opciones.push(new Option(admin.nombre || 'Administrador sin nombre', String(admin.id)));
        });
        if (valorActual && valorActual !== '__sin_responsable__' && !nombresPorId.has(valorActual)) {
            opciones.push(new Option('Usuario administrativo no disponible', valorActual));
        }
        select.replaceChildren(...opciones);
        select.value = valorActual;
    });

    const estado = errorListaResponsablesAdmin
        ? `No se pudo cargar la lista de usuarios administrativos: ${errorListaResponsablesAdmin}`
        : responsables.length
            ? `${responsables.length} usuario(s) administrativo(s) disponible(s).`
            : 'No hay usuarios administrativos disponibles para asignar.';
    ['estadoResponsableStaffNuevo', 'estadoResponsableStaffEdicion'].forEach(id => {
        const elemento = document.getElementById(id);
        if (elemento) elemento.textContent = estado;
    });
}

function cargarColumnasInscritosPerfil() {
    const clave = claveColumnasInscritosPerfil();
    if (!clave) return;

    try {
        const guardado = localStorage.getItem(clave);
        if (!guardado) return;
        const configuracion = JSON.parse(guardado);
        if (!configuracion || typeof configuracion !== 'object' || Array.isArray(configuracion)) {
            throw new Error('La configuración de columnas guardada no tiene un formato válido.');
        }
        document.querySelectorAll('[data-columna-inscritos]').forEach(casilla => {
            if (typeof configuracion[casilla.id] === 'boolean') {
                casilla.checked = configuracion[casilla.id];
            }
        });
    } catch (error) {
        console.error('No se pudo cargar la configuración de columnas del perfil:', error);
        alert('No se pudo cargar la configuración guardada de columnas.');
    }
}

function actualizarColumnasInscritos() {
    const clave = claveColumnasInscritosPerfil();
    if (clave) {
        const configuracion = Object.fromEntries(
            Array.from(document.querySelectorAll('[data-columna-inscritos]'))
                .map(casilla => [casilla.id, casilla.checked])
        );
        try {
            localStorage.setItem(clave, JSON.stringify(configuracion));
        } catch (error) {
            console.error('No se pudo guardar la configuración de columnas del perfil:', error);
            alert('No se pudo guardar la configuración de columnas en este navegador.');
        }
    }
    renderizarTablaInscritos();
}

function renderizarTablaInscritos() {
    const puedeEditarInscritos = tienePermisoAdmin('inscritosEditar');
    const showFoto = document.getElementById('col_foto').checked;
    const showCi = document.getElementById('col_ci').checked;
    const showNombre = document.getElementById('col_nombre').checked;
    const showGenero = document.getElementById('col_genero').checked;
    const showFecha = document.getElementById('col_fecha').checked;
    const showRol = document.getElementById('col_rol').checked;
    const showInscripcion = document.getElementById('col_inscripcion').checked;
    const showTel = document.getElementById('col_tel').checked;
    const showCelula = document.getElementById('col_celula').checked;
    const showTalla = document.getElementById('col_talla').checked;
    const showActividad = document.getElementById('col_actividad').checked;
    const showHabilidad = document.getElementById('col_habilidad').checked;
    const showSabeNadar = document.getElementById('col_nadar').checked;
    const showMenor = document.getElementById('col_menor').checked;
    const showEmergencia = document.getElementById('col_emergencia').checked;
    const showAlergias = document.getElementById('col_alergias').checked;
    const showTutor = document.getElementById('col_tutor').checked;
    const showCarta = document.getElementById('col_carta').checked;
    const showCartaDocumento = document.getElementById('col_cartaDocumento').checked;
    const showFechaRegistro = document.getElementById('col_fechaRegistro').checked;
    const puedeVerSaldos = !adminSesion?.rol_id || adminSesion.roles?.nombre === 'SuperAdmin' ||
        permisosAdmin.ingresosVer || permisosAdmin.ingresosCrear;
    const ordenSeleccionado = document.getElementById('selOrdenInscritos').value;
    const campoOrden = !puedeVerSaldos && ordenSeleccionado === 'saldo' ? 'nombre_completo' : ordenSeleccionado;
    const showSaldo = puedeVerSaldos &&
        (document.getElementById('col_saldo').checked || campoOrden === 'saldo');
    const showPrecio = puedeVerSaldos && document.getElementById('col_precio').checked;
    const showEquipo = document.getElementById('col_equipo').checked;
    const showResponsable = document.getElementById('col_responsable').checked;
    const busqueda = (document.getElementById('txtBuscarInscrito')?.value || '').toLowerCase().trim();
    const filtroResponsable = document.getElementById('filtroResponsableInscrito')?.value || '';
    const nombreAdminPorId = new Map(listaResponsablesAdminGlobal.map(admin => [String(admin.id), admin.nombre]));
    const obtenerNombreResponsable = inscrito => {
        const responsableId = inscrito.responsable_staff_id ? String(inscrito.responsable_staff_id) : '';
        return responsableId
            ? nombreAdminPorId.get(responsableId) || 'Usuario administrativo no disponible'
            : 'Sin asignar';
    };

    const abonadoPorInscrito = new Map();
    listaPagosSaldoGlobal.forEach(p => {
        abonadoPorInscrito.set(
            p.inscrito_id,
            (abonadoPorInscrito.get(p.inscrito_id) || 0) + Number(p.monto || 0)
        );
    });
    const obtenerSaldo = inscrito => {
        const costo = inscrito.tipos_inscripcion?.es_manual
            ? Number(inscrito.precio_personalizado || 0)
            : Number(inscrito.tipos_inscripcion?.precio || 140);
        return Math.round((costo - (abonadoPorInscrito.get(inscrito.id) || 0)) * 100) / 100;
    };

    let listaFiltrada = listaInscritosGlobal.filter(i => {
        const responsableId = i.responsable_staff_id ? String(i.responsable_staff_id) : '';
        if (filtroResponsable === '__sin_responsable__' && responsableId) return false;
        if (filtroResponsable && filtroResponsable !== '__sin_responsable__' &&
            responsableId !== filtroResponsable) return false;
        if (!busqueda) return true;
        const nombreResponsable = obtenerNombreResponsable(i);
        return (i.nombre_completo || '').toLowerCase().includes(busqueda) ||
            (i.ci || '').toLowerCase().includes(busqueda) ||
            (i.celula || '').toLowerCase().includes(busqueda) ||
            (i.equipo || '').toLowerCase().includes(busqueda) ||
            (i.genero || '').toLowerCase().includes(busqueda) ||
            nombreResponsable.toLowerCase().includes(busqueda);
    });

    let listaOrdenada = [...listaFiltrada].sort((a, b) => {
        if (campoOrden === 'saldo') return obtenerSaldo(a) - obtenerSaldo(b);
        if (campoOrden === 'precio_personalizado') return Number(a.precio_personalizado || 0) - Number(b.precio_personalizado || 0);

        let valA = a[campoOrden] || '';
        let valB = b[campoOrden] || '';
        if (campoOrden === 'responsable_staff_id') {
            valA = obtenerNombreResponsable(a);
            valB = obtenerNombreResponsable(b);
        }
        if (campoOrden === 'genero') {
            valA = a.genero || '';
            valB = b.genero || '';
        }
        if (campoOrden === 'tipo_inscripcion') {
            valA = a.tipos_inscripcion?.nombre || '';
            valB = b.tipos_inscripcion?.nombre || '';
        }
        return valA.toString().localeCompare(valB.toString());
    });

    const thead = document.getElementById('theadInscritos');
    thead.innerHTML = `
    <tr>
        ${showFoto ? '<th class="p-2">Foto</th>' : ''}
        ${showCi ? '<th class="p-2">C.I.</th>' : ''}
        ${showNombre ? '<th class="p-2">Nombre Completo</th>' : ''}
        ${showGenero ? '<th class="p-2">Género</th>' : ''}
        ${showFecha ? '<th class="p-2">Fecha Nac. (dd/mm/yyyy) / Edad</th>' : ''}
        ${showRol ? '<th class="p-2">Tipo / Rol</th>' : ''}
        ${showInscripcion ? '<th class="p-2">Inscripción</th>' : ''}
        ${showSaldo ? '<th class="p-2">Saldo</th>' : ''}
        ${showPrecio ? '<th class="p-2">Precio personalizado</th>' : ''}
        ${showEquipo ? '<th class="p-2">Equipo</th>' : ''}
        ${showResponsable ? '<th class="p-2">Responsable / inscrito por</th>' : ''}
        ${showTel ? '<th class="p-2">Teléfono</th>' : ''}
        ${showCelula ? '<th class="p-2">Célula</th>' : ''}
        ${showTalla ? '<th class="p-2">Talla</th>' : ''}
        ${showActividad ? '<th class="p-2">Actividad</th>' : ''}
        ${showHabilidad ? '<th class="p-2">Habilidad / talento</th>' : ''}
        ${showSabeNadar ? '<th class="p-2">Sabe nadar</th>' : ''}
        ${showMenor ? '<th class="p-2">Edad</th>' : ''}
        ${showEmergencia ? '<th class="p-2">Contacto de emergencia</th>' : ''}
        ${showAlergias ? '<th class="p-2">Alergias</th>' : ''}
        ${showTutor ? '<th class="p-2">Tutor</th>' : ''}
        ${showCarta ? '<th class="p-2">Carta</th>' : ''}
        ${showCartaDocumento ? '<th class="p-2">Documento de carta</th>' : ''}
        ${showFechaRegistro ? '<th class="p-2">Fecha de registro</th>' : ''}
        <th class="p-2 text-center">Acciones</th>
    </tr>`;

    const tbodyIns = document.getElementById('tblTodosInscritos');
    tbodyIns.innerHTML = '';

    listaOrdenada.forEach(i => {
        let estadoCarta = i.estado_carta || (i.carta_compromiso_url ? 'En Revisión' : 'Pendiente');
        let colorBadge = estadoCarta === 'Aprobada' ? 'bg-green-100 text-green-700' : (estadoCarta === 'En Revisión' ? 'bg-blue-100 text-blue-700' : 'bg-red-100 text-red-700');

        let badgeRol = i.es_staff
            ? `<span class="bg-purple-100 text-purple-800 font-extrabold px-2 py-0.5 rounded-full border border-purple-300">⭐ STAFF</span>`
            : `<span class="bg-gray-100 text-gray-700 font-semibold px-2 py-0.5 rounded-full">Campamentista</span>`;

        let edadTxt = '-';
        if (i.fecha_nacimiento) {
            const hoy = new Date();
            const nac = new Date(i.fecha_nacimiento);
            let ed = hoy.getFullYear() - nac.getFullYear();
            const m = hoy.getMonth() - nac.getMonth();
            if (m < 0 || (m === 0 && hoy.getDate() < nac.getDate())) ed--;
            edadTxt = `${ed} años`;
        }

        const saldo = obtenerSaldo(i);
        const saldoColor = saldo > 0 ? 'text-red-700' : saldo === 0 ? 'text-green-700' : 'text-yellow-700';
        const saldoFormateado = saldo.toLocaleString('es-BO', {
            minimumFractionDigits: 0,
            maximumFractionDigits: 2
        });
        const enlaceWhatsapp = enlaceWhatsAppEquipo(i.telefono);

        tbodyIns.innerHTML += `
  <tr>
    ${showFoto ? `<td class="p-2">${urlArchivoSegura(i.foto_perfil_url) ? `<img src="${escaparHtml(urlArchivoSegura(i.foto_perfil_url))}" alt="Foto de ${escaparHtml(i.nombre_completo)}" loading="lazy" class="h-10 w-10 rounded-full border border-gray-200 object-cover">` : '<span class="flex h-10 w-10 items-center justify-center rounded-full bg-gray-100 text-gray-400"><i class="fa-solid fa-user"></i></span>'}</td>` : ''}
    ${showCi ? `<td class="p-2 font-bold">${escaparHtml(i.ci)}</td>` : ''}
    ${showNombre ? `<td class="p-2 font-semibold text-gray-800">${escaparHtml(i.nombre_completo)}</td>` : ''}
    ${showGenero ? `<td class="p-2">${escaparHtml({ varon: 'Varón', mujer: 'Mujer', otro: 'Otro / Prefiero no decir' }[i.genero] || i.genero || '-')}</td>` : ''}
    ${showFecha ? `<td class="p-2 font-mono text-[11px]">${escaparHtml(i.fecha_nacimiento ? `${formatearFechaLatina(i.fecha_nacimiento)} (${edadTxt})` : '-')}</td>` : ''}
    ${showRol ? `<td class="p-2">${badgeRol}</td>` : ''}
    ${showInscripcion ? `<td class="p-2 font-bold text-indigo-900">${escaparHtml(i.tipos_inscripcion?.nombre || 'Estándar')}</td>` : ''}
    ${showSaldo ? `<td class="p-2 font-bold ${saldoColor}">Bs ${saldoFormateado}</td>` : ''}
    ${showPrecio ? `<td class="p-2">${i.precio_personalizado !== null && i.precio_personalizado !== undefined ? `Bs ${escaparHtml(i.precio_personalizado)}` : '-'}</td>` : ''}
    ${showEquipo ? `<td class="p-2 font-bold text-indigo-700">${escaparHtml(i.equipo || 'Sin Asignar')}</td>` : ''}
    ${showResponsable ? `<td class="p-2">${escaparHtml(obtenerNombreResponsable(i))}</td>` : ''}
    ${showTel ? `<td class="p-2">${escaparHtml(i.telefono || '-')}</td>` : ''}
    ${showCelula ? `<td class="p-2">${escaparHtml(i.celula || '-')}</td>` : ''}
    ${showTalla ? `<td class="p-2 font-bold">${escaparHtml(i.talla_polera || '-')}</td>` : ''}
    ${showActividad ? `<td class="p-2">${escaparHtml(i.actividad_favorita || '-')}</td>` : ''}
    ${showHabilidad ? `<td class="p-2">${escaparHtml(i.habilidad_especial || '-')}</td>` : ''}
    ${showSabeNadar ? `<td class="p-2">${i.sabe_nadar === true ? 'Sí' : i.sabe_nadar === false ? 'No' : '-'}</td>` : ''}
    ${showMenor ? `<td class="p-2">${i.es_menor ? 'Menor' : 'Mayor'}</td>` : ''}
    ${showEmergencia ? `<td class="p-2">${escaparHtml(i.contacto_emergencia || '-')}</td>` : ''}
    ${showAlergias ? `<td class="p-2 text-red-600 font-semibold">${escaparHtml(i.alergias_medicina || '-')}</td>` : ''}
    ${showTutor ? `<td class="p-2">${i.tutor_nombre ? `${escaparHtml(i.tutor_nombre)} (${escaparHtml(i.tutor_telefono || '')})` : '-'}</td>` : ''}
    ${showCarta ? `<td class="p-2"><span class="px-2 py-0.5 rounded-full text-[10px] font-bold ${colorBadge}">${escaparHtml(estadoCarta)}</span></td>` : ''}
    ${showCartaDocumento ? `<td class="p-2">${urlArchivoSegura(i.carta_compromiso_url) ? `<a href="${escaparHtml(urlArchivoSegura(i.carta_compromiso_url))}" target="_blank" rel="noopener noreferrer" class="font-bold text-indigo-700 underline">Ver carta</a>` : '-'}</td>` : ''}
    ${showFechaRegistro ? `<td class="p-2">${escaparHtml(formatearFechaDDMMYYYY(i.created_at))}</td>` : ''}
    <td class="p-2 text-center">
      ${enlaceWhatsapp ? `<a href="${enlaceWhatsapp}" target="_blank" rel="noopener noreferrer" class="mr-1 inline-flex rounded-lg border border-green-300 bg-green-50 p-1.5 text-green-800 transition hover:bg-green-100" title="Contactar por WhatsApp a ${escaparHtml(i.nombre_completo)}" aria-label="Contactar por WhatsApp a ${escaparHtml(i.nombre_completo)}">
        <i class="fa-brands fa-whatsapp text-xs" aria-hidden="true"></i>
      </a>` : ''}
      <button type="button" onclick="verInscrito(decodeURIComponent('${argumentoSeguroJs(i.id)}'))" class="mr-1 rounded-lg border border-indigo-200 bg-indigo-50 p-1.5 text-indigo-800 transition hover:bg-indigo-100" title="Ver datos y foto de ${escaparHtml(i.nombre_completo)}" aria-label="Ver datos y foto de ${escaparHtml(i.nombre_completo)}">
        <i class="fa-solid fa-eye text-xs"></i>
      </button>
      ${puedeEditarInscritos ? `<button onclick="abrirModalEditarCampamentista(decodeURIComponent('${argumentoSeguroJs(i.id)}'))" class="bg-yellow-100 hover:bg-yellow-200 text-yellow-900 p-1.5 rounded-lg border border-yellow-300 transition" title="Editar">
        <i class="fa-solid fa-pencil text-xs"></i>
      </button>` : ''}
      ${puedeEditarInscritos ? `<button type="button" onclick="restablecerContrasenaInscrito(decodeURIComponent('${argumentoSeguroJs(i.id)}'))" class="ml-1 rounded-lg border border-amber-300 bg-amber-50 p-1.5 text-amber-900 transition hover:bg-amber-100" title="Restablecer contraseña compartida al C.I." aria-label="Restablecer contraseña de ${escaparHtml(i.nombre_completo)}">
        <i class="fa-solid fa-key text-xs"></i>
      </button>` : ''}
    </td>
  </tr>`;
    });
}

async function restablecerContrasenaInscrito(inscritoId) {
    if (!tienePermisoAdmin('inscritosEditar')) {
        alert('No tienes permiso para restablecer contraseñas de campamentistas.');
        return false;
    }
    const inscrito = listaInscritosGlobal.find(persona => String(persona.id) === String(inscritoId));
    if (!inscrito) {
        alert('No se encontró el campamentista seleccionado.');
        return false;
    }
    if (!inscrito.ci) {
        alert('El campamentista no tiene un C.I. válido para restablecer su contraseña.');
        return false;
    }
    if (!confirm(`¿Restablecer la contraseña compartida de ${inscrito.nombre_completo} al C.I. y exigir el cambio en el próximo ingreso? El cambio también afecta los otros accesos de esta cuenta.`)) {
        return false;
    }

    const { error } = await db.rpc('jc_admin_restablecer_password_inscrito', {
        p_admin_id: String(adminSesion.id),
        p_password_hash: adminHashSesion,
        p_inscrito_id: String(inscrito.id)
    });
    if (error) {
        console.error('Error restableciendo la contraseña del campamentista:', error);
        alert(`No se pudo restablecer la contraseña: ${error.message}`);
        return false;
    }
    await registrarLogAuditoria('Restablecer contraseña', 'Inscritos', `Restableció la contraseña compartida de ${inscrito.nombre_completo}.`);
    alert('Contraseña restablecida al C.I. Se solicitará cambiarla en el próximo ingreso.');
    return true;
}

function parametrosAdminPlantillasReporte() {
    return {
        p_admin_id: String(adminSesion?.id || ''),
        p_password_hash: adminHashSesion
    };
}

function leerPlantillasLocalesReporte() {
    const guardado = localStorage.getItem('jc2027_plantillas_reportes');
    if (!guardado) return {};
    const plantillas = JSON.parse(guardado);
    if (!plantillas || typeof plantillas !== 'object' || Array.isArray(plantillas)) {
        throw new Error('Las plantillas antiguas de este navegador tienen un formato inválido.');
    }
    return plantillas;
}

function actualizarControlesPlantillaReporte() {
    const puedeEditar = tienePermisoAdmin('reportesCrear');
    const plantillaSeleccionada = document.getElementById('selReportePlantillas')?.value;
    const editor = document.getElementById('editorConfiguracionReporte');
    const botonEditor = document.getElementById('btnCrearEditarReporte');
    if (!puedeEditar && editor && !editor.classList.contains('hidden')) {
        editor.classList.add('hidden');
    }
    const editorAbierto = editor && !editor.classList.contains('hidden');
    document.getElementById('accionesEditarPlantillasReporte')
        ?.classList.toggle('hidden', !puedeEditar);
    document.getElementById('btnGuardarPlantillaReporte')
        ?.classList.toggle('hidden', !puedeEditar);
    document.getElementById('btnEliminarPlantillaReporte')
        ?.classList.toggle('hidden', !puedeEditar || !plantillaSeleccionada);
    botonEditor?.classList.toggle('hidden', !puedeEditar);
    if (botonEditor) {
        botonEditor.setAttribute('aria-expanded', String(!!editorAbierto));
        botonEditor.innerHTML = editorAbierto
            ? '<i class="fa-solid fa-xmark mr-1"></i> Cerrar editor'
            : `<i class="fa-solid ${plantillaSeleccionada ? 'fa-pen-to-square' : 'fa-plus'} mr-1"></i> ${plantillaSeleccionada ? 'Editar reporte' : 'Crear reporte'}`;
    }
}

function alternarEditorReporte() {
    if (!tienePermisoAdmin('reportesCrear')) {
        alert('No tienes permiso para crear o editar reportes.');
        return;
    }
    const editor = document.getElementById('editorConfiguracionReporte');
    if (!editor) return;
    editor.classList.toggle('hidden');
    actualizarControlesPlantillaReporte();
    if (!editor.classList.contains('hidden')) {
        editor.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
}

function metricasGraficablesReporte() {
    return obtenerValoresDisponiblesReporte().filter(valor =>
        valor.id !== 'nombres_personas' &&
        (!valor.financiero || tienePermisoAdmin('verFinanzas')) &&
        (!valor.permiso || tienePermisoAdmin(valor.permiso))
    );
}

function obtenerValoresDisponiblesReporte() {
    if (fuenteReporteActual === 'acciones') return VALORES_REPORTE_ACCIONES;
    if (fuenteReporteActual === 'resultados') return VALORES_REPORTE_RESULTADOS;
    return VALORES_REPORTE;
}

function cambiarFuenteReporte() {
    const fuenteSolicitada = document.getElementById('repFuenteSelect')?.value || 'inscritos';
    if (!['inscritos', 'acciones', 'resultados'].includes(fuenteSolicitada) ||
        (fuenteSolicitada !== 'inscritos' && !tienePermisoAdmin('competencias'))) {
        alert('No tienes permiso para consultar reportes de competencias.');
        document.getElementById('repFuenteSelect').value = fuenteReporteActual;
        return;
    }
    fuenteReporteActual = fuenteSolicitada;
    inicializarCatalogoReportes();
}

function obtenerMetricasGraficoReporte() {
    return Array.from(document.querySelectorAll('#repMetricasGrafico input:checked'))
        .map(input => input.value);
}

function dimensionesGraficoReporte(filas = filasJerarquiaReporte, columna = '') {
    return [...new Set([...filas, columna].filter(Boolean))];
}

function obtenerAgrupacionGraficaPredeterminada(filas, columna) {
    const dimensiones = dimensionesGraficoReporte(filas, columna);
    const grupo = filas[0] || dimensiones[0] || '';
    const serie = columna && columna !== grupo
        ? columna
        : filas.find(campo => campo !== grupo) || '';
    return { grupo, serie };
}

function actualizarSelectoresDimensionGrafico(grupoPreferido, seriePreferida) {
    const grupoSelect = document.getElementById('repGraficoGrupo');
    const serieSelect = document.getElementById('repGraficoSerie');
    if (!grupoSelect || !serieSelect) return;

    const dimensiones = dimensionesGraficoReporte(
        filasJerarquiaReporte,
        document.getElementById('repColumnaSelect')?.value || ''
    );
    const camposDisponibles = obtenerCamposDisponiblesReporte();
    const grupoActual = grupoPreferido || grupoSelect.value;
    const serieActual = seriePreferida ?? serieSelect.value;
    const grupo = dimensiones.includes(grupoActual) ? grupoActual : dimensiones[0] || '';
    grupoSelect.replaceChildren(...dimensiones.map(id => new Option(
        camposDisponibles.find(campo => campo.id === id)?.label || id,
        id
    )));
    grupoSelect.value = grupo;

    const seriesDisponibles = dimensiones.filter(id => id !== grupo);
    serieSelect.replaceChildren(
        new Option('Sin serie', ''),
        ...seriesDisponibles.map(id => new Option(
            camposDisponibles.find(campo => campo.id === id)?.label || id,
            id
        ))
    );
    serieSelect.value = seriesDisponibles.includes(serieActual) ? serieActual : '';
}

async function guardarPlantillaReporte() {
    if (!tienePermisoAdmin('reportesVer') || !tienePermisoAdmin('reportesCrear')) {
        return alert('No tienes permiso para guardar plantillas de reportes.');
    }
    if (!plantillasReportesCargadas) {
        return alert('Actualiza la lista de plantillas antes de guardar.');
    }
    const nombre = document.getElementById('txtNombrePlantilla').value.trim();
    if (!nombre) return alert('Ingresa un nombre para identificar la plantilla.');
    if (nombre.length > 80) return alert('El nombre no puede superar 80 caracteres.');
    const filtros = obtenerFiltrosReporte();
    if (filtros.some(filtro => !filtro.campo || !filtro.valor || filtro.valor.length > 200)) {
        return alert('Completa cada filtro con un valor de hasta 200 caracteres antes de guardar.');
    }
    const metricasGrafico = obtenerMetricasGraficoReporte();
    if (!metricasGrafico.length) {
        return alert('Selecciona al menos un indicador para la gráfica antes de guardar.');
    }
    const fechaDesde = document.getElementById('repFechaDesde').value;
    const fechaHasta = document.getElementById('repFechaHasta').value;
    if (fechaDesde && fechaHasta && fechaDesde > fechaHasta) {
        return alert('La fecha inicial no puede ser posterior a la fecha final.');
    }

    const existente = plantillasReportesCompartidas.find(plantilla =>
        plantilla.nombre.toLocaleLowerCase('es') === nombre.toLocaleLowerCase('es')
    );
    if (existente && !confirm(`Ya existe una plantilla llamada "${existente.nombre}". ¿Deseas actualizarla para todos?`)) {
        return;
    }

    const config = {
        fuente: fuenteReporteActual,
        filas: obtenerFilasJerarquiaReporte(),
        columna: document.getElementById('repColumnaSelect').value,
        valor: document.getElementById('repValorSelect').value,
        metricasGrafico,
        graficoGrupo: document.getElementById('repGraficoGrupo').value,
        graficoSerie: document.getElementById('repGraficoSerie').value,
        grafico: document.getElementById('repGraficoTipo').value,
        soloDeudores: document.getElementById('repSoloDeudores').checked,
        fechaDesde,
        fechaHasta,
        filtros
    };

    const boton = document.getElementById('btnGuardarPlantillaReporte');
    boton.disabled = true;
    try {
        const { data, error } = await db.rpc('jc_admin_reportes_plantilla_guardar', {
            ...parametrosAdminPlantillasReporte(),
            p_nombre: nombre,
            p_configuracion: config
        });
        if (error) {
            console.error('Error guardando plantilla compartida:', error);
            return alert(`No se pudo guardar la plantilla: ${error.message}`);
        }
        if (typeof data !== 'string') {
            throw new Error('La base de datos no devolvió el identificador de la plantilla guardada.');
        }
        await cargarPlantillasSelect();
        document.getElementById('selReportePlantillas').value = data;
        actualizarControlesPlantillaReporte();
        document.getElementById('txtNombrePlantilla').value = nombre;
        alert(`Plantilla "${nombre}" guardada para todos los usuarios con acceso a reportes.`);
    } catch (error) {
        console.error('Error inesperado guardando plantilla compartida:', error);
        alert(`No se pudo guardar la plantilla: ${error.message}`);
    } finally {
        boton.disabled = false;
    }
}

async function cargarPlantillasSelect() {
    const select = document.getElementById('selReportePlantillas');
    if (!select || !tienePermisoAdmin('reportesVer')) return;

    plantillasReportesCargadas = false;
    const estado = document.getElementById('estadoPlantillasReporte');
    const seleccionAnterior = select.value;
    if (estado) estado.textContent = 'Actualizando plantillas compartidas…';
    let resultado;
    try {
        resultado = await db.rpc(
            'jc_admin_reportes_plantillas_listar',
            parametrosAdminPlantillasReporte()
        );
    } catch (error) {
        console.error('Error inesperado cargando plantillas compartidas:', error);
        if (estado) estado.textContent = `No se pudieron cargar las plantillas: ${error.message}`;
        return false;
    }
    const { data, error } = resultado;
    if (error) {
        console.error('Error cargando plantillas compartidas:', error);
        if (estado) estado.textContent = `No se pudieron cargar las plantillas: ${error.message}`;
        return false;
    }
    if (!Array.isArray(data) || data.some(plantilla =>
        !plantilla || typeof plantilla.id !== 'string' ||
        typeof plantilla.nombre !== 'string' ||
        !plantilla.configuracion || typeof plantilla.configuracion !== 'object' ||
        Array.isArray(plantilla.configuracion)
    )) {
        const mensaje = 'La base de datos devolvió una lista de plantillas inválida.';
        console.error(mensaje, data);
        if (estado) estado.textContent = mensaje;
        return false;
    }

    plantillasReportesCompartidas = data;
    plantillasReportesCargadas = true;
    const opciones = [new Option('-- Plantillas compartidas --', '')];
    data.forEach(plantilla => opciones.push(new Option(plantilla.nombre, plantilla.id)));
    select.replaceChildren(...opciones);
    if (data.some(plantilla => plantilla.id === seleccionAnterior)) {
        select.value = seleccionAnterior;
    }
    let cantidadLocal = 0;
    let errorLocal = '';
    try {
        cantidadLocal = Object.keys(leerPlantillasLocalesReporte()).length;
    } catch (errorLectura) {
        console.error('No se pudieron leer las plantillas antiguas de este navegador:', errorLectura);
        errorLocal = ' No se pudieron leer las plantillas antiguas de este navegador.';
    }
    if (estado) {
        estado.textContent = `${data.length} plantilla(s) compartida(s).${errorLocal}` +
            (cantidadLocal ? ` Hay ${cantidadLocal} plantilla(s) locales pendientes de importar.` : '');
    }
    document.getElementById('btnImportarPlantillasLocalesReporte')
        ?.classList.toggle('hidden', !tienePermisoAdmin('reportesCrear') || !cantidadLocal);
    actualizarControlesPlantillaReporte();
    return true;
}

async function cargarPlantillaReporte(id) {
    actualizarControlesPlantillaReporte();
    if (!id) {
        document.getElementById('txtNombrePlantilla').value = '';
        actualizarControlesPlantillaReporte();
        return;
    }
    let plantilla = plantillasReportesCompartidas.find(item => item.id === id);
    if (!plantilla) {
        if (!await cargarPlantillasSelect()) return;
        plantilla = plantillasReportesCompartidas.find(item => item.id === id);
    }
    if (!plantilla) {
        alert('La plantilla ya no está disponible. Actualiza la lista e inténtalo de nuevo.');
        return;
    }
    const c = plantilla.configuracion;
    const fuenteSolicitada = typeof c.fuente === 'string' ? c.fuente : 'inscritos';
    if (!['inscritos', 'acciones', 'resultados'].includes(fuenteSolicitada) ||
        (fuenteSolicitada !== 'inscritos' && !tienePermisoAdmin('competencias'))) {
        alert('Esta plantilla usa una fuente de datos que no está disponible con tus permisos actuales.');
        return;
    }
    fuenteReporteActual = fuenteSolicitada;
    document.getElementById('repFuenteSelect').value = fuenteSolicitada;
    inicializarCatalogoReportes();
    const camposPermitidos = new Set(obtenerCamposDisponiblesReporte().map(campo => campo.id));
    const metricasPermitidas = obtenerValoresDisponiblesReporte().filter(valor =>
        (!valor.financiero || tienePermisoAdmin('verFinanzas')) &&
        (!valor.permiso || tienePermisoAdmin(valor.permiso))
    );
    const metricasGraficoPermitidas = metricasGraficablesReporte();
    const metricasGrafico = Array.isArray(c.metricasGrafico)
        ? c.metricasGrafico
        : [c.valor === 'nombres_personas' ? 'personas' : c.valor || 'personas'];
    const filas = Array.isArray(c.filas) ? c.filas : [c.fila, c.subfila].filter(Boolean);
    const columna = typeof c.columna === 'string' ? c.columna : '';
    const dimensiones = dimensionesGraficoReporte(filas, columna);
    const agrupacionPredeterminada = obtenerAgrupacionGraficaPredeterminada(filas, columna);
    const graficoGrupo = c.graficoGrupo || agrupacionPredeterminada.grupo;
    const graficoSerie = c.graficoSerie ?? agrupacionPredeterminada.serie;
    const filtros = Array.isArray(c.filtros) ? c.filtros : [];
    if (!filas.length ||
        !filas.every(campo => typeof campo === 'string' && camposPermitidos.has(campo)) ||
        new Set(filas).size !== filas.length ||
        ![columna].filter(Boolean).every(campo => camposPermitidos.has(campo)) ||
        !filtros.every(filtro => filtro && typeof filtro.campo === 'string' &&
            camposPermitidos.has(filtro.campo) &&
            ['igual', 'contiene', 'distinto'].includes(filtro.operador) &&
            typeof filtro.valor === 'string') ||
        !metricasPermitidas.some(valor => valor.id === c.valor) ||
        !metricasGrafico.length ||
        !metricasGrafico.every(id => metricasGraficoPermitidas.some(valor => valor.id === id)) ||
        new Set(metricasGrafico).size !== metricasGrafico.length ||
        !dimensiones.includes(graficoGrupo) ||
        (graficoSerie && (!dimensiones.includes(graficoSerie) || graficoSerie === graficoGrupo)) ||
        (columna && filas.includes(columna)) ||
        (fuenteSolicitada !== 'inscritos' && c.soloDeudores) ||
        (c.soloDeudores && !tienePermisoAdmin('verFinanzas'))) {
        alert('Esta plantilla contiene campos que no están disponibles con tus permisos actuales.');
        return;
    }

    establecerFilasJerarquiaReporte(filas);
    document.getElementById('repColumnaSelect').value = columna;
    normalizarDimensionesReporte();
    actualizarSelectoresDimensionGrafico(graficoGrupo, graficoSerie);
    document.getElementById('repValorSelect').value = c.valor || 'personas';
    renderizarMetricasGraficoReporte(metricasGrafico);
    document.getElementById('repGraficoTipo').value = c.grafico || 'bar';
    document.getElementById('repSoloDeudores').checked = !!c.soloDeudores;
    document.getElementById('repFechaDesde').value = c.fechaDesde || '';
    document.getElementById('repFechaHasta').value = c.fechaHasta || '';
    renderizarFiltrosReporte(filtros);
    normalizarDimensionesReporte();
    document.getElementById('txtNombrePlantilla').value = plantilla.nombre;
    actualizarControlesPlantillaReporte();

    await generarReporteGrafico();
}

async function eliminarPlantillaReporte() {
    if (!tienePermisoAdmin('reportesVer') || !tienePermisoAdmin('reportesCrear')) {
        return alert('No tienes permiso para eliminar plantillas de reportes.');
    }
    if (!plantillasReportesCargadas) {
        return alert('Actualiza la lista de plantillas antes de eliminar.');
    }
    const select = document.getElementById('selReportePlantillas');
    const id = select.value;
    const plantilla = plantillasReportesCompartidas.find(item => item.id === id);
    if (!plantilla) return alert('Selecciona una plantilla compartida para eliminar.');
    if (!confirm(`¿Eliminar "${plantilla.nombre}" para todos los usuarios?`)) return;

    const boton = document.getElementById('btnEliminarPlantillaReporte');
    boton.disabled = true;
    try {
        const { error } = await db.rpc('jc_admin_reportes_plantilla_eliminar', {
            ...parametrosAdminPlantillasReporte(),
            p_plantilla_id: id
        });
        if (error) {
            console.error('Error eliminando plantilla compartida:', error);
            return alert(`No se pudo eliminar la plantilla: ${error.message}`);
        }
        await cargarPlantillasSelect();
        alert(`Plantilla "${plantilla.nombre}" eliminada para todos los usuarios.`);
    } catch (error) {
        console.error('Error inesperado eliminando plantilla compartida:', error);
        alert(`No se pudo eliminar la plantilla: ${error.message}`);
    } finally {
        boton.disabled = false;
    }
}

function nombrePlantillaImportadaReporte(nombreOriginal, nombresExistentes) {
    const nombreBase = String(nombreOriginal || 'Plantilla importada').trim() || 'Plantilla importada';
    let nombre = nombreBase.slice(0, 80);
    let numero = 1;
    while (nombresExistentes.has(nombre.toLocaleLowerCase('es'))) {
        const sufijo = numero === 1 ? ' (importada)' : ` (importada ${numero})`;
        nombre = `${nombreBase.slice(0, 80 - sufijo.length).trimEnd()}${sufijo}`;
        numero++;
    }
    return nombre;
}

function normalizarPlantillaLocalReporte(configuracion) {
    if (!configuracion || typeof configuracion !== 'object' || Array.isArray(configuracion)) {
        throw new Error('La configuración local no es válida.');
    }
    const filas = Array.isArray(configuracion.filas)
        ? configuracion.filas
        : [configuracion.fila || configuracion.variable || 'equipo', configuracion.subfila].filter(Boolean);
    const filasNormalizadas = filas.filter(campo => typeof campo === 'string');
    const columna = typeof configuracion.columna === 'string' ? configuracion.columna : '';
    const dimensiones = dimensionesGraficoReporte(filasNormalizadas, columna);
    const agrupacionPredeterminada = obtenerAgrupacionGraficaPredeterminada(filasNormalizadas, columna);
    const graficoGrupo = dimensiones.includes(configuracion.graficoGrupo)
        ? configuracion.graficoGrupo
        : agrupacionPredeterminada.grupo;
    const serieSolicitada = typeof configuracion.graficoSerie === 'string'
        ? configuracion.graficoSerie
        : agrupacionPredeterminada.serie;
    const filtros = Array.isArray(configuracion.filtros) ? configuracion.filtros : [];
    return {
        fuente: ['inscritos', 'acciones', 'resultados'].includes(configuracion.fuente)
            ? configuracion.fuente : 'inscritos',
        filas: filasNormalizadas,
        columna,
        valor: typeof configuracion.valor === 'string' ? configuracion.valor : 'personas',
        metricasGrafico: Array.isArray(configuracion.metricasGrafico)
            ? configuracion.metricasGrafico.filter(metrica => typeof metrica === 'string')
            : [configuracion.valor === 'nombres_personas'
                ? 'personas'
                : typeof configuracion.valor === 'string' ? configuracion.valor : 'personas'],
        graficoGrupo,
        graficoSerie: serieSolicitada !== graficoGrupo && dimensiones.includes(serieSolicitada)
            ? serieSolicitada
            : '',
        grafico: ['bar', 'line', 'pie', 'doughnut'].includes(configuracion.grafico)
            ? configuracion.grafico : 'bar',
        soloDeudores: !!configuracion.soloDeudores,
        fechaDesde: typeof configuracion.fechaDesde === 'string' ? configuracion.fechaDesde : '',
        fechaHasta: typeof configuracion.fechaHasta === 'string' ? configuracion.fechaHasta : '',
        filtros: filtros.filter(filtro => filtro && typeof filtro.campo === 'string' &&
            ['igual', 'contiene', 'distinto'].includes(filtro.operador) &&
            typeof filtro.valor === 'string')
    };
}

async function importarPlantillasLocalesReporte() {
    if (!tienePermisoAdmin('reportesVer') || !tienePermisoAdmin('reportesCrear')) {
        return alert('No tienes permiso para importar plantillas de reportes.');
    }
    if (!plantillasReportesCargadas) {
        return alert('Actualiza la lista de plantillas antes de importar.');
    }
    let plantillasLocales;
    try {
        plantillasLocales = leerPlantillasLocalesReporte();
    } catch (error) {
        console.error('Error leyendo plantillas locales para importar:', error);
        return alert(`No se pudieron leer las plantillas locales: ${error.message}`);
    }
    const entradas = Object.entries(plantillasLocales);
    if (!entradas.length) return alert('No hay plantillas locales para importar.');
    if (!confirm(`Se importarán ${entradas.length} plantilla(s) y quedarán disponibles para todos los editores. Las coincidencias se renombrarán para no sobrescribir plantillas compartidas.`)) {
        return;
    }

    const nombresExistentes = new Set(plantillasReportesCompartidas.map(plantilla =>
        plantilla.nombre.toLocaleLowerCase('es')
    ));
    const entradasPreparadas = entradas.map(([nombreOriginal, configuracion]) => {
        const nombre = nombrePlantillaImportadaReporte(nombreOriginal, nombresExistentes);
        nombresExistentes.add(nombre.toLocaleLowerCase('es'));
        return { nombreOriginal, nombre, configuracion };
    });
    const restantes = Object.create(null);
    let importadas = 0;
    const errores = [];
    for (const { nombreOriginal, nombre, configuracion } of entradasPreparadas) {
        let config;
        try {
            config = normalizarPlantillaLocalReporte(configuracion);
            const { data, error } = await db.rpc('jc_admin_reportes_plantilla_guardar', {
                ...parametrosAdminPlantillasReporte(),
                p_nombre: nombre,
                p_configuracion: config
            });
            if (error) throw error;
            if (typeof data !== 'string') {
                throw new Error('La base de datos no confirmó el guardado de la plantilla.');
            }
            importadas++;
        } catch (error) {
            console.error(`No se pudo importar la plantilla local "${nombreOriginal}":`, error);
            restantes[nombreOriginal] = configuracion;
            errores.push(`${nombreOriginal}: ${error.message}`);
        }
    }

    try {
        if (Object.keys(restantes).length) {
            localStorage.setItem('jc2027_plantillas_reportes', JSON.stringify(restantes));
        } else {
            localStorage.removeItem('jc2027_plantillas_reportes');
        }
    } catch (error) {
        console.error('No se pudo actualizar el registro local de plantillas importadas:', error);
        errores.push(`No se pudo actualizar el almacenamiento local: ${error.message}`);
    }
    await cargarPlantillasSelect();
    alert(`Plantillas importadas: ${importadas} de ${entradas.length}.` +
        (errores.length ? `\nPendientes o errores:\n${errores.join('\n')}` : ''));
}

function escaparHtmlReporte(valor) {
    return String(valor ?? '').replace(/[&<>"']/g, caracter => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
    })[caracter]);
}

function inicializarCatalogoReportes() {
    const selectorFuente = document.getElementById('repFuenteSelect');
    if (fuenteReporteActual !== 'inscritos' && !tienePermisoAdmin('competencias')) {
        fuenteReporteActual = 'inscritos';
    }
    if (selectorFuente) {
        selectorFuente.value = fuenteReporteActual;
        Array.from(selectorFuente.options).forEach(opcion => {
            if (opcion.value === 'acciones' || opcion.value === 'resultados') {
                opcion.disabled = !tienePermisoAdmin('competencias');
            }
        });
    }
    const camposDisponibles = obtenerCamposDisponiblesReporte();
    const panelGraficas = document.getElementById('panelGraficasReporte');
    if (panelGraficas && panelGraficas.dataset.resizeListener !== 'true') {
        panelGraficas.addEventListener('toggle', () => {
            if (panelGraficas.open) {
                requestAnimationFrame(() => instanciasGraficosReporte.forEach(grafico => grafico.resize()));
            }
        });
        panelGraficas.dataset.resizeListener = 'true';
    }
    const metricas = obtenerValoresDisponiblesReporte().filter(valor =>
        (!valor.financiero || tienePermisoAdmin('verFinanzas')) &&
        (!valor.permiso || tienePermisoAdmin(valor.permiso))
    );
    const metricaInicial = metricas[0]?.id || '';

    filasJerarquiaReporte = [camposDisponibles.some(campo => campo.id === 'equipo')
        ? 'equipo'
        : camposDisponibles[0]?.id].filter(Boolean);
    document.getElementById('repColumnaSelect').replaceChildren(
        new Option('Sin columnas', ''),
        ...camposDisponibles.map(campo => new Option(campo.label, campo.id))
    );
    document.getElementById('repValorSelect').innerHTML = metricas
        .map(valor => `<option value="${valor.id}">${valor.label}</option>`)
        .join('');

    document.getElementById('repColumnaSelect').value = '';
    renderizarMetricasGraficoReporte([metricaInicial]);
    renderizarFilasJerarquiaReporte();
    normalizarDimensionesReporte();
    renderizarFiltrosReporte([]);
    document.getElementById('repFiltroDeudores').classList.toggle(
        'hidden',
        fuenteReporteActual !== 'inscritos' || !tienePermisoAdmin('verFinanzas')
    );
    document.getElementById('repSoloDeudores').checked = false;
    document.getElementById('repValorSelect').value = metricaInicial;
    document.getElementById('btnGuardarPlantillaReporte').classList.toggle('hidden', !tienePermisoAdmin('reportesCrear'));
    document.getElementById('btnExportarReporte').classList.toggle(
        'hidden',
        !tienePermisoAdmin('reportesExportar') || !reporteCsvActual
    );
    reporteCsvActual = null;
    actualizarControlesPlantillaReporte();
}

function renderizarMetricasGraficoReporte(metricasSeleccionadas) {
    const contenedor = document.getElementById('repMetricasGrafico');
    if (!contenedor) return;
    const permitidas = metricasGraficablesReporte();
    const seleccionadas = new Set(metricasSeleccionadas.filter(id =>
        permitidas.some(metrica => metrica.id === id)
    ));
    if (!seleccionadas.size && permitidas.length) seleccionadas.add(permitidas[0].id);
    contenedor.replaceChildren(...permitidas.map(metrica => {
        const etiqueta = document.createElement('label');
        etiqueta.className = 'inline-flex items-center gap-2 rounded-lg border border-gray-200 bg-gray-50 px-2.5 py-2 text-xs font-semibold text-gray-700';
        const entrada = document.createElement('input');
        entrada.type = 'checkbox';
        entrada.value = metrica.id;
        entrada.checked = seleccionadas.has(metrica.id);
        entrada.className = 'rounded';
        etiqueta.append(entrada, document.createTextNode(metrica.label));
        return etiqueta;
    }));
}

function obtenerFilasJerarquiaReporte() {
    return [...filasJerarquiaReporte];
}

function establecerFilasJerarquiaReporte(filas) {
    const disponibles = new Set(obtenerCamposDisponiblesReporte().map(campo => campo.id));
    const filasValidas = filas.filter(campo => disponibles.has(campo));
    if (!filasValidas.length || new Set(filasValidas).size !== filasValidas.length) {
        throw new Error('La jerarquía de filas de la plantilla no es válida.');
    }
    filasJerarquiaReporte = [...filasValidas];
    renderizarFilasJerarquiaReporte();
    normalizarDimensionesReporte();
}

function renderizarFilasJerarquiaReporte() {
    const lista = document.getElementById('repFilasJerarquia');
    const selector = document.getElementById('repCampoFilaNuevo');
    if (!lista || !selector) return;
    const camposDisponibles = obtenerCamposDisponiblesReporte();
    const camposElegidos = new Set(filasJerarquiaReporte);
    const opcionesDisponibles = camposDisponibles.filter(campo => !camposElegidos.has(campo.id));
    selector.replaceChildren(...opcionesDisponibles.map(campo => new Option(campo.label, campo.id)));
    document.getElementById('btnAgregarFilaReporte').disabled = opcionesDisponibles.length === 0;

    const elementos = filasJerarquiaReporte.map((campoId, indice) => {
        const campo = camposDisponibles.find(item => item.id === campoId);
        const elemento = document.createElement('li');
        elemento.className = 'flex min-w-0 items-center gap-2 rounded-lg border border-gray-200 bg-gray-50 p-2';

        const etiqueta = document.createElement('span');
        etiqueta.className = 'min-w-0 flex-1 break-words text-sm font-semibold text-gray-800';
        etiqueta.textContent = `${indice + 1}. ${campo?.label || campoId}`;
        elemento.append(etiqueta);

        const botonSubir = document.createElement('button');
        botonSubir.type = 'button';
        botonSubir.className = 'min-h-10 min-w-10 rounded-lg border border-gray-300 bg-white text-gray-800 hover:bg-gray-100 disabled:cursor-not-allowed disabled:opacity-40';
        botonSubir.title = 'Subir nivel';
        botonSubir.setAttribute('aria-label', `Subir ${campo?.label || campoId}`);
        botonSubir.disabled = indice === 0;
        botonSubir.innerHTML = '<i class="fa-solid fa-arrow-up" aria-hidden="true"></i>';
        botonSubir.addEventListener('click', () => moverFilaReporte(indice, -1));

        const botonBajar = document.createElement('button');
        botonBajar.type = 'button';
        botonBajar.className = botonSubir.className;
        botonBajar.title = 'Bajar nivel';
        botonBajar.setAttribute('aria-label', `Bajar ${campo?.label || campoId}`);
        botonBajar.disabled = indice === filasJerarquiaReporte.length - 1;
        botonBajar.innerHTML = '<i class="fa-solid fa-arrow-down" aria-hidden="true"></i>';
        botonBajar.addEventListener('click', () => moverFilaReporte(indice, 1));

        const botonEliminar = document.createElement('button');
        botonEliminar.type = 'button';
        botonEliminar.className = 'min-h-10 min-w-10 rounded-lg border border-red-300 bg-white text-red-800 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-40';
        botonEliminar.title = 'Quitar nivel';
        botonEliminar.setAttribute('aria-label', `Quitar ${campo?.label || campoId}`);
        botonEliminar.disabled = filasJerarquiaReporte.length === 1;
        botonEliminar.innerHTML = '<i class="fa-solid fa-xmark" aria-hidden="true"></i>';
        botonEliminar.addEventListener('click', () => quitarFilaReporte(indice));
        elemento.append(botonSubir, botonBajar, botonEliminar);
        return elemento;
    });
    lista.replaceChildren(...elementos);
    actualizarSelectoresDimensionGrafico();
}

function agregarFilaReporte() {
    const campo = document.getElementById('repCampoFilaNuevo').value;
    if (!campo || filasJerarquiaReporte.includes(campo)) return;
    filasJerarquiaReporte.push(campo);
    renderizarFilasJerarquiaReporte();
    normalizarDimensionesReporte();
}

function moverFilaReporte(indice, direccion) {
    const destino = indice + direccion;
    if (indice < 0 || destino < 0 || destino >= filasJerarquiaReporte.length) return;
    [filasJerarquiaReporte[indice], filasJerarquiaReporte[destino]] =
        [filasJerarquiaReporte[destino], filasJerarquiaReporte[indice]];
    renderizarFilasJerarquiaReporte();
}

function quitarFilaReporte(indice) {
    if (filasJerarquiaReporte.length <= 1) return;
    filasJerarquiaReporte.splice(indice, 1);
    renderizarFilasJerarquiaReporte();
    normalizarDimensionesReporte();
}

function opcionesCampoFiltroReporte(campoSeleccionado) {
    return obtenerCamposDisponiblesReporte().map(campo => {
        const opcion = new Option(campo.label, campo.id);
        opcion.selected = campo.id === campoSeleccionado;
        return opcion;
    });
}

function crearFilaFiltroReporte(filtro = {}) {
    const fila = document.createElement('div');
    fila.className = 'grid grid-cols-1 gap-2 rounded-xl border border-gray-200 bg-gray-50 p-2 sm:grid-cols-[minmax(10rem,1.4fr)_minmax(8rem,1fr)_minmax(10rem,1.4fr)_auto]';

    const campo = document.createElement('select');
    campo.className = 'min-w-0 rounded-lg border border-gray-300 bg-white p-2.5 text-base sm:text-sm';
    campo.setAttribute('aria-label', 'Campo del filtro');
    campo.replaceChildren(...opcionesCampoFiltroReporte(filtro.campo));

    const operador = document.createElement('select');
    operador.className = 'min-w-0 rounded-lg border border-gray-300 bg-white p-2.5 text-base sm:text-sm';
    operador.setAttribute('aria-label', 'Operador del filtro');
    operador.replaceChildren(
        new Option('Es igual a', 'igual'),
        new Option('Contiene', 'contiene'),
        new Option('Es distinto de', 'distinto')
    );
    operador.value = filtro.operador || 'igual';

    const valor = document.createElement('input');
    valor.type = 'text';
    valor.className = 'min-w-0 rounded-lg border border-gray-300 bg-white p-2.5 text-base sm:text-sm';
    valor.placeholder = 'Valor a buscar';
    valor.maxLength = 200;
    valor.setAttribute('aria-label', 'Valor del filtro');
    valor.value = filtro.valor || '';

    const quitar = document.createElement('button');
    quitar.type = 'button';
    quitar.className = 'min-h-11 rounded-lg border border-red-300 bg-white px-3 text-sm font-bold text-red-800 hover:bg-red-50';
    quitar.innerHTML = '<i class="fa-solid fa-trash mr-1" aria-hidden="true"></i> Quitar';
    quitar.addEventListener('click', () => fila.remove());

    fila.append(campo, operador, valor, quitar);
    return fila;
}

function renderizarFiltrosReporte(filtros) {
    const contenedor = document.getElementById('contenedorFiltrosReporte');
    if (!contenedor) return;
    contenedor.replaceChildren(...filtros.map(filtro => crearFilaFiltroReporte(filtro)));
}

function agregarFiltroReporte() {
    const campo = obtenerCamposDisponiblesReporte()[0]?.id;
    if (!campo) return;
    document.getElementById('contenedorFiltrosReporte')
        .append(crearFilaFiltroReporte({ campo, operador: 'igual', valor: '' }));
}

function obtenerFiltrosReporte() {
    return Array.from(document.querySelectorAll('#contenedorFiltrosReporte > div')).map(fila => ({
        campo: fila.querySelector('select[aria-label="Campo del filtro"]').value,
        operador: fila.querySelector('select[aria-label="Operador del filtro"]').value,
        valor: fila.querySelector('input[aria-label="Valor del filtro"]').value.trim()
    }));
}

function normalizarDimensionesReporte() {
    const selector = document.getElementById('repColumnaSelect');
    if (!selector) return;
    const columnaActual = selector.value;
    const filas = new Set(filasJerarquiaReporte);
    const campos = obtenerCamposDisponiblesReporte().filter(campo => !filas.has(campo.id));
    selector.replaceChildren(
        new Option('Sin columnas', ''),
        ...campos.map(campo => new Option(campo.label, campo.id))
    );
    selector.value = filas.has(columnaActual) ? '' : columnaActual;
    actualizarSelectoresDimensionGrafico();
}

function obtenerCostoInscripcionReporte(inscrito) {
    return Number(inscrito.tipos_inscripcion?.es_manual
        ? inscrito.precio_personalizado || 0
        : inscrito.tipos_inscripcion?.precio || 140);
}

function obtenerFechaRegistroISO(fecha) {
    if (!fecha) return '';
    const valor = new Date(fecha);
    if (Number.isNaN(valor.getTime())) return '';
    const partes = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/La_Paz',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
    }).formatToParts(valor);
    const parte = tipo => partes.find(item => item.type === tipo)?.value || '';
    return `${parte('year')}-${parte('month')}-${parte('day')}`;
}

function formatearFechaReporte(fecha) {
    const iso = obtenerFechaRegistroISO(fecha);
    return iso ? iso.split('-').reverse().join('/') : 'Sin fecha registrada';
}

function formatearFechaCalendarioReporte(fecha) {
    const iso = String(fecha || '').slice(0, 10);
    return /^\d{4}-\d{2}-\d{2}$/.test(iso)
        ? iso.split('-').reverse().join('/')
        : 'Sin fecha registrada';
}

function obtenerValorCampoReporte(inscrito, campo, pagosPorInscrito) {
    if (fuenteReporteActual !== 'inscritos') {
        const valor = inscrito?.[campo];
        return valor === null || valor === undefined || valor === ''
            ? 'Sin especificar / vacío'
            : String(valor);
    }
    const pagos = pagosPorInscrito.get(inscrito.id) || [];
    const pagado = pagos.reduce((total, pago) => total + (Number(pago.monto) || 0), 0);
    const costo = obtenerCostoInscripcionReporte(inscrito);

    switch (campo) {
        case 'tipo_inscripcion': return inscrito.tipos_inscripcion?.nombre || 'Sin categoría';
        case 'es_staff': return inscrito.es_staff ? 'Staff' : 'Campamentista';
        case 'es_menor': return inscrito.es_menor ? 'Menor de edad' : 'Mayor de edad';
        case 'genero':
            return inscrito.genero === 'varon' ? 'Varón' : inscrito.genero === 'mujer' ? 'Mujer' : 'Sin especificar';
        case 'fecha_nacimiento': return formatearFechaCalendarioReporte(inscrito.fecha_nacimiento);
        case 'fecha_registro': return formatearFechaReporte(inscrito.created_at);
        case 'foto_perfil_estado': return inscrito.foto_perfil_url ? 'Con foto' : 'Sin foto';
        case 'documento_carta_estado': return inscrito.carta_compromiso_url ? 'Con documento' : 'Sin documento';
        case 'sabe_nadar':
            return inscrito.sabe_nadar === true ? 'Sí' : inscrito.sabe_nadar === false ? 'No' : 'Sin especificar';
        case 'incluye_cama': return inscrito.tipos_inscripcion?.incluye_cama ? 'Sí' : 'No';
        case 'responsable_staff_id': {
            const responsableId = String(inscrito.responsable_staff_id || '');
            return responsableId
                ? listaResponsablesAdminGlobal.find(admin => String(admin.id) === responsableId)?.nombre ||
                    'Usuario administrativo no disponible'
                : 'Sin asignar';
        }
        case 'rango_edad': {
            const edad = inscrito.fecha_nacimiento ? calcularEdad(inscrito.fecha_nacimiento) : null;
            if (edad === null || Number.isNaN(edad)) return 'Sin fecha registrada';
            if (edad <= 12) return '12 años o menos';
            if (edad <= 17) return '13 a 17 años';
            if (edad <= 25) return '18 a 25 años';
            return '26 años o más';
        }
        case 'estado_carta': return inscrito.estado_carta || (inscrito.carta_compromiso_url ? 'En Revisión' : 'Pendiente');
        case 'estado_financiero':
            if (pagado >= costo) return 'Totalmente pagado';
            if (pagado > 0) return 'Abono parcial';
            return 'Sin abonos (pendiente)';
        case 'precio_inscripcion': return costo;
        case 'saldo_pendiente': return Math.max(0, costo - pagado);
        default: {
            const valor = inscrito[campo];
            if (valor === null || valor === undefined || valor === '') return 'Sin especificar / vacío';
            if (typeof valor === 'boolean') return valor ? 'Sí' : 'No';
            return String(valor);
        }
    }
}

function obtenerValorMetricaReporte(inscrito, metrica, pagosPorInscrito) {
    if (fuenteReporteActual === 'acciones') {
        return Number(inscrito?.[metrica]) || 0;
    }
    if (fuenteReporteActual === 'resultados') {
        return Number(inscrito?.[metrica]) || 0;
    }
    const pagado = (pagosPorInscrito.get(inscrito.id) || [])
        .reduce((total, pago) => total + (Number(pago.monto) || 0), 0);
    const costo = obtenerCostoInscripcionReporte(inscrito);

    switch (metrica) {
        case 'monto_pagado': return pagado;
        case 'promedio_pagado': return pagado;
        case 'precio_inscripcion': return costo;
        case 'promedio_inscripcion': return costo;
        case 'saldo_pendiente': return Math.max(0, costo - pagado);
        case 'personas_con_cama': return inscrito.tipos_inscripcion?.incluye_cama ? 1 : 0;
        default: return 1;
    }
}

function resumirGrupoReporte(registros, metrica, pagosPorInscrito) {
    if (metrica === 'nombres_personas') {
        return registros.map(inscrito => inscrito.nombre_completo || 'Sin nombre registrado')
            .sort((a, b) => a.localeCompare(b, 'es'))
            .join(', ');
    }
    const total = registros.reduce((suma, inscrito) =>
        suma + obtenerValorMetricaReporte(inscrito, metrica, pagosPorInscrito), 0);
    return metrica === 'promedio_pagado' || metrica === 'promedio_inscripcion'
        ? (registros.length ? total / registros.length : 0)
        : total;
}

function formatearMetricaReporte(valor, metrica) {
    if (metrica === 'nombres_personas') return escaparHtmlReporte(valor || '—');
    const numero = Number(valor) || 0;
    return [
        'personas', 'personas_con_cama', 'acciones', 'goles', 'puntos',
        'partidos', 'victorias', 'empates', 'derrotas', 'marcador_favor',
        'marcador_contra'
    ].includes(metrica)
        ? numero.toLocaleString('es-BO')
        : `Bs ${numero.toLocaleString('es-BO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatearMetricaCsvReporte(valor, metrica) {
    if (metrica === 'nombres_personas') return String(valor || '');
    const numero = Number(valor) || 0;
    return [
        'personas', 'personas_con_cama', 'acciones', 'goles', 'puntos',
        'partidos', 'victorias', 'empates', 'derrotas', 'marcador_favor',
        'marcador_contra'
    ].includes(metrica)
        ? String(numero)
        : numero.toFixed(2);
}

const ETIQUETAS_EVENTOS_REPORTE = {
    gol: 'Gol',
    amarilla: 'Tarjeta amarilla',
    roja: 'Tarjeta roja',
    punto: 'Punto',
    saque: 'Saque / ace',
    bloqueo: 'Bloqueo',
    saque_incorrecto: 'Saque incorrecto',
    otro: 'Otro'
};

function crearRegistrosResultadosDeportivos(partidos, actividades) {
    const actividadesPorId = new Map(actividades.map(actividad => [String(actividad.id), actividad]));
    return partidos.flatMap(partido => {
        const actividad = actividadesPorId.get(String(partido.actividad_id));
        if (!actividad) return [];
        const cerrado = partido.estado === 'finalizado' &&
            partido.marcador_local !== null && partido.marcador_visitante !== null;
        const local = Number(partido.marcador_local) || 0;
        const visitante = Number(partido.marcador_visitante) || 0;
        let ganador = cerrado
            ? local > visitante ? 'local' : local < visitante ? 'visitante' : 'empate'
            : '';
        if (ganador === 'empate' &&
            partido.penales_local !== null && partido.penales_visitante !== null &&
            Number(partido.penales_local) !== Number(partido.penales_visitante)) {
            ganador = Number(partido.penales_local) > Number(partido.penales_visitante)
                ? 'local' : 'visitante';
        }
        return [
            { lado: 'local', equipo: partido.equipo_local, oponente: partido.equipo_visitante, marcador_favor: local, marcador_contra: visitante },
            { lado: 'visitante', equipo: partido.equipo_visitante, oponente: partido.equipo_local, marcador_favor: visitante, marcador_contra: local }
        ].map(lado => {
            const gana = cerrado && ganador === lado.lado;
            const empata = cerrado && ganador === 'empate';
            const pierde = cerrado && ganador !== 'empate' && ganador !== lado.lado;
            const fechaISO = partido.fecha || obtenerFechaRegistroISO(partido.created_at);
            return {
                campeonato: actividad.nombre || 'Sin campeonato',
                fecha: partido.fecha
                    ? formatearFechaCalendarioReporte(partido.fecha)
                    : formatearFechaReporte(partido.created_at),
                fechaISO,
                partido: `${partido.equipo_local} vs ${partido.equipo_visitante}`,
                fase: partido.fase || 'Sin fase',
                equipo: lado.equipo,
                oponente: lado.oponente,
                resultado: !cerrado ? 'Pendiente' : gana ? 'Victoria' : empata ? 'Empate' : 'Derrota',
                marcador_favor: cerrado ? lado.marcador_favor : 0,
                marcador_contra: cerrado ? lado.marcador_contra : 0,
                partidos: cerrado ? 1 : 0,
                victorias: gana ? 1 : 0,
                empates: empata ? 1 : 0,
                derrotas: pierde ? 1 : 0,
                created_at: partido.created_at
            };
        });
    });
}

function crearRegistrosAccionesDeportivas(eventos, partidos, actividades) {
    const partidosPorId = new Map(partidos.map(partido => [String(partido.id), partido]));
    const actividadesPorId = new Map(actividades.map(actividad => [String(actividad.id), actividad]));
    return eventos.flatMap(evento => {
        const partido = partidosPorId.get(String(evento.partido_id));
        const actividad = partido && actividadesPorId.get(String(partido.actividad_id));
        if (!partido || !actividad) return [];
        const anota = actividad.tipo === 'futbol'
            ? evento.tipo === 'gol'
            : ['punto', 'saque', 'bloqueo', 'saque_incorrecto'].includes(evento.tipo);
        const equipoPunto = !anota
            ? '—'
            : actividad.tipo === 'voley' && evento.tipo === 'saque_incorrecto'
                ? evento.equipo === partido.equipo_local ? partido.equipo_visitante : partido.equipo_local
                : evento.equipo;
        return [{
            campeonato: actividad.nombre || 'Sin campeonato',
            fecha: formatearFechaReporte(evento.created_at),
            partido: `${partido.equipo_local} vs ${partido.equipo_visitante}`,
            fase: partido.fase || 'Sin fase',
            equipo: evento.equipo || 'Sin equipo',
            equipo_punto: equipoPunto,
            jugador: evento.nombre_jugador || 'Sin jugador',
            tipo_accion: ETIQUETAS_EVENTOS_REPORTE[evento.tipo] || evento.tipo || 'Sin acción',
            momento: evento.minuto !== null && evento.minuto !== undefined
                ? `Minuto ${evento.minuto}`
                : evento.set_numero !== null && evento.set_numero !== undefined
                    ? `Set ${evento.set_numero}` : 'Sin indicar',
            acciones: 1,
            goles: actividad.tipo === 'futbol' && evento.tipo === 'gol' ? 1 : 0,
            puntos: anota ? 1 : 0,
            created_at: evento.created_at
        }];
    });
}

async function cargarRegistrosDeportivosReporte() {
    if (!tienePermisoAdmin('competencias')) {
        throw new Error('No tienes permiso para consultar reportes de competencias.');
    }
    const { data: partidos, error: errorPartidos } = await db.from('jc_partidos')
        .select('*')
        .order('fecha', { ascending: true, nullsFirst: false })
        .order('created_at', { ascending: true });
    if (errorPartidos) throw errorPartidos;
    if (!Array.isArray(partidos)) throw new Error('La base de datos devolvió partidos inválidos.');
    const actividadIds = [...new Set(partidos.map(partido => partido.actividad_id).filter(Boolean))];
    if (!actividadIds.length) return [];

    const { data: actividades, error: errorActividades } = await db.from('jc_actividades')
        .select('id, nombre, tipo')
        .in('id', actividadIds);
    if (errorActividades) throw errorActividades;
    if (!Array.isArray(actividades)) throw new Error('La base de datos devolvió campeonatos inválidos.');
    if (fuenteReporteActual === 'resultados') {
        return crearRegistrosResultadosDeportivos(partidos, actividades);
    }

    const partidosIds = partidos.map(partido => partido.id);
    const { data: eventos, error: errorEventos } = await db.from('jc_eventos')
        .select('*')
        .in('partido_id', partidosIds)
        .order('created_at', { ascending: true });
    if (errorEventos) throw errorEventos;
    if (!Array.isArray(eventos)) throw new Error('La base de datos devolvió acciones deportivas inválidas.');
    return crearRegistrosAccionesDeportivas(eventos, partidos, actividades);
}

function descargarReporteCsv() {
    if (!tienePermisoAdmin('reportesVer') || !tienePermisoAdmin('reportesExportar')) {
        return alert('No tienes permiso para exportar reportes.');
    }
    if (!reporteCsvActual) return alert('Primero genera un reporte para exportarlo.');
    const contenido = [reporteCsvActual.encabezados, ...reporteCsvActual.filas]
        .map(fila => fila.map(escaparValorReporteCsv).join(','))
        .join('\r\n');
    const archivo = new Blob(['\uFEFF', contenido], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(archivo);
    const enlace = document.createElement('a');
    enlace.href = url;
    enlace.download = `reporte-jesus-camp-${new Date().toISOString().slice(0, 10)}.csv`;
    enlace.click();
    URL.revokeObjectURL(url);
}

function escaparValorReporteCsv(valor) {
    const texto = String(valor ?? '');
    const seguro = /^[\u0000-\u0020]*[=+\-@]/.test(texto) ? `'${texto}` : texto;
    return escaparCsv(seguro);
}

function actualizarVisibilidadFilasTablaReporte(tbody) {
    const filas = Array.from(tbody.querySelectorAll('tr[data-reporte-fila]'));
    const rutasContraidas = new Set(filas
        .filter(fila => fila.querySelector('button[data-reporte-expansor][aria-expanded="false"]'))
        .map(fila => fila.dataset.reporteRuta));

    filas.forEach(fila => {
        const ruta = JSON.parse(fila.dataset.reporteRuta);
        fila.hidden = Array.from({ length: Math.max(0, ruta.length - 1) }, (_, indice) => indice + 1)
            .some(nivel => rutasContraidas.has(JSON.stringify(ruta.slice(0, nivel))));
    });

    const tabla = tbody.closest('table');
    tabla?.querySelectorAll('button[data-reporte-nivel]').forEach(boton => {
        const nivel = Number(boton.dataset.reporteNivel);
        const grupos = filas.filter(fila =>
            JSON.parse(fila.dataset.reporteRuta).length === nivel &&
            fila.querySelector('button[data-reporte-expansor]')
        );
        if (!grupos.length) return;
        const todosExpandidos = grupos.every(fila =>
            fila.querySelector('button[data-reporte-expansor]').getAttribute('aria-expanded') === 'true'
        );
        const accion = todosExpandidos ? 'Contraer' : 'Expandir';
        const nombreColumna = boton.dataset.reporteNombreColumna || 'esta columna';
        boton.setAttribute('aria-expanded', String(todosExpandidos));
        boton.setAttribute('aria-label', `${accion} todos los grupos de ${nombreColumna}`);
        boton.title = `${accion} todos los grupos de ${nombreColumna}`;
        boton.innerHTML = `<i class="fa-solid fa-chevron-${todosExpandidos ? 'down' : 'right'}" aria-hidden="true"></i><span>${accion} grupos</span>`;
    });
}

function establecerEstadoExpansorReporte(boton, expandir) {
    const etiqueta = boton.dataset.reporteEtiqueta || 'este grupo';
    boton.setAttribute('aria-expanded', String(expandir));
    boton.setAttribute('aria-label', `${expandir ? 'Contraer' : 'Expandir'} filas de ${etiqueta}`);
    boton.title = `${expandir ? 'Contraer' : 'Expandir'} filas de ${etiqueta}`;
    boton.innerHTML = `<i class="fa-solid fa-chevron-${expandir ? 'down' : 'right'}" aria-hidden="true"></i>`;
}

function alternarFilasGrupoReporte(boton) {
    const fila = boton.closest('tr[data-reporte-fila]');
    const tbody = fila?.closest('tbody');
    if (!fila || !tbody) return;
    establecerEstadoExpansorReporte(
        boton,
        boton.getAttribute('aria-expanded') !== 'true'
    );
    actualizarVisibilidadFilasTablaReporte(tbody);
}

function alternarNivelFilasTablaReporte(boton) {
    const tabla = boton.closest('table');
    const tbody = tabla?.querySelector('tbody');
    const nivel = Number(boton.dataset.reporteNivel);
    if (!tbody || !Number.isInteger(nivel) || nivel < 1) return;
    const grupos = Array.from(tbody.querySelectorAll('tr[data-reporte-fila]'))
        .filter(fila => JSON.parse(fila.dataset.reporteRuta).length === nivel)
        .map(fila => fila.querySelector('button[data-reporte-expansor]'))
        .filter(Boolean);
    if (!grupos.length) return;
    const expandir = grupos.some(grupo => grupo.getAttribute('aria-expanded') !== 'true');
    grupos.forEach(grupo => establecerEstadoExpansorReporte(grupo, expandir));
    actualizarVisibilidadFilasTablaReporte(tbody);
}

async function generarReporteGrafico() {
    const filas = obtenerFilasJerarquiaReporte();
    const columna = document.getElementById('repColumnaSelect').value;
    const graficoGrupo = document.getElementById('repGraficoGrupo').value;
    const graficoSerie = document.getElementById('repGraficoSerie').value;
    const metrica = document.getElementById('repValorSelect').value;
    const metricasGrafico = obtenerMetricasGraficoReporte();
    const tipoGrafico = document.getElementById('repGraficoTipo').value;
    const soloDeudores = document.getElementById('repSoloDeudores').checked;
    const fechaDesde = document.getElementById('repFechaDesde').value;
    const fechaHasta = document.getElementById('repFechaHasta').value;
    const filtros = obtenerFiltrosReporte();
    const divResumen = document.getElementById('contenedorResumenVariables');
    const puedeVerFinanzas = tienePermisoAdmin('verFinanzas');
    const valorConfigurado = obtenerValoresDisponiblesReporte().find(valor => valor.id === metrica);
    const camposDisponibles = obtenerCamposDisponiblesReporte();
    const campoIdsDisponibles = new Set(camposDisponibles.map(campo => campo.id));

    if (!tienePermisoAdmin('reportesVer')) {
        alert('No tienes permiso para consultar reportes.');
        return;
    }
    if (fuenteReporteActual !== 'inscritos' && !tienePermisoAdmin('competencias')) {
        alert('No tienes permiso para consultar reportes de competencias.');
        return;
    }
    if (fuenteReporteActual !== 'inscritos' && soloDeudores) {
        alert('El filtro de saldo pendiente solo está disponible para inscripciones.');
        return;
    }
    if (!valorConfigurado || (valorConfigurado.financiero && !puedeVerFinanzas) ||
        (valorConfigurado.permiso && !tienePermisoAdmin(valorConfigurado.permiso)) ||
        (soloDeudores && !puedeVerFinanzas)) {
        alert('No tienes permiso para consultar una o más métricas seleccionadas.');
        return;
    }
    const metricasPermitidasGrafico = metricasGraficablesReporte();
    if (!metricasGrafico.length ||
        !metricasGrafico.every(id => metricasPermitidasGrafico.some(valor => valor.id === id))) {
        alert('Selecciona al menos un indicador disponible para la gráfica.');
        return;
    }
    if (!filas.length || new Set(filas).size !== filas.length ||
        !filas.every(campo => campoIdsDisponibles.has(campo)) ||
        ![columna].filter(Boolean).every(campo => campoIdsDisponibles.has(campo)) ||
        (columna && filas.includes(columna))) {
        alert('Una de las dimensiones seleccionadas no está disponible con tus permisos actuales.');
        inicializarCatalogoReportes();
        return;
    }
    const dimensionesGrafico = dimensionesGraficoReporte(filas, columna);
    if (!dimensionesGrafico.includes(graficoGrupo) ||
        (graficoSerie && (!dimensionesGrafico.includes(graficoSerie) || graficoSerie === graficoGrupo))) {
        alert('Selecciona dimensiones válidas para agrupar la gráfica.');
        actualizarSelectoresDimensionGrafico();
        return;
    }
    if (filtros.some(filtro => !campoIdsDisponibles.has(filtro.campo) ||
        !['igual', 'contiene', 'distinto'].includes(filtro.operador) || !filtro.valor)) {
        alert('Completa cada filtro con un campo y un valor válido.');
        return;
    }
    if (fechaDesde && fechaHasta && fechaDesde > fechaHasta) {
        alert('La fecha inicial no puede ser posterior a la fecha final.');
        return;
    }

    divResumen.innerHTML = '<p class="text-gray-500 italic">Procesando reporte…</p>';
    reporteCsvActual = null;
    document.getElementById('btnExportarReporte').classList.add('hidden');
    try {
        let registrosReporte;
        let pagos = [];
        if (fuenteReporteActual === 'inscritos') {
            const puedeVerResponsables = tienePermisoAdmin('reportesResponsables');
            const parametrosAdminReporte = {
                p_admin_id: String(adminSesion?.id || ''),
                p_password_hash: adminHashSesion
            };
            const resultadoInscritos = await db.rpc('jc_admin_reportes_inscritos', parametrosAdminReporte);
            if (resultadoInscritos.error) throw resultadoInscritos.error;
            if (!Array.isArray(resultadoInscritos.data)) {
                throw new Error('La base de datos devolvió una lista de inscritos inválida.');
            }
            registrosReporte = resultadoInscritos.data;
            if (puedeVerResponsables && errorListaResponsablesAdmin) {
                throw new Error(`No se pudo cargar la lista de responsables: ${errorListaResponsablesAdmin}`);
            }
        } else {
            registrosReporte = await cargarRegistrosDeportivosReporte();
        }
        const dimensionesUsadas = [...filas, columna, graficoGrupo, graficoSerie, ...filtros.map(filtro => filtro.campo)];
        if (fuenteReporteActual === 'inscritos' && (valorConfigurado.financiero ||
            dimensionesUsadas.some(campo => ['estado_financiero', 'saldo_pendiente'].includes(campo)) ||
            soloDeudores)) {
            const parametrosAdminReporte = {
                p_admin_id: String(adminSesion?.id || ''),
                p_password_hash: adminHashSesion
            };
            const resultadoPagos = await db.rpc('jc_admin_reportes_pagos_aprobados', parametrosAdminReporte);
            if (resultadoPagos.error) throw resultadoPagos.error;
            if (!Array.isArray(resultadoPagos.data)) {
                throw new Error('La base de datos devolvió una lista de pagos inválida.');
            }
            pagos = resultadoPagos.data;
        }

        const pagosPorInscrito = new Map();
        (pagos || []).forEach(pago => {
            if (!pagosPorInscrito.has(pago.inscrito_id)) pagosPorInscrito.set(pago.inscrito_id, []);
            pagosPorInscrito.get(pago.inscrito_id).push(pago);
        });

        const grupos = new Map();
        const columnas = new Set();
        const registrosPorColumna = new Map();
        const registrosFiltrados = registrosReporte.filter(inscrito => {
            const fechaRegistro = fuenteReporteActual !== 'inscritos' && inscrito.fechaISO
                ? String(inscrito.fechaISO).slice(0, 10)
                : obtenerFechaRegistroISO(inscrito.created_at);
            if (fechaDesde && (!fechaRegistro || fechaRegistro < fechaDesde)) return false;
            if (fechaHasta && (!fechaRegistro || fechaRegistro > fechaHasta)) return false;
            if (soloDeudores) {
                const abonado = (pagosPorInscrito.get(inscrito.id) || [])
                    .reduce((total, pago) => total + (Number(pago.monto) || 0), 0);
                if (obtenerCostoInscripcionReporte(inscrito) - abonado <= 0) return false;
            }
            return filtros.every(filtro => {
                const valorCampo = String(obtenerValorCampoReporte(inscrito, filtro.campo, pagosPorInscrito))
                    .trim().toLocaleLowerCase('es');
                const valorFiltro = filtro.valor.toLocaleLowerCase('es');
                if (filtro.operador === 'contiene') return valorCampo.includes(valorFiltro);
                if (filtro.operador === 'distinto') return valorCampo !== valorFiltro;
                return valorCampo === valorFiltro;
            });
        });
        const gruposGrafico = new Map();
        registrosFiltrados.forEach(inscrito => {
            const grupo = String(obtenerValorCampoReporte(inscrito, graficoGrupo, pagosPorInscrito) ?? '') || 'Sin valor';
            const serie = graficoSerie
                ? String(obtenerValorCampoReporte(inscrito, graficoSerie, pagosPorInscrito) ?? '') || 'Sin valor'
                : 'Total';
            if (!gruposGrafico.has(grupo)) gruposGrafico.set(grupo, new Map());
            const series = gruposGrafico.get(grupo);
            if (!series.has(serie)) series.set(serie, []);
            series.get(serie).push(inscrito);
        });
        registrosFiltrados.forEach(inscrito => {
            const valoresFila = filas.map(campo =>
                String(obtenerValorCampoReporte(inscrito, campo, pagosPorInscrito) ?? '')
            );
            const nombreColumna = columna
                ? String(obtenerValorCampoReporte(inscrito, columna, pagosPorInscrito) ?? '')
                : 'Total';
            const registrosColumna = registrosPorColumna.get(nombreColumna) || [];
            registrosColumna.push(inscrito);
            registrosPorColumna.set(nombreColumna, registrosColumna);
            if (columna) columnas.add(nombreColumna);
            for (let nivel = 1; nivel <= valoresFila.length; nivel++) {
                const valores = valoresFila.slice(0, nivel);
                const claveFila = JSON.stringify(valores);
                if (!grupos.has(claveFila)) {
                    grupos.set(claveFila, {
                        valores,
                        nivel,
                        registros: [],
                        columnas: new Map()
                    });
                }
                const grupo = grupos.get(claveFila);
                grupo.registros.push(inscrito);
                if (!grupo.columnas.has(nombreColumna)) grupo.columnas.set(nombreColumna, []);
                grupo.columnas.get(nombreColumna).push(inscrito);
            }
        });

        const filasOrdenadas = [...grupos.entries()].sort(([, a], [, b]) => {
            const nivelesComunes = Math.min(a.valores.length, b.valores.length);
            for (let nivel = 0; nivel < nivelesComunes; nivel++) {
                const comparacion = a.valores[nivel].localeCompare(b.valores[nivel], 'es');
                if (comparacion) return comparacion;
            }
            return a.nivel - b.nivel;
        });
        const columnasOrdenadas = columna
            ? [...columnas].sort((a, b) => a.localeCompare(b, 'es'))
            : [];
        const totalPorColumna = new Map(columnasOrdenadas.map(nombre => [
            nombre,
            resumirGrupoReporte(registrosPorColumna.get(nombre), metrica, pagosPorInscrito)
        ]));
        const totalGeneral = resumirGrupoReporte(registrosFiltrados, metrica, pagosPorInscrito);
        const nombresFilas = filas.map(id =>
            camposDisponibles.find(campo => campo.id === id)?.label || id
        );
        const nombreColumna = camposDisponibles.find(campo => campo.id === columna)?.label || 'Total';
        const nombreGrupoGrafico = camposDisponibles.find(campo => campo.id === graficoGrupo)?.label || graficoGrupo;
        const nombreSerieGrafico = camposDisponibles.find(campo => campo.id === graficoSerie)?.label || graficoSerie;
        const nivelesExpandibles = new Set(filasOrdenadas
            .filter(([, grupo]) => grupo.nivel < filas.length)
            .map(([, grupo]) => grupo.nivel));
        let html = `${filas.length > 1
            ? '<p class="mb-2 text-[11px] text-gray-500">Usa las flechas de cada grupo o los controles en los encabezados para contraer y expandir filas.</p>'
            : ''}<table class="w-full text-left border-collapse my-2 min-w-max">
            <thead class="bg-gray-100 text-gray-700"><tr>
                ${nombresFilas.map((nombre, indice) => {
                    const nivel = indice + 1;
                    const controlMaestro = nivelesExpandibles.has(nivel)
                        ? `<button type="button" data-reporte-nivel="${nivel}" data-reporte-nombre-columna="${escaparHtmlReporte(nombre)}" aria-expanded="true" aria-label="Contraer todos los grupos de ${escaparHtmlReporte(nombre)}" title="Contraer todos los grupos de ${escaparHtmlReporte(nombre)}" onclick="alternarNivelFilasTablaReporte(this)" class="mt-1 inline-flex min-h-7 items-center gap-1 rounded-md px-1.5 text-[10px] font-semibold text-indigo-700 hover:bg-indigo-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"><i class="fa-solid fa-chevron-down" aria-hidden="true"></i><span>Contraer grupos</span></button>`
                        : '';
                    return `<th class="min-w-[8rem] p-2 border"><div class="flex flex-col items-start">${escaparHtmlReporte(nombre)}${controlMaestro}</div></th>`;
                }).join('')}
                ${columnasOrdenadas.map(nombre => `<th class="p-2 border text-right">${escaparHtmlReporte(nombre)}</th>`).join('')}
                <th class="p-2 border text-right bg-indigo-50">Total</th>
            </tr></thead><tbody>`;

        const filasCsv = [];
        filasOrdenadas.forEach(([claveFila, grupo]) => {
            const esSubtotal = grupo.nivel < filas.length;
            const claseFila = esSubtotal ? 'bg-indigo-50/60 font-bold' : '';
            const valoresCsv = [...grupo.valores, ...Array(filas.length - grupo.nivel).fill('')];
            html += `<tr class="${claseFila}" data-reporte-fila data-reporte-ruta="${escaparHtmlReporte(JSON.stringify(grupo.valores))}">`;
            grupo.valores.forEach((valor, indice) => {
                const esCeldaGrupo = indice === grupo.nivel - 1;
                const controlGrupo = esCeldaGrupo && esSubtotal
                    ? `<button type="button" data-reporte-expansor data-reporte-etiqueta="${escaparHtmlReporte(valor)}" aria-expanded="true" aria-label="Contraer filas de ${escaparHtmlReporte(valor)}" title="Contraer filas de ${escaparHtmlReporte(valor)}" onclick="alternarFilasGrupoReporte(this)" class="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-indigo-700 hover:bg-indigo-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"><i class="fa-solid fa-chevron-down" aria-hidden="true"></i></button>`
                    : '';
                const contenidoValor = esCeldaGrupo && esSubtotal
                    ? `<div class="flex min-w-0 items-center justify-between gap-2"><span class="min-w-0 break-words">${escaparHtmlReporte(valor)}</span>${controlGrupo}</div>`
                    : escaparHtmlReporte(valor);
                html += `<td class="p-2 border ${esCeldaGrupo ? 'text-indigo-950' : 'text-gray-600'}">${contenidoValor}</td>`;
            });
            for (let nivel = grupo.nivel; nivel < filas.length; nivel++) {
                html += '<td class="p-2 border"></td>';
            }
            columnasOrdenadas.forEach(columnaActual => {
                const registros = grupo.columnas.get(columnaActual) || [];
                const valor = resumirGrupoReporte(registros, metrica, pagosPorInscrito);
                valoresCsv.push(formatearMetricaCsvReporte(valor, metrica));
                html += `<td class="p-2 border ${metrica === 'nombres_personas' ? 'text-left whitespace-normal min-w-[14rem]' : 'text-right'}">${formatearMetricaReporte(valor, metrica)}</td>`;
            });
            const totalFila = resumirGrupoReporte(grupo.registros, metrica, pagosPorInscrito);
            valoresCsv.push(formatearMetricaCsvReporte(totalFila, metrica));
            filasCsv.push(valoresCsv);
            html += `<td class="p-2 border ${metrica === 'nombres_personas' ? 'text-left whitespace-normal min-w-[14rem]' : 'text-right'} font-bold bg-indigo-50">${formatearMetricaReporte(totalFila, metrica)}</td></tr>`;
        });

        html += `<tr class="bg-gray-100 font-extrabold"><th class="p-2 border text-left" colspan="${filas.length}">Total general</th>`;
        const filaTotalCsv = ['Total general', ...Array(filas.length - 1).fill('')];
        columnasOrdenadas.forEach(columnaActual => {
            const valor = totalPorColumna.get(columnaActual);
            filaTotalCsv.push(formatearMetricaCsvReporte(valor, metrica));
            html += `<td class="p-2 border ${metrica === 'nombres_personas' ? 'text-left whitespace-normal min-w-[14rem]' : 'text-right'}">${formatearMetricaReporte(valor, metrica)}</td>`;
        });
        filaTotalCsv.push(formatearMetricaCsvReporte(totalGeneral, metrica));
        filasCsv.push(filaTotalCsv);
        html += `<td class="p-2 border ${metrica === 'nombres_personas' ? 'text-left whitespace-normal min-w-[14rem]' : 'text-right'} text-indigo-800">${formatearMetricaReporte(totalGeneral, metrica)}</td></tr></tbody></table>`;
        const filtrosResumen = filtros.map(filtro => {
            const campo = camposDisponibles.find(item => item.id === filtro.campo)?.label || filtro.campo;
            const operador = { igual: '=', contiene: 'contiene', distinto: '≠' }[filtro.operador];
            return `${campo} ${operador} "${filtro.valor}"`;
        }).join(' · ');
        const serieGraficoAplicada = graficoSerie && !['pie', 'doughnut'].includes(tipoGrafico);
        const etiquetaRegistros = fuenteReporteActual === 'inscritos' ? 'inscritos' : 'registros deportivos';
        html += `<p class="text-sm text-gray-600 mt-2">${registrosFiltrados.length} ${etiquetaRegistros}${soloDeudores ? ' con saldo pendiente' : ''}${fechaDesde || fechaHasta ? ` · fecha: ${fechaDesde || 'inicio'} a ${fechaHasta || 'hoy'}` : ''}${filtrosResumen ? ` · filtros: ${escaparHtmlReporte(filtrosResumen)}` : ''} · ${filasOrdenadas.length} grupos jerárquicos${columna ? ` · columnas: ${escaparHtmlReporte(nombreColumna)}` : ''} · gráfica agrupada por ${escaparHtmlReporte(nombreGrupoGrafico)}${serieGraficoAplicada ? ` y separada por ${escaparHtmlReporte(nombreSerieGrafico)}` : ''} · ${escaparHtmlReporte(valorConfigurado.label)}</p>`;
        divResumen.innerHTML = html;
        reporteCsvActual = {
            encabezados: [
                ...nombresFilas,
                ...columnasOrdenadas,
                'Total'
            ],
            filas: filasCsv
        };
        document.getElementById('btnExportarReporte').classList.toggle('hidden', !tienePermisoAdmin('reportesExportar'));
        const tbodyReporte = divResumen.querySelector('table tbody');
        if (tbodyReporte) actualizarVisibilidadFilasTablaReporte(tbodyReporte);

        const gruposGraficoOrdenados = [...gruposGrafico.entries()]
            .sort(([a], [b]) => a.localeCompare(b, 'es'));
        const gruposGraficoEtiquetas = gruposGraficoOrdenados.map(([nombre]) => nombre);
        const seriesGrafico = graficoSerie
            ? [...new Set(gruposGraficoOrdenados.flatMap(([, series]) => [...series.keys()]))]
                .sort((a, b) => a.localeCompare(b, 'es'))
            : ['Total'];
        instanciasGraficosReporte.forEach(grafico => grafico.destroy());
        instanciasGraficosReporte = [];
        const contenedorGraficos = document.getElementById('contenedorGraficosReporte');
        if (!gruposGraficoOrdenados.length) {
            contenedorGraficos.innerHTML = '<p class="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">No hay datos para graficar con los filtros seleccionados.</p>';
        } else {
            const colores = ['#3b82f6', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#ec4899', '#6366f1', '#14b8a6', '#f97316', '#64748b'];
            contenedorGraficos.replaceChildren();
            metricasGrafico.forEach(metricaGrafico => {
                const configuracionMetrica = obtenerValoresDisponiblesReporte().find(valor => valor.id === metricaGrafico);
                const esFinanciera = !!configuracionMetrica?.financiero;
                const panel = document.createElement('section');
                panel.className = 'rounded-xl border border-gray-200 bg-gray-50 p-4';
                const titulo = document.createElement('h4');
                titulo.className = 'mb-2 text-sm font-bold text-gray-800';
                titulo.textContent = configuracionMetrica?.label || metricaGrafico;
                const graficoContenedor = document.createElement('div');
                graficoContenedor.className = 'h-72';
                const canvas = document.createElement('canvas');
                canvas.setAttribute('aria-label', `Gráfica: ${titulo.textContent}`);
                canvas.setAttribute('role', 'img');
                graficoContenedor.append(canvas);
                panel.append(titulo, graficoContenedor);

                const etiquetasGrafico = gruposGraficoEtiquetas;
                const datasets = tipoGrafico === 'pie' || tipoGrafico === 'doughnut'
                    ? [{
                        label: configuracionMetrica?.label || metricaGrafico,
                        data: gruposGraficoOrdenados.map(([, series]) =>
                            resumirGrupoReporte([...series.values()].flat(), metricaGrafico, pagosPorInscrito)),
                        backgroundColor: gruposGraficoOrdenados.map((_, indice) => colores[indice % colores.length])
                    }]
                    : seriesGrafico.map((nombre, indice) => ({
                        label: nombre === 'Total' ? (configuracionMetrica?.label || metricaGrafico) : nombre,
                        data: gruposGraficoOrdenados.map(([, series]) => {
                            const registros = series.get(nombre) || [];
                            return resumirGrupoReporte(registros, metricaGrafico, pagosPorInscrito);
                        }),
                        backgroundColor: colores[indice % colores.length],
                        borderColor: colores[indice % colores.length],
                        borderWidth: tipoGrafico === 'line' ? 2 : 0,
                        fill: false
                    }));
                contenedorGraficos.append(panel);
                const grafico = new Chart(canvas.getContext('2d'), {
                    type: tipoGrafico,
                    data: { labels: etiquetasGrafico, datasets },
                    options: {
                        responsive: true,
                        maintainAspectRatio: false,
                        scales: tipoGrafico === 'bar' || tipoGrafico === 'line'
                            ? {
                                y: {
                                    beginAtZero: true,
                                    ticks: {
                                        callback: valor => esFinanciera
                                            ? `Bs ${Number(valor).toLocaleString('es-BO')}`
                                            : Number(valor).toLocaleString('es-BO')
                                    }
                                }
                            }
                            : {},
                        plugins: {
                            legend: { position: 'bottom' },
                            tooltip: {
                                callbacks: {
                                    label: contexto => {
                                        const valor = Number(contexto.parsed?.y ?? contexto.parsed ?? contexto.raw) || 0;
                                        const texto = esFinanciera
                                            ? `Bs ${valor.toLocaleString('es-BO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                                            : valor.toLocaleString('es-BO');
                                        return `${contexto.dataset.label}: ${texto}`;
                                    }
                                }
                            }
                        }
                    }
                });
                instanciasGraficosReporte.push(grafico);
            });
        }
    } catch (error) {
        console.error('Error generando reporte:', error);
        divResumen.innerHTML = '<p class="text-red-600 font-semibold">No se pudo generar el reporte. Revisa la conexión y vuelve a intentarlo.</p>';
        alert(`No se pudo generar el reporte: ${error.message || 'error de conexión o consulta'}`);
    }
}

async function abrirModalEditarCampamentista(id) {
    if (!tienePermisoAdmin('inscritosEditar')) return alert('No tienes permiso para editar campamentistas.');
    const { data: i } = await db.from('inscritos').select('*').eq('id', id).single();
    if (!i) return;

    document.getElementById('editInsId').value = i.id;
    const fotoPreview = document.getElementById('editInsFotoPreview');
    fotoPreview.src = urlArchivoSegura(i.foto_perfil_url) || '';
    fotoPreview.classList.toggle('hidden', !fotoPreview.src);
    document.getElementById('archivoFotoInscritoAdmin').value = '';
    mostrarEstadoGestion('estadoFotoInscritoAdmin', 'JPG, PNG o WebP; máximo 3 MB.');
    document.getElementById('editInsCi').value = i.ci;
    document.getElementById('editInsNombre').value = i.nombre_completo;
    const selectGenero = document.getElementById('editInsGenero');
    selectGenero.querySelector('option[data-genero-historico]')?.remove();
    if (i.genero && !['varon', 'mujer'].includes(i.genero)) {
        const opcionHistorica = new Option(`Valor histórico: ${i.genero}`, i.genero);
        opcionHistorica.dataset.generoHistorico = 'true';
        selectGenero.add(opcionHistorica);
    }
    selectGenero.value = i.genero || '';
    document.getElementById('editInsFechaNac').value = i.fecha_nacimiento ? formatearFechaLatina(i.fecha_nacimiento) : '';
    if (i.fecha_nacimiento) {
        calcularEdadDesdeFecha('editInsFechaNac', 'editInsEdadVal', 'editSecTutor');
    } else {
        document.getElementById('editInsEdadVal').value = '';
    }

    document.getElementById('editInsTel').value = i.telefono || '';
    asignarCelula('editInsCelula', 'editInsCelulaOtra', i.celula);
    document.getElementById('editInsEquipo').value = i.equipo || 'Sin Asignar';
    const selectResponsable = document.getElementById('editInsResponsableStaff');
    const responsableId = i.responsable_staff_id ? String(i.responsable_staff_id) : '';
    if (responsableId && !Array.from(selectResponsable.options).some(opcion => opcion.value === responsableId)) {
        selectResponsable.add(new Option('Usuario administrativo no disponible', responsableId));
    }
    selectResponsable.value = responsableId;
    document.getElementById('editInsTalla').value = i.talla_polera || '';
    const selectTipoInscripcion = document.getElementById('editInsTipoInscripcion');
    selectTipoInscripcion.value = i.tipo_inscripcion_id || '';
    selectTipoInscripcion.dataset.tipoOriginal = String(i.tipo_inscripcion_id || '');
    document.getElementById('editInsGenero').dataset.generoOriginal = i.genero || '';
    document.getElementById('editInsCamasEstado').textContent = '';
    document.getElementById('editInsPrecioManual').value = i.precio_personalizado || '';
    document.getElementById('editInsEsStaff').checked = !!i.es_staff;
    document.getElementById('editInsActividad').value = i.actividad_favorita || '';
    document.getElementById('editInsHabilidad').value = i.habilidad_especial || '';
    document.getElementById('editInsSabeNadar').value = typeof i.sabe_nadar === 'boolean'
        ? String(i.sabe_nadar)
        : '';
    document.getElementById('editInsEstadoCarta').value = i.estado_carta || 'Pendiente';
    document.getElementById('editInsEmergencia').value = i.contacto_emergencia || '';
    document.getElementById('editInsAlergias').value = i.alergias_medicina || '';
    document.getElementById('editInsTutorNom').value = i.tutor_nombre || '';
    document.getElementById('editInsTutorTel').value = i.tutor_telefono || '';

    evaluarPrecioManual(i.tipo_inscripcion_id, 'editDivPrecioManual');
    cambiarPestanaModal('gen');
    document.getElementById('modalEditCampamentista').classList.remove('hidden');
}

function cerrarModalCampamentista() {
    document.getElementById('modalEditCampamentista').classList.add('hidden');
}

function confirmarYGuardarInscrito(e) {
    e.preventDefault();
    if (!tienePermisoAdmin('inscritosEditar')) return alert('No tienes permiso para editar campamentistas.');
    const sabeNadarVal = document.getElementById('editInsSabeNadar').value;
    if (sabeNadarVal !== 'true' && sabeNadarVal !== 'false') {
        cambiarPestanaModal('salud');
        document.getElementById('editInsSabeNadar').focus();
        alert('Indica si sabe nadar.');
        return;
    }
    const fechaIngresada = document.getElementById('editInsFechaNac').value.trim();
    if (fechaIngresada && !convertirFechaNacimientoISO(fechaIngresada)) {
        alert('Ingresa una fecha válida con formato dd/mm/yyyy.');
        return;
    }
    solicitarSeguridad('guardarEdicionCompletaInscrito');
}

function solicitarSeguridad(tipoAccion, idParam = null) {
    const permisoRequerido = {
        guardarEdicionCompletaInscrito: 'inscritosEditar',
        borrarCampamentista: 'inscritosEliminar',
        borrarIngreso: 'ingresosEliminar',
        borrarEgreso: 'egresosEliminar',
        borrarAdmin: 'usuarios',
        borrarRol: 'roles',
        borrarCategoria: 'categorias'
    }[tipoAccion];
    if (permisoRequerido && !tienePermisoAdmin(permisoRequerido)) {
        return alert('No tienes permiso para realizar esta acción.');
    }
    accionPendienteProtegida = { tipo: tipoAccion, id: idParam };
    document.getElementById('inputPassConfirm').value = '';
    document.getElementById('modalConfirmPass').classList.remove('hidden');
}

function cancelarVerificacionSeguridad() {
    accionPendienteProtegida = null;
    document.getElementById('modalConfirmPass').classList.add('hidden');
}

async function ejecutarAcciónProtegida() {
    const passIngresada = document.getElementById('inputPassConfirm').value;
    const hashIngresado = await calcularSHA256(passIngresada);

    const { data: administradorConfirmado, error: errorConfirmacion } = await db
        .from('administradores')
        .select('id')
        .eq('id', adminSesion.id)
        .eq('password_hash', hashIngresado)
        .maybeSingle();
    if (errorConfirmacion) {
        console.error('Error confirmando la contraseña administrativa:', errorConfirmacion);
        return alert('No se pudo confirmar la contraseña. Inténtalo nuevamente.');
    }
    if (!administradorConfirmado) return alert('Contraseña incorrecta.');

    document.getElementById('modalConfirmPass').classList.add('hidden');
    const ejecutarMutacion = async (consulta, descripcion) => {
        const { error } = await consulta;
        if (!error) return true;
        console.error(`Error al ${descripcion}:`, error);
        accionPendienteProtegida = null;
        alert(`No se pudo completar la operación: ${error.message}`);
        return false;
    };

    if (accionPendienteProtegida.tipo === 'guardarEdicionCompletaInscrito') {
        const id = document.getElementById('editInsId').value;
        const nom = document.getElementById('editInsNombre').value;

        const fechaNacVal = convertirFechaNacimientoISO(document.getElementById('editInsFechaNac').value.trim());
        const esMenorVal = fechaNacVal ? calcularEdad(fechaNacVal) < 18 : false;

        const { error: errorEdicion } = await db.from('inscritos').update({
            ci: document.getElementById('editInsCi').value,
            nombre_completo: nom,
            genero: document.getElementById('editInsGenero').value || null,
            fecha_nacimiento: fechaNacVal,
            es_menor: esMenorVal,
            telefono: document.getElementById('editInsTel').value,
            celula: obtenerCelula('editInsCelula', 'editInsCelulaOtra') || null,
            equipo: document.getElementById('editInsEquipo').value,
            responsable_staff_id: document.getElementById('editInsResponsableStaff').value || null,
            talla_polera: document.getElementById('editInsTalla').value,
            tipo_inscripcion_id: document.getElementById('editInsTipoInscripcion').value || null,
            precio_personalizado: document.getElementById('editInsPrecioManual').value || null,
            es_staff: document.getElementById('editInsEsStaff').checked,
            actividad_favorita: document.getElementById('editInsActividad').value,
            habilidad_especial: document.getElementById('editInsHabilidad').value,
            sabe_nadar: document.getElementById('editInsSabeNadar').value === 'true',
            estado_carta: document.getElementById('editInsEstadoCarta').value,
            contacto_emergencia: document.getElementById('editInsEmergencia').value,
            alergias_medicina: document.getElementById('editInsAlergias').value,
            tutor_nombre: document.getElementById('editInsTutorNom').value,
            tutor_telefono: document.getElementById('editInsTutorTel').value
        }).eq('id', id);
        if (errorEdicion) {
            console.error('Error actualizando campamentista:', errorEdicion);
            return alert(`No se pudo actualizar al campamentista: ${errorEdicion.message}`);
        }

        await registrarLogAuditoria('Edición Completa', 'Inscritos', `Actualizó datos personales de: ${nom}`);
        cerrarModalCampamentista();
        alert('Campamentista / Staff actualizado con éxito.');
    } else if (accionPendienteProtegida.tipo === 'borrarCampamentista') {
        if (!(await ejecutarMutacion(db.from('inscritos').delete().eq('id', accionPendienteProtegida.id), 'eliminar campamentista'))) return;
        await registrarLogAuditoria('Eliminación', 'Inscritos', `Eliminó el registro ID: ${accionPendienteProtegida.id}`);
        cerrarModalCampamentista();
        alert('Registro eliminado.');
    } else if (accionPendienteProtegida.tipo === 'borrarIngreso') {
        if (!(await ejecutarMutacion(db.from('pagos').delete().eq('id', accionPendienteProtegida.id), 'eliminar pago'))) return;
        await registrarLogAuditoria('Borrar Ingreso', 'Ingresos', `Eliminó pago ID: ${accionPendienteProtegida.id}`);
        alert('Ingreso eliminado.');
    } else if (accionPendienteProtegida.tipo === 'borrarEgreso') {
        if (!(await ejecutarMutacion(db.from('egresos').delete().eq('id', accionPendienteProtegida.id), 'eliminar egreso'))) return;
        await registrarLogAuditoria('Borrar Egreso', 'Egresos', `Eliminó egreso ID: ${accionPendienteProtegida.id}`);
        alert('Egreso eliminado.');
    } else if (accionPendienteProtegida.tipo === 'borrarAdmin') {
        if (!(await ejecutarMutacion(db.from('administradores').delete().eq('id', accionPendienteProtegida.id), 'eliminar administrador'))) return;
        await registrarLogAuditoria('Eliminar Admin', 'Administradores', `Eliminó admin ID: ${accionPendienteProtegida.id}`);
        alert('Administrador eliminado.');
    } else if (accionPendienteProtegida.tipo === 'borrarRol') {
        if (!(await ejecutarMutacion(db.from('roles').delete().eq('id', accionPendienteProtegida.id), 'eliminar rol'))) return;
        await registrarLogAuditoria('Eliminar Rol', 'Roles', `Eliminó rol ID: ${accionPendienteProtegida.id}`);
        alert('Rol eliminado.');
    } else if (accionPendienteProtegida.tipo === 'borrarCategoria') {
        if (!(await ejecutarMutacion(db.from('tipos_inscripcion').delete().eq('id', accionPendienteProtegida.id), 'eliminar categoría'))) return;
        await registrarLogAuditoria('Eliminar Tipo Inscripción', 'Categorías', `Eliminó tipo ID: ${accionPendienteProtegida.id}`);
        alert('Categoría eliminada.');
        cargarTiposInscripcion();
    }

    accionPendienteProtegida = null;
    cargarTodoElDashboard();
}

let solicitudQrPagoInscripcionAdmin = 0;

function limpiarQrPagoInscripcionAdmin() {
    solicitudQrPagoInscripcionAdmin++;
    document.getElementById('panelQrPagoInscripcion').classList.add('hidden');
    document.getElementById('imagenQrPagoInscripcion').removeAttribute('src');
    document.getElementById('linkAbrirQrPagoInscripcion').href = '#';
    document.getElementById('linkDescargarQrPagoInscripcion').href = '#';
    document.getElementById('estadoQrPagoInscripcion').textContent = '';
    document.getElementById('textoBtnVerQrPagoInscripcion').textContent = 'Ver QR para pagar';
    const boton = document.getElementById('btnVerQrPagoInscripcion');
    boton.disabled = false;
    boton.setAttribute('aria-expanded', 'false');
}

async function toggleQrPagoInscripcionAdmin() {
    const panel = document.getElementById('panelQrPagoInscripcion');
    const boton = document.getElementById('btnVerQrPagoInscripcion');
    const estado = document.getElementById('estadoQrPagoInscripcion');
    if (!panel.classList.contains('hidden')) {
        solicitudQrPagoInscripcionAdmin++;
        panel.classList.add('hidden');
        document.getElementById('textoBtnVerQrPagoInscripcion').textContent = 'Ver QR para pagar';
        boton.setAttribute('aria-expanded', 'false');
        estado.textContent = '';
        return;
    }

    const solicitud = ++solicitudQrPagoInscripcionAdmin;
    boton.disabled = true;
    estado.textContent = 'Cargando el QR de pago...';
    try {
        const { data, error } = await db.from('configuracion_sistema')
            .select('valor')
            .eq('clave', 'qr_pago_url')
            .maybeSingle();
        if (error) throw new Error(error.message);
        if (solicitud !== solicitudQrPagoInscripcionAdmin) return;

        const qrUrl = data?.valor ? urlArchivoSegura(data.valor) : '';
        if (!qrUrl) {
            estado.textContent = 'No hay un QR de pago configurado. Consulta con administración.';
            return;
        }

        const imagen = document.getElementById('imagenQrPagoInscripcion');
        imagen.onerror = () => {
            if (solicitud !== solicitudQrPagoInscripcionAdmin) return;
            panel.classList.add('hidden');
            document.getElementById('textoBtnVerQrPagoInscripcion').textContent = 'Ver QR para pagar';
            boton.setAttribute('aria-expanded', 'false');
            estado.textContent = 'No se pudo mostrar el QR de pago. Vuelve a intentarlo o consulta con administración.';
        };
        imagen.src = qrUrl;
        document.getElementById('linkAbrirQrPagoInscripcion').href = qrUrl;
        document.getElementById('linkDescargarQrPagoInscripcion').href = qrUrl;
        panel.classList.remove('hidden');
        document.getElementById('textoBtnVerQrPagoInscripcion').textContent = 'Ocultar QR';
        boton.setAttribute('aria-expanded', 'true');
        estado.textContent = 'Escanea este QR para realizar el pago y luego adjunta el comprobante.';
    } catch (error) {
        if (solicitud !== solicitudQrPagoInscripcionAdmin) return;
        console.error('Error cargando QR durante inscripción:', error);
        estado.textContent = `No se pudo cargar el QR de pago: ${error.message}`;
    } finally {
        if (solicitud === solicitudQrPagoInscripcionAdmin) boton.disabled = false;
    }
}

function togglePagoInicialInscripcion(checkbox) {
    const campos = document.getElementById('newPagoInicialCampos');
    const monto = document.getElementById('newPagoInicialMonto');
    const comprobante = document.getElementById('newPagoInicialComprobante');
    if (!campos || !monto || !comprobante) return;
    campos.classList.toggle('hidden', !checkbox.checked);
    monto.required = checkbox.checked;
    comprobante.required = checkbox.checked;
    if (!checkbox.checked) {
        monto.value = '';
        comprobante.value = '';
        document.getElementById('newPagoInicialObs').value = '';
        limpiarQrPagoInscripcionAdmin();
    }
}

async function crearNuevoCampamentista(e) {
    e.preventDefault();
    if (!tienePermisoAdmin('inscritosCrear')) return alert('No tienes permiso para crear campamentistas.');
    const formulario = e.currentTarget;
    if (formulario.dataset.guardando === 'true') return;
    const nom = document.getElementById('newNombre').value.trim();
    const celula = obtenerCelula('newCelula', 'newCelulaOtra');
    const fechaNacimientoEntrada = document.getElementById('newFechaNac').value.trim();
    const fechaNacVal = convertirFechaNacimientoISO(fechaNacimientoEntrada);
    if (fechaNacimientoEntrada && !fechaNacVal) {
        alert('Ingresa una fecha válida con formato dd/mm/yyyy.');
        return;
    }
    const esMenorVal = fechaNacVal
        ? calcularEdad(fechaNacVal) < 18
        : document.getElementById('newEsMenor').checked;

    for (const campo of CAMPOS_CONFIGURABLES_INSCRIPCION) {
        const configuracion = obtenerConfiguracionCampoInscripcion(
            configuracionCamposInscripcionAdmin,
            campo.key,
            'admin'
        );
        if (!configuracion.visible || !configuracion.required) continue;
        if (['tutor_nombre', 'tutor_telefono'].includes(campo.key) && !esMenorVal) continue;
        const input = campo.admin.input ? document.getElementById(campo.admin.input) : null;
        const valor = campo.key === 'foto_perfil_url'
            ? (document.getElementById('newFotoPerfil').files[0] ||
                urlFotoPerfilImportadaSegura(document.getElementById('newFotoPerfilUrl').value))
            : input?.value.trim();
        if (!valor) {
            alert(`Completa el campo obligatorio: ${campo.label}.`);
            input?.focus();
            return;
        }
    }

    const genero = document.getElementById('newGenero').value;
    const categoriaId = document.getElementById('newTipoInscripcion').value;
    const categoria = tiposInscripcionGlobal.find(tipo => String(tipo.id) === String(categoriaId));
    const incluyeCama = !!categoria?.incluye_cama;
    if (!genero || !['varon', 'mujer'].includes(genero)) {
        return alert('Selecciona varón o mujer para registrar la inscripción.');
    }

    const boton = document.getElementById('btnGuardarInscripcionAdmin');
    formulario.dataset.guardando = 'true';
    boton.disabled = true;
    const liberarFormulario = () => {
        formulario.dataset.guardando = 'false';
        boton.disabled = false;
    };

    let estadoCamas = null;
    if (incluyeCama) {
        try {
            estadoCamas = await obtenerEstadoCamasAdmin();
        } catch (error) {
            console.error('Error consultando cupos de camas antes de inscribir:', error);
            liberarFormulario();
            return alert(`No se pudo validar el cupo de camas: ${error.message}`);
        }
        const cupo = genero === 'varon' ? estadoCamas.camas_varones : estadoCamas.camas_mujeres;
        const ocupadas = genero === 'varon' ? estadoCamas.ocupadas_varones : estadoCamas.ocupadas_mujeres;
        if (estadoCamas.configurada && ocupadas >= cupo) {
            liberarFormulario();
            return alert(`No se puede elegir esta modalidad: las camas para ${genero === 'varon' ? 'varones' : 'mujeres'} están completas.`);
        }
    }

    const requierePagoCompletoCama = incluyeCama && !!estadoCamas?.pago_completo_obligatorio;
    const registrarPagoInicial = document.getElementById('newPagoInicial').checked;
    const montoPagoInicial = Number(document.getElementById('newPagoInicialMonto').value);
    const archivoPagoInicial = document.getElementById('newPagoInicialComprobante').files[0];
    const archivoFotoPerfil = document.getElementById('newFotoPerfil').files[0];
    const precioCategoria = categoria?.es_manual
        ? Number(document.getElementById('newPrecioManual').value)
        : Number(categoria?.precio);
    if (archivoFotoPerfil &&
        (!['image/jpeg', 'image/png', 'image/webp'].includes(archivoFotoPerfil.type) || archivoFotoPerfil.size > 3 * 1024 * 1024)) {
        liberarFormulario();
        return alert('Usa una foto JPG, PNG o WebP de hasta 3 MB.');
    }
    if (requierePagoCompletoCama && (!Number.isFinite(precioCategoria) || precioCategoria <= 0)) {
        liberarFormulario();
        return alert('La categoría con cama debe tener un precio mayor a cero mientras se exige el pago completo.');
    }
    if (requierePagoCompletoCama && !registrarPagoInicial) {
        liberarFormulario();
        return alert('Esta gestión exige registrar y aprobar el pago completo antes de confirmar una inscripción con cama.');
    }
    if (registrarPagoInicial && (!Number.isFinite(montoPagoInicial) || montoPagoInicial <= 0)) {
        liberarFormulario();
        return alert('Ingresa un monto de pago inicial mayor a cero.');
    }
    if (requierePagoCompletoCama && montoPagoInicial < precioCategoria) {
        liberarFormulario();
        return alert(`El pago debe cubrir el precio completo de Bs ${precioCategoria}.`);
    }
    if (registrarPagoInicial && !archivoPagoInicial) {
        liberarFormulario();
        return alert('Adjunta el comprobante del pago inicial.');
    }
    if (registrarPagoInicial && !validarArchivo(archivoPagoInicial)) {
        liberarFormulario();
        return;
    }

    const datosInscripcion = {
        ci: document.getElementById('newCi').value.trim(),
        nombre_completo: nom,
        foto_perfil_url: archivoFotoPerfil
            ? null
            : urlFotoPerfilImportadaSegura(document.getElementById('newFotoPerfilUrl').value) || null,
        genero,
        fecha_nacimiento: fechaNacVal,
        es_menor: esMenorVal,
        telefono: document.getElementById('newTel').value.trim(),
        celula: celula || null,
        equipo: document.getElementById('newEquipo').value,
        responsable_staff_id: document.getElementById('newResponsableStaff').value || null,
        talla_polera: document.getElementById('newTalla').value,
        tipo_inscripcion_id: categoriaId || null,
        precio_personalizado: document.getElementById('newPrecioManual').value || null,
        es_staff: document.getElementById('newEsStaff').checked,
        actividad_favorita: document.getElementById('newActividad').value,
        habilidad_especial: document.getElementById('newHabilidad').value.trim(),
        sabe_nadar: document.getElementById('newSabeNadar').value === 'true',
        tutor_nombre: document.getElementById('newTutorNombre').value.trim(),
        tutor_telefono: document.getElementById('newTutorTel').value.trim(),
        contacto_emergencia: document.getElementById('newEmergencia').value.trim(),
        alergias_medicina: document.getElementById('newAlergias').value.trim(),
        estado_carta: 'Pendiente'
    };

    let inscritoGuardado = false;
    let preinscripcionGuardada = false;
    try {
        if (requierePagoCompletoCama) {
            let fotoPendiente = null;
            let resultadoPreinscripcion;
            try {
                if (archivoFotoPerfil) {
                    fotoPendiente = await subirFotoInscripcion(archivoFotoPerfil, `preinscripciones/${crypto.randomUUID()}`);
                    datosInscripcion.foto_perfil_url = fotoPendiente.url;
                }
                resultadoPreinscripcion = await crearPreinscripcionCama(
                    datosInscripcion,
                    montoPagoInicial,
                    archivoPagoInicial,
                    document.getElementById('newPagoInicialObs').value.trim()
                );
                fotoPendiente = null;
            } catch (error) {
                if (fotoPendiente) await eliminarFotoInscripcion(fotoPendiente.ruta, 'No se pudo limpiar la foto de una preinscripción fallida:');
                throw error;
            }
            preinscripcionGuardada = true;
            let errorAuditoriaPreinscripcion = null;
            try {
                await registrarLogAuditoria('Preinscripción de cama', 'Inscritos', `Registró pago completo pendiente de revisión para: ${nom}.`);
            } catch (errorAuditoria) {
                console.error('Error registrando auditoría de preinscripción:', errorAuditoria);
                errorAuditoriaPreinscripcion = errorAuditoria.message;
            }
            formulario.reset();
            limpiarVistaPreviaFotoNuevaInscripcion();
            restablecerPagoCamaFormulario();
            togglePagoInicialInscripcion(document.getElementById('newPagoInicial'));
            actualizarCampoOtraCelula(document.getElementById('newCelula'), 'newCelulaOtra');
            toggleFormulario('formContenedorCampamentista');
            await cargarTodoElDashboard();
            const mensajePreinscripcion = resultadoPreinscripcion.estado === 'pendiente'
                ? 'Preinscripción guardada. La inscripción y la cama no se confirmarán hasta aprobar el pago completo.'
                : 'Preinscripción guardada.';
            alert(errorAuditoriaPreinscripcion
                ? `${mensajePreinscripcion}\n\nNo se pudo registrar la auditoría. No vuelvas a ingresarla.`
                : mensajePreinscripcion);
            return;
        }

        const { data: nuevoInscrito, error: errorInscrito } = await db.from('inscritos')
            .insert([datosInscripcion]).select('id').single();

        if (errorInscrito) {
            console.error('Error creando inscripción:', errorInscrito);
            return alert(`No se pudo guardar la inscripción: ${errorInscrito.message}`);
        }
        inscritoGuardado = true;

        let errorFotoPerfil = null;
        if (archivoFotoPerfil) {
            let fotoSubida = null;
            try {
                fotoSubida = await subirFotoInscripcion(archivoFotoPerfil, `inscritos/${nuevoInscrito.id}`);
                const { data: inscritoActualizado, error: errorFoto } = await db.from('inscritos')
                    .update({ foto_perfil_url: fotoSubida.url })
                    .eq('id', nuevoInscrito.id)
                    .select('id')
                    .maybeSingle();
                if (errorFoto) throw new Error(errorFoto.message);
                if (!inscritoActualizado) throw new Error('No se encontró la inscripción para guardar la foto.');
            } catch (error) {
                console.error('Error guardando la foto inicial del campamentista:', error);
                errorFotoPerfil = error.message;
                if (fotoSubida) await eliminarFotoInscripcion(fotoSubida.ruta, 'No se pudo limpiar la foto no asociada:');
            }
        }

        let errorPagoInicial = null;
        if (registrarPagoInicial) {
            let rutaComprobante = null;
            try {
                const archivo = await optimizarYComprimirImagen(archivoPagoInicial);
                rutaComprobante = `inscripcion_${nombreArchivoAleatorio(archivo)}`;
                const { error: errorCarga } = await db.storage.from('comprobantes').upload(rutaComprobante, archivo);
                if (errorCarga) {
                    errorPagoInicial = `No se pudo subir el comprobante: ${errorCarga.message}`;
                } else {
                    const { data: urlData } = db.storage.from('comprobantes').getPublicUrl(rutaComprobante);
                    const observaciones = document.getElementById('newPagoInicialObs').value.trim();
                    const { error: errorPago } = await db.from('pagos').insert([{
                        inscrito_id: nuevoInscrito.id,
                        monto: montoPagoInicial,
                        estado: 'Pendiente',
                        comprobante_url: urlData.publicUrl,
                        observaciones: observaciones || 'Pago adjuntado durante la inscripción; pendiente de revisión.'
                    }]);
                    if (errorPago) {
                        errorPagoInicial = `No se pudo registrar el pago: ${errorPago.message}`;
                        const { error: errorLimpieza } = await db.storage.from('comprobantes').remove([rutaComprobante]);
                        if (errorLimpieza) console.error('No se pudo limpiar el comprobante sin asociar:', errorLimpieza);
                    }
                }
            } catch (error) {
                console.error('Error guardando el comprobante inicial:', error);
                errorPagoInicial = `No se pudo guardar el comprobante: ${error.message}`;
            }
        }

        let errorAuditoria = null;
        try {
            await registrarLogAuditoria('Nuevo Registro', 'Inscritos', `Inscribió a: ${nom}`);
        } catch (error) {
            console.error('Error registrando auditoría de inscripción:', error);
            errorAuditoria = error.message;
        }
        formulario.reset();
        limpiarVistaPreviaFotoNuevaInscripcion();
        togglePagoInicialInscripcion(document.getElementById('newPagoInicial'));
        actualizarCampoOtraCelula(document.getElementById('newCelula'), 'newCelulaOtra');
        toggleFormulario('formContenedorCampamentista');
        cargarTodoElDashboard();

        if (errorFotoPerfil || errorPagoInicial || errorAuditoria) {
            const detalles = [
                errorFotoPerfil && `No se pudo guardar la foto: ${errorFotoPerfil}. Puedes subirla luego al editar el registro.`,
                errorPagoInicial,
                errorAuditoria && `No se pudo registrar la auditoría: ${errorAuditoria}`
            ]
                .filter(Boolean).join('\n');
            alert(`La inscripción de ${nom} sí se guardó. No vuelvas a inscribir a la persona.\n\n${detalles}${errorPagoInicial ? '\nRegistra el pago desde el módulo de Ingresos.' : ''}`);
        } else {
            alert(registrarPagoInicial
                ? 'Inscripción guardada. El pago inicial quedó pendiente de revisión.'
                : 'Registro guardado exitosamente.');
        }
    } catch (error) {
        console.error('Error procesando inscripción:', error);
        alert(preinscripcionGuardada
            ? `La preinscripción de ${nom} sí se guardó. No vuelvas a ingresarla. Actualiza el panel y revisa la lista de espera. Detalle: ${error.message}`
            : inscritoGuardado
            ? `La inscripción de ${nom} sí se guardó. No vuelvas a inscribir a la persona. Actualiza el panel y revisa sus datos. Detalle: ${error.message}`
            : `No se pudo guardar la inscripción: ${error.message}`);
    } finally {
        formulario.dataset.guardando = 'false';
        boton.disabled = false;
    }
}

function renderizarListaAdministradores() {
    const tbodyA = document.getElementById('tblListaAdmins');
    if (!tbodyA) return;

    tbodyA.innerHTML = '';
    listaAdminsGlobal.forEach(a => {
        const fotoUrl = urlArchivoSegura(a.foto_perfil_url);
        const foto = fotoUrl
            ? `<img src="${escaparHtml(fotoUrl)}" alt="Foto de ${escaparHtml(a.nombre)}" class="h-9 w-9 rounded-full object-cover border border-gray-200">`
            : '<span class="h-9 w-9 rounded-full bg-gray-100 text-gray-400 flex items-center justify-center"><i class="fa-solid fa-user"></i></span>';
        tbodyA.innerHTML += `
      <tr>
        <td class="p-2">${foto}</td>
        <td class="p-2 font-semibold">${escaparHtml(a.nombre)}</td>
        <td class="p-2 font-mono text-gray-500">${escaparHtml(a.usuario)}</td>
        <td class="p-2 font-bold text-emerald-700">${escaparHtml(a.telefono || '-')}</td>
        <td class="p-2 font-bold text-indigo-700">${escaparHtml(a.roles?.nombre || 'SuperAdmin')}</td>
        <td class="p-2 text-center flex justify-center gap-1">
          <button onclick="seleccionarFotoAdminLista(decodeURIComponent('${argumentoSeguroJs(a.id)}'))" class="bg-indigo-50 hover:bg-indigo-100 text-indigo-700 p-1.5 rounded-lg border border-indigo-200" title="Cambiar foto de perfil" aria-label="Cambiar foto de perfil de ${escaparHtml(a.nombre)}">
            <i class="fa-solid fa-camera text-xs"></i>
          </button>
          <button onclick="abrirModalEditarAdmin(decodeURIComponent('${argumentoSeguroJs(a.id)}'))" class="bg-yellow-100 hover:bg-yellow-200 text-yellow-900 p-1.5 rounded-lg border border-yellow-300" title="Editar Admin / Contraseña">
            <i class="fa-solid fa-pencil text-xs"></i>
          </button>
          <button onclick="solicitarSeguridad('borrarAdmin', decodeURIComponent('${argumentoSeguroJs(a.id)}'))" class="bg-red-50 hover:bg-red-100 text-red-600 p-1.5 rounded-lg border border-red-200" title="Eliminar">
            <i class="fa-solid fa-trash text-xs"></i>
          </button>
        </td>
      </tr>`;
    });
}

async function cargarRolesYAdmins() {
    const { data: roles } = await db.from('roles').select('*');
    listaRolesGlobal = roles || [];

    const selectRol = document.getElementById('adminRolSelect');
    if (selectRol) {
        selectRol.innerHTML = '';
        listaRolesGlobal.forEach(r => selectRol.innerHTML += `<option value="${escaparHtml(r.id)}">${escaparHtml(r.nombre)}</option>`);
    }

    if (tienePermisoAdmin('usuarios')) {
        const { data: admins } = await db.from('administradores')
            .select('id, nombre, usuario, telefono, rol_id, foto_perfil_url, roles(*)');
        listaAdminsGlobal = admins || [];
    } else {
        listaAdminsGlobal = [];
    }
    renderizarListaAdministradores();

    const tbodyR = document.getElementById('tblListaRolesExistentes');
    if (tbodyR) {
        tbodyR.innerHTML = '';
        (roles || []).forEach(r => {
            let permisosTxt = Object.keys(r.permisos || {}).filter(k => r.permisos[k]).join(', ');
            const permisosEncoded = encodeURIComponent(JSON.stringify(r.permisos || {}));

            tbodyR.innerHTML += `
      <tr>
        <td class="p-2 font-bold text-indigo-900">${escaparHtml(r.nombre)}</td>
        <td class="p-2 text-[10px] text-gray-500">${escaparHtml(permisosTxt || 'Sin permisos')}</td>
        <td class="p-2 text-center flex justify-center gap-1">
          <button onclick="cargarRolParaEditar(decodeURIComponent('${argumentoSeguroJs(r.id)}'), decodeURIComponent('${argumentoSeguroJs(r.nombre)}'), '${permisosEncoded}')" class="bg-yellow-100 hover:bg-yellow-200 text-yellow-900 p-1.5 rounded-lg border border-yellow-300">
            <i class="fa-solid fa-pencil text-xs"></i>
          </button>
          <button onclick="solicitarSeguridad('borrarRol', decodeURIComponent('${argumentoSeguroJs(r.id)}'))" class="bg-red-50 hover:bg-red-100 text-red-600 p-1.5 rounded-lg border border-red-200">
            <i class="fa-solid fa-trash text-xs"></i>
          </button>
        </td>
      </tr>`;
        });
    }
}

function cargarRolParaEditar(id, nombre, permisosEncoded) {
    if (!tienePermisoAdmin('roles')) return alert('No tienes permiso para gestionar roles.');
    document.getElementById('rolIdEdit').value = id;
    document.getElementById('rolNombre').value = nombre;

    let permisos = {};
    try { permisos = JSON.parse(decodeURIComponent(permisosEncoded)); } catch (e) { }

    document.getElementById('permVerFinanzas').checked = !!permisos.verFinanzas;
    document.getElementById('permSolicitudes').checked = !!permisos.solicitudes;
    document.getElementById('permInscritosVer').checked = !!permisos.inscritosVer;
    document.getElementById('permInscritosCrear').checked = !!permisos.inscritosCrear;
    document.getElementById('permInscritosEditar').checked = !!permisos.inscritosEditar;
    document.getElementById('permInscritosEliminar').checked = !!permisos.inscritosEliminar;
    document.getElementById('permCategorias').checked = !!permisos.categorias;
    document.getElementById('permIngresosVer').checked = !!permisos.ingresosVer;
    document.getElementById('permIngresosCrear').checked = !!permisos.ingresosCrear;
    document.getElementById('permIngresosEditar').checked = !!permisos.ingresosEditar;
    document.getElementById('permIngresosEliminar').checked = !!permisos.ingresosEliminar;
    document.getElementById('permIngresosConfig').checked = !!permisos.ingresosConfig;
    document.getElementById('permEgresosVer').checked = !!permisos.egresosVer;
    document.getElementById('permEgresosCrear').checked = !!permisos.egresosCrear;
    document.getElementById('permEgresosEditar').checked = !!permisos.egresosEditar;
    document.getElementById('permEgresosEliminar').checked = !!permisos.egresosEliminar;
    document.getElementById('permReportesVer').checked = !!permisos.reportesVer;
    document.getElementById('permReportesCrear').checked = !!permisos.reportesCrear;
    document.getElementById('permReportesCamas').checked = !!permisos.reportesCamas;
    document.getElementById('permReportesResponsables').checked = !!permisos.reportesResponsables;
    document.getElementById('permReportesExportar').checked = !!permisos.reportesExportar;
    document.getElementById('permCompetencias').checked = !!permisos.competencias;
    document.getElementById('permParticipantes').checked = !!permisos.participantes;
    document.getElementById('permCapitanes').checked = !!permisos.capitanes;
    document.getElementById('permCapitanesConfig').checked = !!permisos.capitanesConfig;
    document.getElementById('permCampos').checked = !!permisos.campos;
    document.getElementById('permAuditoria').checked = !!permisos.auditoria;
    document.getElementById('permSugerenciasReportar').checked = !!permisos.sugerenciasReportar || !!permisos.sugerencias;
    document.getElementById('permSugerenciasGestionar').checked = !!permisos.sugerenciasGestionar || !!permisos.sugerencias;
    document.getElementById('permGestiones').checked = !!permisos.gestiones;
    document.getElementById('permCronogramaVer').checked = !!permisos.cronogramaVer;
    document.getElementById('permCronogramaEditar').checked = !!permisos.cronogramaEditar;
    document.getElementById('permCronogramaConfig').checked = !!permisos.cronogramaConfig;
    document.getElementById('permUsuarios').checked = !!permisos.usuarios;
    document.getElementById('permRoles').checked = !!permisos.roles;
    document.getElementById('permReglas').checked = !!permisos.reglas;

    document.getElementById('formContenedorRol').classList.remove('hidden');
}

async function procesarPago(id, estado, nombre, monto, boton) {
    if (!tienePermisoAdmin('solicitudes')) return alert('No tienes permiso para gestionar solicitudes.');
    const fila = boton?.closest('tr');
    const botonesFila = [...(fila?.querySelectorAll('button') || [])];
    if (botonesFila.some(elemento => elemento.disabled)) return;
    const restablecerBotones = () => botonesFila.forEach(elemento => {
        elemento.disabled = false;
        elemento.classList.remove('cursor-wait', 'opacity-60');
    });
    botonesFila.forEach(elemento => {
        elemento.disabled = true;
        elemento.classList.add('cursor-wait', 'opacity-60');
    });
    const etiquetaOriginal = boton?.textContent;
    if (boton) boton.textContent = '…';
    let resultado;
    try {
        resultado = await db.from('pagos')
            .update({ estado })
            .eq('id', id)
            .eq('estado', 'Pendiente')
            .select('id')
            .maybeSingle();
    } catch (error) {
        restablecerBotones();
        if (boton && etiquetaOriginal !== undefined) boton.textContent = etiquetaOriginal;
        console.error('Error actualizando estado del pago:', error);
        return alert(`No se pudo actualizar el pago: ${error.message}`);
    }
    const { data, error } = resultado;
    if (error) {
        restablecerBotones();
        if (boton && etiquetaOriginal !== undefined) boton.textContent = etiquetaOriginal;
        console.error('Error actualizando estado del pago:', error);
        return alert(`No se pudo actualizar el pago: ${error.message}`);
    }
    if (!data) {
        restablecerBotones();
        alert('Este comprobante ya fue procesado. Se actualizará la lista.');
        await cargarTodoElDashboard();
        return;
    }
    await registrarLogAuditoria('Revisión Pago', 'Pendientes', `Marcó abono de Bs ${monto} de ${nombre} como: ${estado}`);
    await cargarTodoElDashboard();
}

async function cargarCartasAdmin() {
    if (!tienePermisoAdmin('solicitudes')) {
        return alert('No tienes permiso para gestionar cartas de compromiso.');
    }
    const parametros = {
        p_admin_id: String(adminSesion?.id || ''),
        p_password_hash: adminHashSesion
    };
    const [plantillasResult, cartasResult] = await Promise.all([
        db.rpc('jc_admin_listar_plantillas_cartas', parametros),
        db.rpc('jc_admin_listar_cartas_recibidas', parametros)
    ]);

    if (plantillasResult.error) {
        console.error('Error cargando plantillas de cartas:', plantillasResult.error);
        document.getElementById('estadoPlantillasCartasAdmin').textContent =
            `No se pudieron cargar las plantillas: ${plantillasResult.error.message}`;
    } else {
        plantillasCartasAdminGlobal = Array.isArray(plantillasResult.data) ? plantillasResult.data : [];
        renderizarPlantillasCartasAdmin();
    }

    if (cartasResult.error) {
        console.error('Error cargando cartas recibidas:', cartasResult.error);
        document.getElementById('estadoCartasAdmin').textContent =
            `No se pudo cargar el historial: ${cartasResult.error.message}`;
    } else {
        cartasAdminGlobal = Array.isArray(cartasResult.data) ? cartasResult.data : [];
        renderizarCartasAdmin();
    }
}

function renderizarPlantillasCartasAdmin() {
    ['mayores', 'menores'].forEach(categoria => {
        const sufijo = categoria === 'mayores' ? 'Mayores' : 'Menores';
        const plantilla = plantillasCartasAdminGlobal.find(item => item.categoria === categoria);
        const url = urlArchivoSegura(plantilla?.url);
        const checkbox = document.getElementById(`habilitarPlantillaCarta${sufijo}`);
        const estado = document.getElementById(`estadoPlantillaCarta${sufijo}`);
        const enlace = document.getElementById(`enlacePlantillaCarta${sufijo}`);
        if (checkbox) checkbox.checked = Boolean(plantilla?.habilitada);
        if (url) {
            enlace.href = url;
            enlace.classList.remove('hidden');
            estado.textContent = plantilla.habilitada
                ? 'Plantilla cargada y disponible para descarga.'
                : 'Plantilla cargada, pero las descargas están deshabilitadas.';
        } else {
            enlace?.classList.add('hidden');
            enlace?.removeAttribute('href');
            estado.textContent = 'No se ha cargado una plantilla PDF.';
        }
    });
}

async function guardarPlantillaCartaAdmin(categoria) {
    if (!tienePermisoAdmin('solicitudes')) {
        return alert('No tienes permiso para gestionar cartas de compromiso.');
    }
    if (!['mayores', 'menores'].includes(categoria)) return;
    const sufijo = categoria === 'mayores' ? 'Mayores' : 'Menores';
    const input = document.getElementById(`archivoPlantillaCarta${sufijo}`);
    const boton = document.getElementById(`btnGuardarPlantillaCarta${sufijo}`);
    const estado = document.getElementById('estadoPlantillasCartasAdmin');
    const archivo = input.files?.[0];
    let url = plantillasCartasAdminGlobal.find(item => item.categoria === categoria)?.url || null;
    boton.disabled = true;
    try {
        if (archivo) {
            if (archivo.type !== 'application/pdf' || !archivo.name.toLocaleLowerCase('es').endsWith('.pdf') ||
                archivo.size > 10 * 1024 * 1024) {
                throw new Error('Selecciona un archivo PDF válido de hasta 10 MB.');
            }
            const ruta = `plantillas/${categoria}/${crypto.randomUUID()}.pdf`;
            const { error: errorSubida } = await db.storage.from('cartas').upload(ruta, archivo, {
                cacheControl: '3600',
                upsert: false,
                contentType: 'application/pdf'
            });
            if (errorSubida) throw errorSubida;
            url = urlArchivoSegura(db.storage.from('cartas').getPublicUrl(ruta).data?.publicUrl);
            if (!url) throw new Error('Storage no devolvió una URL pública válida.');
        }

        const { data, error } = await db.rpc('jc_admin_guardar_plantilla_carta', {
            p_admin_id: String(adminSesion?.id || ''),
            p_password_hash: adminHashSesion,
            p_categoria: categoria,
            p_url: url,
            p_habilitada: document.getElementById(`habilitarPlantillaCarta${sufijo}`).checked
        });
        if (error) throw error;
        if (data !== true) throw new Error('No se confirmó el guardado de la plantilla.');

        const plantilla = { categoria, url, habilitada: document.getElementById(`habilitarPlantillaCarta${sufijo}`).checked };
        const indice = plantillasCartasAdminGlobal.findIndex(item => item.categoria === categoria);
        if (indice >= 0) plantillasCartasAdminGlobal[indice] = plantilla;
        else plantillasCartasAdminGlobal.push(plantilla);
        input.value = '';
        renderizarPlantillasCartasAdmin();
        estado.textContent = `Plantilla para ${categoria} guardada.`;
        await registrarLogAuditoria('Actualización plantilla de carta', 'Cartas',
            `Actualizó la plantilla de compromiso para ${categoria}.`);
    } catch (error) {
        console.error('Error guardando plantilla de carta:', error);
        estado.textContent = `No se pudo guardar la plantilla: ${error.message}`;
    } finally {
        boton.disabled = false;
    }
}

function renderizarCartasAdmin() {
    const tbody = document.getElementById('tblCartasAdmin');
    if (!tbody) return;
    const busqueda = (document.getElementById('buscarCartaAdmin')?.value || '').trim().toLocaleLowerCase('es');
    const estadoFiltro = document.getElementById('filtroEstadoCartaAdmin')?.value || '';
    const cartas = cartasAdminGlobal.filter(carta => {
        const coincideEstado = !estadoFiltro || carta.estado === estadoFiltro;
        const texto = `${carta.nombre_completo || ''} ${carta.ci || ''}`.toLocaleLowerCase('es');
        return coincideEstado && (!busqueda || texto.includes(busqueda));
    });
    const estado = document.getElementById('estadoCartasAdmin');
    if (estado) estado.textContent = `${cartas.length} de ${cartasAdminGlobal.length} carta(s) mostrada(s).`;
    tbody.innerHTML = cartas.length ? cartas.map(carta => {
        const url = urlArchivoSegura(carta.carta_url);
        const fecha = formatearFechaHora24(carta.recibida_en);
        const color = carta.estado === 'Aprobada' ? 'bg-green-100 text-green-800'
            : carta.estado === 'Rechazada' ? 'bg-red-100 text-red-800' : 'bg-yellow-100 text-yellow-900';
        const botones = carta.estado === 'En Revisión' ? `
            <button onclick="procesarCartaAdmin(decodeURIComponent('${argumentoSeguroJs(carta.id)}'), 'Aprobada', decodeURIComponent('${argumentoSeguroJs(carta.nombre_completo)}'), this)" class="rounded bg-green-600 px-2 py-1 font-bold text-white">Aprobar</button>
            <button onclick="procesarCartaAdmin(decodeURIComponent('${argumentoSeguroJs(carta.id)}'), 'Rechazada', decodeURIComponent('${argumentoSeguroJs(carta.nombre_completo)}'), this)" class="rounded bg-red-600 px-2 py-1 font-bold text-white">Rechazar</button>` : '';
        return `<tr>
            <td class="p-2 font-mono text-[10px]">${escaparHtml(fecha)}</td>
            <td class="p-2">${escaparHtml(carta.ci || '-')}</td>
            <td class="p-2 font-semibold">${escaparHtml(carta.nombre_completo || 'Registro no disponible')}</td>
            <td class="p-2"><span class="rounded-full px-2 py-1 text-[10px] font-bold ${color}">${escaparHtml(carta.estado)}</span></td>
            <td class="p-2">${url ? `<a href="${escaparHtml(url)}" target="_blank" rel="noopener noreferrer" class="font-bold text-indigo-700 underline">Ver carta</a>` : 'Archivo no disponible'}</td>
            <td class="p-2"><div class="flex justify-center gap-1">${botones}</div></td>
        </tr>`;
    }).join('') : '<tr><td colspan="6" class="p-4 text-center text-gray-500">No se encontraron cartas con esos filtros.</td></tr>';
}

async function procesarCartaAdmin(id, nuevoEstado, nombre, boton) {
    if (!tienePermisoAdmin('solicitudes')) return alert('No tienes permiso para gestionar solicitudes.');
    const fila = boton?.closest('tr');
    const botones = [...(fila?.querySelectorAll('button') || [])];
    if (botones.some(elemento => elemento.disabled)) return;
    botones.forEach(elemento => {
        elemento.disabled = true;
        elemento.classList.add('cursor-wait', 'opacity-60');
    });
    const { data, error } = await db.rpc('jc_admin_revisar_carta_recibida', {
            p_admin_id: String(adminSesion?.id || ''),
            p_password_hash: adminHashSesion,
            p_carta_id: id,
            p_estado: nuevoEstado
        }).catch(error => ({ data: null, error }));
    if (error || data !== true) {
        botones.forEach(elemento => {
            elemento.disabled = false;
            elemento.classList.remove('cursor-wait', 'opacity-60');
        });
        console.error('Error actualizando estado de carta:', error || 'La carta ya fue revisada.');
        alert(error ? `No se pudo actualizar la carta: ${error.message}` : 'Esta carta ya fue revisada. Se actualizará el historial.');
        await cargarCartasAdmin();
        return;
    }
    await registrarLogAuditoria('Revisión Carta', 'Cartas', `Marcó la carta de ${nombre} como: ${nuevoEstado}`);
    await Promise.all([cargarCartasAdmin(), cargarTodoElDashboard()]);
}

async function cargarSugerenciasAdmin() {
    const parametros = {
        p_admin_id: String(adminSesion?.id || ''),
        p_password_hash: adminHashSesion
    };
    if (tienePermisoAdmin('sugerenciasReportar')) {
        const { data, error } = await db.rpc('jc_admin_sugerencias_propias', parametros);
        if (error) {
            console.error('Error cargando reportes propios:', error);
            document.getElementById('resumenSugerenciasPropiasAdmin').textContent =
                'No se pudieron cargar tus reportes. Intenta actualizar el módulo.';
        } else {
            renderizarSugerenciasPropiasAdmin(data);
        }
    }

    if (tienePermisoAdmin('sugerenciasGestionar')) {
        const estado = document.getElementById('estadoSugerenciasAdmin');
        estado.textContent = 'Cargando buzón central...';
        const [listaResult, configResult] = await Promise.all([
            db.rpc('jc_admin_listar_sugerencias', parametros),
            db.rpc('jc_admin_config_sugerencias', parametros)
        ]);
        if (listaResult.error || configResult.error) {
            const error = listaResult.error || configResult.error;
            console.error('Error cargando buzón central:', error);
            estado.textContent = `No se pudo cargar el buzón central: ${error.message}`;
            return;
        }
        sugerenciasAdminGlobal = Array.isArray(listaResult.data) ? listaResult.data : [];
        document.getElementById('maxPendientesSugerenciasAdmin').value =
            String(configResult.data?.max_pendientes || 3);
        renderizarSugerenciasAdmin();
    }
}

function renderizarSugerenciasPropiasAdmin(datos) {
    const reportes = Array.isArray(datos?.reportes) ? datos.reportes : [];
    const maximo = Math.max(1, Number(datos?.max_pendientes) || 3);
    const resumen = document.getElementById('resumenSugerenciasPropiasAdmin');
    const lista = document.getElementById('listaSugerenciasPropiasAdmin');
    const formulario = document.getElementById('formSugerenciaAdmin');
    resumen.textContent = `Tienes ${reportes.length} de ${maximo} observación(es) pendiente(s) propias.`;
    formulario.classList.add('hidden');
    document.getElementById('btnAbrirFormularioSugerenciaAdmin').classList.toggle('hidden', reportes.length >= maximo);
    lista.innerHTML = reportes.map(reporte => `
        <details class="rounded-xl border ${reporte.estado === 'en_revision' ? 'border-blue-200 bg-blue-50' : 'border-amber-200 bg-amber-50'} p-3">
            <summary class="cursor-pointer">
                <span class="text-[10px] font-bold uppercase text-gray-600">${escaparHtml(reporte.estado === 'en_revision' ? 'En revisión' : 'Pendiente')} · ${escaparHtml(reporte.categoria)}</span>
                <span class="mt-1 block text-xs font-bold text-gray-900">${escaparHtml(reporte.titulo)}</span>
                <span class="mt-1 block text-[10px] font-semibold text-indigo-700">Ver observación y adjuntos</span>
            </summary>
            <div class="mt-2 border-t border-gray-200 pt-2">
                <p class="whitespace-pre-wrap text-xs text-gray-700">${escaparHtml(reporte.descripcion)}</p>
                ${renderizarImagenesSugerenciaAdmin(reporte.adjuntos)}
                ${reporte.respuesta ? `<p class="mt-2 text-xs text-gray-700"><strong>Respuesta:</strong> ${escaparHtml(reporte.respuesta)}</p>` : ''}
            </div>
        </details>`).join('');
}

function toggleFormularioSugerenciaAdmin() {
    document.getElementById('formSugerenciaAdmin').classList.toggle('hidden');
}

async function enviarSugerenciaAdmin(event) {
    event.preventDefault();
    if (!tienePermisoAdmin('sugerenciasReportar')) return alert('No tienes permiso para reportar observaciones.');
    const boton = document.getElementById('btnEnviarSugerenciaAdmin');
    const estado = document.getElementById('estadoEnvioSugerenciaAdmin');
    const archivos = Array.from(document.getElementById('adminSugerenciaImagenes').files || []);
    const errorArchivos = validarImagenesSugerenciaAdmin(archivos);
    if (errorArchivos) {
        estado.className = 'text-xs text-red-700 md:col-span-2';
        estado.textContent = errorArchivos;
        return;
    }
    boton.disabled = true;
    let resultado;
    try {
        resultado = await db.rpc('jc_admin_crear_sugerencia', {
            p_admin_id: String(adminSesion?.id || ''),
            p_password_hash: adminHashSesion,
            p_categoria: document.getElementById('adminSugerenciaCategoria').value,
            p_titulo: document.getElementById('adminSugerenciaTitulo').value.trim(),
            p_descripcion: document.getElementById('adminSugerenciaDescripcion').value.trim()
        });
    } catch (error) {
        console.error('Error enviando reporte administrativo:', error);
        estado.className = 'text-xs text-red-700 md:col-span-2';
        estado.textContent = `No se pudo enviar el reporte: ${error.message}`;
        boton.disabled = false;
        return;
    }
    if (resultado.error || !resultado.data) {
        const error = resultado.error;
        console.error('Error enviando reporte administrativo:', error);
        estado.className = 'text-xs text-red-700 md:col-span-2';
        estado.textContent = error?.message || 'No se recibió confirmación del reporte.';
        boton.disabled = false;
        return;
    }

    let mensajeAdjuntos = '';
    if (archivos.length) {
        const subida = await subirImagenesSugerenciaAdmin(resultado.data, archivos);
        if (subida.rutas.length) {
            try {
                const adjuntos = await db.rpc('jc_admin_adjuntar_sugerencia', {
                    p_admin_id: String(adminSesion?.id || ''),
                    p_password_hash: adminHashSesion,
                    p_sugerencia_id: resultado.data,
                    p_rutas: subida.rutas
                });
                if (adjuntos.error) {
                    console.error('No se pudieron asociar las imágenes al reporte administrativo:', adjuntos.error);
                    mensajeAdjuntos = ` El reporte quedó guardado, pero no se asociaron las imágenes: ${adjuntos.error.message}`;
                }
            } catch (error) {
                console.error('No se pudieron asociar las imágenes al reporte administrativo:', error);
                mensajeAdjuntos = ` El reporte quedó guardado, pero no se asociaron las imágenes: ${error.message}`;
            }
        }
        if (subida.error) mensajeAdjuntos += ` ${subida.error}`;
    }
    document.getElementById('formSugerenciaAdmin').reset();
    estado.className = 'text-xs text-green-700 md:col-span-2';
    estado.textContent = `Observación enviada al buzón central.${mensajeAdjuntos}`;
    boton.disabled = false;
    await cargarSugerenciasAdmin();
}

function validarImagenesSugerenciaAdmin(archivos) {
    if (archivos.length > 3) return 'Puedes adjuntar hasta 3 imágenes por reporte.';
    const permitidos = new Set(['image/jpeg', 'image/png', 'image/webp']);
    if (archivos.some(archivo => !permitidos.has(archivo.type))) return 'Adjunta imágenes JPG, PNG o WebP.';
    if (archivos.some(archivo => archivo.size > 3 * 1024 * 1024)) return 'Cada imagen debe pesar 3 MB o menos.';
    return '';
}

async function subirImagenesSugerenciaAdmin(reporteId, archivos) {
    const extensiones = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
    const rutas = [];
    for (const archivo of archivos) {
        const ruta = `${reporteId}/${crypto.randomUUID()}.${extensiones[archivo.type]}`;
        try {
            const { error } = await db.storage.from('jc-sugerencias-adjuntos')
                .upload(ruta, archivo, { contentType: archivo.type, upsert: false });
            if (error) {
                console.error('Error subiendo imagen del reporte administrativo:', error);
                return { rutas, error: `No se pudieron subir todas las imágenes: ${error.message}` };
            }
            rutas.push(ruta);
        } catch (error) {
            console.error('Error subiendo imagen del reporte administrativo:', error);
            return { rutas, error: `No se pudieron subir todas las imágenes: ${error.message}` };
        }
    }
    return { rutas, error: '' };
}

function renderizarImagenesSugerenciaAdmin(rutas) {
    const imagenes = Array.isArray(rutas) ? rutas : [];
    if (!imagenes.length) return '';
    return `<div class="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">${imagenes.map((ruta, indice) => {
        const { data } = db.storage.from('jc-sugerencias-adjuntos').getPublicUrl(ruta);
        const url = urlArchivoSegura(data?.publicUrl);
        return url
            ? `<a href="${escaparHtml(url)}" target="_blank" rel="noopener noreferrer" aria-label="Abrir imagen adjunta ${indice + 1}"><img src="${escaparHtml(url)}" alt="Imagen adjunta ${indice + 1}" loading="lazy" class="h-28 w-full rounded-lg border border-gray-200 object-cover"></a>`
            : '';
    }).join('')}</div>`;
}

async function guardarMaxPendientesSugerencias() {
    if (!tienePermisoAdmin('sugerenciasGestionar')) return alert('No tienes permiso para parametrizar el buzón.');
    const maximo = Number(document.getElementById('maxPendientesSugerenciasAdmin').value);
    if (!Number.isInteger(maximo) || maximo < 1 || maximo > 50) {
        return alert('El máximo debe ser un número entero entre 1 y 50.');
    }
    const { data, error } = await db.rpc('jc_admin_config_sugerencias', {
        p_admin_id: String(adminSesion?.id || ''),
        p_password_hash: adminHashSesion,
        p_max_pendientes: maximo
    });
    if (error) {
        console.error('Error configurando el límite de reportes:', error);
        return alert(error.message || 'No se pudo guardar el límite.');
    }
    document.getElementById('maxPendientesSugerenciasAdmin').value = String(data?.max_pendientes || maximo);
    await registrarLogAuditoria('Configuración', 'Buzón', `Actualizó máximo de pendientes por usuario a ${maximo}.`);
    alert(`Límite actualizado: máximo ${maximo} reportes pendientes por usuario.`);
}

function renderizarSugerenciasAdmin() {
    const estadoFiltro = document.getElementById('filtroSugerenciasEstado')?.value || '';
    const texto = (document.getElementById('filtroSugerenciasTexto')?.value || '').trim().toLowerCase();
    const contenedor = document.getElementById('listaSugerenciasAdmin');
    const estado = document.getElementById('estadoSugerenciasAdmin');
    const filtradas = sugerenciasAdminGlobal.filter(item => {
        if (estadoFiltro && item.estado !== estadoFiltro) return false;
        if (!texto) return true;
        return [item.ci, item.nombre, item.titulo, item.descripcion, item.categoria]
            .some(valor => String(valor || '').toLowerCase().includes(texto));
    });

    estado.textContent = `${filtradas.length} reporte(s) mostrado(s)`;
    if (!filtradas.length) {
        contenedor.innerHTML = '<p class="rounded-xl border border-gray-200 bg-gray-50 p-5 text-center text-xs text-gray-500">No hay reportes con estos filtros.</p>';
        return;
    }

    contenedor.innerHTML = filtradas.map(item => {
        const colores = {
            pendiente: 'border-amber-200 bg-amber-50',
            en_revision: 'border-blue-200 bg-blue-50',
            resuelto: 'border-green-200 bg-green-50',
            rechazado: 'border-gray-200 bg-gray-50'
        };
        const activo = item.estado === 'pendiente' || item.estado === 'en_revision';
        const reportante = item.reportante_tipo === 'administrador'
            ? `Administrador: ${escaparHtml(item.nombre || '-')} · ${escaparHtml(item.rol || 'sin rol')}`
            : `Campamentista: ${escaparHtml(item.nombre || '-')} · C.I. ${escaparHtml(item.ci || '-')}`;
        return `<article class="rounded-xl border p-4 ${colores[item.estado] || 'border-gray-200 bg-white'}">
            <details>
                <summary class="cursor-pointer">
                    <span class="rounded-full border bg-white px-2 py-1 text-[10px] font-bold uppercase">${escaparHtml(item.estado)}</span>
                    <span class="ml-2 text-[10px] font-bold text-gray-500">${escaparHtml(item.categoria)}</span>
                    <h4 class="mt-2 text-sm font-bold text-gray-900">${escaparHtml(item.titulo)}</h4>
                    <span class="mt-1 block text-[10px] font-semibold text-indigo-700">Desplegar reporte y adjuntos</span>
                </summary>
                <div class="mt-3 border-t border-gray-200 pt-3">
                    <p class="whitespace-pre-wrap text-xs text-gray-700">${escaparHtml(item.descripcion)}</p>
                    ${renderizarImagenesSugerenciaAdmin(item.adjuntos)}
                    <p class="mt-3 text-[11px] text-gray-500">${reportante} · ${escaparHtml(item.created_at || '')}</p>
                    ${item.respuesta ? `<p class="mt-2 rounded-lg bg-white/80 p-2 text-xs text-gray-700"><strong>Respuesta:</strong> ${escaparHtml(item.respuesta)}</p>` : ''}
                </div>
            </details>
            ${activo ? `<div class="mt-3 flex flex-wrap gap-2">
                    <button type="button" onclick="actualizarEstadoSugerencia('${escaparHtml(item.id)}', 'en_revision')" class="rounded-lg border border-blue-300 bg-white px-3 py-2 text-xs font-bold text-blue-700">Marcar en revisión</button>
                    <button type="button" onclick="actualizarEstadoSugerencia('${escaparHtml(item.id)}', 'resuelto')" class="rounded-lg bg-green-700 px-3 py-2 text-xs font-bold text-white">Aceptar corrección</button>
                    <button type="button" onclick="actualizarEstadoSugerencia('${escaparHtml(item.id)}', 'rechazado')" class="rounded-lg bg-gray-700 px-3 py-2 text-xs font-bold text-white">Cerrar sin cambio</button>
                </div>` : ''}
            </div>
        </article>`;
    }).join('');
}

async function actualizarEstadoSugerencia(id, estado) {
    if (!tienePermisoAdmin('sugerenciasGestionar')) return alert('No tienes permiso para gestionar el buzón.');
    let respuesta = '';
    if (estado === 'resuelto' || estado === 'rechazado') {
        respuesta = prompt(estado === 'resuelto'
            ? 'Respuesta o detalle de la corrección (opcional):'
            : 'Motivo del cierre (opcional):', '') || '';
    }
    const { error } = await db.rpc('jc_admin_actualizar_sugerencia', {
        p_admin_id: String(adminSesion?.id || ''),
        p_password_hash: adminHashSesion,
        p_sugerencia_id: id,
        p_estado: estado,
        p_respuesta: respuesta.trim() || null
    });
    if (error) {
        console.error('Error actualizando sugerencia:', error);
        return alert(error.message || 'No se pudo actualizar el reporte.');
    }
    await registrarLogAuditoria('Buzón', 'Sugerencias', `Cambió un reporte a ${estado}.`);
    await cargarSugerenciasAdmin();
}

const REGLAS_BUCKET = 'documentos-campamento';
const REGLAS_PATH = 'reglas-y-recomendaciones.pdf';

async function cargarDocumentoReglasAdmin() {
    const estado = document.getElementById('estadoReglasAdmin');
    const visor = document.getElementById('visorReglasAdmin');
    const btnVer = document.getElementById('btnVerReglasAdmin');
    const btnDescargar = document.getElementById('btnDescargarReglasAdmin');
    const btnEliminar = document.getElementById('btnEliminarReglasAdmin');

    const { data, error } = db.storage.from(REGLAS_BUCKET).getPublicUrl(REGLAS_PATH);

    if (error || !data?.publicUrl) {
        estado.textContent = 'No existe un documento publicado.';
        estado.className = 'text-xs text-yellow-700';
        visor.src = 'about:blank';
        btnVer.classList.add('hidden');
        btnDescargar.classList.add('hidden');
        btnEliminar?.classList.add('hidden');
        return;
    }

    const url = urlArchivoSegura(data.publicUrl);

    if (!url) {
        estado.textContent = 'La URL del documento no es válida.';
        estado.className = 'text-xs text-red-600';
        return;
    }

    const urlConVersion = `${url}?v=${Date.now()}`;

    estado.textContent = 'Documento publicado correctamente.';
    estado.className = 'text-xs text-green-600 font-semibold';
    visor.src = `${urlConVersion}#toolbar=1`;
    btnVer.href = urlConVersion;
    btnVer.classList.remove('hidden');
    btnDescargar.classList.remove('hidden');
    btnEliminar?.classList.remove('hidden');
}

async function subirDocumentoReglas() {
    const input = document.getElementById('archivoReglasCampamento');
    const archivo = input.files[0];

    if (!archivo) {
        alert('Selecciona el archivo PDF.');
        return;
    }

    if (archivo.type !== 'application/pdf') {
        alert('Solo se permiten archivos PDF.');
        return;
    }

    if (archivo.size > 10 * 1024 * 1024) {
        alert('El documento no puede superar los 10 MB.');
        return;
    }

    const { error } = await db.storage.from(REGLAS_BUCKET).upload(
        REGLAS_PATH,
        archivo,
        {
            cacheControl: '3600',
            upsert: true,
            contentType: 'application/pdf'
        }
    );

    if (error) {
        alert('No se pudo subir el documento: ' + error.message);
        return;
    }

    await registrarLogAuditoria(
        'Actualización de documento',
        'Reglas y recomendaciones',
        'Subió o reemplazó el documento oficial de reglas y recomendaciones.'
    );

    input.value = '';
    await cargarDocumentoReglasAdmin();
    alert('Documento actualizado correctamente.');
}

async function descargarDocumentoReglasAdmin() {
    const { data } = db.storage
        .from(REGLAS_BUCKET)
        .getPublicUrl(REGLAS_PATH);

    const url = urlArchivoSegura(data?.publicUrl);

    if (!url) {
        alert('No hay un documento publicado.');
        return;
    }

    const respuesta = await fetch(url);

    if (!respuesta.ok) {
        alert('No se pudo descargar el documento.');
        return;
    }

    const blob = await respuesta.blob();
    const objetoUrl = URL.createObjectURL(blob);
    const enlace = document.createElement('a');

    enlace.href = objetoUrl;
    enlace.download = 'Reglas_y_recomendaciones_JC2027.pdf';
    document.body.appendChild(enlace);
    enlace.click();
    enlace.remove();

    setTimeout(() => URL.revokeObjectURL(objetoUrl), 1000);
}

async function eliminarDocumentoReglasAdmin() {
    if (!confirm('¿Eliminar el documento publicado de reglas y recomendaciones?')) return;
    const { error } = await db.storage.from(REGLAS_BUCKET).remove([REGLAS_PATH]);
    if (error) {
        console.error('Error eliminando documento de reglas:', error);
        alert(`No se pudo eliminar el documento: ${error.message}`);
        return;
    }
    await registrarLogAuditoria('Eliminación de documento', 'Reglas y recomendaciones',
        'Eliminó el documento oficial publicado.');
    await cargarDocumentoReglasAdmin();
    alert('Documento eliminado.');
}

function cerrarSesion() {
    adminHashSesion = null;
    adminSesion = null;
    adminUsuarioGlobalId = null;
    cuentaGlobalPendiente = null;
    location.reload();
}

document.getElementById('newEsMenor').addEventListener('change', actualizarVisibilidadTutorInscripcionAdmin);
document.getElementById('newFechaNac').addEventListener('input', actualizarVisibilidadTutorInscripcionAdmin);
